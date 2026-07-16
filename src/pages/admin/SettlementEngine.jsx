import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch } from '../../services/apiClient.js';
import DataTable from '../../components/common/DataTable.jsx';
import CurrencyDisplay from '../../components/common/CurrencyDisplay.jsx';
import Modal from '../../components/common/Modal.jsx';
import Button from '../../components/common/Button.jsx';
import GlassCard from '../../components/common/GlassCard.jsx';
import Skeleton from '../../components/common/Skeleton.jsx';

// GET /api/admin/settlements/preview lists every merchant currently eligible
// for a voluntary payout (availableLiquid > 0), joined with businessName —
// see settlementBatchService.js's previewSettlementBatch doc comment. This
// page fetches it before ever letting an admin execute anything, so the
// confirmation modal can state exactly who gets paid and how much.
//
// Merchants can carry different currencies, so summing raw availableLiquid
// across the batch (both the backend's own totalPayable and this page's
// "selected merchants" subtotal) has no single correct currency — this
// mirrors the same illustrative-single-currency simplification
// GlobalSystemsMaster's cross-tenant analytics totals already use, not a
// new one invented here.
function sumAvailableLiquid(merchants) {
  const total = merchants.reduce((sum, m) => sum + (typeof m.availableLiquid === 'number' ? m.availableLiquid : 0), 0);
  return Number(total.toFixed(2));
}

// Renders a stat card's value across the three states every fetch on this
// page can be in: still loading (skeleton), never successfully loaded
// (dash — distinct from a genuine zero), or loaded (real content, even if
// a LATER refresh attempt failed — see the preview effect below, which
// deliberately keeps stale-but-valid data on screen rather than blanking it).
function StatValue({ loading, hasData, children }) {
  if (loading) return <Skeleton width="6rem" height="1.75rem" />;
  if (!hasData) return <span className="text-ink-muted-light dark:text-ink-muted-dark">—</span>;
  return children;
}

// Header checkbox for the preview table's select-all column. A plain
// <input checked> can't express the "some but not all rows selected" state
// — that requires setting the `indeterminate` DOM property imperatively,
// which React has no prop for.
function SelectAllCheckbox({ checked, indeterminate, onChange, disabled }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      aria-label="Select all eligible merchants"
      className="h-4 w-4 rounded border-border-token-light accent-accent-liquid dark:border-border-token-dark"
    />
  );
}

// Small inline result badges. Deliberately NOT StatusBadge/statusColor —
// "Paid"/"Skipped" are this page's own local outcome labels, not one of
// the app's tracked domain enums (transaction status, ticket status,
// account status, risk tier), so they don't belong in that shared map.
// The color language (liquid = good, alert = needs attention) matches
// StatusBadge's own accessible-contrast classes exactly.
function ResultBadge({ skipped }) {
  if (skipped) {
    return (
      <span className="inline-flex items-center rounded-full bg-accent-alert/15 px-2.5 py-0.5 text-xs font-medium text-accent-onlight-alert ring-1 ring-inset ring-accent-alert/30 dark:text-accent-alert">
        Skipped
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-accent-liquid/15 px-2.5 py-0.5 text-xs font-medium text-accent-onlight-liquid ring-1 ring-inset ring-accent-liquid/30 dark:text-accent-liquid">
      Paid
    </span>
  );
}

export default function SettlementEngine() {
  const [preview, setPreview] = useState(null); // { merchants, totalPayable } | null
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  // { mode: 'all' | 'selected', merchantIds: string[] | null, merchants, totalPayable }
  const [pendingBatch, setPendingBatch] = useState(null);
  // { executedAt, merchants, results } — kept independent of `preview` so it
  // still shows the right business names/currencies after the post-batch
  // refresh below replaces `preview` with the new (post-payout) state.
  const [batchResults, setBatchResults] = useState(null);

  const { submitting, error: executeError, setError: setExecuteError, run } = useAsyncAction();

  const refresh = useCallback(() => setReloadToken((t) => t + 1), []);

  // Fires on mount and whenever `refresh()` bumps reloadToken — the
  // cancellation-safe fetch pattern used by useApiList/GlobalSystemsMaster,
  // inlined here because the preview response ({ merchants, totalPayable })
  // isn't the { items, limit, offset, hasMore } list shape useApiList expects.
  useEffect(() => {
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);

    adminApiFetch('/admin/settlements/preview')
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        // Drop any selection that's no longer eligible (a prior batch paid
        // them out, or their balance simply changed underneath this page).
        setSelectedIds((prev) => {
          const stillEligible = new Set((result.merchants || []).map((m) => m.merchantId));
          const next = new Set();
          prev.forEach((id) => {
            if (stillEligible.has(id)) next.add(id);
          });
          return next;
        });
      })
      .catch((err) => {
        // Deliberately does NOT clear `preview` on failure — a transient
        // refresh error keeps the last known-good table on screen (with the
        // error banner explaining it's stale) rather than blanking a
        // working page over one failed request.
        if (!cancelled) setPreviewError(err.message || 'Failed to load the settlement preview.');
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const merchants = preview?.merchants ?? [];
  const eligibleCount = merchants.length;
  const allSelected = eligibleCount > 0 && selectedIds.size === eligibleCount;
  const someSelected = selectedIds.size > 0 && !allSelected;

  function toggleSelectOne(merchantId) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(merchantId)) next.delete(merchantId);
      else next.add(merchantId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => (prev.size === eligibleCount ? new Set() : new Set(merchants.map((m) => m.merchantId))));
  }

  // Opens the confirmation modal. `mode: 'all'` is the primary, spec'd
  // voluntary-payout-batch flow (no body overrides at all — pays every
  // eligible merchant their full balance). `mode: 'selected'` is the
  // stretch-goal path: still full-balance payouts (no custom per-merchant
  // amount entry — that's a materially bigger feature this page doesn't
  // build), just scoped to an admin-chosen subset via merchantIds.
  function openConfirm(mode) {
    setExecuteError(null);
    if (mode === 'all') {
      setPendingBatch({ mode: 'all', merchantIds: null, merchants, totalPayable: preview?.totalPayable ?? 0 });
      return;
    }
    const chosen = merchants.filter((m) => selectedIds.has(m.merchantId));
    if (chosen.length === 0) return;
    setPendingBatch({
      mode: 'selected',
      merchantIds: chosen.map((m) => m.merchantId),
      merchants: chosen,
      totalPayable: sumAvailableLiquid(chosen),
    });
  }

  async function handleConfirmBatch() {
    const affectedMerchants = pendingBatch.merchants;
    // mode 'all' -> {} (no merchantIds, no amounts: every eligible merchant,
    // full balance). mode 'selected' -> only merchantIds, still no amounts
    // override, so each selected merchant still gets their FULL balance.
    const body = pendingBatch.mode === 'selected' ? { merchantIds: pendingBatch.merchantIds } : {};

    const result = await run(() => adminApiFetch('/admin/settlements/execute-batch', { method: 'POST', body }), {
      fallbackMessage: 'Failed to execute the payout batch. Please try again.',
    });

    if (result) {
      setBatchResults({ executedAt: new Date(), merchants: affectedMerchants, results: result.results });
      setPendingBatch(null);
      setSelectedIds(new Set());
      refresh(); // previously-payable merchants should now show $0 / drop out of the list
    }
  }

  const resultsSummary = useMemo(() => {
    if (!batchResults) return null;
    const paid = batchResults.results.filter((r) => !r.skipped);
    const skipped = batchResults.results.filter((r) => r.skipped);
    const totalPaidOut = Number(paid.reduce((sum, r) => sum + (r.payout?.amount ?? 0), 0).toFixed(2));
    return { paidCount: paid.length, skippedCount: skipped.length, totalPaidOut };
  }, [batchResults]);

  function findMerchant(list, merchantId) {
    return list.find((m) => m.merchantId === merchantId);
  }

  const previewColumns = [
    {
      key: 'select',
      label: (
        <SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={toggleSelectAll} disabled={eligibleCount === 0} />
      ),
      render: (row) => (
        <input
          type="checkbox"
          checked={selectedIds.has(row.merchantId)}
          onChange={() => toggleSelectOne(row.merchantId)}
          aria-label={`Select ${row.businessName || row.merchantId}`}
          className="h-4 w-4 rounded border-border-token-light accent-accent-liquid dark:border-border-token-dark"
        />
      ),
    },
    {
      key: 'businessName',
      label: 'Business',
      sortable: true,
      // businessName can be null (settlementBatchService.previewSettlementBatch
      // returns null when the /merchants doc lookup misses) — fall back to
      // the id rather than showing a blank cell.
      render: (row) => row.businessName || row.merchantId,
    },
    {
      key: 'availableLiquid',
      label: 'Available Liquid',
      align: 'right',
      sortable: true,
      render: (row) => <CurrencyDisplay value={row.availableLiquid} currency={row.currency} animate={false} />,
    },
    { key: 'currency', label: 'Currency', sortable: true },
  ];

  const resultColumns = [
    {
      key: 'businessName',
      label: 'Merchant',
      render: (row) => findMerchant(batchResults.merchants, row.merchantId)?.businessName || row.merchantId,
    },
    {
      key: 'skipped',
      label: 'Result',
      render: (row) => <ResultBadge skipped={row.skipped} />,
    },
    {
      key: 'detail',
      label: 'Amount / Reason',
      align: 'right',
      render: (row) => {
        if (row.skipped) {
          return <span className="text-xs text-ink-secondary-light dark:text-ink-secondary-dark">{row.reason}</span>;
        }
        const merchant = findMerchant(batchResults.merchants, row.merchantId);
        return <CurrencyDisplay value={row.payout?.amount} currency={merchant?.currency} animate={false} />;
      },
    },
  ];

  const confirmCount = pendingBatch?.merchants.length ?? 0;
  const previewListLimit = 8;

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Settlement Engine</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Run voluntary payout batches against merchants' available liquid balances.
          </p>
        </div>
        <Button variant="secondary" onClick={refresh} disabled={previewLoading} loading={previewLoading}>
          Refresh
        </Button>
      </div>

      {previewError && (
        <p role="alert" className="text-sm text-accent-alert">
          {previewError}
          {preview && ' Showing the last successfully loaded data.'}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <GlassCard tint="liquid">
          <p className="text-xs uppercase tracking-wide text-ink-muted-light dark:text-ink-muted-dark">Total Payable</p>
          <div className="mt-2 text-xl font-semibold">
            <StatValue loading={previewLoading} hasData={Boolean(preview)}>
              <CurrencyDisplay value={preview?.totalPayable ?? 0} />
            </StatValue>
          </div>
        </GlassCard>
        <GlassCard>
          <p className="text-xs uppercase tracking-wide text-ink-muted-light dark:text-ink-muted-dark">Eligible Merchants</p>
          <div className="mt-2 text-xl font-semibold">
            <StatValue loading={previewLoading} hasData={Boolean(preview)}>
              {eligibleCount}
            </StatValue>
          </div>
        </GlassCard>
        <GlassCard>
          <p className="text-xs uppercase tracking-wide text-ink-muted-light dark:text-ink-muted-dark">Selected for Payout</p>
          <div className="mt-2 text-xl font-semibold">
            <StatValue loading={previewLoading} hasData={Boolean(preview)}>
              {selectedIds.size} / {eligibleCount}
            </StatValue>
          </div>
        </GlassCard>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={() => openConfirm('all')} disabled={previewLoading || submitting || eligibleCount === 0}>
          Run Payout Batch{eligibleCount > 0 ? ` (${eligibleCount})` : ''}
        </Button>
        <Button
          variant="secondary"
          onClick={() => openConfirm('selected')}
          disabled={previewLoading || submitting || selectedIds.size === 0}
        >
          Pay Selected ({selectedIds.size})
        </Button>
      </div>

      <DataTable
        columns={previewColumns}
        rows={merchants}
        loading={previewLoading}
        emptyMessage={previewError && !preview ? 'Unable to load merchants.' : 'No merchants currently have a payable balance.'}
        getRowKey={(row) => row.merchantId}
      />

      {batchResults && resultsSummary && (
        <GlassCard tint={resultsSummary.skippedCount > 0 ? 'alert' : 'liquid'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Batch results</h2>
              <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
                {resultsSummary.paidCount} paid, {resultsSummary.skippedCount} skipped —{' '}
                <CurrencyDisplay value={resultsSummary.totalPaidOut} animate={false} /> disbursed. Ran{' '}
                {batchResults.executedAt.toLocaleString()}.
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setBatchResults(null)}>
              Dismiss
            </Button>
          </div>
          <div className="mt-4">
            <DataTable columns={resultColumns} rows={batchResults.results} emptyMessage="No results." getRowKey={(row) => row.merchantId} />
          </div>
        </GlassCard>
      )}

      <Modal
        open={Boolean(pendingBatch)}
        onClose={() => !submitting && setPendingBatch(null)}
        title={pendingBatch?.mode === 'selected' ? 'Confirm selected payout' : 'Confirm payout batch'}
      >
        {pendingBatch && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
              This will pay out the full available liquid balance to{' '}
              <strong>
                {confirmCount} {pendingBatch.mode === 'selected' ? 'selected ' : ''}merchant{confirmCount === 1 ? '' : 's'}
              </strong>
              , totaling <CurrencyDisplay value={pendingBatch.totalPayable} animate={false} />. This cannot be undone.
            </p>

            {confirmCount > 0 && (
              <ul className="max-h-40 overflow-y-auto rounded-lg border border-border-token-light text-sm dark:border-border-token-dark">
                {pendingBatch.merchants.slice(0, previewListLimit).map((m) => (
                  <li
                    key={m.merchantId}
                    className="flex items-center justify-between border-b border-border-token-light px-3 py-2 last:border-b-0 dark:border-border-token-dark"
                  >
                    <span>{m.businessName || m.merchantId}</span>
                    <CurrencyDisplay value={m.availableLiquid} currency={m.currency} animate={false} />
                  </li>
                ))}
                {confirmCount > previewListLimit && (
                  <li className="px-3 py-2 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    …and {confirmCount - previewListLimit} more.
                  </li>
                )}
              </ul>
            )}

            {executeError && (
              <p role="alert" className="text-sm text-accent-alert">
                {executeError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPendingBatch(null)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={handleConfirmBatch} disabled={submitting} loading={submitting}>
                Confirm payout
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
