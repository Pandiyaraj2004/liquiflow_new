import { Router } from 'express';
import { db as defaultDb } from '../config/firebaseAdmin.js';
import { getPlatformSettings } from '../services/platformSettingsService.js';

// No auth required — "is the platform in maintenance mode" is not
// sensitive information, and the merchant frontend needs it unauthenticated-
// accessible to show a banner before/regardless of login. Converted to the
// createXRoutes({db}) factory pattern (matching every other route file in
// this codebase) specifically so this new Firestore-backed lookup is
// testable with a FakeFirestore, unlike the previous static-response-only
// version of this file.
export function createHealthRoutes({ db }) {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const settings = await getPlatformSettings(db);
      res.status(200).json({
        status: 'OK',
        service: 'liquiflow-backend',
        timestamp: new Date().toISOString(),
        maintenanceMode: settings.maintenanceMode,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createHealthRoutes({ db: defaultDb });
