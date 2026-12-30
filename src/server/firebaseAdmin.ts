/**
 * Server-Side Firebase Admin Initialization
 *
 * CRITICAL CONSTRAINTS:
 * 1. Strictly server-side (Node.js runtime). Never imported into browser bundles.
 * 2. Uses Google Application Default Credentials (ADC) provided by the Cloud Run runtime environment.
 * 3. Never requires or stores a private service-account JSON key file in the repository.
 * 4. Explicitly targets the canonical Firebase project: 'giglink-bf27b' (default database).
 * 5. Provides read-only querying capability for privileged backend aggregation (e.g. CEO metrics).
 */

import { getApps, initializeApp, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const STAGING_FIREBASE_PROJECT_ID = 'giglink-staging-44148';
const PRODUCTION_FIREBASE_PROJECT_ID = 'giglink-bf27b';

export function getTargetProjectId(): string {
  const target = process.env.GIGLINK_FIREBASE_TARGET;
  if (target && target !== 'production' && target !== 'staging') {
    throw new Error('GIGLINK_FIREBASE_TARGET must be either production or staging.');
  }

  const configuredProject = process.env.GIGLINK_FIREBASE_PROJECT_ID;
  const runtimeProject = process.env.GCLOUD_PROJECT;

  if (target === 'staging') {
    if (configuredProject && configuredProject !== STAGING_FIREBASE_PROJECT_ID) {
      throw new Error('Staging Admin SDK refused: configured project does not match the approved GigLink staging project.');
    }
    if (runtimeProject && runtimeProject !== STAGING_FIREBASE_PROJECT_ID) {
      throw new Error('Staging Admin SDK refused: GCLOUD_PROJECT does not match the staging project.');
    }
    return STAGING_FIREBASE_PROJECT_ID;
  }

  // A staging project must never be selected implicitly through GCLOUD_PROJECT.
  if (runtimeProject === STAGING_FIREBASE_PROJECT_ID || configuredProject === STAGING_FIREBASE_PROJECT_ID) {
    throw new Error('Staging Firebase requires explicit GIGLINK_FIREBASE_TARGET=staging.');
  }

  return runtimeProject || firebaseConfig.projectId || PRODUCTION_FIREBASE_PROJECT_ID;
}

let adminApp: App | null = null;
let adminDb: Firestore | null = null;
let adminAuth: Auth | null = null;
type IdentityEvidenceBucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;
let identityEvidenceBucket: IdentityEvidenceBucket | null = null;

export function getAdminApp(): App {
  if (!adminApp) {
    const existingApps = getApps();
    const targetProjectId = getTargetProjectId();
    if (existingApps.length > 0) {
      adminApp = existingApps[0];
      if (adminApp.options.projectId !== targetProjectId) {
        throw new Error('Firebase Admin SDK refused: initialized app project does not match the selected Firebase target.');
      }
    } else {
      adminApp = initializeApp({
        projectId: targetProjectId,
      });
    }
  }
  return adminApp;
}

export function getAdminAuth(): Auth {
  if (!adminAuth) {
    const app = getAdminApp();
    adminAuth = getAuth(app);
  }
  return adminAuth;
}

export function getAdminFirestore(): Firestore {
  if (!adminDb) {
    const app = getAdminApp();
    adminDb = getFirestore(app);
    // Explicitly configure settings if required
    adminDb.settings({
      ignoreUndefinedProperties: true,
    });
  }
  return adminDb;
}

/**
 * Identity evidence is intentionally restricted to the explicitly provisioned
 * staging bucket until the storage rules, reviewer workflow, and retention
 * controls have been verified. Never infer or silently fall back to production.
 */
export function getIdentityEvidenceBucket(): IdentityEvidenceBucket {
  if (getTargetProjectId() !== STAGING_FIREBASE_PROJECT_ID) {
    throw new Error('Identity evidence storage is disabled outside the explicitly selected staging Firebase project.');
  }

  const bucketName = process.env.GIGLINK_IDENTITY_STORAGE_BUCKET?.trim();
  const expectedBucketName = `${STAGING_FIREBASE_PROJECT_ID}.firebasestorage.app`;
  if (!bucketName || bucketName !== expectedBucketName) {
    throw new Error('Identity evidence storage requires GIGLINK_IDENTITY_STORAGE_BUCKET to explicitly match the provisioned staging bucket.');
  }

  if (!identityEvidenceBucket) {
    identityEvidenceBucket = getStorage(getAdminApp()).bucket(bucketName);
  }
  return identityEvidenceBucket;
}
