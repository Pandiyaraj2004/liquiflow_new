import { useState } from 'react';
import { apiFetch } from '../../services/apiClient.js';
import { useApiList } from '../../hooks/useApiList.js';
import { toDate } from '../../utils/firestoreTime.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';

// Mirrors VALID_WEBHOOK_EVENTS in backend/src/services/webhookService.js.
const WEBHOOK_EVENTS = ['transaction.captured', 'transaction.refunded', 'vault.capsule_matured', 'chargeback.received'];

export default function ApiKeysWebhooks() {
  const { items: subscriptions, loading, error: listError, reload } = useApiList('/webhooks');

  const [webhookUrl, setWebhookUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  // The plaintext signing secret is returned exactly once, at creation —
  // held in state only long enough for the merchant to copy it, and
  // dismissed explicitly so it never lingers on screen unnoticed.
  const [newSecret, setNewSecret] = useState(null);
  const [copied, setCopied] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  function toggleEvent(event) {
    setSelectedEvents((prev) => (prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event]));
  }

  async function handleRegister() {
    setError(null);
    if (!webhookUrl.trim()) {
      setError('Enter a webhook URL.');
      return;
    }
    if (selectedEvents.length === 0) {
      setError('Select at least one event to subscribe to.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await apiFetch('/webhooks', {
        method: 'POST',
        body: { url: webhookUrl.trim(), events: selectedEvents },
      });
      setNewSecret(response.secret);
      setCopied(false);
      setWebhookUrl('');
      setSelectedEvents([]);
      reload();
    } catch (err) {
      setError(err.message || 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopySecret() {
    try {
      await navigator.clipboard.writeText(newSecret);
      setCopied(true);
    } catch {
      // Clipboard API can be unavailable (insecure context) — the secret
      // is still visible for manual selection, so no error state needed.
    }
  }

  async function handleDelete(webhookId) {
    setError(null);
    setDeletingId(webhookId);
    try {
      await apiFetch(`/webhooks/${webhookId}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setError(err.message || 'Failed to delete subscription.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">API Keys &amp; Webhooks</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Manage API credentials and webhook subscriptions.
        </p>
      </div>

      <GlassCard>
        <h2 className="mb-1 text-base font-semibold">API Authentication</h2>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          LiquiFlow authenticates API requests with your Firebase ID token — send it as{' '}
          <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
            Authorization: Bearer &lt;token&gt;
          </code>{' '}
          on every request. Tokens are short-lived and rotate automatically, so there are no static API keys to
          issue, store, or leak. Grab a live token and try requests from the{' '}
          <a href="/merchant/sandbox" className="font-medium text-accent-liquid hover:underline">
            Developer Sandbox
          </a>
          .
        </p>
      </GlassCard>

      {newSecret && (
        <GlassCard tint="reserve">
          <h2 className="mb-1 text-base font-semibold">Webhook signing secret — copy it now</h2>
          <p className="mb-3 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            This secret is shown exactly once and cannot be retrieved again. Use it to verify the{' '}
            <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
              X-LiquiFlow-Signature
            </code>{' '}
            header (HMAC-SHA256 of the raw request body) on every delivery.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="break-all rounded-lg border border-border-token-light bg-surface-light-elevated px-3 py-2 font-mono text-xs dark:border-border-token-dark dark:bg-surface-dark-elevated">
              {newSecret}
            </code>
            <Button variant="secondary" onClick={handleCopySecret}>
              {copied ? 'Copied ✓' : 'Copy'}
            </Button>
            <Button variant="secondary" onClick={() => setNewSecret(null)}>
              I&apos;ve saved it — dismiss
            </Button>
          </div>
        </GlassCard>
      )}

      <GlassCard>
        <h2 className="mb-4 text-base font-semibold">Register a Webhook</h2>
        <Input
          label="Endpoint URL"
          type="text"
          value={webhookUrl}
          onChange={(e) => setWebhookUrl(e.target.value)}
          placeholder="https://your-server.example.com/webhooks/liquiflow"
          className="mb-4 w-full"
        />

        <p className="mb-2 text-sm font-medium">Events</p>
        <div className="mb-4 flex flex-wrap gap-2">
          {WEBHOOK_EVENTS.map((event) => (
            <button
              key={event}
              type="button"
              onClick={() => toggleEvent(event)}
              aria-pressed={selectedEvents.includes(event)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50 ${
                selectedEvents.includes(event)
                  ? 'bg-accent-liquid/15 text-accent-onlight-liquid ring-1 ring-inset ring-accent-liquid/30 dark:text-accent-liquid'
                  : 'bg-black/5 text-ink-secondary-light hover:bg-black/10 dark:bg-white/5 dark:text-ink-secondary-dark dark:hover:bg-white/10'
              }`}
            >
              {event}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mb-2 text-sm text-accent-alert">
            {error}
          </p>
        )}

        <Button onClick={handleRegister} disabled={submitting} loading={submitting}>
          Register Webhook
        </Button>
      </GlassCard>

      <GlassCard>
        <h2 className="mb-4 text-base font-semibold">Active Subscriptions</h2>
        {listError && (
          <p role="alert" className="mb-2 text-sm text-accent-alert">
            {listError}
          </p>
        )}
        {loading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-black/5 dark:bg-white/10" />
            ))}
          </div>
        ) : subscriptions.length === 0 ? (
          <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">
            No webhook subscriptions yet. Register one above to receive event deliveries.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {subscriptions.map((sub) => {
              const created = toDate(sub.createdAt);
              return (
                <li
                  key={sub.webhookId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-token-light px-4 py-3 dark:border-border-token-dark"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs" title={sub.url}>
                      {sub.url}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {(sub.events || []).map((e) => (
                        <StatusBadge key={e} value={e} />
                      ))}
                    </div>
                    <p className="mt-1.5 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      Secret {sub.maskedSecret}
                      {created ? ` · registered ${created.toLocaleString()}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => handleDelete(sub.webhookId)}
                    disabled={deletingId === sub.webhookId}
                    loading={deletingId === sub.webhookId}
                  >
                    Delete
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </GlassCard>
    </div>
  );
}
