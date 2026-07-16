import {
  createWebhookSubscription,
  listWebhookSubscriptions,
  deleteWebhookSubscription,
  listAllWebhookSubscriptions,
  dispatchWebhookEvent,
  VALID_WEBHOOK_EVENTS,
} from './webhookService.js';
import { FakeFirestore } from './testUtils/fakeFirestore.js';

describe('createWebhookSubscription', () => {
  test('creates a subscription and returns the one-time plaintext secret', async () => {
    const db = new FakeFirestore();
    const result = await createWebhookSubscription(db, {
      merchantId: 'm1',
      url: 'https://example.com/hook',
      events: ['transaction.captured'],
    });

    expect(result.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(result.maskedSecret).toMatch(/^whsec_\*{8}[0-9a-f]{4}$/);
    expect(result.url).toBe('https://example.com/hook');
    expect(result.events).toEqual(['transaction.captured']);
  });

  test('rejects an invalid URL', async () => {
    const db = new FakeFirestore();
    await expect(
      createWebhookSubscription(db, { merchantId: 'm1', url: 'not-a-url', events: ['transaction.captured'] })
    ).rejects.toThrow(/valid http\(s\) URL/);
  });

  test('rejects an empty events array', async () => {
    const db = new FakeFirestore();
    await expect(
      createWebhookSubscription(db, { merchantId: 'm1', url: 'https://example.com', events: [] })
    ).rejects.toThrow(/non-empty array/);
  });

  test('rejects an unrecognized event', async () => {
    const db = new FakeFirestore();
    await expect(
      createWebhookSubscription(db, { merchantId: 'm1', url: 'https://example.com', events: ['not.a.real.event'] })
    ).rejects.toThrow(/unrecognized event/);
  });
});

describe('listWebhookSubscriptions', () => {
  test('returns only the given merchant\'s subscriptions, secret always masked', async () => {
    const db = new FakeFirestore();
    await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://a.example.com', events: ['transaction.captured'] });
    await createWebhookSubscription(db, { merchantId: 'm2', url: 'https://b.example.com', events: ['transaction.refunded'] });

    const items = await listWebhookSubscriptions(db, 'm1');
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe('https://a.example.com');
    expect(items[0].maskedSecret).toMatch(/^whsec_\*{8}/);
    expect(items[0].secret).toBeUndefined();
  });
});

describe('deleteWebhookSubscription', () => {
  test('deletes a subscription owned by the caller', async () => {
    const db = new FakeFirestore();
    const created = await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://a.example.com', events: ['transaction.captured'] });

    await deleteWebhookSubscription(db, { webhookId: created.webhookId, merchantId: 'm1' });

    const items = await listWebhookSubscriptions(db, 'm1');
    expect(items).toHaveLength(0);
  });

  test('throws (not found) when deleting a subscription owned by a different merchant', async () => {
    const db = new FakeFirestore();
    const created = await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://a.example.com', events: ['transaction.captured'] });

    await expect(deleteWebhookSubscription(db, { webhookId: created.webhookId, merchantId: 'm2' })).rejects.toThrow(/not found/);
  });
});

describe('listAllWebhookSubscriptions', () => {
  test('returns subscriptions across all merchants, including merchantId, secret still masked', async () => {
    const db = new FakeFirestore();
    await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://a.example.com', events: ['transaction.captured'] });
    await createWebhookSubscription(db, { merchantId: 'm2', url: 'https://b.example.com', events: ['transaction.refunded'] });

    const items = await listAllWebhookSubscriptions(db);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.merchantId).sort()).toEqual(['m1', 'm2']);
    expect(items.every((i) => i.maskedSecret.startsWith('whsec_'))).toBe(true);
  });
});

describe('dispatchWebhookEvent', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('POSTs a correctly-signed payload only to subscriptions matching both merchantId and event', async () => {
    const db = new FakeFirestore();
    const sub1 = await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://a.example.com/hook', events: ['transaction.captured'] });
    await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://b.example.com/hook', events: ['transaction.refunded'] }); // different event, must NOT fire
    await createWebhookSubscription(db, { merchantId: 'm2', url: 'https://c.example.com/hook', events: ['transaction.captured'] }); // different merchant, must NOT fire

    const calls = [];
    global.fetch = jest.fn((url, options) => {
      calls.push({ url, options });
      return Promise.resolve({ ok: true, status: 200 });
    });

    await dispatchWebhookEvent(db, { merchantId: 'm1', event: 'transaction.captured', data: { transactionId: 'tx_1' } });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://a.example.com/hook');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers['X-LiquiFlow-Signature']).toMatch(/^sha256=[0-9a-f]{64}$/);

    const body = JSON.parse(calls[0].options.body);
    expect(body.event).toBe('transaction.captured');
    expect(body.data.transactionId).toBe('tx_1');

    // Signature must be a valid HMAC-SHA256 of the exact body using the subscription's own secret.
    const { createHmac } = await import('crypto');
    const expectedSig = createHmac('sha256', sub1.secret).update(calls[0].options.body).digest('hex');
    expect(calls[0].options.headers['X-LiquiFlow-Signature']).toBe(`sha256=${expectedSig}`);
  });

  test('never throws when a subscribed endpoint is unreachable — swallows the error', async () => {
    const db = new FakeFirestore();
    await createWebhookSubscription(db, { merchantId: 'm1', url: 'https://down.example.com/hook', events: ['transaction.captured'] });

    global.fetch = jest.fn(() => Promise.reject(new Error('ECONNREFUSED')));

    await expect(
      dispatchWebhookEvent(db, { merchantId: 'm1', event: 'transaction.captured', data: {} })
    ).resolves.toBeUndefined();
  });

  test('does nothing (no fetch call) when no subscription matches', async () => {
    const db = new FakeFirestore();
    global.fetch = jest.fn();

    await dispatchWebhookEvent(db, { merchantId: 'm1', event: 'transaction.captured', data: {} });

    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('VALID_WEBHOOK_EVENTS', () => {
  test('matches the event set the merchant-facing UI offers', () => {
    expect(VALID_WEBHOOK_EVENTS).toEqual([
      'transaction.captured',
      'transaction.refunded',
      'vault.capsule_matured',
      'chargeback.received',
    ]);
  });
});
