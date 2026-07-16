import { useState } from 'react';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch, ApiError } from '../../services/apiClient.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import CurrencyDisplay, { formatCurrency } from '../../components/common/CurrencyDisplay.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';

// Thin client for POST /api/admin/chargebacks — backend/src/routes/adminRoutes.js's
// handler, which wraps processChargeback in backend/src/services/chargebackService.js.
// Both already implemented/tested; neither is touched here. Response shape below was
// confirmed by reading those two files directly, not guessed:
//   { chargebackTransactionId, originalTransactionId, reserveDraw, remainderDraw,
//     newAvailableLiquid, newLockedEscrow, wasIdempotentReplay, summary }
// Errors: 404 (transactionId not found), 409 (transaction isn't CAPTURED — already
// DISPUTED/REFUNDED), 400 with either a field-level {message, errors:[{field,message}]}
// shape (validation) or a plain {message} (disputeAmount exceeds the original
// amountGross).
//
// The response has no currency field, and looking up the merchant/transaction's
// currency isn't part of this contract — amounts render via CurrencyDisplay's plain
// USD default, the same simplification GlobalSystemsMaster.jsx makes for its own
// cross-tenant totals rather than inventing a currency source this page doesn't have.

function formatTimestamp(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function ChargebackDisputeSimulator() {
  const [transactionId, setTransactionId] = useState('');
  const [disputeAmount, setDisputeAmount] = useState('');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  // Client-side-only history of this session's simulations, most recent first —
  // never persisted or refetched. Holds BOTH successes and failures so an admin
  // running several transactions in a row can see exactly what was tried and what
  // came back for each one, mirroring TransactionSandbox.jsx's `log` pattern.
  const [simulations, setSimulations] = useState([]);

  const { submitting, error, setError, run } = useAsyncAction();

  const trimmedTransactionId = transactionId.trim();
  const parsedAmount = disputeAmount.trim() === '' ? undefined : Number(disputeAmount);
  const amountLooksInvalid = parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount <= 0);
  const canSubmit = Boolean(trimmedTransactionId) && !amountLooksInvalid;

  async function handleSimulate() {
    // Defensive re-check mirroring the server's own validateChargebackBody — the
    // button is already disabled for these cases, but this avoids a pointless
    // round trip if it's ever reached anyway (same "UX nicety only, real
    // enforcement stays server-side" pattern as RefundLifecycleHub.jsx's
    // client-side eligibility check).
    if (!trimmedTransactionId || amountLooksInvalid) {
      const clientErrors = {};
      if (!trimmedTransactionId) clientErrors.transactionId = 'Required.';
      if (amountLooksInvalid) clientErrors.disputeAmount = 'Must be a positive number if provided.';
      setFieldErrors(clientErrors);
      setError('Fix the highlighted field(s) and try again.');
      return;
    }

    setFieldErrors({});
    const idempotencyKey = crypto.randomUUID();
    const trimmedReason = reason.trim();
    const payload = {
      transactionId: trimmedTransactionId,
      idempotencyKey,
      ...(parsedAmount !== undefined ? { disputeAmount: parsedAmount } : {}),
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    };

    // Captured locally rather than read back off the hook's `error` state, so the
    // history entry below reflects exactly what THIS submission returned instead
    // of racing the hook's own async state update.
    let capturedMessage = null;
    let capturedFieldErrors = null;

    const result = await run(async () => {
      try {
        return await adminApiFetch('/admin/chargebacks', { method: 'POST', body: payload });
      } catch (err) {
        capturedMessage = err instanceof ApiError ? err.message : err.message || 'Chargeback simulation failed.';
        if (err instanceof ApiError && Array.isArray(err.body?.errors)) {
          capturedFieldErrors = {};
          err.body.errors.forEach((fieldError) => {
            capturedFieldErrors[fieldError.field] = fieldError.message;
          });
          setFieldErrors(capturedFieldErrors);
        }
        throw err;
      }
    });

    const at = new Date();
    if (result) {
      setSimulations((prev) => [
        { id: idempotencyKey, at, request: payload, response: result, error: null, fieldErrors: null },
        ...prev,
      ]);
      // Reset for the next transaction — resubmitting the same ID would just 409
      // (it's now DISPUTED), so unlike TransactionSandbox's repeatable capture
      // form there's nothing useful left here to edit-and-resend.
      setTransactionId('');
      setDisputeAmount('');
      setReason('');
    } else {
      setSimulations((prev) => [
        {
          id: idempotencyKey,
          at,
          request: payload,
          response: null,
          error: capturedMessage,
          fieldErrors: capturedFieldErrors,
        },
        ...prev,
      ]);
    }
  }

  return (
    <div className="grid gap-6 p-6 lg:grid-cols-[1fr_1.3fr]">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-lg font-semibold">Chargeback Dispute Simulator</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Log an incoming dispute against a captured transaction. The clawback always draws from the merchant's
            matured reserve first, and only pulls the remainder from available liquid — allowing that balance to go
            negative — if reserve alone can't cover it.
          </p>
        </div>

        <GlassCard className="flex flex-col gap-4">
          <Input
            label="Transaction ID"
            type="text"
            placeholder="e.g. 3f9c1a2b-7e21-4a6d-9c3f-1a2b3c4d5e6f"
            value={transactionId}
            onChange={(e) => setTransactionId(e.target.value)}
            error={fieldErrors.transactionId}
            className="font-mono text-xs"
          />

          <div className="flex flex-col gap-1.5">
            <Input
              label="Dispute amount (optional)"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="Leave blank for the full original amount"
              value={disputeAmount}
              onChange={(e) => setDisputeAmount(e.target.value)}
              error={fieldErrors.disputeAmount}
            />
            <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Defaults to the transaction's full original amount if left blank. Cannot exceed it.
            </span>
          </div>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Reason (optional)</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. Cardholder disputes an unrecognized charge — recorded in the audit log"
              className="w-full rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none transition focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
            />
            {fieldErrors.reason && <span className="text-xs text-accent-alert">{fieldErrors.reason}</span>}
          </label>

          {error && (
            <p role="alert" className="text-sm text-accent-alert">
              {error}
            </p>
          )}

          <Button onClick={handleSimulate} disabled={submitting || !canSubmit} loading={submitting}>
            Simulate Chargeback
          </Button>
        </GlassCard>
      </div>

      <div className="flex max-h-[calc(100vh-8rem)] flex-col gap-3 overflow-y-auto">
        <h2 className="text-base font-semibold">Simulation results</h2>

        {simulations.length === 0 && (
          <GlassCard>
            <p className="py-8 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
              Simulate a chargeback to see the clawback breakdown here.
            </p>
          </GlassCard>
        )}

        {simulations.map((entry) => (
          <GlassCard key={entry.id} tint={entry.error ? 'alert' : 'liquid'} className="!p-4 text-sm">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ink-muted-light dark:text-ink-muted-dark">
                {entry.request.transactionId}
              </span>
              <div className="flex items-center gap-2">
                {entry.response?.wasIdempotentReplay && (
                  <span className="rounded-full bg-accent-reserve/15 px-2 py-0.5 text-xs text-accent-reserve">
                    Idempotent replay
                  </span>
                )}
                {entry.response && <StatusBadge value="DISPUTED" />}
              </div>
            </div>
            <p className="mb-3 text-xs text-ink-muted-light dark:text-ink-muted-dark">{formatTimestamp(entry.at)}</p>

            {entry.error && (
              <>
                <p role="alert" className="text-accent-alert">
                  {entry.error}
                </p>
                {entry.fieldErrors && (
                  <ul className="mt-1 list-inside list-disc text-xs text-accent-alert">
                    {Object.entries(entry.fieldErrors).map(([field, message]) => (
                      <li key={field}>
                        <span className="font-mono">{field}</span>: {message}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {entry.response && (
              <>
                <p className="mb-3 font-medium">{entry.response.summary}</p>

                <div className="mb-3 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-accent-reserve/30 bg-accent-reserve/5 p-3">
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Drawn from reserve</p>
                    <CurrencyDisplay value={entry.response.reserveDraw} animate={false} />
                  </div>
                  <div className="rounded-2xl border border-accent-liquid/30 bg-accent-liquid/5 p-3">
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      Drawn from available liquid
                    </p>
                    <CurrencyDisplay value={entry.response.remainderDraw} animate={false} />
                  </div>
                </div>

                {entry.response.remainderDraw > 0 && (
                  <div className="mb-3 rounded-2xl border border-accent-alert/30 bg-accent-alert/10 p-3 text-xs text-accent-onlight-alert dark:text-accent-alert">
                    <strong>Reserve alone didn't cover this dispute.</strong>{' '}
                    {formatCurrency(entry.response.remainderDraw, 'USD')} was pulled from available liquid — which
                    can legitimately go negative as a result. This is intentional platform-solvency behavior, not an
                    error.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">New available liquid</p>
                    <CurrencyDisplay value={entry.response.newAvailableLiquid} animate={false} />
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">New locked reserve</p>
                    <CurrencyDisplay value={entry.response.newLockedEscrow} animate={false} />
                  </div>
                </div>

                <p className="mt-3 font-mono text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  chargeback record: {entry.response.chargebackTransactionId}
                </p>
              </>
            )}
          </GlassCard>
        ))}
      </div>
    </div>
  );
}
