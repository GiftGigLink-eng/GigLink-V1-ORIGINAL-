/**
 * Firebase Initialization Module for GigLink V1
 */

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  initializeAuth,
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  getAuth,
  Auth,
} from 'firebase/auth';
import { getFirestore, initializeFirestore, Firestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { resolveFirebaseWebConfig } from '../lib/firebaseConfig';

let app: FirebaseApp;
let authInstance: Auth;
let dbInstance: Firestore;

const config = resolveFirebaseWebConfig(
  typeof import.meta !== 'undefined' ? ((import.meta as any).env || {}) : {},
  firebaseConfig
);

const appAlreadyInitialized = getApps().length > 0;
if (!appAlreadyInitialized) {
  app = initializeApp(config);
} else {
  app = getApp();
}

if (app.options.projectId !== config.projectId) {
  throw new Error(
    `Firebase app is initialized for '${app.options.projectId || '(unknown)'}', but '${config.projectId}' was selected by VITE_GIGLINK_FIREBASE_TARGET. Refusing to use a mismatched Firebase project.`
  );
}

if (appAlreadyInitialized) {
  try {
    authInstance = getAuth(app);
  } catch {
    authInstance = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    });
  }
} else {
  try {
    authInstance = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    });
  } catch {
    authInstance = getAuth(app);
  }
}

// Initialize Firestore with reliable forced long polling in browser/preview iframe
const databaseId = config?.firestoreDatabaseId;

try {
  const isBrowser = typeof window !== 'undefined';
  const firestoreSettings = {
    ignoreUndefinedProperties: true,
    ...(isBrowser ? { experimentalForceLongPolling: true } : {}),
  };
  if (databaseId && databaseId !== '(default)') {
    dbInstance = initializeFirestore(app, firestoreSettings, databaseId);
  } else {
    dbInstance = initializeFirestore(app, firestoreSettings);
  }
} catch {
  if (databaseId && databaseId !== '(default)') {
    dbInstance = getFirestore(app, databaseId);
  } else {
    dbInstance = getFirestore(app);
  }
}

export { app };
export const auth = authInstance;
export const db = dbInstance;
