// Risk engine error-handling philosophy: prefer throwing descriptive
// errors over silent defaults whenever a required input is missing or
// malformed. This is a financial risk-scoring path — an unhandled bad
// input (unrecognized industry, out-of-range score, etc.) must stop the
// transaction pipeline upstream, not quietly produce a wrong risk score.
// Do not casually add fallback defaults to work around a caller bug.

// CLAUDE.md invariant #9: score = industry weight + geographic
// discrepancy flag + velocity multiplier + refund-rate weight, additive
// only, capped 0-100. (Refund weight added as a 4th additive term —
// PAYMENT_FLOW.md's risk table updated in tandem, per invariant #9.)
const INDUSTRY_WEIGHTS = {
  GROCERY: 0,
  ELECTRONICS: 15,
  FASHION: 10,
  CLOTHING: 8,
  SUBSCRIPTION_SERVICES: 20,
  TRAVEL: 30,
  ROOM_BOOKING: 35,
  GAMING: 25,
  CRYPTO: 40,
  OTHERS: 18,
};

const GEO_MISMATCH_WEIGHT = 20;
const HIGH_RISK_REGION_WEIGHT = 15;
const VELOCITY_WEIGHT = 35;

const VELOCITY_WINDOW_MS = 60000;

// Refund Risk Matrix (Part 2): a merchant with more than REFUND_THRESHOLD_DEFAULT
// refunds in the trailing REFUND_WINDOW_MS window contributes
// REFUND_WEIGHT_DEFAULT to the additive score. Both are admin-configurable
// via the Risk Engine Configurator's refundConfig (riskConfigService.js) —
// these constants are only the fallback when no admin override exists,
// mirroring how VELOCITY_WEIGHT/INDUSTRY_WEIGHTS are overridden below.
const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const REFUND_THRESHOLD_DEFAULT = 15;
const REFUND_WEIGHT_DEFAULT = 20;

// CLAUDE.md reference table: tier -> liquid/reserve split + hold duration.
const TIER_TABLE = {
  LOW: { liquidPercent: 95, reservePercent: 5, holdDurationMs: 259200000 }, // T+3 days
  MEDIUM: { liquidPercent: 85, reservePercent: 15, holdDurationMs: 432000000 }, // T+5 days
  HIGH: { liquidPercent: 70, reservePercent: 30, holdDurationMs: 604800000 }, // T+7 days
};

/**
 * Function 1: computeRiskScore
 * Pure, synchronous. No Firestore access — callers pass in precomputed
 * flags (isHighRiskRegion, velocityFlag) so this stays fully unit-testable.
 *
 * `weightsConfig` (optional): the Risk Engine Configurator's persisted
 * override ({ industryWeights, geoWeights: { mismatch, highRiskRegion },
 * velocityWeight, refundConfig: { threshold, weight } }, per
 * riskConfigService.js's validated shape). Omit it (or pass
 * null/undefined) to use this module's hardcoded defaults — every
 * existing caller and test that doesn't pass a second argument gets
 * IDENTICAL behavior to before this parameter existed. This is what makes
 * the admin Risk Engine Configurator UI actually take effect on live
 * scoring: transactionRoutes.js fetches the current config once per
 * request and passes it through here, rather than this function ever
 * reading Firestore itself (which would break the "pure, synchronous, no
 * Firestore calls" contract this file's tests and callers depend on).
 *
 * `input.refundFlag` (optional, mirrors velocityFlag): the boolean result
 * of checkRefundRate() below. Omitting it (undefined, like every caller
 * written before this flag existed) is falsy and contributes +0, so
 * existing callers/tests are unaffected — see Function 5: checkRefundRate.
 */
export function computeRiskScore(input, weightsConfig) {
  const { industryVector, cardIssuerCountry, ipCountry, isHighRiskRegion, velocityFlag, refundFlag } =
    input || {};

  // Merged per-key (not a wholesale ?? swap) so an admin config saved
  // BEFORE an industry was added to INDUSTRY_WEIGHTS still resolves that
  // industry from the hardcoded default instead of throwing — the same
  // forward-compatibility guarantee geoWeights/velocityWeight/refundConfig
  // already get below via their own per-field ?? fallbacks. Without this,
  // a merchant onboarded with e.g. FASHION would hit "unrecognized
  // industryVector" the moment any admin had ever saved a config that
  // predates FASHION's addition to this table.
  const industryWeights = { ...INDUSTRY_WEIGHTS, ...weightsConfig?.industryWeights };
  const geoMismatchWeight = weightsConfig?.geoWeights?.mismatch ?? GEO_MISMATCH_WEIGHT;
  const highRiskRegionWeight = weightsConfig?.geoWeights?.highRiskRegion ?? HIGH_RISK_REGION_WEIGHT;
  const velocityWeightValue = weightsConfig?.velocityWeight ?? VELOCITY_WEIGHT;
  const refundWeightValue = weightsConfig?.refundConfig?.weight ?? REFUND_WEIGHT_DEFAULT;

  if (!industryVector || !(industryVector in industryWeights)) {
    throw new Error(
      `computeRiskScore: unrecognized industryVector "${industryVector}". Must be one of ${Object.keys(
        industryWeights
      ).join(', ')} — refusing to default to 0 to avoid under-scoring.`
    );
  }
  const industryWeight = industryWeights[industryVector];

  // Geographic weight: mismatch and high-risk region are independent,
  // additive flags — they STACK. A mismatched high-risk region adds both
  // weights together, not an either/or choice between the two.
  let geoWeight = 0;
  if (cardIssuerCountry !== ipCountry) {
    geoWeight += geoMismatchWeight;
  }
  if (isHighRiskRegion) {
    geoWeight += highRiskRegionWeight;
  }

  const velocityWeight = velocityFlag ? velocityWeightValue : 0;
  const refundWeight = refundFlag ? refundWeightValue : 0;

  const rawScore = industryWeight + geoWeight + velocityWeight + refundWeight;

  // Worst case (CRYPTO 40 + mismatch 20 + high-risk 15 + velocity 35 +
  // refund 20 = 130) exceeds 100 with the DEFAULT weights, so the clamp is
  // enforced here in code regardless of which weights are in effect — never
  // assume any weight table happens to top out at 100.
  const clamped = Math.min(100, Math.max(0, rawScore));

  return Math.round(clamped);
}

/**
 * Function 2: getTierForScore
 * Pure. Boundary reasoning: lowMax is the top of LOW, lowMax+1 is the
 * bottom of MEDIUM; mediumMax is the top of MEDIUM, mediumMax+1 is the
 * bottom of HIGH. Inclusive on both ends per CLAUDE.md's table (defaults
 * 30/65) — do not shift by one.
 *
 * `tierBoundaries` (optional): { lowMax, mediumMax } override from the
 * Risk Engine Configurator (riskConfigService.js validates mediumMax > lowMax
 * and both in (0, 100)); HIGH always ends at 100. Omit for the default
 * 30/65 boundaries — identical behavior to every existing caller/test.
 * The liquid/reserve percentages and hold durations themselves are NOT
 * admin-configurable — CLAUDE.md's tier table fixes those regardless of
 * where the score boundaries fall, so TIER_TABLE stays a hardcoded
 * constant here even when boundaries are overridden.
 */
export function getTierForScore(score, tierBoundaries) {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
    throw new Error(
      `getTierForScore: score must be a finite number in [0, 100], got ${score}.`
    );
  }

  const lowMax = tierBoundaries?.lowMax ?? 30;
  const mediumMax = tierBoundaries?.mediumMax ?? 65;

  let tier;
  if (score >= 0 && score <= lowMax) {
    tier = 'LOW';
  } else if (score <= mediumMax) {
    tier = 'MEDIUM';
  } else {
    tier = 'HIGH';
  }

  return { tier, ...TIER_TABLE[tier] };
}

/**
 * Function 3: resolveEffectiveTier
 * Applies an admin's manual tier override (Risk Engine Configurator) on
 * top of the computed score, while preserving the original computed
 * score/tier for the audit trail and analytics — an override must never
 * cause the real risk signal to be discarded.
 *
 * `tierBoundaries` (optional, forwarded to getTierForScore): see that
 * function's doc comment. Omit for the default 30/65 boundaries.
 */
export function resolveEffectiveTier(computedScore, merchantOverrideTier, tierBoundaries) {
  const computed = getTierForScore(computedScore, tierBoundaries);

  if (merchantOverrideTier === null || merchantOverrideTier === undefined) {
    return {
      effectiveTier: computed.tier,
      liquidPercent: computed.liquidPercent,
      reservePercent: computed.reservePercent,
      holdDurationMs: computed.holdDurationMs,
      computedScore,
      computedTier: computed.tier,
      wasOverridden: false,
    };
  }

  if (!(merchantOverrideTier in TIER_TABLE)) {
    throw new Error(
      `resolveEffectiveTier: unrecognized merchantOverrideTier "${merchantOverrideTier}". Must be one of ${Object.keys(
        TIER_TABLE
      ).join(', ')}, or null/undefined for no override.`
    );
  }

  const override = TIER_TABLE[merchantOverrideTier];

  return {
    effectiveTier: merchantOverrideTier,
    liquidPercent: override.liquidPercent,
    reservePercent: override.reservePercent,
    holdDurationMs: override.holdDurationMs,
    computedScore,
    computedTier: computed.tier,
    wasOverridden: true,
  };
}

/**
 * Function 4: checkVelocity
 * The one async, side-effecting function in this file. `cardFingerprint`
 * must be a salted hash / token reference — NEVER a raw PAN or full card
 * number. This module must never handle real card data, to keep PCI scope
 * minimal. `recentTransactionLookupFn` is injected rather than hardcoded
 * so Firestore access stays in the data layer and this stays testable
 * with a mock.
 */
export async function checkVelocity(cardFingerprint, recentTransactionLookupFn) {
  if (!cardFingerprint || typeof cardFingerprint !== 'string') {
    throw new Error('checkVelocity: cardFingerprint must be a non-empty string (salted hash/token).');
  }
  if (typeof recentTransactionLookupFn !== 'function') {
    throw new Error('checkVelocity: recentTransactionLookupFn must be an injected async function.');
  }

  const windowEndMs = Date.now();
  const windowStartMs = windowEndMs - VELOCITY_WINDOW_MS;

  const count = await recentTransactionLookupFn(cardFingerprint, windowStartMs, windowEndMs);

  // ">3 times in 60s" means the 4th occurrence trips the flag — strictly
  // greater than 3, not >= 3.
  return count > 3;
}

/**
 * Function 5: checkRefundRate
 * The Refund Risk Matrix's async, side-effecting helper — same design
 * pattern as Function 4 (checkVelocity) above: this function knows nothing
 * about Firestore. `recentRefundLookupFn` is injected so the actual query
 * (refundRateLookupService.js) stays in the data layer and this stays
 * testable with a mock, exactly like checkVelocity's recentTransactionLookupFn.
 *
 * `refundThreshold` (optional): the admin-configurable refundConfig.threshold
 * (riskConfigService.js). Omit it to use REFUND_THRESHOLD_DEFAULT (15) —
 * every caller that doesn't pass it gets identical behavior.
 *
 * Returns true only when the merchant's refund count in the trailing
 * REFUND_WINDOW_MS (7 days) is STRICTLY GREATER THAN the threshold — "more
 * than 15 refunds" means the 16th occurrence trips the flag, not the 15th.
 */
export async function checkRefundRate(merchantId, recentRefundLookupFn, refundThreshold) {
  if (!merchantId || typeof merchantId !== 'string') {
    throw new Error('checkRefundRate: merchantId must be a non-empty string.');
  }
  if (typeof recentRefundLookupFn !== 'function') {
    throw new Error('checkRefundRate: recentRefundLookupFn must be an injected async function.');
  }

  const threshold = refundThreshold ?? REFUND_THRESHOLD_DEFAULT;

  const windowEndMs = Date.now();
  const windowStartMs = windowEndMs - REFUND_WINDOW_MS;

  const count = await recentRefundLookupFn(merchantId, windowStartMs, windowEndMs);

  return count > threshold;
}
