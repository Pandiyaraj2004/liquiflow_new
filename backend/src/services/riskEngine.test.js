import {
  computeRiskScore,
  getTierForScore,
  resolveEffectiveTier,
  checkVelocity,
  checkRefundRate,
} from './riskEngine.js';

const baseInput = {
  industryVector: 'GROCERY',
  cardIssuerCountry: 'US',
  ipCountry: 'US',
  isHighRiskRegion: false,
  velocityFlag: false,
};

describe('computeRiskScore — industry weights', () => {
  test('GROCERY contributes +0', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'GROCERY' })).toBe(0);
  });

  test('ELECTRONICS contributes +15', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'ELECTRONICS' })).toBe(15);
  });

  test('GAMING contributes +25', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'GAMING' })).toBe(25);
  });

  test('CRYPTO contributes +40', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'CRYPTO' })).toBe(40);
  });

  test('FASHION contributes +10', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'FASHION' })).toBe(10);
  });

  test('CLOTHING contributes +8', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'CLOTHING' })).toBe(8);
  });

  test('SUBSCRIPTION_SERVICES contributes +20', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'SUBSCRIPTION_SERVICES' })).toBe(20);
  });

  test('TRAVEL contributes +30', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'TRAVEL' })).toBe(30);
  });

  test('ROOM_BOOKING contributes +35', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'ROOM_BOOKING' })).toBe(35);
  });

  test('OTHERS contributes +18', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'OTHERS' })).toBe(18);
  });

  test('unrecognized industryVector throws rather than defaulting to 0', () => {
    expect(() =>
      computeRiskScore({ ...baseInput, industryVector: 'AUTOMOTIVE' })
    ).toThrow(/unrecognized industryVector/);
  });

  test('missing industryVector throws', () => {
    expect(() =>
      computeRiskScore({ ...baseInput, industryVector: undefined })
    ).toThrow(/unrecognized industryVector/);
  });
});

describe('computeRiskScore — geographic weight', () => {
  test('matching card issuer / IP country contributes +0', () => {
    const score = computeRiskScore({
      ...baseInput,
      cardIssuerCountry: 'US',
      ipCountry: 'US',
      isHighRiskRegion: false,
    });
    expect(score).toBe(0);
  });

  test('mismatch alone contributes +20', () => {
    const score = computeRiskScore({
      ...baseInput,
      cardIssuerCountry: 'US',
      ipCountry: 'FR',
      isHighRiskRegion: false,
    });
    expect(score).toBe(20);
  });

  test('mismatch + high-risk region STACK to +35 (20 + 15), not either/or', () => {
    const score = computeRiskScore({
      ...baseInput,
      cardIssuerCountry: 'US',
      ipCountry: 'FR',
      isHighRiskRegion: true,
    });
    expect(score).toBe(35);
  });

  test('high-risk region alone (no mismatch) contributes +15', () => {
    const score = computeRiskScore({
      ...baseInput,
      cardIssuerCountry: 'US',
      ipCountry: 'US',
      isHighRiskRegion: true,
    });
    expect(score).toBe(15);
  });
});

describe('computeRiskScore — velocity weight', () => {
  test('velocityFlag false contributes +0', () => {
    expect(computeRiskScore({ ...baseInput, velocityFlag: false })).toBe(0);
  });

  test('velocityFlag true contributes +35', () => {
    expect(computeRiskScore({ ...baseInput, velocityFlag: true })).toBe(35);
  });
});

describe('computeRiskScore — refund weight', () => {
  test('refundFlag omitted (undefined) contributes +0 — identical to every caller written before this flag existed', () => {
    expect(computeRiskScore({ ...baseInput })).toBe(0);
  });

  test('refundFlag false contributes +0', () => {
    expect(computeRiskScore({ ...baseInput, refundFlag: false })).toBe(0);
  });

  test('refundFlag true contributes +20', () => {
    expect(computeRiskScore({ ...baseInput, refundFlag: true })).toBe(20);
  });
});

describe('computeRiskScore — clamping', () => {
  test('worst case (CRYPTO + mismatch + high-risk + velocity + refund = 130 raw) clamps to exactly 100', () => {
    const score = computeRiskScore({
      industryVector: 'CRYPTO',
      cardIssuerCountry: 'US',
      ipCountry: 'FR',
      isHighRiskRegion: true,
      velocityFlag: true,
      refundFlag: true,
    });
    expect(score).toBe(100);
  });
});

describe('getTierForScore — boundaries', () => {
  test('score 30 is LOW (top of LOW range)', () => {
    expect(getTierForScore(30).tier).toBe('LOW');
  });

  test('score 31 is MEDIUM (bottom of MEDIUM range)', () => {
    expect(getTierForScore(31).tier).toBe('MEDIUM');
  });

  test('score 65 is MEDIUM (top of MEDIUM range)', () => {
    expect(getTierForScore(65).tier).toBe('MEDIUM');
  });

  test('score 66 is HIGH (bottom of HIGH range)', () => {
    expect(getTierForScore(66).tier).toBe('HIGH');
  });

  test('LOW tier returns the correct split/hold-duration table row', () => {
    expect(getTierForScore(0)).toEqual({
      tier: 'LOW',
      liquidPercent: 95,
      reservePercent: 5,
      holdDurationMs: 259200000,
    });
  });

  test('MEDIUM tier returns the correct split/hold-duration table row', () => {
    expect(getTierForScore(50)).toEqual({
      tier: 'MEDIUM',
      liquidPercent: 85,
      reservePercent: 15,
      holdDurationMs: 432000000,
    });
  });

  test('HIGH tier returns the correct split/hold-duration table row', () => {
    expect(getTierForScore(100)).toEqual({
      tier: 'HIGH',
      liquidPercent: 70,
      reservePercent: 30,
      holdDurationMs: 604800000,
    });
  });

  test('throws for score below 0', () => {
    expect(() => getTierForScore(-1)).toThrow(/must be a finite number in \[0, 100\]/);
  });

  test('throws for score above 100', () => {
    expect(() => getTierForScore(101)).toThrow(/must be a finite number in \[0, 100\]/);
  });
});

describe('resolveEffectiveTier', () => {
  test('no override: effective tier equals computed tier, wasOverridden is false', () => {
    const result = resolveEffectiveTier(20, null);
    expect(result).toEqual({
      effectiveTier: 'LOW',
      liquidPercent: 95,
      reservePercent: 5,
      holdDurationMs: 259200000,
      computedScore: 20,
      computedTier: 'LOW',
      wasOverridden: false,
    });
  });

  test('undefined override behaves the same as null', () => {
    const result = resolveEffectiveTier(20, undefined);
    expect(result.wasOverridden).toBe(false);
    expect(result.effectiveTier).toBe('LOW');
  });

  test('override present: effective tier is the override, computedScore/computedTier still correct', () => {
    const result = resolveEffectiveTier(20, 'HIGH');
    expect(result).toEqual({
      effectiveTier: 'HIGH',
      liquidPercent: 70,
      reservePercent: 30,
      holdDurationMs: 604800000,
      computedScore: 20,
      computedTier: 'LOW',
      wasOverridden: true,
    });
  });

  test('unrecognized override tier throws', () => {
    expect(() => resolveEffectiveTier(20, 'EXTREME')).toThrow(/unrecognized merchantOverrideTier/);
  });
});

describe('computeRiskScore — weightsConfig override (Risk Engine Configurator)', () => {
  test('omitting weightsConfig behaves exactly like the hardcoded defaults', () => {
    expect(computeRiskScore({ ...baseInput, industryVector: 'ELECTRONICS' })).toBe(15);
  });

  test('a custom industryWeights override changes the score', () => {
    const config = { industryWeights: { GROCERY: 0, ELECTRONICS: 50, GAMING: 25, CRYPTO: 40 } };
    expect(computeRiskScore({ ...baseInput, industryVector: 'ELECTRONICS' }, config)).toBe(50);
  });

  test('a partial config (industryWeights only) still falls back to hardcoded geo/velocity weights', () => {
    const config = { industryWeights: { GROCERY: 0, ELECTRONICS: 15, GAMING: 25, CRYPTO: 40 } };
    const score = computeRiskScore(
      { industryVector: 'GROCERY', cardIssuerCountry: 'US', ipCountry: 'FR', isHighRiskRegion: false, velocityFlag: false },
      config
    );
    expect(score).toBe(20); // default GEO_MISMATCH_WEIGHT, untouched by the partial config
  });

  test('custom geoWeights override mismatch/high-risk stacking', () => {
    const config = { geoWeights: { mismatch: 10, highRiskRegion: 5 } };
    const score = computeRiskScore(
      { industryVector: 'GROCERY', cardIssuerCountry: 'US', ipCountry: 'FR', isHighRiskRegion: true, velocityFlag: false },
      config
    );
    expect(score).toBe(15); // 10 + 5, still additive/stacking with custom weights
  });

  test('custom velocityWeight override', () => {
    const config = { velocityWeight: 60 };
    expect(computeRiskScore({ ...baseInput, velocityFlag: true }, config)).toBe(60);
  });

  test('custom refundConfig.weight override', () => {
    const config = { refundConfig: { threshold: 15, weight: 45 } };
    expect(computeRiskScore({ ...baseInput, refundFlag: true }, config)).toBe(45);
  });

  test('a partial config without refundConfig still falls back to the hardcoded refund weight default', () => {
    const config = { velocityWeight: 60 };
    expect(computeRiskScore({ ...baseInput, refundFlag: true }, config)).toBe(20);
  });

  test('an unrecognized industryVector still throws even with a custom config', () => {
    const config = { industryWeights: { GROCERY: 0, ELECTRONICS: 15, GAMING: 25, CRYPTO: 40 } };
    expect(() => computeRiskScore({ ...baseInput, industryVector: 'AUTOMOTIVE' }, config)).toThrow(/unrecognized industryVector/);
  });

  test('a worst-case custom config still clamps to 100', () => {
    const config = {
      industryWeights: { GROCERY: 0, ELECTRONICS: 0, GAMING: 0, CRYPTO: 90 },
      geoWeights: { mismatch: 30, highRiskRegion: 30 },
      velocityWeight: 50,
    };
    const score = computeRiskScore(
      { industryVector: 'CRYPTO', cardIssuerCountry: 'US', ipCountry: 'FR', isHighRiskRegion: true, velocityFlag: true },
      config
    );
    expect(score).toBe(100);
  });
});

describe('getTierForScore — tierBoundaries override', () => {
  test('omitting tierBoundaries uses the default 30/65 split', () => {
    expect(getTierForScore(30).tier).toBe('LOW');
    expect(getTierForScore(31).tier).toBe('MEDIUM');
  });

  test('a custom tierBoundaries override shifts the LOW/MEDIUM boundary', () => {
    const boundaries = { lowMax: 40, mediumMax: 70 };
    expect(getTierForScore(40, boundaries).tier).toBe('LOW');
    expect(getTierForScore(41, boundaries).tier).toBe('MEDIUM');
    expect(getTierForScore(70, boundaries).tier).toBe('MEDIUM');
    expect(getTierForScore(71, boundaries).tier).toBe('HIGH');
  });

  test('liquid/reserve percentages and hold durations stay fixed even with custom boundaries', () => {
    const boundaries = { lowMax: 40, mediumMax: 70 };
    expect(getTierForScore(40, boundaries)).toEqual({
      tier: 'LOW',
      liquidPercent: 95,
      reservePercent: 5,
      holdDurationMs: 259200000,
    });
  });
});

describe('resolveEffectiveTier — tierBoundaries override', () => {
  test('a custom tierBoundaries override is forwarded to the computed (non-overridden) tier', () => {
    const result = resolveEffectiveTier(35, null, { lowMax: 40, mediumMax: 70 });
    expect(result.computedTier).toBe('LOW');
    expect(result.effectiveTier).toBe('LOW');
  });

  test('an admin merchantOverrideTier still wins even with custom tierBoundaries', () => {
    const result = resolveEffectiveTier(35, 'HIGH', { lowMax: 40, mediumMax: 70 });
    expect(result.effectiveTier).toBe('HIGH');
    expect(result.computedTier).toBe('LOW');
    expect(result.wasOverridden).toBe(true);
  });
});

describe('checkVelocity', () => {
  test('cardFingerprint must be provided', async () => {
    await expect(checkVelocity('', async () => 5)).rejects.toThrow(/cardFingerprint/);
  });

  test('recentTransactionLookupFn must be a function', async () => {
    await expect(checkVelocity('fp_abc123', null)).rejects.toThrow(/recentTransactionLookupFn/);
  });

  test('count of 3 (not strictly greater than 3) returns false', async () => {
    const mockLookup = jest.fn().mockResolvedValue(3);
    const result = await checkVelocity('fp_abc123', mockLookup);
    expect(result).toBe(false);
    expect(mockLookup).toHaveBeenCalledTimes(1);
  });

  test('count of 4 (strictly greater than 3) returns true', async () => {
    const mockLookup = jest.fn().mockResolvedValue(4);
    const result = await checkVelocity('fp_abc123', mockLookup);
    expect(result).toBe(true);
  });

  test('passes a 60-second window ending at "now" to the lookup function', async () => {
    const mockLookup = jest.fn().mockResolvedValue(0);
    const before = Date.now();
    await checkVelocity('fp_abc123', mockLookup);
    const after = Date.now();

    const [fingerprint, windowStartMs, windowEndMs] = mockLookup.mock.calls[0];
    expect(fingerprint).toBe('fp_abc123');
    expect(windowEndMs - windowStartMs).toBe(60000);
    expect(windowEndMs).toBeGreaterThanOrEqual(before);
    expect(windowEndMs).toBeLessThanOrEqual(after);
  });
});

describe('checkRefundRate', () => {
  test('merchantId must be provided', async () => {
    await expect(checkRefundRate('', async () => 20)).rejects.toThrow(/merchantId/);
  });

  test('recentRefundLookupFn must be a function', async () => {
    await expect(checkRefundRate('m1', null)).rejects.toThrow(/recentRefundLookupFn/);
  });

  test('count of 15 (not strictly greater than 15) returns false with the default threshold', async () => {
    const mockLookup = jest.fn().mockResolvedValue(15);
    const result = await checkRefundRate('m1', mockLookup);
    expect(result).toBe(false);
    expect(mockLookup).toHaveBeenCalledTimes(1);
  });

  test('count of 16 (strictly greater than 15) returns true with the default threshold', async () => {
    const mockLookup = jest.fn().mockResolvedValue(16);
    const result = await checkRefundRate('m1', mockLookup);
    expect(result).toBe(true);
  });

  test('a custom refundThreshold is honored', async () => {
    const mockLookup = jest.fn().mockResolvedValue(6);
    expect(await checkRefundRate('m1', mockLookup, 5)).toBe(true);
    expect(await checkRefundRate('m1', mockLookup, 6)).toBe(false);
  });

  test('passes a 7-day window ending at "now" to the lookup function', async () => {
    const mockLookup = jest.fn().mockResolvedValue(0);
    const before = Date.now();
    await checkRefundRate('m1', mockLookup);
    const after = Date.now();

    const [merchantId, windowStartMs, windowEndMs] = mockLookup.mock.calls[0];
    expect(merchantId).toBe('m1');
    expect(windowEndMs - windowStartMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(windowEndMs).toBeGreaterThanOrEqual(before);
    expect(windowEndMs).toBeLessThanOrEqual(after);
  });
});
