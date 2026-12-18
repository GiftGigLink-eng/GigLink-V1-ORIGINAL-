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

let app: FirebaseApp;
let authInstance: Auth;
let dbInstance: Firestore;

const envConfig = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
const config = {
  ...firebaseConfig,
  apiKey: envConfig?.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey,
  authDomain: envConfig?.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain,
  projectId: envConfig?.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId,
  appId: envConfig?.VITE_FIREBASE_APP_ID || firebaseConfig.appId,
  storageBucket: envConfig?.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket,
  messagingSenderId: envConfig?.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId,
  measurementId: envConfig?.VITE_FIREBASE_MEASUREMENT_ID || firebaseConfig.measurementId,
  firestoreDatabaseId:
    envConfig?.VITE_FIREBASE_FIRESTORE_DATABASE_ID || firebaseConfig.firestoreDatabaseId,
};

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
