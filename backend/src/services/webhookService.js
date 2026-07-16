import { randomBytes, createHmac, randomUUID } from 'crypto';

// Bonus feature beyond the LiquiFlow Master Specification (not one of the
// spec's 27 pages) — the merchant-facing API Keys & Webhooks page and the
// admin Webhook Dispatch Registry both need a real backend to stop being
// "coming soon" shells. Kept intentionally narrow: subscription CRUD +
// best-effort signed dispatch, not a full retry/dead-letter queue system.
export const VALID_WEBHOOK_EVENTS = [
  'transaction.captured',
  'transaction.refunded',
  'vault.capsule_matured',
  'chargeback.received',
];

function validateCreateParams(params) {
  const p = params || {};
  if (!p.merchantId || typeof p.merchantId !== 'string') {
    throw new Error('createWebhookSubscription: merchantId must be a non-empty string.');
  }
  if (!p.url || typeof p.url !== 'string') {
    throw new Error('createWebhookSubscription: url must be a non-empty string.');
  }
  try {
    const parsed = new URL(p.url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('bad protocol');
    }
  } catch {
    throw new Error('createWebhookSubscription: url must be a valid http(s) URL.');
  }
  if (!Array.isArray(p.events) || p.events.length === 0) {
    throw new Error('createWebhookSubscription: events must be a non-empty array.');
  }
  const invalidEvents = p.events.filter((e) => !VALID_WEBHOOK_EVENTS.includes(e));
  if (invalidEvents.length > 0) {
    throw new Error(
      `createWebhookSubscription: unrecognized event(s) ${invalidEvents.join(', ')}. Must be one of ${VALID_WEBHOOK_EVENTS.join(', ')}.`
    );
  }
  return p;
}

// whsec_<32 random hex bytes> — same naming convention real webhook
// providers (Stripe, etc.) use, immediately recognizable as a webhook
// signing secret rather than an arbitrary token.
function generateSigningSecret() {
  return `whsec_${randomBytes(32).toString('hex')}`;
}

// Shows only the last 4 characters after creation — the same masking
// convention used for stored card numbers elsewhere in real payment UIs.
// The full secret is returned exactly ONCE, at creation time, and never
// again — mirroring how every real webhook-signing-secret system works,
// since the backend has no legitimate reason to ever redisplay it.
function maskSecret(secret) {
  return `whsec_${'*'.repeat(8)}${secret.slice(-4)}`;
}

function toPublicShape(doc) {
  return {
    webhookId: doc.webhookId,
    url: doc.url,
    events: doc.events,
    maskedSecret: maskSecret(doc.secret),
    createdAt: doc.createdAt,
  };
}

/**
 * Creates a subscription and returns the ONE-TIME plaintext secret
 * alongside the public shape — callers (the route) must show `secret` to
 * the merchant once and never persist it in a way that's re-displayed.
 */
export async function createWebhookSubscription(db, params) {
  const { merchantId, url, events } = validateCreateParams(params);

  const webhookRef = db.collection('webhook_subscriptions').doc();
  const secret = generateSigningSecret();
  const doc = {
    webhookId: webhookRef.id,
    merchantId,
    url,
    events,
    secret,
    createdAt: new Date(),
  };
  await webhookRef.set(doc);

  return { ...toPublicShape(doc), secret };
}

export async function listWebhookSubscriptions(db, merchantId) {
  if (!merchantId || typeof merchantId !== 'string') {
    throw new Error('listWebhookSubscriptions: merchantId must be a non-empty string.');
  }
  const snap = await db.collection('webhook_subscriptions').where('merchantId', '==', merchantId).get();
  return snap.docs.map((d) => toPublicShape(d.data()));
}

export async function deleteWebhookSubscription(db, { webhookId, merchantId }) {
  if (!webhookId || typeof webhookId !== 'string') {
    throw new Error('deleteWebhookSubscription: webhookId must be a non-empty string.');
  }
  const webhookRef = db.collection('webhook_subscriptions').doc(webhookId);
  const snap = await webhookRef.get();
  if (!snap.exists || snap.data().merchantId !== merchantId) {
    throw new Error(`deleteWebhookSubscription: webhook "${webhookId}" not found.`);
  }
  await webhookRef.delete();
}

/**
 * Admin-only cross-merchant listing for the Webhook Dispatch Registry —
 * includes merchantId (omitted from the merchant-facing shape above,
 * since a merchant never needs to see their own ID reflected back) and
 * still never the plaintext secret.
 */
export async function listAllWebhookSubscriptions(db) {
  const snap = await db.collection('webhook_subscriptions').get();
  return snap.docs.map((d) => {
    const doc = d.data();
    return { ...toPublicShape(doc), merchantId: doc.merchantId };
  });
}

/**
 * Fire-and-forget dispatch: signs the payload with each matching
 * subscription's own secret (HMAC-SHA256 over the raw JSON body, sent as
 * `X-LiquiFlow-Signature: sha256=<hex>` — the same header-naming
 * convention GitHub/Stripe webhooks use) and POSTs it. Deliberately never
 * awaited by callers on the financial critical path (transactionRoutes.js
 * calls this without `await`) — a slow or downed merchant endpoint must
 * never delay or fail a real transaction capture. Delivery failures are
 * logged to the console and otherwise swallowed; this is explicitly NOT a
 * retry/dead-letter system (out of scope for this bonus feature — a
 * production version would need one).
 */
export async function dispatchWebhookEvent(db, { merchantId, event, data }) {
  // Filters `events` in JS rather than a Firestore `array-contains` query
  // — a single merchant's subscription count is always small (a handful,
  // not thousands), and this keeps the query portable across the fake
  // Firestore test double used throughout this codebase's test suite,
  // which only implements the equality/range operators its existing
  // callers need.
  const snap = await db.collection('webhook_subscriptions').where('merchantId', '==', merchantId).get();
  const matching = snap.docs.filter((d) => (d.data().events || []).includes(event));

  if (matching.length === 0) return;

  const payload = JSON.stringify({ event, data, deliveredAt: new Date().toISOString(), eventId: randomUUID() });

  await Promise.all(
    matching.map(async (d) => {
      const { url, secret } = d.data();
      const signature = createHmac('sha256', secret).update(payload).digest('hex');
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-LiquiFlow-Signature': `sha256=${signature}` },
          body: payload,
        });
        if (!res.ok) {
          console.warn(`[webhookService] delivery to ${url} for event ${event} returned HTTP ${res.status}`);
        }
      } catch (err) {
        console.warn(`[webhookService] delivery to ${url} for event ${event} failed:`, err.message);
      }
    })
  );
}
