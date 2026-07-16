import { readFileSync } from 'fs';
import path from 'path';
import { env } from '../config/env.js';

// process.cwd() rather than an import.meta.url-derived __dirname: this
// backend is always started with backend/ as the working directory (npm
// run dev/start, and Jest itself, both per package.json convention already
// relied on elsewhere — e.g. env.js's dotenv/config resolving .env the
// same way), and import.meta is not supported by this project's Babel/
// Jest transform (confirmed — it broke every test importing this file's
// call chain with "Cannot use 'import.meta' outside a module").
// Read once at module load, not per-request — the version doesn't change
// while the process is running.
const { version: SYSTEM_VERSION } = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8'));

// There is no per-admin Firestore document (CLAUDE.md invariant #7: admin
// isolation — admin identity/credentials never live in Firestore). The one
// genuinely low-sensitivity piece of admin state that benefits from
// persisting across restarts — the profile photo URL — lives in
// /system_configuration/adminProfile instead of a new top-level
// collection, since /system_configuration already holds platform-wide
// (not per-tenant) settings and this is conceptually the same kind of
// singleton config, not a credential.
const ADMIN_PROFILE_DOC_PATH = ['system_configuration', 'adminProfile'];

/**
 * Assembles the Admin Profile page's full shape: username/name/email/role/
 * systemVersion are env-var/package.json derived (there is no Firestore
 * record of "the admin" to read them from); lastLogin comes from the most
 * recent ADMIN_LOGIN_SUCCESS entry this session's login route now writes
 * to /system_audit_logs; accountStatus is always ACTIVE — the hardcoded
 * credential model has no suspended/pending state for the single shared
 * admin identity, unlike a merchant account.
 */
export async function getAdminProfile(db) {
  const profileDoc = await db.collection(ADMIN_PROFILE_DOC_PATH[0]).doc(ADMIN_PROFILE_DOC_PATH[1]).get();

  // lastLogin is a nice-to-have, not core identity — isolated in its own
  // try/catch so a transient Firestore error (or, before
  // firestore.indexes.json is deployed, a missing composite index) drops
  // just this one field to null instead of 500ing the entire profile page,
  // which otherwise doesn't depend on this query at all.
  let lastLogin = null;
  try {
    const lastLoginSnap = await db
      .collection('system_audit_logs')
      .where('actionType', '==', 'ADMIN_LOGIN_SUCCESS')
      .orderBy('timestamp', 'desc')
      .limit(1)
      .get();
    lastLogin = lastLoginSnap.empty ? null : lastLoginSnap.docs[0].data().timestamp;
  } catch (err) {
    console.warn('[adminProfileService] lastLogin lookup failed, returning null:', err.message);
  }

  return {
    username: env.ROOT_ADMIN_ACCESS_ID,
    name: env.ADMIN_DISPLAY_NAME,
    email: env.ADMIN_EMAIL,
    role: 'ADMIN',
    accountStatus: 'ACTIVE',
    systemVersion: SYSTEM_VERSION,
    lastLogin,
    photoUrl: profileDoc.exists ? profileDoc.data().photoUrl ?? null : null,
  };
}

export async function setAdminProfilePhoto(db, photoUrl) {
  await db
    .collection(ADMIN_PROFILE_DOC_PATH[0])
    .doc(ADMIN_PROFILE_DOC_PATH[1])
    .set({ photoUrl, updatedAt: new Date() }, { merge: true });
  return { photoUrl };
}
