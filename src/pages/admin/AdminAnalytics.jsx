import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext.jsx';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import { tokens } from '../../styles/tokens.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import CurrencyDisplay from '../../components/common/CurrencyDisplay.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Button from '../../components/common/Button.jsx';
import Skeleton from '../../components/common/Skeleton.jsx';

// Deliberately the SAME GET /api/admin/analytics snapshot GlobalSystemsMaster.jsx
// (the Dashboard, /admin/dashboard) already fetches for its quick-glance KPI
// tiles + two charts — there is no second/richer endpoint. This page goes
// deeper on that one snapshot instead: exact counts + percentages (not just a
// chart), a sorted industry table, and a clearly-labeled *estimated* reserve
// breakdown derived from the published tier table. Nothing here is a time
// series — computeAdminAnalytics (adminAnalyticsService.js) has no history,
// only a live point-in-time aggregation — so there is no "volume over time"
// chart anywhere on this page, only breakdowns of the one snapshot, stamped
// with its own `computedAt` freshness.
//
// Like GlobalSystemsMaster.jsx, totalVolume/totalReserveLocked/the derived
// figures below all inherit the backend's own cross-tenant simplification of
// summing raw amountGross regardless of each merchant's /merchant_balances
// currency — rendered in USD as an illustrative figure, not a claim that
// every merchant transacts in USD.
const TIER_COLOR = { LOW: tokens.accent.liquid, MEDIUM: tokens.accent.reserve, HIGH: tokens.accent.alert };
const TIER_ORDER = ['LOW', 'MEDIUM', 'HIGH'];

// Mirrors CLAUDE.md invariant #9 / PAYMENT_FLOW.md's published tier table
// exactly (same numbers as RiskProfileMonitor.jsx's local TIER_TABLE and
// utils/riskTiers.js). Defined locally rather than imported: riskTiers.js's
// own header comment scopes it to the Landing Page's illustrative simulator
// ONLY, and every other consumer of this table (RiskProfileMonitor.jsx
// included) already keeps its own small local copy rather than sharing one
// cross-page constant. Used ONLY below to turn a transaction COUNT per tier
// into an illustrative reserve estimate — never fed back into any real
// scoring/split logic, which lives entirely in backend/src/services.
const TIER_RESERVE_PERCENT = { LOW: 5, MEDIUM: 15, HIGH: 30 };

function formatPercent(value) {
  return `${value.toFixed(1)}%`;
}

// Chart-shaped placeholder for the two chart+table sections — sized to
// roughly match the real layout so content doesn't visibly jump into place
// once the fetch resolves.
function SectionSkeleton({ height }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Skeleton variant="rect" height={height} />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} height="1.75rem" />
        ))}
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} height="1.75rem" />
      ))}
    </div>
  );
}

export default function AdminAnalytics() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // One `load` used both by the mount-time fetch and every retry/refresh
  // control, matching AdminProfile.jsx's pattern — a failed reload sets
  // `error` but never clears an already-loaded `analytics`, so a stale
  // snapshot stays on screen (with an inline retry banner) rather than the
  // whole page blanking out from underneath the admin.
  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await adminApiFetch('/admin/analytics');
      setAnalytics(result);
    } catch (err) {
      setError(err.message || 'Failed to load platform analytics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const totalTransactions = analytics?.totalTransactions ?? 0;
  const totalMerchants = analytics?.totalMerchants ?? 0;
  const totalVolume = analytics?.totalVolume ?? 0;
  const totalReserveLocked = analytics?.totalReserveLocked ?? 0;
  const industryCount = analytics ? Object.keys(analytics.merchantsByIndustry).length : 0;

  // Cross-tenant averages — same "illustrative USD" caveat as totalVolume
  // itself (see file header), just carried one arithmetic step further.
  const avgTransactionGross = totalTransactions > 0 ? totalVolume / totalTransactions : 0;
  const reserveShareOfVolume = totalVolume > 0 ? (totalReserveLocked / totalVolume) * 100 : 0;

  // Dense (always all 3 tiers, even at 0) — this is the "exact numeric
  // breakdown" layer the Dashboard's chart-only card doesn't show. Percent
  // is deliberately of `totalTransactions` (per spec), not of the sum of
  // these three counts — see the reconciliation note below the table.
  const riskTierRows = TIER_ORDER.map((tier) => {
    const count = analytics?.riskScoreDistribution?.[tier] || 0;
    return { tier, count, percent: totalTransactions > 0 ? (count / totalTransactions) * 100 : 0 };
  });
  const scoredTierTotal = riskTierRows.reduce((sum, row) => sum + row.count, 0);
  const unscoredCount = totalTransactions - scoredTierTotal;
  // Recharts computes its own internal `percent` (share of the slices it is
  // actually given) for pie labels — named `sharePercent` here instead so it
  // can never be silently overwritten by that internal value, and kept as
  // "% of ALL transactions" rather than "% of rendered slices" like the table.
  const riskChartData = riskTierRows
    .filter((row) => row.count > 0)
    .map((row) => ({ tier: row.tier, count: row.count, sharePercent: row.percent }));

  // Sparse — only industries actually present in /merchants, sorted
  // descending by count per spec. The SAME sorted array drives both the
  // chart and the table (unlike GlobalSystemsMaster's bar chart, which
  // renders merchantsByIndustry in whatever order Object.entries returns).
  const industryRows = analytics
    ? Object.entries(analytics.merchantsByIndustry)
        .map(([industry, count]) => ({
          industry,
          count,
          percent: totalMerchants > 0 ? (count / totalMerchants) * 100 : 0,
        }))
        .sort((a, b) => b.count - a.count)
    : [];
  // A horizontal bar chart needs its height to grow with the row count
  // instead of a fixed 16rem — this app's spec only lists 4 industry
  // vectors today, but nothing here assumes exactly 4.
  const industryChartHeight = Math.max(220, industryRows.length * 44);

  // Derived insight (spec item 4): the endpoint gives a transaction COUNT
  // per tier but not settled volume per tier, so there is no exact way to
  // know how much of totalReserveLocked came from each tier. This assumes
  // every tier's transactions average the same platform-wide mean
  // transaction size, then applies each tier's published reserve % — an
  // estimate, clearly labeled as such, not a second precise ledger sum.
  const reserveEstimateRows = TIER_ORDER.map((tier) => {
    const count = analytics?.riskScoreDistribution?.[tier] || 0;
    const estimatedVolume = Number((avgTransactionGross * count).toFixed(2));
    const estimatedReserve = Number((estimatedVolume * (TIER_RESERVE_PERCENT[tier] / 100)).toFixed(2));
    return { tier, count, estimatedReserve };
  });
  const estimatedTotalReserve = Number(reserveEstimateRows.reduce((sum, row) => sum + row.estimatedReserve, 0).toFixed(2));
  const reserveDelta = Number((estimatedTotalReserve - totalReserveLocked).toFixed(2));
  const reserveDeltaPercent = totalReserveLocked > 0 ? (reserveDelta / totalReserveLocked) * 100 : null;

  const gridColor = isDark ? tokens.border.dark : tokens.border.light;
  const tickColor = isDark ? tokens.text.mutedDark : tokens.text.mutedLight;
  const tooltipProps = {
    contentStyle: {
      backgroundColor: isDark ? tokens.surface.dark : tokens.surface.light,
      border: `1px solid ${gridColor}`,
      borderRadius: 8,
      fontSize: 12,
    },
    labelStyle: { color: isDark ? tokens.text.primaryDark : tokens.text.primaryLight },
  };

  const computedAtDate = analytics ? toDate(analytics.computedAt) : null;
  // First load only — a later manual refresh (or a retry after a *second*
  // failure) keeps showing the last-known-good snapshot underneath rather
  // than replacing it with skeletons every time the Refresh button is hit.
  const showSkeleton = loading && !analytics;
  const showFullPageError = Boolean(error) && !analytics;

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Analytics</h1>
          <p className="max-w-2xl text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Deeper cross-tenant breakdowns — exact tier and industry percentages, plus an estimated reserve
            allocation — derived from the same platform snapshot Global Systems Master summarizes at a glance.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            Refresh
          </Button>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {computedAtDate
              ? `As of ${computedAtDate.toLocaleString()} — computed fresh on every load, not cached.`
              : 'Not yet loaded.'}
          </p>
        </div>
      </div>

      {error && analytics && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-alert/30 bg-accent-alert/5 px-4 py-3">
          <p role="alert" className="text-sm text-accent-alert">
            {error} Showing the last successful snapshot below.
          </p>
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            Retry
          </Button>
        </div>
      )}

      {showFullPageError && (
        <GlassCard tint="alert" className="flex flex-col items-start gap-3">
          <p role="alert" className="text-sm text-accent-alert">
            {error}
          </p>
          <Button onClick={load} loading={loading}>
            Retry
          </Button>
        </GlassCard>
      )}

      {!showFullPageError && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <GlassCard tint="liquid" delay={0}>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Total volume (all merchants)</p>
              <div className="mt-2 text-lg font-semibold">
                {showSkeleton ? <Skeleton width="6rem" height="1.5rem" /> : <CurrencyDisplay value={totalVolume} />}
              </div>
              {analytics && !showSkeleton && totalTransactions > 0 && (
                <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  avg <CurrencyDisplay value={avgTransactionGross} animate={false} /> / transaction
                </p>
              )}
            </GlassCard>

            <GlassCard delay={0.05}>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Total transactions</p>
              <p className="mt-2 text-lg font-semibold">
                {showSkeleton ? <Skeleton width="3rem" height="1.5rem" /> : totalTransactions.toLocaleString()}
              </p>
              {analytics && !showSkeleton && (
                <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">across all merchants</p>
              )}
            </GlassCard>

            <GlassCard delay={0.1}>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Total merchants</p>
              <p className="mt-2 text-lg font-semibold">
                {showSkeleton ? <Skeleton width="3rem" height="1.5rem" /> : totalMerchants.toLocaleString()}
              </p>
              {analytics && !showSkeleton && (
                <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  {industryCount} industr{industryCount === 1 ? 'y' : 'ies'} represented
                </p>
              )}
            </GlassCard>

            <GlassCard tint="reserve" delay={0.15}>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Total reserve locked</p>
              <div className="mt-2 text-lg font-semibold">
                {showSkeleton ? <Skeleton width="6rem" height="1.5rem" /> : <CurrencyDisplay value={totalReserveLocked} />}
              </div>
              {analytics && !showSkeleton && totalVolume > 0 && (
                <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  {formatPercent(reserveShareOfVolume)} of total volume
                </p>
              )}
            </GlassCard>
          </div>

          <GlassCard>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold">Risk score distribution — full breakdown</h2>
              {!showSkeleton && analytics && (
                <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  {totalTransactions.toLocaleString()} transaction{totalTransactions === 1 ? '' : 's'} total
                </p>
              )}
            </div>

            {showSkeleton ? (
              <SectionSkeleton height="18rem" />
            ) : totalTransactions === 0 ? (
              <p className="py-16 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
                No transaction data yet.
              </p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={riskChartData}
                        dataKey="count"
                        nameKey="tier"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={2}
                        label={({ tier, sharePercent }) => `${tier} ${sharePercent.toFixed(0)}%`}
                      >
                        {riskChartData.map((entry) => (
                          <Cell key={entry.tier} fill={TIER_COLOR[entry.tier]} />
                        ))}
                      </Pie>
                      <Legend wrapperStyle={{ fontSize: 12, color: tickColor }} />
                      <Tooltip {...tooltipProps} formatter={(value, name) => [value.toLocaleString(), name]} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-col justify-center">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border-token-light text-xs uppercase text-ink-muted-light dark:border-border-token-dark dark:text-ink-muted-dark">
                        <th className="py-2">Tier</th>
                        <th className="py-2 text-right">Transactions</th>
                        <th className="py-2 text-right">% of total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {riskTierRows.map((row) => (
                        <tr
                          key={row.tier}
                          className="border-b border-border-token-light/50 last:border-b-0 dark:border-border-token-dark/50"
                        >
                          <td className="py-2">
                            <StatusBadge value={row.tier} />
                          </td>
                          <td className="py-2 text-right tabular-nums">{row.count.toLocaleString()}</td>
                          <td className="py-2 text-right tabular-nums">{formatPercent(row.percent)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="text-xs font-medium text-ink-secondary-light dark:text-ink-secondary-dark">
                        <td className="pt-2">Total scored</td>
                        <td className="pt-2 text-right tabular-nums">{scoredTierTotal.toLocaleString()}</td>
                        <td className="pt-2 text-right tabular-nums">
                          {formatPercent(totalTransactions > 0 ? (scoredTierTotal / totalTransactions) * 100 : 0)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                  {unscoredCount > 0 && (
                    <p className="mt-3 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      {unscoredCount.toLocaleString()} transaction{unscoredCount === 1 ? '' : 's'} with no recorded risk
                      score {unscoredCount === 1 ? 'is' : 'are'} excluded from the tier breakdown above.
                    </p>
                  )}
                </div>
              </div>
            )}
          </GlassCard>

          <GlassCard>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold">Merchants by industry — full breakdown</h2>
              {!showSkeleton && analytics && (
                <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  {totalMerchants.toLocaleString()} merchant{totalMerchants === 1 ? '' : 's'} across {industryRows.length}{' '}
                  industr{industryRows.length === 1 ? 'y' : 'ies'}
                </p>
              )}
            </div>

            {showSkeleton ? (
              <SectionSkeleton height="16rem" />
            ) : industryRows.length === 0 ? (
              <p className="py-16 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">No merchants yet.</p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <div style={{ height: industryChartHeight }} className="w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={industryRows} layout="vertical" margin={{ top: 8, right: 24, left: 8, bottom: 8 }}>
                      <CartesianGrid stroke={gridColor} horizontal={false} />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        stroke={tickColor}
                        tick={{ fill: tickColor, fontSize: 12 }}
                        tickLine={false}
                        axisLine={{ stroke: gridColor }}
                      />
                      <YAxis
                        type="category"
                        dataKey="industry"
                        stroke={tickColor}
                        tick={{ fill: tickColor, fontSize: 12 }}
                        tickLine={false}
                        axisLine={false}
                        width={100}
                      />
                      <Tooltip {...tooltipProps} formatter={(value) => [value.toLocaleString(), 'Merchants']} />
                      <Bar dataKey="count" name="Merchants" fill={tokens.accent.liquid} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-col justify-center">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border-token-light text-xs uppercase text-ink-muted-light dark:border-border-token-dark dark:text-ink-muted-dark">
                        <th className="py-2">Industry</th>
                        <th className="py-2 text-right">Merchants</th>
                        <th className="py-2 text-right">% of total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {industryRows.map((row) => (
                        <tr
                          key={row.industry}
                          className="border-b border-border-token-light/50 last:border-b-0 dark:border-border-token-dark/50"
                        >
                          <td className="py-2">{row.industry}</td>
                          <td className="py-2 text-right tabular-nums">{row.count.toLocaleString()}</td>
                          <td className="py-2 text-right tabular-nums">{formatPercent(row.percent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </GlassCard>

          <GlassCard tint="reserve">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">Estimated reserve allocation by tier</h2>
              <span className="inline-flex items-center rounded-full bg-accent-reserve/15 px-2.5 py-0.5 text-xs font-medium text-accent-onlight-reserve ring-1 ring-inset ring-accent-reserve/30 dark:text-accent-reserve">
                Estimate
              </span>
            </div>
            <p className="mb-4 max-w-3xl text-xs text-ink-muted-light dark:text-ink-muted-dark">
              The analytics endpoint reports a transaction count per risk tier, not settled volume per tier, so this is
              not a precise ledger sum. It assumes every tier's transactions average the platform-wide mean transaction
              size (<CurrencyDisplay value={avgTransactionGross} animate={false} />) and applies each tier's published
              reserve percentage (LOW 5%, MEDIUM 15%, HIGH 30%). Real per-tier averages likely differ from the
              platform-wide mean, so treat this as directional, not exact accounting.
            </p>

            {showSkeleton ? (
              <TableSkeleton />
            ) : totalTransactions === 0 ? (
              <p className="py-8 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
                No transactions yet — nothing to estimate.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border-token-light text-xs uppercase text-ink-muted-light dark:border-border-token-dark dark:text-ink-muted-dark">
                        <th className="py-2">Tier</th>
                        <th className="py-2 text-right">Transactions</th>
                        <th className="py-2 text-right">Reserve %</th>
                        <th className="py-2 text-right">Estimated reserve</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reserveEstimateRows.map((row) => (
                        <tr
                          key={row.tier}
                          className="border-b border-border-token-light/50 last:border-b-0 dark:border-border-token-dark/50"
                        >
                          <td className="py-2">
                            <StatusBadge value={row.tier} />
                          </td>
                          <td className="py-2 text-right tabular-nums">{row.count.toLocaleString()}</td>
                          <td className="py-2 text-right tabular-nums">{TIER_RESERVE_PERCENT[row.tier]}%</td>
                          <td className="py-2 text-right">
                            <CurrencyDisplay value={row.estimatedReserve} animate={false} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="text-xs font-medium text-ink-secondary-light dark:text-ink-secondary-dark">
                        <td className="pt-2" colSpan={3}>
                          Estimated total reserve
                        </td>
                        <td className="pt-2 text-right">
                          <CurrencyDisplay value={estimatedTotalReserve} animate={false} />
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <p className="mt-3 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  Actual ledger total (Total reserve locked, above): <CurrencyDisplay value={totalReserveLocked} animate={false} />.{' '}
                  {reserveDeltaPercent === null ? (
                    'No actual reserve is currently on record to compare this estimate against.'
                  ) : (
                    <>
                      This estimate is <CurrencyDisplay value={Math.abs(reserveDelta)} animate={false} /> (
                      {Math.abs(reserveDeltaPercent).toFixed(1)}%) {reserveDelta >= 0 ? 'higher' : 'lower'} than the real
                      figure — the gap is expected whenever a tier's true average transaction size diverges from the
                      platform-wide mean used above.
                    </>
                  )}
                </p>
              </>
            )}
          </GlassCard>
        </>
      )}
    </div>
  );
}
