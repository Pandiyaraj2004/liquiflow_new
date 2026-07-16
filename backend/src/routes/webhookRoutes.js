import { Router } from 'express';
import { db as defaultDb } from '../config/firebaseAdmin.js';
import { requireMerchantAuth, requireAdminAuth } from '../middleware/authMiddleware.js';
import {
  createWebhookSubscription,
  listWebhookSubscriptions,
  deleteWebhookSubscription,
  listAllWebhookSubscriptions,
  VALID_WEBHOOK_EVENTS,
} from '../services/webhookService.js';

function validateCreateBody(body) {
  const errors = [];
  const b = body || {};
  if (!b.url || typeof b.url !== 'string') {
    errors.push({ field: 'url', message: 'url is required and must be a non-empty string.' });
  } else {
    try {
      const parsed = new URL(b.url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error();
    } catch {
      errors.push({ field: 'url', message: 'url must be a valid http(s) URL.' });
    }
  }
  if (!Array.isArray(b.events) || b.events.length === 0) {
    errors.push({ field: 'events', message: 'events is required and must be a non-empty array.' });
  } else {
    const invalid = b.events.filter((e) => !VALID_WEBHOOK_EVENTS.includes(e));
    if (invalid.length > 0) {
      errors.push({
        field: 'events',
        message: `Unrecognized event(s): ${invalid.join(', ')}. Must be one of ${VALID_WEBHOOK_EVENTS.join(', ')}.`,
      });
    }
  }
  return errors;
}

export function createWebhookRoutes({ db }) {
  const router = Router();

  // GET /api/webhooks — merchant's own subscriptions, secret always masked.
  router.get('/', requireMerchantAuth, async (req, res, next) => {
    try {
      const items = await listWebhookSubscriptions(db, req.merchant.uid);
      return res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/webhooks — registers a subscription. The plaintext secret
  // is returned ONLY in this response, never again — the client must show
  // it to the merchant once and tell them to copy it now.
  router.post('/', requireMerchantAuth, async (req, res, next) => {
    try {
      const validationErrors = validateCreateBody(req.body);
      if (validationErrors.length > 0) {
        return res.status(400).json({ message: 'Validation failed.', errors: validationErrors });
      }
      const { url, events } = req.body;
      const result = await createWebhookSubscription(db, { merchantId: req.merchant.uid, url, events });
      return res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/webhooks/:webhookId — ownership-checked (404, not 403, if
  // it belongs to someone else, matching this codebase's established
  // not-403 pattern for ownership mismatches).
  router.delete('/:webhookId', requireMerchantAuth, async (req, res, next) => {
    try {
      await deleteWebhookSubscription(db, { webhookId: req.params.webhookId, merchantId: req.merchant.uid });
      return res.status(204).send();
    } catch (err) {
      if (/not found/.test(err.message)) {
        return res.status(404).json({ message: 'Webhook subscription not found.' });
      }
      next(err);
    }
  });

  // GET /api/webhooks/admin/all — admin-only cross-merchant view backing
  // the Webhook Dispatch Registry page. Mounted under the same /webhooks
  // router (not /admin) since it's the same resource, just a wider-scope
  // read — matches this codebase's existing pattern of one shared route
  // branching on caller role (see ticketRoutes.js's GET /).
  router.get('/admin/all', requireAdminAuth, async (req, res, next) => {
    try {
      const items = await listAllWebhookSubscriptions(db);
      return res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createWebhookRoutes({ db: defaultDb });
