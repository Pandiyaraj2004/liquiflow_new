import { buildRecentRefundLookup } from './refundRateLookupService.js';
import { checkRefundRate } from './riskEngine.js';
import { FakeFirestore } from './testUtils/fakeFirestore.js';

async function seedTransaction(db, id, data) {
  await db.collection('transactions').doc(id).set(data);
}

describe('buildRecentRefundLookup', () => {
  test('counts refund-event rows (associatedTransactionId present) within the window', async () => {
    const db = new FakeFirestore();
    const now = Date.now();

    await seedTransaction(db, 'refund_1', {
      merchantId: 'm1',
      status: 'REFUNDED',
      associatedTransactionId: 'tx_1',
      timestamp: new Date(now - 1000),
    });
    await seedTransaction(db, 'refund_2', {
      merchantId: 'm1',
      status: 'REFUNDED',
      associatedTransactionId: 'tx_2',
      timestamp: new Date(now - 2000),
    });

    const lookup = buildRecentRefundLookup(db);
    const count = await lookup('m1', now - 5000, now);
    expect(count).toBe(2);
  });

  test('excludes an original captured transaction whose status was flipped to REFUNDED in place (no associatedTransactionId)', async () => {
    const db = new FakeFirestore();
    const now = Date.now();

    await seedTransaction(db, 'original_tx', {
      merchantId: 'm1',
      status: 'REFUNDED',
      amountGross: 50,
      timestamp: new Date(now - 1000),
    });

    const lookup = buildRecentRefundLookup(db);
    const count = await lookup('m1', now - 5000, now);
    expect(count).toBe(0);
  });

  test('excludes refund rows outside the window', async () => {
    const db = new FakeFirestore();
    const now = Date.now();

    await seedTransaction(db, 'refund_old', {
      merchantId: 'm1',
      status: 'REFUNDED',
      associatedTransactionId: 'tx_old',
      timestamp: new Date(now - 10_000),
    });

    const lookup = buildRecentRefundLookup(db);
    const count = await lookup('m1', now - 5000, now);
    expect(count).toBe(0);
  });

  test('excludes another merchant\'s refunds', async () => {
    const db = new FakeFirestore();
    const now = Date.now();

    await seedTransaction(db, 'refund_other', {
      merchantId: 'm2',
      status: 'REFUNDED',
      associatedTransactionId: 'tx_1',
      timestamp: new Date(now - 1000),
    });

    const lookup = buildRecentRefundLookup(db);
    const count = await lookup('m1', now - 5000, now);
    expect(count).toBe(0);
  });

  test('integrates with checkRefundRate end-to-end', async () => {
    const db = new FakeFirestore();
    const now = Date.now();

    for (let i = 0; i < 16; i += 1) {
      await seedTransaction(db, `refund_${i}`, {
        merchantId: 'm1',
        status: 'REFUNDED',
        associatedTransactionId: `tx_${i}`,
        timestamp: new Date(now - 1000),
      });
    }

    const lookup = buildRecentRefundLookup(db);
    const result = await checkRefundRate('m1', lookup);
    expect(result).toBe(true); // 16 > default threshold of 15
  });
});
