import { useMemo, useState } from 'react';
import { useApiList } from '../../hooks/useApiList.js';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch } from '../../services/apiClient.js';
import DataTable from '../../components/common/DataTable.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import CurrencyDisplay from '../../components/common/CurrencyDisplay.jsx';
import DetailRow from '../../components/common/DetailRow.jsx';
import Modal from '../../components/common/Modal.jsx';
import Button from '../../components/common/Button.jsx';

const PAGE_SIZE = 20;
const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED'];
const INDUSTRY_VECTORS = [
  'GROCERY',
  'ELECTRONICS',
  'FASHION',
  'CLOTHING',
  'SUBSCRIPTION_SERVICES',
  'TRAVEL',
  'ROOM_BOOKING',
  'GAMING',
  'CRYPTO',
  'OTHERS',
];

// Mirrors CLAUDE.md invariant #9 / PAYMENT_FLOW.md's tier -> split -> hold
// table EXACTLY — this page's entire purpose is letting an admin pin a
// merchant to one of these three rows regardless of their computed score,
// so the concrete numbers must be spelled out here, not just implied.
// Score ranges are deliberately NOT included (unlike RiskProfileMonitor's
// merchant-facing rendering of this same table) — an active override
// replaces score-based tiering outright, so pairing these rows with score
// ranges here would imply a relationship to the computed score that no
// longer holds once an override is set. Kept local to this file rather
// than imported from src/utils/riskTiers.js, which that file's own header
// comment scopes strictly to the public Landing Page fee simulator — never
// the real admin/tier pipeline this page controls.
const TIER_TABLE = [
  { tier: 'LOW', liquidPercent: 95, reservePercent: 5, hold: 'T+3 days' },
  { tier: 'MEDIUM', liquidPercent: 85, reservePercent: 15, hold: 'T+5 days' },
  { tier: 'HIGH', liquidPercent: 70, reservePercent: 30, hold: 'T+7 days' },
];

// Selected-state classes for the tier-picker buttons in the modal, keyed by
// tier so each option highlights in the SAME accent StatusBadge already
// renders it with everywhere else on this page (tokens.js's statusColor:
// LOW -> liquid, MEDIUM -> reserve, HIGH -> alert) — not one generic
// "selected" color for all three, which would throw away a color signal
// the rest of the app already attaches to these exact values.
const TIER_SELECTED_CLASSES = {
  LOW: 'border-accent-liquid bg-accent-liquid/10',
  MEDIUM: 'border-accent-reserve bg-accent-reserve/10',
  HIGH: 'border-accent-alert bg-accent-alert/10',
};
const UNSELECTED_OPTION_CLASSES =
  'border-border-token-light hover:bg-surface-light-elevated dark:border-border-token-dark dark:hover:bg-surface-dark-elevated';
const CLEAR_SELECTED_CLASSES =
  'border-ink-secondary-light bg-black/5 dark:border-ink-secondary-dark dark:bg-white/5';

export default function TieringAllocationControl() {
  const [accountStatus, setAccountStatus] = useState('');
  const [industryVector, setIndustryVector] = useState('');
  const [offset, setOffset] = useState(0);

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    if (accountStatus) params.set('accountStatus', accountStatus);
    if (industryVector) params.set('industryVector', industryVector);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return `/admin/merchants?${params.toString()}`;
  }, [accountStatus, industryVector, offset]);

  const { items, hasMore, loading, error, reload } = useApiList(queryPath, adminApiFetch);

  // The merchant row currently being edited, or null when the modal is
  // closed. Deliberately just the row itself — unlike MerchantDirectoryConsole's
  // `{ merchant, nextStatus }` target shape, there's no single precomputed
  // "next value" here: pendingOverride below tracks the admin's in-progress
  // pick across four options (three tiers + clear), not a binary toggle.
  const [target, setTarget] = useState(null);
  const [pendingOverride, setPendingOverride] = useState(null); // 'LOW' | 'MEDIUM' | 'HIGH' | null
  const { submitting, error: actionError, setError: setActionError, run } = useAsyncAction();

  function openOverrideModal(merchant) {
    setTarget(merchant);
    setPendingOverride(merchant.tierOverride ?? null);
    setActionError(null);
  }

  async function handleConfirmOverride() {
    const result = await run(() =>
      adminApiFetch(`/admin/merchants/${target.merchantId}/tier-override`, {
        method: 'PATCH',
        body: { tierOverride: pendingOverride },
      })
    );
    if (result) {
      setTarget(null);
      reload();
    }
  }

  function handleFilterChange(setter) {
    return (value) => {
      setter(value);
      setOffset(0);
    };
  }

  // pendingOverride starts out equal to the merchant's current tierOverride
  // (see openOverrideModal) — unlike MerchantDirectoryConsole's status
  // toggle, which is always a change by construction, four options are on
  // offer here and the admin may re-select the current one. Confirm stays
  // disabled, and the "this will change..." summary stays hidden, until an
  // actual difference is picked.
  const isDirty = Boolean(target) && pendingOverride !== (target.tierOverride ?? null);

  const columns = [
    { key: 'businessName', label: 'Business', sortable: true },
    { key: 'industryVector', label: 'Industry' },
    {
      key: 'currentRiskTier',
      label: 'Computed Tier',
      render: (row) => <StatusBadge value={row.currentRiskTier} />,
    },
    {
      key: 'tierOverride',
      label: 'Current Override',
      // StatusBadge falls back to its neutral variant for any value absent
      // from tokens.js's statusColor map (see its own doc comment) — 'None'
      // isn't a mapped status, so this renders a plain neutral pill reading
      // "None" for free rather than needing a second bespoke pill component.
      render: (row) => <StatusBadge value={row.tierOverride ?? 'None'} />,
    },
    {
      key: 'availableLiquid',
      label: 'Available Liquid',
      align: 'right',
      render: (row) =>
        row.balance ? (
          <CurrencyDisplay value={row.balance.availableLiquid} currency={row.balance.currency} animate={false} />
        ) : (
          '—'
        ),
    },
    {
      key: 'action',
      label: '',
      align: 'right',
      render: (row) => (
        <button
          type="button"
          onClick={() => openOverrideModal(row)}
          className="rounded text-xs font-medium text-accent-liquid hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50"
        >
          Manage Override
        </button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">Tiering Allocation Control</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Manually pin a merchant to a fixed risk tier. An active override forces every one of
          their future transactions into that tier's liquid/reserve split and hold duration —
          regardless of what their own computed risk score would otherwise assign — until an
          admin clears it back to computed-score-based tiering.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">What each override tier enforces</h2>
        <div className="overflow-hidden rounded-2xl border border-black/10 dark:border-white/10">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead className="bg-surface-light-elevated dark:bg-surface-dark-elevated">
                <tr>
                  <th
                    scope="col"
                    className="px-4 py-3 text-xs font-semibold uppercase tracking-wide text-ink-secondary-light dark:text-ink-secondary-dark"
                  >
                    Tier
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-ink-secondary-light dark:text-ink-secondary-dark"
                  >
                    Liquid %
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-ink-secondary-light dark:text-ink-secondary-dark"
                  >
                    Reserve %
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-ink-secondary-light dark:text-ink-secondary-dark"
                  >
                    Hold Duration
                  </th>
                </tr>
              </thead>
              <tbody>
                {TIER_TABLE.map((row) => (
                  <tr key={row.tier} className="border-t border-black/5 dark:border-white/5">
                    <td className="px-4 py-3">
                      <StatusBadge value={row.tier} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.liquidPercent}%</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.reservePercent}%</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.hold}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Status</span>
          <select
            value={accountStatus}
            onChange={(e) => handleFilterChange(setAccountStatus)(e.target.value)}
            className="rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
          >
            <option value="">All</option>
            {ACCOUNT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Industry</span>
          <select
            value={industryVector}
            onChange={(e) => handleFilterChange(setIndustryVector)(e.target.value)}
            className="rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
          >
            <option value="">All</option>
            {INDUSTRY_VECTORS.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <p role="alert" className="text-sm text-accent-alert">
          {error}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={items}
        loading={loading}
        emptyMessage="No merchants match these filters."
        limit={PAGE_SIZE}
        offset={offset}
        hasMore={hasMore}
        onPageChange={setOffset}
        getRowKey={(row) => row.merchantId}
      />

      <Modal
        open={Boolean(target)}
        onClose={() => !submitting && setTarget(null)}
        title={target ? `Tier Override — ${target.businessName}` : ''}
      >
        {target && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 text-sm">
              <DetailRow label="Computed tier" value={<StatusBadge value={target.currentRiskTier} />} />
              <DetailRow label="Current admin override" value={<StatusBadge value={target.tierOverride ?? 'None'} />} />
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Set a new override</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TIER_TABLE.map((row) => {
                  const selected = pendingOverride === row.tier;
                  return (
                    <button
                      key={row.tier}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setPendingOverride(row.tier)}
                      className={`flex flex-col items-start gap-1.5 rounded-2xl border px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50 ${
                        selected ? TIER_SELECTED_CLASSES[row.tier] : UNSELECTED_OPTION_CLASSES
                      }`}
                    >
                      <StatusBadge value={row.tier} />
                      <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                        {row.liquidPercent}% liquid / {row.reservePercent}% reserve · {row.hold}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={pendingOverride === null}
                  onClick={() => setPendingOverride(null)}
                  className={`flex flex-col items-start gap-1.5 rounded-2xl border px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50 ${
                    pendingOverride === null ? CLEAR_SELECTED_CLASSES : UNSELECTED_OPTION_CLASSES
                  }`}
                >
                  <span className="text-sm font-semibold">Clear override</span>
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Use computed tier ({target.currentRiskTier})
                  </span>
                </button>
              </div>
            </div>

            {isDirty && (
              <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
                This changes <strong>{target.businessName}</strong>'s admin override from{' '}
                <StatusBadge value={target.tierOverride ?? 'None'} /> to{' '}
                <StatusBadge value={pendingOverride ?? 'None'} />.{' '}
                {pendingOverride
                  ? `Every future transaction will be forced into the ${pendingOverride} tier's split regardless of computed score.`
                  : `Future transactions will revert to this merchant's own computed-score-based tier.`}
              </p>
            )}

            {actionError && (
              <p role="alert" className="text-sm text-accent-alert">
                {actionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setTarget(null)} disabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmOverride}
                disabled={submitting || !isDirty}
                loading={submitting}
              >
                Confirm
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
