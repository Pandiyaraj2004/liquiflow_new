import { useMemo, useState } from 'react';
import { useApiList } from '../../hooks/useApiList.js';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import { downloadCsv } from '../../utils/exportData.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import DataTable from '../../components/common/DataTable.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Modal from '../../components/common/Modal.jsx';
import DetailRow from '../../components/common/DetailRow.jsx';
import Button from '../../components/common/Button.jsx';
import Input from '../../components/common/Input.jsx';

// The full, real actionType vocabulary this backend writes today — found by
// grepping every logAdminAction(...) call site (backend/src/services/*.js,
// backend/src/routes/adminRoutes.js) plus chargebackService.js's one inline
// /system_audit_logs write (it predates the logAdminAction helper and is on
// that session's do-not-modify list per auditLogService.js's own header
// comment — same collection, same document shape, just not routed through
// the shared helper). Grouped by the feature area that produces each one
// (login, merchant management, refunds, settlement, chargeback, config)
// rather than alphabetized, matching how this codebase already declares
// other filter-dropdown enums (VALID_STATUSES, INDUSTRY_VECTORS, etc. in
// sibling pages). Test-only placeholder values from auditLogService.test.js
// (ADMIN_TEST_ACTION, TYPE_A/B, etc.) are deliberately excluded — nothing
// in production ever writes them. Re-grep if a future session adds a new
// admin mutation; nothing here is guessed.
const AUDIT_ACTION_TYPES = [
  'ADMIN_LOGIN_SUCCESS',
  'ADMIN_LOGIN_FAILURE',
  'ADMIN_MERCHANT_STATUS_CHANGE',
  'ADMIN_TIER_OVERRIDE_CHANGE',
  'ADMIN_APPROVED_REFUND',
  'ADMIN_DENIED_REFUND',
  'ADMIN_SETTLEMENT_PAYOUT',
  'CHARGEBACK_CLAWBACK',
  'ADMIN_RISK_CONFIG_UPDATE',
  'ADMIN_PLATFORM_SETTINGS_UPDATE',
  'ADMIN_SYSTEM_CHECK',
];

const PAGE_SIZE = 20;

const EMPTY_FILTERS = { actionType: '', actorId: '', dateFrom: '', dateTo: '' };

// beforeState/afterState are often null (e.g. ADMIN_LOGIN_SUCCESS/FAILURE
// record no object state) — rendered as an explicit muted note rather than
// a bare "null" JSON blob, which would read as a bug rather than the
// documented, expected shape of those entries.
function StateBlock({ label, state }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-secondary-light dark:text-ink-secondary-dark">
        {label}
      </span>
      {state == null ? (
        <p className="rounded-lg border border-dashed border-border-token-light px-3 py-2 text-xs italic text-ink-muted-light dark:border-border-token-dark dark:text-ink-muted-dark">
          No {label.toLowerCase()} recorded for this action.
        </p>
      ) : (
        <pre className="max-h-64 overflow-auto rounded-lg border border-border-token-light bg-surface-light-elevated px-3 py-2 text-xs text-ink-primary-light dark:border-border-token-dark dark:bg-surface-dark-elevated dark:text-ink-primary-dark">
          {JSON.stringify(state, null, 2)}
        </pre>
      )}
    </div>
  );
}

export default function AuditTrailExplorer() {
  // Draft filters (what the user is typing/selecting) vs applied filters
  // (what's actually in the request) — same split as SettlementLedger, so
  // typing into "Actor ID" doesn't refetch on every keystroke, only once
  // "Apply Filters" is clicked.
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(EMPTY_FILTERS);
  const [filterError, setFilterError] = useState(null);

  const [offset, setOffset] = useState(0);
  const [viewingLog, setViewingLog] = useState(null);

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    if (appliedFilters.actionType) params.set('actionType', appliedFilters.actionType);
    if (appliedFilters.actorId) params.set('actorId', appliedFilters.actorId);
    if (appliedFilters.dateFrom) params.set('dateFrom', appliedFilters.dateFrom);
    if (appliedFilters.dateTo) params.set('dateTo', appliedFilters.dateTo);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return `/admin/audit-logs?${params.toString()}`;
  }, [appliedFilters, offset]);

  const { items, hasMore, loading, error } = useApiList(queryPath, adminApiFetch);

  function handleApplyFilters() {
    // Sanity-check the range client-side before the request goes out. No
    // maximum-span cap (unlike SettlementLedger's 90-day limit) — that cap
    // exists for that page's own reasons, not because of any spec'd limit
    // on compliance/audit review, and a auditor legitimately may need a
    // wide window.
    if (filters.dateFrom && filters.dateTo && new Date(filters.dateFrom) > new Date(filters.dateTo)) {
      setFilterError('The "From" date must be before the "To" date.');
      return;
    }
    setFilterError(null);
    setOffset(0);
    setAppliedFilters({ ...filters, actorId: filters.actorId.trim() });
  }

  function handleResetFilters() {
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setFilterError(null);
    setOffset(0);
  }

  function handleExportCsv() {
    // Exports only the currently-loaded page — a real, working Blob
    // download (same downloadCsv utility SettlementLedger uses), not a
    // stand-in for a full filtered export (which would mean a dedicated
    // backend dump endpoint that does not exist here).
    downloadCsv(
      `liquiflow-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { key: 'logId', label: 'Log ID' },
        { key: 'timestamp', label: 'Timestamp' },
        { key: 'actionType', label: 'Action Type' },
        { key: 'actorId', label: 'Actor ID' },
        { key: 'targetId', label: 'Target ID' },
        { key: 'beforeState', label: 'Before State' },
        { key: 'afterState', label: 'After State' },
      ],
      items.map((log) => ({
        ...log,
        timestamp: toDate(log.timestamp)?.toISOString() ?? '',
        beforeState: log.beforeState == null ? '' : JSON.stringify(log.beforeState),
        afterState: log.afterState == null ? '' : JSON.stringify(log.afterState),
      }))
    );
  }

  const columns = [
    {
      key: 'timestamp',
      label: 'Timestamp',
      sortable: true,
      render: (row) => {
        const d = toDate(row.timestamp);
        return d ? d.toLocaleString() : '—';
      },
    },
    {
      key: 'actionType',
      label: 'Action Type',
      render: (row) => <StatusBadge value={row.actionType} />,
    },
    {
      key: 'actorId',
      label: 'Actor ID',
      render: (row) => <span className="font-mono text-xs">{row.actorId}</span>,
    },
    {
      key: 'targetId',
      label: 'Target ID',
      render: (row) => <span className="font-mono text-xs">{row.targetId}</span>,
    },
    {
      key: 'details',
      label: '',
      align: 'right',
      render: (row) => (
        <button
          type="button"
          onClick={() => setViewingLog(row)}
          className="rounded text-xs font-medium text-accent-liquid hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50"
        >
          View Details
        </button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Audit Trail Explorer</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Append-only record of every admin action — filter, inspect, and export. Nothing here can be edited or removed.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={handleExportCsv}
          disabled={items.length === 0}
          title="Exports the currently loaded page"
        >
          Export Page (CSV)
        </Button>
      </div>

      {/* Filter strip — one row, above the table, scoping everything below it. */}
      <GlassCard>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Action Type</span>
            <select
              value={filters.actionType}
              onChange={(e) => setFilters((f) => ({ ...f, actionType: e.target.value }))}
              className="rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
            >
              <option value="">All</option>
              {AUDIT_ACTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Actor ID"
            type="text"
            placeholder="Admin identifier or merchant UID"
            value={filters.actorId}
            onChange={(e) => setFilters((f) => ({ ...f, actorId: e.target.value }))}
            className="w-56"
          />
          <Input
            label="From"
            type="date"
            value={filters.dateFrom}
            onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))}
          />
          <Input
            label="To"
            type="date"
            value={filters.dateTo}
            onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))}
          />
          <Button onClick={handleApplyFilters}>Apply Filters</Button>
          <Button variant="secondary" onClick={handleResetFilters}>
            Reset Filters
          </Button>
        </div>
        {filterError && (
          <p role="alert" className="mt-2 text-sm text-accent-alert">
            {filterError}
          </p>
        )}
      </GlassCard>

      {error && (
        <p role="alert" className="text-sm text-accent-alert">
          {error}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={items}
        loading={loading}
        emptyMessage="No matching audit log entries."
        limit={PAGE_SIZE}
        offset={offset}
        hasMore={hasMore}
        onPageChange={setOffset}
        getRowKey={(row) => row.logId}
      />

      <Modal open={Boolean(viewingLog)} onClose={() => setViewingLog(null)} title="Audit Log Detail">
        {viewingLog && (
          <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-1 text-sm">
            <DetailRow label="Log ID" value={viewingLog.logId} mono />
            <DetailRow label="Timestamp" value={toDate(viewingLog.timestamp)?.toLocaleString() ?? '—'} />
            <DetailRow label="Action Type" value={<StatusBadge value={viewingLog.actionType} />} />
            <DetailRow label="Actor ID" value={viewingLog.actorId} mono />
            <DetailRow label="Target ID" value={viewingLog.targetId} mono />
            <StateBlock label="Before State" state={viewingLog.beforeState} />
            <StateBlock label="After State" state={viewingLog.afterState} />
          </div>
        )}
      </Modal>
    </div>
  );
}
