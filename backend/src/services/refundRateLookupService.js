// Data-layer lookup for the Refund Risk Matrix (Part 2/3 of the refund-rate
// extension) — mirrors velocityLogService.js's role for checkVelocity:
// riskEngine.checkRefundRate only evaluates the business rule ("count >
// threshold?") and knows nothing about Firestore; this file builds the
// injected lookup function that actually queries it.
//
// Refund events are NOT a separate collection — refundService.js appends a
// new /transactions document per refund (status: 'REFUNDED',
// associatedTransactionId: <original transactionId>). The ORIGINAL captured
// transaction's status is also flipped to 'REFUNDED' in place (the one
// permitted in-place update, per CLAUDE.md invariant #1), but its timestamp
// stays the original CAPTURE time, not the refund time — so a query must
// distinguish "this row IS a refund event" (associatedTransactionId present)
// from "this row is an original transaction that happens to carry
// status == REFUNDED" (no associatedTransactionId), or it would double-count
// and use the wrong timestamp for the rolling window.
//
// Firestore only allows one inequality-type filter per query, and this
// lookup needs two ("is a refund event" + "timestamp in window"), so unlike
// velocityLogService.js this does NOT use getDocsWithIndexFallback's
// indexed-range-query path — it runs a plain equality query (merchantId +
// status, no composite index required for equality-only filters) and
// applies both the refund-event check and the timestamp window in memory.
// At this app's demo/portfolio scale (see indexFallback.js's own framing)
// that in-memory pass is small.
//
// Takes db only (not db + merchantId like velocityLogService's
// buildRecentTransactionLookup) — riskEngine.checkRefundRate's signature
// already forwards merchantId as the lookup function's first runtime
// argument (per Part 3's suggested signature), so there is no separate
// merchantId to close over here.
export function buildRecentRefundLookup(db) {
  return async function recentRefundLookupFn(merchantId, windowStartMs, windowEndMs) {
    const snap = await db
      .collection('transactions')
      .where('merchantId', '==', merchantId)
      .where('status', '==', 'REFUNDED')
      .get();

    return snap.docs.filter((doc) => {
      const entry = doc.data();
      if (entry.associatedTransactionId == null) return false;
      const ts = entry.timestamp instanceof Date ? entry.timestamp.getTime() : entry.timestamp?.toMillis?.();
      return ts != null && ts >= windowStartMs && ts <= windowEndMs;
    }).length;
  };
}
