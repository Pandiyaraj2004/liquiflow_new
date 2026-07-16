// Composite-index resilience for every multi-field Firestore query in this
// backend. firebase/firestore.indexes.json defines all required composite
// indexes, but deploying them needs either the Firebase console or a
// service account with datastore.indexes.create — neither of which a fresh
// clone of this repo is guaranteed to have. Without this, every list page
// (transactions, vault, tickets, audit logs, refund queue, merchant
// directory) 500s with FAILED_PRECONDITION until indexes are deployed.
//
// Pattern: run the indexed query (the efficient path — always taken once
// indexes are deployed). If Firestore rejects it for a missing composite
// index, re-run a broader equality-only query (covered by Firestore's
// automatic single-field indexes) and apply the range filters / ordering /
// limit in memory. At this app's demo/portfolio scale the fallback scan is
// small; at production scale the indexed path is what runs.

function toComparable(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === 'function') return value.toMillis(); // Firestore Timestamp
  return value;
}

function compareFieldValues(a, b) {
  const av = toComparable(a);
  const bv = toComparable(b);
  if (av == null && bv == null) return 0;
  if (av == null) return 1; // nulls last, both directions
  if (bv == null) return -1;
  if (typeof av === 'number' && typeof bv === 'number') return av - bv;
  return String(av).localeCompare(String(bv));
}

export function isMissingIndexError(err) {
  // gRPC code 9 = FAILED_PRECONDITION; the message check narrows it to the
  // missing-index case specifically (FAILED_PRECONDITION also covers e.g.
  // exhausted transaction retries, which must NOT silently fall back).
  return Boolean(err) && err.code === 9 && /requires an index/i.test(err.message || '');
}

/**
 * Runs `indexedQuery`; on a missing-composite-index rejection, runs
 * `fallback.query` (must be index-free: equality filters only, no orderBy)
 * and applies `postFilter`/sort/limit in memory. Returns document
 * snapshots (the same shape both ways, so callers `.map((d) => d.data())`
 * as usual).
 *
 * fallback: {
 *   query,               // equality-only Firestore query
 *   postFilter?,         // (data) => boolean, for range filters the indexed query expressed as .where()
 *   sortField,           // field the indexed query ordered by
 *   direction?,          // 'asc' (default) | 'desc'
 *   limit?,              // the indexed query's .limit(), applied after sort
 * }
 */
export async function getDocsWithIndexFallback(indexedQuery, fallback) {
  try {
    const snap = await indexedQuery.get();
    return snap.docs;
  } catch (err) {
    if (!isMissingIndexError(err)) throw err;
    console.warn(
      '[indexFallback] Composite index missing — serving this query via in-memory sort. ' +
        'Deploy firebase/firestore.indexes.json (firebase deploy --only firestore:indexes) for the indexed path. ' +
        `Original error: ${String(err.message).split('\n')[0]}`
    );

    const snap = await fallback.query.get();
    let docs = snap.docs;
    if (fallback.postFilter) {
      docs = docs.filter((d) => fallback.postFilter(d.data()));
    }
    const dir = fallback.direction === 'desc' ? -1 : 1;
    docs = [...docs].sort((a, b) => dir * compareFieldValues(a.data()[fallback.sortField], b.data()[fallback.sortField]));
    if (fallback.limit != null) {
      docs = docs.slice(0, fallback.limit);
    }
    return docs;
  }
}
