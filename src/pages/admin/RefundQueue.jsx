import { useCallback, useMemo, useState } from 'react';
import { useApiList } from '../../hooks/useApiList.js';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import DataTable from '../../components/common/DataTable.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import CurrencyDisplay from '../../components/common/CurrencyDisplay.jsx';
import Modal from '../../components/common/Modal.jsx';
import Button from '../../components/common/Button.jsx';
import Input from '../../components/common/Input.jsx';
import GlassCard from '../../components/common/GlassCard.jsx';

const PAGE_SIZE = 20;

// Same slice+ellipsis mechanic as SettlementLedger's ReceiptHashCell, but
// guarded so a short id (e.g. test fixtures like "tx1") isn't given a
// misleading trailing "…" implying truncation that never happened.
function truncateId(value, length = 10) {
  if (!value) return '—';
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export default function RefundQueue() {
  const [offset, setOffset] = useState(0);

  // GET /api/admin/refunds/queue returns { items, limit, offset, hasMore,
  // isPlaceholder, placeholderNote } (refundQueueService.js's
  // listRefundQueue) — but useApiList only ever surfaces
  // items/limit/offset/hasMore into its own state, so the placeholder flag
  // is captured here via a thin wrapper around adminApiFetch rather than
  // by modifying that shared hook. useCallback with an empty dep array
  // keeps the reference stable across renders, matching useApiList's
  // documented "fetchFn must be a stable reference" contract.
  const [queueMeta, setQueueMeta] = useState({ isPlaceholder: false, placeholderNote: '' });
  const fetchQueue = useCallback(async (path) => {
    const result = await adminApiFetch(path);
    setQueueMeta({
      isPlaceholder: Boolean(result?.isPlaceholder),
      placeholderNote: typeof result?.placeholderNote === 'string' ? result.placeholderNote : '',
    });
    return result;
  }, []);

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return `/admin/refunds/queue?${params.toString()}`;
  }, [offset]);

  const { items, hasMore, loading, error, reload } = useApiList(queryPath, fetchQueue);

  // Page-level success notice, shown after the modal that triggered it
  // closes — same "close dialog, surface a status line, reload" shape as
  // RefundLifecycleHub's handleConfirmRefund.
  const [actionNotice, setActionNotice] = useState(null);

  // ---- Approve modal ----
  const [approveTarget, setApproveTarget] = useState(null); // the queued transaction row
  const [refundAmount, setRefundAmount] = useState('');
  const [approveReason, setApproveReason] = useState('');
  const [approveIdempotencyKey, setApproveIdempotencyKey] = useState(null);
  const { submitting: approving, error: approveError, setError: setApproveError, run: runApprove } = useAsyncAction();

  function openApprove(row) {
    setApproveTarget(row);
    setRefundAmount(typeof row.amountGross === 'number' ? String(row.amountGross) : '');
    setApproveReason('');
    setApproveError(null);
    setActionNotice(null);
    // Generated once per approval attempt (i.e. per modal open) and reused
    // on retry within that same attempt — a dropped response followed by
    // re-clicking Confirm replays the SAME key, so processRefund's
    // idempotency check can return the original result instead of ever
    // double-refunding. Matches RefundLifecycleHub's identical pattern.
    setApproveIdempotencyKey(crypto.randomUUID());
  }

  const parsedRefundAmount = Number(refundAmount);
  const isRefundAmountValid = Number.isFinite(parsedRefundAmount) && parsedRefundAmount > 0;

  async function handleConfirmApprove() {
    if (!approveTarget) return;
    if (!isRefundAmountValid) {
      setApproveError('Enter a refund amount greater than zero.');
      return;
    }
    // Two-decimal float discipline at the point of calculation (CLAUDE.md
    // invariant #3) — normalized here, before the value ever reaches the
    // network request, rather than letting a raw input value through.
    const normalizedAmount = Number(parsedRefundAmount.toFixed(2));

    const result = await runApprove(() =>
      adminApiFetch(`/admin/refunds/${approveTarget.transactionId}/approve`, {
        method: 'POST',
        body: {
          refundAmount: normalizedAmount,
          reason: approveReason.trim() ? approveReason.trim() : undefined,
          idempotencyKey: approveIdempotencyKey,
        },
      })
    );
    if (result) {
      setApproveTarget(null);
      setActionNotice(
        result.wasIdempotentReplay
          ? `This refund for ${result.originalTransactionId} was already processed — showing the original result, no duplicate refund issued.`
          : `Refund of ${normalizedAmount.toFixed(2)} approved for ${result.originalTransactionId}. New available liquid: ${result.newAvailableLiquid}.`
      );
      reload();
    }
  }

  // ---- Deny modal ----
  const [denyTarget, setDenyTarget] = useState(null);
  const [denyReason, setDenyReason] = useState('');
  const { submitting: denying, error: denyError, setError: setDenyError, run: runDeny } = useAsyncAction();

  function openDeny(row) {
    setDenyTarget(row);
    setDenyReason('');
    setDenyError(null);
    setActionNotice(null);
  }

  async function handleConfirmDeny() {
    if (!denyTarget) return;
    if (!denyReason.trim()) {
      setDenyError('A reason is required.');
      return;
    }
    const result = await runDeny(() =>
      adminApiFetch(`/admin/refunds/${denyTarget.transactionId}/deny`, {
        method: 'POST',
        body: { reason: denyReason.trim() },
      })
    );
    if (result) {
      const deniedId = denyTarget.transactionId;
      setDenyTarget(null);
      setActionNotice(`Refund request for ${deniedId} denied. The merchant has been notified.`);
      reload();
    }
  }

  const columns = [
    {
      key: 'transactionId',
      label: 'Transaction ID',
      render: (row) => (
        <span className="font-mono text-xs" title={row.transactionId}>
          {truncateId(row.transactionId)}
        </span>
      ),
    },
    {
      key: 'merchantId',
      label: 'Merchant ID',
      render: (row) => (
        <span className="font-mono text-xs" title={row.merchantId}>
          {truncateId(row.merchantId)}
        </span>
      ),
    },
    {
      key: 'amountGross',
      label: 'Gross Amount',
      align: 'right',
      sortable: true,
      render: (row) => <CurrencyDisplay value={row.amountGross} animate={false} />,
    },
    {
      key: 'riskScoreCalculated',
      label: 'Risk Score',
      align: 'right',
      sortable: true,
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => <StatusBadge value={row.status} />,
    },
    {
      key: 'timestamp',
      label: 'Date',
      sortable: true,
      render: (row) => {
        const d = toDate(row.timestamp);
        return d ? d.toLocaleString() : '—';
      },
    },
    {
      key: 'actions',
      label: '',
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => openApprove(row)}
            className="rounded text-xs font-medium text-accent-liquid hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50"
          >
            Approve Refund
          </button>
          <button
            type="button"
            onClick={() => openDeny(row)}
            className="rounded text-xs font-medium text-accent-alert hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-alert/50"
          >
            Deny
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">Refund Queue</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Review captured transactions and approve or deny merchant refund requests.
        </p>
      </div>

      {queueMeta.isPlaceholder && (
        <GlassCard tint="reserve" className="flex items-start gap-3">
          <span className="mt-0.5 text-lg" aria-hidden="true">
            ℹ️
          </span>
          <div>
            <p className="text-sm font-semibold text-accent-onlight-reserve dark:text-accent-reserve">
              About this queue
            </p>
            <p className="mt-1 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
              This table currently shows every captured transaction rather than a dedicated refund-request queue —
              the transaction model has no separate "pending approval" status yet, so any captured transaction can
              be reviewed here. Approving or denying below is fully real: it moves live funds and notifies the
              merchant.
            </p>
            {queueMeta.placeholderNote && (
              <p className="mt-2 text-xs text-ink-muted-light dark:text-ink-muted-dark">{queueMeta.placeholderNote}</p>
            )}
          </div>
        </GlassCard>
      )}

      {actionNotice && (
        <p role="status" className="text-sm text-accent-liquid">
          {actionNotice}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-accent-alert">
          {error}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={items}
        loading={loading}
        emptyMessage="No refund requests pending."
        limit={PAGE_SIZE}
        offset={offset}
        hasMore={hasMore}
        onPageChange={setOffset}
        getRowKey={(row) => row.transactionId}
      />

      <Modal
        open={Boolean(approveTarget)}
        onClose={() => !approving && setApproveTarget(null)}
        title={approveTarget ? `Approve Refund — ${approveTarget.transactionId}` : ''}
      >
        {approveTarget && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
              This issues a real refund against merchant <span className="font-mono text-xs">{approveTarget.merchantId}</span>'s
              available liquid. Refunds must exactly match the original captured amount,{' '}
              <CurrencyDisplay value={approveTarget.amountGross} animate={false} /> — partial refunds are not
              supported in this phase.
            </p>
            <Input
              label="Refund amount"
              type="number"
              min="0"
              step="0.01"
              value={refundAmount}
              onChange={(e) => setRefundAmount(e.target.value)}
            />
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Reason (optional)</span>
              <textarea
                value={approveReason}
                onChange={(e) => setApproveReason(e.target.value)}
                rows={3}
                placeholder="Optional — recorded in the audit log"
                className="w-full rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none transition focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
              />
            </label>
            {approveError && (
              <p role="alert" className="text-sm text-accent-alert">
                {approveError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setApproveTarget(null)} disabled={approving}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmApprove}
                disabled={approving || !isRefundAmountValid}
                loading={approving}
              >
                Confirm Approval
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(denyTarget)}
        onClose={() => !denying && setDenyTarget(null)}
        title={denyTarget ? `Deny Refund — ${denyTarget.transactionId}` : ''}
      >
        {denyTarget && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
              This denies the refund request without changing the transaction's status or any balances. The
              merchant is notified with the reason below.
            </p>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">
                Reason <span className="text-accent-alert">*</span>
              </span>
              <textarea
                value={denyReason}
                onChange={(e) => setDenyReason(e.target.value)}
                rows={3}
                required
                placeholder="Required — sent to the merchant and recorded in the audit log"
                className="w-full rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none transition focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
              />
            </label>
            {denyError && (
              <p role="alert" className="text-sm text-accent-alert">
                {denyError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDenyTarget(null)} disabled={denying}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleConfirmDeny}
                disabled={denying || !denyReason.trim()}
                loading={denying}
              >
                Confirm Denial
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
