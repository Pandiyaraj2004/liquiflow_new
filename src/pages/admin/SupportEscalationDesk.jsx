import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApiList } from '../../hooks/useApiList.js';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Button from '../../components/common/Button.jsx';

const PAGE_SIZE = 20;

/**
 * Cancellation-safe fetch for GET /api/tickets/:ticketId, which resolves to
 * { ticket, messages } — a different shape than useApiList's
 * { items, limit, offset, hasMore } list contract, so it can't reuse that
 * hook directly. Mirrors useApiList's own cancelled-guard + reloadToken
 * internals, just scoped to this single-resource case.
 *
 * Admin sessions have no Firebase Auth user (CLAUDE.md invariant #7 keeps
 * admin auth — a hardcoded env-var credential check — entirely separate
 * from the Firebase Authentication merchants use), so unlike the merchant
 * SupportDesk this page can't read the ticket/messages live via
 * useFirestoreDoc/useFirestoreCollection. REST fetch-on-demand (mount +
 * explicit reload) is the only option here, and also all the backend
 * contract for this endpoint offers.
 */
function useTicketDetail(ticketId) {
  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(Boolean(ticketId));
  const [error, setError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!ticketId) {
      setTicket(null);
      setMessages([]);
      setLoading(false);
      setError(null);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    adminApiFetch(`/tickets/${ticketId}`)
      .then((result) => {
        if (cancelled) return;
        setTicket(result?.ticket || null);
        setMessages(result?.messages || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Failed to load this ticket.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ticketId, reloadToken]);

  const reload = useCallback(() => setReloadToken((t) => t + 1), []);
  return { ticket, messages, loading, error, reload };
}

function TicketListItem({ ticket, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full flex-col gap-1.5 rounded-xl border px-4 py-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50 ${
        active
          ? 'border-accent-liquid bg-accent-liquid/10'
          : 'border-border-token-light hover:bg-surface-light-elevated dark:border-border-token-dark dark:hover:bg-surface-dark-elevated'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium" title={ticket.subject}>
          {ticket.subject}
        </span>
        <StatusBadge value={ticket.status} />
      </div>
      <span
        className="truncate font-mono text-[11px] text-ink-muted-light dark:text-ink-muted-dark"
        title={ticket.merchantId}
      >
        {ticket.merchantId}
      </span>
      <div className="flex items-center justify-between gap-2">
        <StatusBadge value={ticket.priority} />
        <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          Updated {toDate(ticket.updatedAt)?.toLocaleString() ?? '—'}
        </span>
      </div>
    </button>
  );
}

// Handles the selected ticket's metadata, description, message thread, the
// reply composer, and the Mark Resolved action. Mounted with a
// `key={ticketId}` by the parent so switching tickets always starts this
// component (and its composer draft / error state) fresh rather than
// leaking a half-typed reply or a stale error into the next thread.
function TicketDetail({ ticketId, fallbackTicket, onTicketChange }) {
  const { ticket, messages, loading, error, reload } = useTicketDetail(ticketId);
  // fallbackTicket is the row already fetched via REST for the list on the
  // left — used until/unless this ticket's own detail fetch resolves, so
  // the header never sits on "Loading…" for data the list already had.
  const displayTicket = ticket ?? fallbackTicket;

  const [reply, setReply] = useState('');
  const { submitting: sending, error: sendError, run: runSend } = useAsyncAction();
  const { submitting: resolving, error: resolveError, run: runResolve } = useAsyncAction();
  const scrollRef = useRef(null);

  useEffect(() => {
    if (ticket) onTicketChange?.(ticket);
    // onTicketChange is a setState wrapped in a functional update in the
    // parent — it's recreated every parent render, and re-running this
    // effect on that alone (rather than only when the fetched ticket
    // itself changes) would be wrong.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function handleSend() {
    if (!reply.trim()) return;
    const result = await runSend(() =>
      adminApiFetch(`/tickets/${ticketId}/messages`, { method: 'POST', body: { body: reply.trim() } })
    );
    if (result) {
      setReply('');
      reload();
    }
  }

  async function handleResolve() {
    const result = await runResolve(() =>
      adminApiFetch(`/tickets/${ticketId}/status`, { method: 'PATCH', body: { status: 'RESOLVED' } })
    );
    if (result) reload();
  }

  function handleComposerKeyDown(e) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <GlassCard className="flex h-[640px] flex-col">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold" title={displayTicket?.subject}>
            {displayTicket?.subject ?? 'Loading…'}
          </h2>
          {displayTicket && (
            <p
              className="truncate font-mono text-xs text-ink-muted-light dark:text-ink-muted-dark"
              title={displayTicket.merchantId}
            >
              Merchant: {displayTicket.merchantId}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {displayTicket && <StatusBadge value={displayTicket.priority} />}
          {displayTicket && <StatusBadge value={displayTicket.status} />}
        </div>
      </div>

      {displayTicket && displayTicket.status !== 'RESOLVED' && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="secondary" onClick={handleResolve} disabled={resolving} loading={resolving}>
            Mark Resolved
          </Button>
        </div>
      )}
      {resolveError && (
        <p role="alert" className="mb-3 text-sm text-accent-alert">
          {resolveError}
        </p>
      )}

      {displayTicket?.description && (
        <div className="mb-3 max-h-28 shrink-0 overflow-y-auto rounded-xl border border-border-token-light bg-surface-light-elevated/50 p-3 text-sm dark:border-border-token-dark dark:bg-surface-dark-elevated/50">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted-light dark:text-ink-muted-dark">
            Original request
          </p>
          <p className="whitespace-pre-wrap text-ink-secondary-light dark:text-ink-secondary-dark">
            {displayTicket.description}
          </p>
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto rounded-xl bg-surface-light-elevated/50 p-3 dark:bg-surface-dark-elevated/50"
      >
        {loading && messages.length === 0 && (
          <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">Loading messages…</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-accent-alert">
            {error}
          </p>
        )}
        {!loading && !error && messages.length === 0 && (
          <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">
            No replies yet. The description above is the start of this thread.
          </p>
        )}
        <div className="flex flex-col gap-3">
          {messages.map((m) => (
            <div
              key={m.messageId}
              className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${
                m.authorRole === 'ADMIN'
                  ? 'self-end bg-accent-reserve/10 text-ink-primary-light dark:text-ink-primary-dark'
                  : 'self-start bg-accent-liquid/15 text-ink-primary-light dark:text-ink-primary-dark'
              }`}
            >
              <p className="mb-1 text-[10px] uppercase tracking-wide text-ink-muted-light dark:text-ink-muted-dark">
                {m.authorRole === 'ADMIN' ? 'You (Support)' : 'Merchant'} ·{' '}
                {toDate(m.createdAt)?.toLocaleString() ?? ''}
              </p>
              {m.body}
            </div>
          ))}
        </div>
      </div>

      {sendError && (
        <p role="alert" className="mt-2 text-sm text-accent-alert">
          {sendError}
        </p>
      )}
      <div className="mt-3 flex flex-col gap-2">
        <label className="sr-only" htmlFor="admin-reply-composer">
          Reply message
        </label>
        <textarea
          id="admin-reply-composer"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          rows={3}
          placeholder="Type a reply to the merchant…"
          disabled={!displayTicket}
          className="w-full rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none transition focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 disabled:cursor-not-allowed disabled:opacity-50 dark:border-border-token-dark dark:bg-surface-dark"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Ctrl / Cmd + Enter to send</span>
          <Button onClick={handleSend} disabled={sending || !reply.trim() || !displayTicket} loading={sending}>
            Send Reply
          </Button>
        </div>
      </div>
    </GlassCard>
  );
}

export default function SupportEscalationDesk() {
  const [selectedId, setSelectedId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [offset, setOffset] = useState(0);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return `/tickets?${params.toString()}`;
  }, [statusFilter, offset]);

  const { items: tickets, hasMore, loading, error } = useApiList(listPath, adminApiFetch);

  // Patched by TicketDetail's onTicketChange whenever the detail endpoint
  // returns a fresher copy of a ticket (a reply just flipped it to
  // PENDING, Mark Resolved just flipped it to RESOLVED) so the row here
  // reflects that immediately. Deliberately does NOT trigger a full list
  // reload — same trade-off the merchant SupportDesk makes for its own
  // live status patch: a ticket the admin is mid-conversation with
  // shouldn't vanish out from under them just because it no longer
  // matches the current status filter.
  const [liveOverrides, setLiveOverrides] = useState({});
  const ticketsWithLiveState = tickets.map((t) =>
    liveOverrides[t.ticketId] ? { ...t, ...liveOverrides[t.ticketId] } : t
  );

  function handleTicketChange(freshTicket) {
    setLiveOverrides((prev) => ({ ...prev, [freshTicket.ticketId]: freshTicket }));
  }

  function handleFilterChange(value) {
    setStatusFilter(value);
    setOffset(0);
  }

  const selectedTicket = ticketsWithLiveState.find((t) => t.ticketId === selectedId) || null;

  return (
    <div className="grid gap-6 p-6 lg:grid-cols-[1fr_1.4fr]">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-lg font-semibold">Support Escalation Desk</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Triage and respond to support tickets across every merchant.
          </p>
        </div>

        <label className="sr-only" htmlFor="admin-ticket-status-filter">
          Filter by status
        </label>
        <select
          id="admin-ticket-status-filter"
          value={statusFilter}
          onChange={(e) => handleFilterChange(e.target.value)}
          className="rounded-lg border border-border-token-light bg-surface-light px-3 py-2 text-sm outline-none focus:border-accent-liquid focus-visible:ring-2 focus-visible:ring-accent-liquid/30 dark:border-border-token-dark dark:bg-surface-dark"
        >
          <option value="">All statuses</option>
          <option value="OPEN">Open</option>
          <option value="PENDING">Pending</option>
          <option value="RESOLVED">Resolved</option>
        </select>

        {error && (
          <p role="alert" className="text-sm text-accent-alert">
            {error}
          </p>
        )}

        <div
          className={`flex max-h-[500px] flex-col gap-2 overflow-y-auto transition-opacity ${
            loading && ticketsWithLiveState.length > 0 ? 'opacity-60' : ''
          }`}
        >
          {loading && ticketsWithLiveState.length === 0 && (
            <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">Loading tickets…</p>
          )}
          {!loading && ticketsWithLiveState.length === 0 && (
            <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">
              {statusFilter ? 'No tickets match this filter.' : 'No tickets found.'}
            </p>
          )}
          {ticketsWithLiveState.map((t) => (
            <TicketListItem
              key={t.ticketId}
              ticket={t}
              active={selectedId === t.ticketId}
              onClick={() => setSelectedId(t.ticketId)}
            />
          ))}
        </div>

        <div className="flex items-center justify-between text-sm">
          <span className="text-ink-muted-light dark:text-ink-muted-dark">
            {ticketsWithLiveState.length === 0
              ? 'Showing 0–0'
              : `Showing ${offset + 1}–${offset + ticketsWithLiveState.length}`}
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!hasMore || loading}
              onClick={() => setOffset((o) => o + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </div>
      </div>

      <div>
        {!selectedId && (
          <GlassCard>
            <p className="py-12 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
              Select a ticket to view its details.
            </p>
          </GlassCard>
        )}
        {selectedId && (
          <TicketDetail
            key={selectedId}
            ticketId={selectedId}
            fallbackTicket={selectedTicket}
            onTicketChange={handleTicketChange}
          />
        )}
      </div>
    </div>
  );
}
