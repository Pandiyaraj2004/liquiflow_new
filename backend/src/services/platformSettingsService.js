import { logAdminAction } from './auditLogService.js';

const PLATFORM_CONFIG_DOC_ID = 'global';
export const MAX_PLATFORM_FEE_PERCENT = 10;
const DEFAULT_SETTINGS = { platformFeePercent: 2, defaultVaultMaturityDays: 3, maintenanceMode: false };

function validateParams(params) {
  const p = params || {};

  if (
    typeof p.platformFeePercent !== 'number' ||
    !Number.isFinite(p.platformFeePercent) ||
    p.platformFeePercent < 0 ||
    p.platformFeePercent > MAX_PLATFORM_FEE_PERCENT
  ) {
    throw new Error(
      `updatePlatformSettings: platformFeePercent must be a number in [0, ${MAX_PLATFORM_FEE_PERCENT}], got ${p.platformFeePercent}.`
    );
  }
  if (
    typeof p.defaultVaultMaturityDays !== 'number' ||
    !Number.isFinite(p.defaultVaultMaturityDays) ||
    p.defaultVaultMaturityDays <= 0
  ) {
    throw new Error(
      `updatePlatformSettings: defaultVaultMaturityDays must be a positive number, got ${p.defaultVaultMaturityDays}.`
    );
  }
  if (typeof p.maintenanceMode !== 'boolean') {
    throw new Error(`updatePlatformSettings: maintenanceMode must be a boolean, got ${p.maintenanceMode}.`);
  }
  if (!p.actorId || typeof p.actorId !== 'string') {
    throw new Error('updatePlatformSettings: actorId must be a non-empty string.');
  }

  return p;
}

/**
 * Writes to /system_configuration/global — the SAME document
 * systemConfigService.js's getPlatformFeePercent() already reads
 * platformFeePercent from (Step 8, with its existing fallback default of
 * 2 if the doc/field is unset). This endpoint is the first real write
 * path populating that value; no change to systemConfigService.js itself
 * was needed, since it already accepted platformFeePercent as a
 * looked-up value rather than a hardcoded constant — settlementService.js
 * receives platformFeePercent as an injected parameter from
 * transactionRoutes.js's call to getPlatformFeePercent(db), so this write
 * path composes correctly with zero Phase 2 code changes.
 *
 * maintenanceMode is now live: transactionRoutes.js's POST /capture reads
 * getPlatformSettings(db) and returns 503 when it's true, and
 * CoreCommandDashboard/TransactionSandbox surface a maintenance banner
 * from the same flag via GET /api/admin/settings.
 *
 * defaultVaultMaturityDays is intentionally NOT wired into vaultService.js
 * — CLAUDE.md's tier table (T+3/T+5/T+7 by computed/effective risk tier)
 * is the fixed, spec-mandated source of hold durations, and a single flat
 * "default days" admin setting has no correct way to override a per-tier
 * table without contradicting that invariant. This field is persisted and
 * fully readable/auditable (matching the Risk Engine Configurator's
 * `isDefault`-style transparency) but its own name is honestly the
 * platform's DISPLAYED default expectation for onboarding/support
 * purposes, not a value any Phase 2 financial code path consults.
 *
 * Uses a full document overwrite (not a merge) — safe because nothing
 * else in this codebase writes to /system_configuration/global besides
 * this function and getPlatformFeePercent's read.
 */
/**
 * Read-only getter — the counterpart to updatePlatformSettings, and the
 * ONLY place maintenanceMode's live-blocking check
 * (transactionRoutes.js's POST /capture) or the Platform Settings page's
 * pre-fill should read this document from. Returns the same
 * DEFAULT_SETTINGS shape getPlatformFeePercent() already implicitly
 * assumes (2%) if no admin has ever saved settings, so a fresh install
 * behaves identically whether or not this endpoint has ever been called.
 */
export async function getPlatformSettings(db) {
  const snapshot = await db.collection('system_configuration').doc(PLATFORM_CONFIG_DOC_ID).get();
  if (!snapshot.exists) {
    return { ...DEFAULT_SETTINGS, isDefault: true };
  }
  const { platformFeePercent, defaultVaultMaturityDays, maintenanceMode } = snapshot.data();
  return {
    platformFeePercent: platformFeePercent ?? DEFAULT_SETTINGS.platformFeePercent,
    defaultVaultMaturityDays: defaultVaultMaturityDays ?? DEFAULT_SETTINGS.defaultVaultMaturityDays,
    maintenanceMode: maintenanceMode ?? DEFAULT_SETTINGS.maintenanceMode,
    isDefault: false,
  };
}

export async function updatePlatformSettings(db, params) {
  const { platformFeePercent, defaultVaultMaturityDays, maintenanceMode, actorId } = validateParams(params);

  const configRef = db.collection('system_configuration').doc(PLATFORM_CONFIG_DOC_ID);

  return db.runTransaction(async (transaction) => {
    const existingSnap = await transaction.get(configRef);
    const before = existingSnap.exists ? existingSnap.data() : null;

    const settingsDoc = {
      platformFeePercent,
      defaultVaultMaturityDays,
      maintenanceMode,
      updatedAt: new Date(),
    };
    transaction.set(configRef, settingsDoc);

    await logAdminAction(db, {
      actorId,
      actionType: 'ADMIN_PLATFORM_SETTINGS_UPDATE',
      targetId: PLATFORM_CONFIG_DOC_ID,
      beforeState: before,
      afterState: settingsDoc,
      transaction,
    });

    return settingsDoc;
  });
}
