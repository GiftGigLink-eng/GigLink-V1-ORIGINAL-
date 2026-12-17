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
import { getFirestore, initializeFirestore, Firestore, setLogLevel } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Suppress transient non-fatal SDK connection warnings (e.g. 10s backend unreachable advisory)
try {
  setLogLevel('silent');
} catch {
  // Ignore in environments where setLogLevel is restricted
}

// Intercept harmless Firestore offline connection advisories from polluting console.error
if (typeof window !== 'undefined') {
  const originalConsoleError = console.error;
  console.error = (...args: any[]) => {
    const msg = args.map((a) => (typeof a === 'string' ? a : (a?.message || ''))).join(' ');
    if (
      msg.includes('Could not reach Cloud Firestore backend') ||
      msg.includes("Backend didn't respond within 10 seconds") ||
      msg.includes('operate in offline mode')
    ) {
      // Benign client offline state; demote to info/debug
      return;
    }
    originalConsoleError.apply(console, args);
  };
}

let app: FirebaseApp;
let authInstance: Auth;
let dbInstance: Firestore;

// Vite supplies import.meta.env in browser builds; Node-based tests may not.
const viteEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
const useStagingFirebase = viteEnv?.VITE_GIGLINK_FIREBASE_TARGET === 'staging';

function requiredStagingValue(name: string, value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(`Missing required staging Firebase setting: ${name}`);
  }
  return value.trim();
}

// Production remains the default. Staging is selected only by an explicit build-time flag.
const config = useStagingFirebase
  ? {
      apiKey: requiredStagingValue('VITE_FIREBASE_API_KEY', viteEnv?.VITE_FIREBASE_API_KEY),
      authDomain: requiredStagingValue('VITE_FIREBASE_AUTH_DOMAIN', viteEnv?.VITE_FIREBASE_AUTH_DOMAIN),
      projectId: requiredStagingValue('VITE_FIREBASE_PROJECT_ID', viteEnv?.VITE_FIREBASE_PROJECT_ID),
      storageBucket: requiredStagingValue('VITE_FIREBASE_STORAGE_BUCKET', viteEnv?.VITE_FIREBASE_STORAGE_BUCKET),
      messagingSenderId: requiredStagingValue('VITE_FIREBASE_MESSAGING_SENDER_ID', viteEnv?.VITE_FIREBASE_MESSAGING_SENDER_ID),
      appId: requiredStagingValue('VITE_FIREBASE_APP_ID', viteEnv?.VITE_FIREBASE_APP_ID),
      firestoreDatabaseId: '(default)',
    }
  : firebaseConfig;

if (useStagingFirebase && config.projectId !== 'giglink-staging-44148') {
  throw new Error('Staging build refused: VITE_FIREBASE_PROJECT_ID must identify the approved GigLink staging project.');
}

if (!getApps().length) {
  app = initializeApp(config);
  try {
    authInstance = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    });
  } catch {
    authInstance = getAuth(app);
  }
} else {
  app = getApp();
  if (app.options.projectId !== config.projectId) {
    throw new Error('Firebase client refused: initialized app project does not match the selected Firebase target.');
  }
  try {
    authInstance = getAuth(app);
  } catch {
    authInstance = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    });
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
