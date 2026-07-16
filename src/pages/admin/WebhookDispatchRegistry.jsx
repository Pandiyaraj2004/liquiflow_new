import { useMemo, useState } from 'react';
import { useApiList } from '../../hooks/useApiList.js';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import DataTable from '../../components/common/DataTable.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';

// Mirrors VALID_WEBHOOK_EVENTS in backend/src/services/webhookService.js —
// the full set of events the dispatcher actually fires today. Keep the two
// lists in sync when adding a new event type.
const WEBHOOK_EVENT_TYPES = [
  'transaction.captured',
  'transaction.refunded',
  'vault.capsule_matured',
  'chargeback.received',
];

export default function WebhookDispatchRegistry() {
  // GET /webhooks/admin/all returns the full cross-merchant subscription
  // list in one response (no server-side pagination — the collection is
  // config-sized, not ledger-sized), so search/filter both happen
  // client-side here.
  const { items, loading, error, reload } = useApiList('/webhooks/admin/all', adminApiFetch);

  const [search, setSearch] = useState('');
  const [eventFilter, setEventFilter] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((w) => {
      if (eventFilter && !(w.events || []).includes(eventFilter)) return false;
      if (!q) return true;
      return (
        (w.merchantId || '').toLowerCase().includes(q) ||
        (w.url || '').toLowerCase().includes(q) ||
        (w.webhookId || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, eventFilter]);

  const columns = [
    {
      key: 'merchantId',
      label: 'Merchant ID',
      sortable: true,
      render: (row) => <span className="font-mono text-xs">{row.merchantId}</span>,
    },
    {
      key: 'url',
      label: 'Endpoint URL',
      render: (row) => (
        <span className="block max-w-xs truncate font-mono text-xs" title={row.url}>
          {row.url}
        </span>
      ),
    },
    {
      key: 'events',
      label: 'Subscribed Events',
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          {(row.events || []).map((e) => (
            <StatusBadge key={e} value={e} />
          ))}
        </div>
      ),
    },
    {
      key: 'maskedSecret',
      label: 'Signing Secret',
      render: (row) => <span className="font-mono text-xs">{row.maskedSecret}</span>,
    },
    {
      key: 'createdAt',
      label: 'Registered',
      sortable: true,
      render: (row) => {
        const d = toDate(row.createdAt);
        return d ? d.toLocaleString() : '—';
      },
    },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Webhook Dispatch Registry</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Platform-wide view of every registered webhook subscription. Signing secrets are shown to merchants
            exactly once at creation and are never redisplayed — only the masked form appears here.
          </p>
        </div>
        <Button variant="secondary" onClick={reload} disabled={loading}>
          Refresh
        </Button>
      </div>

      {/* Dispatch semantics summary — admins landing here for the first time
          need to know what actually fires and how deliveries are signed. */}
      <GlassCard>
        <div className="flex flex-col gap-2 text-sm">
          <h2 className="text-sm font-semibold">How dispatch works</h2>
          <p className="text-ink-secondary-light dark:text-ink-secondary-dark">
            Events are POSTed to each subscribed endpoint with an{' '}
            <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
              X-LiquiFlow-Signature: sha256=&lt;hex&gt;
            </code>{' '}
            header — an HMAC-SHA256 of the raw JSON body using the subscription&apos;s own secret. Delivery is
            fire-and-forget off the financial critical path: a slow or downed merchant endpoint never delays a
            capture, refund, capsule release, or chargeback.
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {WEBHOOK_EVENT_TYPES.map((e) => (
              <StatusBadge key={e} value={e} />
            ))}
          </div>
        </div>
      </GlassCard>

      <GlassCard>
        <div className="flex flex-wrap items-end gap-4">
          <Input
            label="Search"
            type="text"
            placeholder="Merchant ID, endpoint URL, or webhook ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-72"
          />
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Event Type</span>
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
            >
              <option value="">All</option>
              {WEBHOOK_EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          {(search || eventFilter) && (
            <Button
              variant="secondary"
              onClick={() => {
                setSearch('');
                setEventFilter('');
              }}
            >
              Clear
            </Button>
          )}
          <span className="ml-auto pb-2 text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {loading ? 'Loading…' : `${filtered.length} of ${items.length} subscription${items.length === 1 ? '' : 's'}`}
          </span>
        </div>
      </GlassCard>

      {error && (
        <p role="alert" className="text-sm text-accent-alert">
          {error}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={filtered}
        loading={loading}
        emptyMessage={
          items.length === 0
            ? 'No webhook subscriptions registered yet. Merchants create them from API Keys & Webhooks.'
            : 'No subscriptions match the current filters.'
        }
        getRowKey={(row) => row.webhookId}
      />
    </div>
  );
}
