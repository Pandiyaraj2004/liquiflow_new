import { getDocsWithIndexFallback, isMissingIndexError } from './indexFallback.js';

function makeDoc(data) {
  return { data: () => data };
}

function makeQuery(result) {
  return { get: async () => result };
}

function missingIndexError() {
  const err = new Error('9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://...');
  err.code = 9;
  return err;
}

describe('isMissingIndexError', () => {
  test('true for code 9 + requires-an-index message', () => {
    expect(isMissingIndexError(missingIndexError())).toBe(true);
  });

  test('false for other FAILED_PRECONDITION errors (e.g. transaction contention)', () => {
    const err = new Error('9 FAILED_PRECONDITION: the stored version does not match the required base version');
    err.code = 9;
    expect(isMissingIndexError(err)).toBe(false);
  });

  test('false for non-code-9 errors and null', () => {
    expect(isMissingIndexError(new Error('requires an index'))).toBe(false);
    expect(isMissingIndexError(null)).toBe(false);
  });
});

describe('getDocsWithIndexFallback', () => {
  test('returns the indexed query result untouched when it succeeds', async () => {
    const docs = [makeDoc({ v: 1 }), makeDoc({ v: 2 })];
    const result = await getDocsWithIndexFallback(makeQuery({ docs }), {
      query: makeQuery({ docs: [] }),
      sortField: 'v',
    });
    expect(result).toBe(docs);
  });

  test('rethrows non-index errors without touching the fallback', async () => {
    const boom = new Error('UNAVAILABLE');
    const indexed = { get: async () => { throw boom; } };
    await expect(
      getDocsWithIndexFallback(indexed, { query: makeQuery({ docs: [] }), sortField: 'v' })
    ).rejects.toBe(boom);
  });

  test('falls back with in-memory sort, filter, and limit on missing index', async () => {
    const indexed = { get: async () => { throw missingIndexError(); } };
    const docs = [
      makeDoc({ id: 'a', ts: new Date('2026-01-01'), keep: true }),
      makeDoc({ id: 'b', ts: new Date('2026-03-01'), keep: true }),
      makeDoc({ id: 'c', ts: new Date('2026-02-01'), keep: false }),
      makeDoc({ id: 'd', ts: new Date('2026-04-01'), keep: true }),
    ];
    const result = await getDocsWithIndexFallback(indexed, {
      query: makeQuery({ docs }),
      postFilter: (data) => data.keep,
      sortField: 'ts',
      direction: 'desc',
      limit: 2,
    });
    expect(result.map((d) => d.data().id)).toEqual(['d', 'b']);
  });

  test('handles Firestore Timestamp-like sort values (toMillis)', async () => {
    const indexed = { get: async () => { throw missingIndexError(); } };
    const docs = [
      makeDoc({ id: 'late', ts: { toMillis: () => 200 } }),
      makeDoc({ id: 'early', ts: { toMillis: () => 100 } }),
      makeDoc({ id: 'none', ts: null }),
    ];
    const result = await getDocsWithIndexFallback(indexed, {
      query: makeQuery({ docs }),
      sortField: 'ts',
      direction: 'asc',
    });
    // nulls sort last regardless of direction
    expect(result.map((d) => d.data().id)).toEqual(['early', 'late', 'none']);
  });
});
