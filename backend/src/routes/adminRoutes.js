import { Router } from 'express';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { env } from '../config/env.js';
import { db as defaultDb, bucket as defaultBucket } from '../config/firebaseAdmin.js';
import { requireAdminAuth } from '../middleware/authMiddleware.js';
import { processChargeback } from '../services/chargebackService.js';
import { processRefund } from '../services/refundService.js';
import { logAdminAction, listAuditLogs } from '../services/auditLogService.js';
import { getAdminProfile, setAdminProfilePhoto } from '../services/adminProfileService.js';
import { dispatchWebhookEvent } from '../services/webhookService.js';

const uploadAdminPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)) {
      return cb(new Error('Only PNG, JPEG, WEBP, or GIF images are allowed.'));
    }
    cb(null, true);
  },
});
import {
  listMerchantsForAdmin,
  updateMerchantAccountStatus,
  updateMerchantTierOverride,
} from '../services/merchantAdminService.js';
import { updateRiskConfig, getRiskConfig, validateRiskConfigBody } from '../services/riskConfigService.js';
import { listRefundQueue, denyRefund } from '../services/refundQueueService.js';
import { executeSettlementBatch, previewSettlementBatch } from '../services/settlementBatchService.js';
import { computeAdminAnalytics } from '../services/adminAnalyticsService.js';
import { updatePlatformSettings, getPlatformSettings, MAX_PLATFORM_FEE_PERCENT } from '../services/platformSettingsService.js';
import { sweepMaturedCapsules } from '../services/vaultService.js';

function parsePagination(query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
  return { limit, offset };
}

function validateChargebackBody(body) {
  const errors = [];
  const b = body || {};

  if (!b.transactionId || typeof b.transactionId !== 'string') {
    errors.push({ field: 'transactionId', message: 'transactionId is required and must be a non-empty string.' });
  }
  if (
    b.disputeAmount !== undefined &&
    b.disputeAmount !== null &&
    (typeof b.disputeAmount !== 'number' || !Number.isFinite(b.disputeAmount) || b.disputeAmount <= 0)
  ) {
    errors.push({ field: 'disputeAmount', message: 'disputeAmount, if provided, must be a positive number.' });
  }
  if (b.reason !== undefined && b.reason !== null && typeof b.reason !== 'string') {
    errors.push({ field: 'reason', message: 'reason, if provided, must be a string.' });
  }
  if (!b.idempotencyKey || typeof b.idempotencyKey !== 'string') {
    errors.push({ field: 'idempotencyKey', message: 'idempotencyKey is required and must be a non-empty string.' });
  }

  return errors;
}

// ---- 1. Merchant Manager — status control ----
const STATUS_ALLOWLIST = ['accountStatus', 'reason'];
const VALID_ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED'];

function validateStatusBody(body) {
  const errors = [];
  const b = body || {};
  const disallowed = Object.keys(b).filter((k) => !STATUS_ALLOWLIST.includes(k));
  if (disallowed.length > 0) {
    errors.push({
      field: disallowed.join(', '),
      message: `Only ${STATUS_ALLOWLIST.join(', ')} may be set on this route — rejected: ${disallowed.join(', ')}.`,
    });
  }
  if (!b.accountStatus || !VALID_ACCOUNT_STATUSES.includes(b.accountStatus)) {
    errors.push({ field: 'accountStatus', message: `accountStatus is required and must be one of ${VALID_ACCOUNT_STATUSES.join(', ')}.` });
  }
  if (!b.reason || typeof b.reason !== 'string') {
    errors.push({ field: 'reason', message: 'reason is required and must be a non-empty string.' });
  }
  return errors;
}

// ---- 2. Merchant Configuration — tier override ----
// tierOverride is a field DISTINCT from currentRiskTier — see
// merchantAdminService.js's updateMerchantTierOverride doc comment for why
// (currentRiskTier is the onboarding-time computed baseline and is never
// null, so it can't double as the "null means no override" signal
// riskEngine.resolveEffectiveTier needs).
const VALID_TIER_OVERRIDE_VALUES = ['LOW', 'MEDIUM', 'HIGH', null];

function validateTierOverrideBody(body) {
  const errors = [];
  const b = body || {};
  const disallowed = Object.keys(b).filter((k) => k !== 'tierOverride');
  if (disallowed.length > 0) {
    errors.push({
      field: disallowed.join(', '),
      message: `Only tierOverride may be set on this route — rejected: ${disallowed.join(', ')}.`,
    });
  }
  if (!('tierOverride' in b) || !VALID_TIER_OVERRIDE_VALUES.includes(b.tierOverride)) {
    errors.push({ field: 'tierOverride', message: 'tierOverride is required and must be LOW, MEDIUM, HIGH, or null.' });
  }
  return errors;
}

// ---- 4. Refund Queue — approve/deny body validation ----
function validateApproveBody(body) {
  const errors = [];
  const b = body || {};
  if (typeof b.refundAmount !== 'number' || !Number.isFinite(b.refundAmount) || b.refundAmount <= 0) {
    errors.push({ field: 'refundAmount', message: 'refundAmount is required and must be a positive number.' });
  }
  if (b.reason !== undefined && b.reason !== null && typeof b.reason !== 'string') {
    errors.push({ field: 'reason', message: 'reason, if provided, must be a string.' });
  }
  if (!b.idempotencyKey || typeof b.idempotencyKey !== 'string') {
    errors.push({ field: 'idempotencyKey', message: 'idempotencyKey is required and must be a non-empty string.' });
  }
  return errors;
}

function validateDenyBody(body) {
  const errors = [];
  const b = body || {};
  if (!b.reason || typeof b.reason !== 'string') {
    errors.push({ field: 'reason', message: 'reason is required and must be a non-empty string.' });
  }
  return errors;
}

// ---- 5. Settlement Engine ----
function validateSettlementBody(body) {
  const errors = [];
  const b = body || {};
  if (b.merchantIds !== undefined && !Array.isArray(b.merchantIds)) {
    errors.push({ field: 'merchantIds', message: 'merchantIds, if provided, must be an array of strings.' });
  }
  if (b.amounts !== undefined && (typeof b.amounts !== 'object' || b.amounts === null || Array.isArray(b.amounts))) {
    errors.push({ field: 'amounts', message: 'amounts, if provided, must be a plain object keyed by merchantId.' });
  }
  return errors;
}

// ---- 10. Platform Settings ----
function validateSettingsBody(body) {
  const errors = [];
  const b = body || {};
  if (
    typeof b.platformFeePercent !== 'number' ||
    !Number.isFinite(b.platformFeePercent) ||
    b.platformFeePercent < 0 ||
    b.platformFeePercent > MAX_PLATFORM_FEE_PERCENT
  ) {
    errors.push({
      field: 'platformFeePercent',
      message: `platformFeePercent is required and must be a number in [0, ${MAX_PLATFORM_FEE_PERCENT}].`,
    });
  }
  if (
    typeof b.defaultVaultMaturityDays !== 'number' ||
    !Number.isFinite(b.defaultVaultMaturityDays) ||
    b.defaultVaultMaturityDays <= 0
  ) {
    errors.push({ field: 'defaultVaultMaturityDays', message: 'defaultVaultMaturityDays is required and must be a positive number.' });
  }
  if (typeof b.maintenanceMode !== 'boolean') {
    errors.push({ field: 'maintenanceMode', message: 'maintenanceMode is required and must be a boolean.' });
  }
  return errors;
}

export function createAdminRoutes({ db, bucket }) {
  const router = Router();

  // POST /api/admin/login
  // Hardcoded credential check against env vars, entirely separate from
  // Firebase Authentication (CLAUDE.md invariant #7: admin isolation).
  // Logs BOTH outcomes to /system_audit_logs (spec section 17: "failures
  // log tracking metrics to system audit tables") — previously this route
  // never touched the audit log at all, so a real successful/failed login
  // left zero trace, and the Admin Profile page's "last login" had no data
  // to read. targetId is the submitted accessId (not a fixed "ADMIN"
  // constant) so a credential rotation is still traceable in the log.
  router.post('/login', async (req, res, next) => {
    try {
      const { accessId, accessToken } = req.body || {};

      if (accessId !== env.ROOT_ADMIN_ACCESS_ID || accessToken !== env.ROOT_ADMIN_ACCESS_TOKEN) {
        await logAdminAction(db, {
          actorId: typeof accessId === 'string' && accessId ? accessId : 'UNKNOWN',
          actionType: 'ADMIN_LOGIN_FAILURE',
          targetId: typeof accessId === 'string' && accessId ? accessId : 'UNKNOWN',
        });
        return res.status(401).json({ message: 'Invalid admin access credentials.' });
      }

      const token = jwt.sign({ role: 'ADMIN' }, env.JWT_SECRET, {
        expiresIn: env.JWT_EXPIRES_IN,
      });

      await logAdminAction(db, {
        actorId: accessId,
        actionType: 'ADMIN_LOGIN_SUCCESS',
        targetId: accessId,
      });

      res.status(200).json({ token });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/admin/session
  router.get('/session', requireAdminAuth, (req, res) => {
    res.status(200).json({ valid: true, role: req.admin.role });
  });

  // GET /api/admin/profile — Admin Profile page.
  router.get('/profile', requireAdminAuth, async (req, res, next) => {
    try {
      const profile = await getAdminProfile(db);
      return res.status(200).json(profile);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/profile/photo — same upload discipline as
  // POST /merchants/me/profile/photo (manual multer invocation so its
  // errors land in this try/catch as a clean 400, not a raw 500).
  router.post('/profile/photo', requireAdminAuth, async (req, res, next) => {
    try {
      await new Promise((resolve, reject) => {
        uploadAdminPhoto.single('photo')(req, res, (err) => (err ? reject(err) : resolve()));
      });

      if (!req.file) {
        return res.status(400).json({ message: 'No photo file provided (expected multipart field "photo").' });
      }

      const ext = req.file.mimetype.split('/')[1].replace('jpeg', 'jpg');
      const objectPath = `admin_profile_photos/${randomUUID()}.${ext}`;
      const fileRef = bucket.file(objectPath);
      await fileRef.save(req.file.buffer, { metadata: { contentType: req.file.mimetype }, public: true });

      const photoUrl = `https://storage.googleapis.com/${bucket.name}/${objectPath}`;
      const result = await setAdminProfilePhoto(db, photoUrl);
      return res.status(200).json(result);
    } catch (err) {
      if (/Only PNG, JPEG, WEBP, or GIF/.test(err.message)) {
        return res.status(400).json({ message: err.message });
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: 'Photo exceeds the 5MB size limit.' });
      }
      next(err);
    }
  });

  // ---- 6. Chargeback Simulator (Step 11's route, response formatting
  // extended only — chargebackService.js itself is untouched) ----
  // POST /api/admin/chargebacks
  router.post('/chargebacks', requireAdminAuth, async (req, res, next) => {
    try {
      const validationErrors = validateChargebackBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { transactionId, disputeAmount, reason, idempotencyKey } = req.body;

      const originalTxSnap = await db.collection('transactions').doc(transactionId).get();
      if (!originalTxSnap.exists) {
        return res.status(404).json({ message: 'Transaction not found.' });
      }

      const actorId = req.admin.role || 'ADMIN';

      const chargeback = await processChargeback(db, {
        transactionId,
        disputeAmount,
        reason,
        idempotencyKey,
        actorId,
      });

      // Simulator-friendly summary line — response formatting only, no
      // change to chargebackService.js's own logic or return value shape.
      const totalDrawn = chargeback.reserveDraw + chargeback.remainderDraw;
      const summary =
        chargeback.remainderDraw > 0
          ? `Clawed back $${totalDrawn.toFixed(2)} — $${chargeback.reserveDraw.toFixed(2)} from reserve, $${chargeback.remainderDraw.toFixed(2)} from available liquid.`
          : `Clawed back $${chargeback.reserveDraw.toFixed(2)} entirely from reserve.`;

      if (!chargeback.wasIdempotentReplay) {
        dispatchWebhookEvent(db, {
          merchantId: originalTxSnap.data().merchantId,
          event: 'chargeback.received',
          data: {
            originalTransactionId: chargeback.originalTransactionId,
            chargebackTransactionId: chargeback.chargebackTransactionId,
            reserveDraw: chargeback.reserveDraw,
            remainderDraw: chargeback.remainderDraw,
          },
        }).catch((err) => console.warn(`[adminRoutes] webhook dispatch failed: ${err.message}`));
      }

      const statusCode = chargeback.wasIdempotentReplay ? 200 : 201;
      return res.status(statusCode).json({
        chargebackTransactionId: chargeback.chargebackTransactionId,
        originalTransactionId: chargeback.originalTransactionId,
        reserveDraw: chargeback.reserveDraw,
        remainderDraw: chargeback.remainderDraw,
        newAvailableLiquid: chargeback.newAvailableLiquid,
        newLockedEscrow: chargeback.newLockedEscrow,
        wasIdempotentReplay: chargeback.wasIdempotentReplay,
        summary,
      });
    } catch (err) {
      if (/original transaction .* not found/.test(err.message)) {
        return res.status(404).json({ message: 'Transaction not found.' });
      }
      if (/is not eligible for chargeback/.test(err.message)) {
        return res.status(409).json({ message: err.message });
      }
      if (/exceeds the original transaction's amountGross/.test(err.message)) {
        return res.status(400).json({ message: err.message });
      }
      next(err);
    }
  });

  // ---- 1. Merchant Manager ----

  // GET /api/admin/merchants
  router.get('/merchants', requireAdminAuth, async (req, res, next) => {
    try {
      const { accountStatus, industryVector } = req.query;
      const { limit, offset } = parsePagination(req.query);
      const result = await listMerchantsForAdmin(db, { accountStatus, industryVector, limit, offset });
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/admin/merchants/:merchantId/status
  router.patch('/merchants/:merchantId/status', requireAdminAuth, async (req, res, next) => {
    try {
      const { merchantId } = req.params;
      const validationErrors = validateStatusBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { accountStatus, reason } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const merchant = await updateMerchantAccountStatus(db, { merchantId, accountStatus, reason, actorId });
      return res.status(200).json(merchant);
    } catch (err) {
      if (/not found/.test(err.message)) {
        return res.status(404).json({ message: 'Merchant not found.' });
      }
      next(err);
    }
  });

  // ---- 2. Merchant Configuration (per-merchant tier override) ----

  // PATCH /api/admin/merchants/:merchantId/tier-override
  router.patch('/merchants/:merchantId/tier-override', requireAdminAuth, async (req, res, next) => {
    try {
      const { merchantId } = req.params;
      const validationErrors = validateTierOverrideBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { tierOverride } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const merchant = await updateMerchantTierOverride(db, { merchantId, tierOverride, actorId });
      return res.status(200).json(merchant);
    } catch (err) {
      if (/not found/.test(err.message)) {
        return res.status(404).json({ message: 'Merchant not found.' });
      }
      next(err);
    }
  });

  // ---- 3. Risk Engine Configurator ----
  // Persisted weights ARE live: transactionRoutes.js's POST /capture reads
  // getRiskConfig(db) on every real transaction and passes it through to
  // riskEngine.js's computeRiskScore/resolveEffectiveTier, which use it in
  // place of their hardcoded defaults when a config exists.

  // PUT /api/admin/risk-config
  router.put('/risk-config', requireAdminAuth, async (req, res, next) => {
    try {
      const validationErrors = validateRiskConfigBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { industryWeights, geoWeights, velocityWeight, tierBoundaries, refundConfig } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const config = await updateRiskConfig(db, { industryWeights, geoWeights, velocityWeight, tierBoundaries, refundConfig, actorId });
      return res.status(200).json({ ...config, liveInScoring: true });
    } catch (err) {
      next(err);
    }
  });

  // riskEngine.js's hardcoded constants (CLAUDE.md invariant #9's reference
  // tables) — the literal body GET returns when isDefault:true, AND the
  // backfill source when a PERSISTED config predates an industry/refundConfig
  // being added (e.g. an admin saved a config back when only GROCERY/
  // ELECTRONICS/GAMING/CRYPTO existed): merging over it, rather than
  // returning the persisted doc raw, keeps what the admin sees in sync with
  // what computeRiskScore actually resolves at scoring time (riskEngine.js's
  // own per-key ?? merge for the same reason).
  const RISK_CONFIG_DEFAULTS = {
    industryWeights: {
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
    },
    geoWeights: { mismatch: 20, highRiskRegion: 15 },
    velocityWeight: 35,
    refundConfig: { threshold: 15, weight: 20 },
    tierBoundaries: { lowMax: 30, mediumMax: 65 },
  };

  // GET /api/admin/risk-config — reads the current config back (or the
  // riskEngine.js hardcoded defaults, explicitly spelled out, if an admin
  // has never saved one) so the Risk Matrix Configurator page has
  // something real to pre-fill and display, not just a blank form.
  router.get('/risk-config', requireAdminAuth, async (req, res, next) => {
    try {
      const config = await getRiskConfig(db);
      if (config) {
        return res.status(200).json({
          ...config,
          industryWeights: { ...RISK_CONFIG_DEFAULTS.industryWeights, ...config.industryWeights },
          refundConfig: { ...RISK_CONFIG_DEFAULTS.refundConfig, ...config.refundConfig },
          isDefault: false,
        });
      }
      return res.status(200).json({ ...RISK_CONFIG_DEFAULTS, isDefault: true });
    } catch (err) {
      next(err);
    }
  });

  // ---- 4. Refund Queue ----

  // GET /api/admin/refunds/queue
  router.get('/refunds/queue', requireAdminAuth, async (req, res, next) => {
    try {
      const { limit, offset } = parsePagination(req.query);
      const result = await listRefundQueue(db, { limit, offset });
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/refunds/:transactionId/approve
  // Thin: validates, calls refundService.processRefund() directly (no
  // reimplemented liquidity check or balance logic), logs the action.
  router.post('/refunds/:transactionId/approve', requireAdminAuth, async (req, res, next) => {
    try {
      const { transactionId } = req.params;
      const validationErrors = validateApproveBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const originalTxSnap = await db.collection('transactions').doc(transactionId).get();
      if (!originalTxSnap.exists) {
        return res.status(404).json({ message: 'Transaction not found.' });
      }
      const merchantId = originalTxSnap.data().merchantId;
      const { refundAmount, reason, idempotencyKey } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const refund = await processRefund(db, { merchantId, transactionId, refundAmount, reason, idempotencyKey });

      await logAdminAction(db, {
        actorId,
        actionType: 'ADMIN_APPROVED_REFUND',
        targetId: transactionId,
        beforeState: { status: originalTxSnap.data().status },
        afterState: {
          status: 'REFUNDED',
          refundAmount: refund.refundAmount,
          newAvailableLiquid: refund.newAvailableLiquid,
        },
      });

      const statusCode = refund.wasIdempotentReplay ? 200 : 201;
      return res.status(statusCode).json(refund);
    } catch (err) {
      if (/is not eligible for refund/.test(err.message)) {
        return res.status(409).json({ message: err.message });
      }
      if (/exceeds availableLiquid|must exactly equal/.test(err.message)) {
        return res.status(422).json({ message: err.message });
      }
      next(err);
    }
  });

  // POST /api/admin/refunds/:transactionId/deny
  // No balance change, no refundService call — logs the denial and
  // notifies the merchant.
  router.post('/refunds/:transactionId/deny', requireAdminAuth, async (req, res, next) => {
    try {
      const { transactionId } = req.params;
      const validationErrors = validateDenyBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { reason } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const result = await denyRefund(db, { transactionId, reason, actorId });
      return res.status(200).json(result);
    } catch (err) {
      if (/not found/.test(err.message)) {
        return res.status(404).json({ message: 'Transaction not found.' });
      }
      next(err);
    }
  });

  // ---- 5. Settlement Engine (voluntary payout batch) ----
  // GET /api/admin/settlements/preview — what execute-batch WOULD do,
  // without doing it, so the Settlement Engine page has something real to
  // show before an admin commits to a payout run.
  router.get('/settlements/preview', requireAdminAuth, async (req, res, next) => {
    try {
      const preview = await previewSettlementBatch(db);
      return res.status(200).json(preview);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/settlements/execute-batch
  router.post('/settlements/execute-batch', requireAdminAuth, async (req, res, next) => {
    try {
      const validationErrors = validateSettlementBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { merchantIds, amounts } = req.body || {};
      const actorId = req.admin.role || 'ADMIN';

      const result = await executeSettlementBatch(db, { merchantIds, amounts, actorId });
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---- 8. Audit Logs ----
  // GET /api/admin/audit-logs — read-only, never writes.
  // /system_audit_logs is append-only (CLAUDE.md invariant #1).
  router.get('/audit-logs', requireAdminAuth, async (req, res, next) => {
    try {
      const { actionType, actorId, dateFrom, dateTo } = req.query;
      const { limit, offset } = parsePagination(req.query);
      const result = await listAuditLogs(db, { actionType, actorId, dateFrom, dateTo, limit, offset });
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---- 9. Analytics ----
  // GET /api/admin/analytics — live query-time aggregation (see
  // adminAnalyticsService.js header for the scale caveat).
  router.get('/analytics', requireAdminAuth, async (req, res, next) => {
    try {
      const analytics = await computeAdminAnalytics(db);
      return res.status(200).json(analytics);
    } catch (err) {
      next(err);
    }
  });

  // ---- 10. Platform Settings ----
  // GET /api/admin/settings — pre-fills the Platform Settings page with
  // real current values (or the documented defaults) rather than a blank
  // form; also the same read the merchant-facing maintenance banner uses.
  router.get('/settings', requireAdminAuth, async (req, res, next) => {
    try {
      const settings = await getPlatformSettings(db);
      return res.status(200).json(settings);
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/admin/settings
  router.put('/settings', requireAdminAuth, async (req, res, next) => {
    try {
      const validationErrors = validateSettingsBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }

      const { platformFeePercent, defaultVaultMaturityDays, maintenanceMode } = req.body;
      const actorId = req.admin.role || 'ADMIN';

      const settings = await updatePlatformSettings(db, {
        platformFeePercent,
        defaultVaultMaturityDays,
        maintenanceMode,
        actorId,
      });
      return res.status(200).json(settings);
    } catch (err) {
      next(err);
    }
  });

  // ---- 11. System Maintenance Check ----
  // POST /api/admin/system-check — the Global Systems Master's "Trigger
  // System Maintenance Check" button. Runs real diagnostics: a Firestore
  // round-trip, an on-demand vault maturity sweep (same code path the 60s
  // scheduler runs), and a platform-settings snapshot. Audit-logged like
  // every other admin action.
  router.post('/system-check', requireAdminAuth, async (req, res, next) => {
    try {
      const startedAt = Date.now();

      // Firestore connectivity: a real read against a known document path.
      let firestoreOk = true;
      let firestoreError = null;
      try {
        await db.collection('system_configuration').doc('platformSettings').get();
      } catch (err) {
        firestoreOk = false;
        firestoreError = err.message;
      }

      // On-demand maturity sweep — releases any capsule already past its
      // releaseDate right now instead of waiting for the next 60s tick.
      let sweep = null;
      let sweepError = null;
      try {
        sweep = await sweepMaturedCapsules(db);
      } catch (err) {
        sweepError = err.message;
      }

      const settings = await getPlatformSettings(db);

      const report = {
        firestoreOk,
        firestoreError,
        vaultSweep: sweep ? { released: sweep.released, failed: sweep.failed, remaining: sweep.remaining } : null,
        vaultSweepError: sweepError,
        maintenanceMode: settings.maintenanceMode,
        platformFeePercent: settings.platformFeePercent,
        durationMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString(),
      };

      await logAdminAction(db, {
        actorId: req.admin.role || 'ADMIN',
        actionType: 'ADMIN_SYSTEM_CHECK',
        targetId: 'PLATFORM',
        beforeState: null,
        afterState: report,
      });

      return res.status(200).json(report);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createAdminRoutes({ db: defaultDb, bucket: defaultBucket });
