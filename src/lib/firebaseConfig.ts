export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket: string;
  messagingSenderId: string;
  measurementId?: string;
  firestoreDatabaseId?: string;
}

export type FirebaseTarget = 'production' | 'staging';

const STAGING_PROJECT_ID = 'giglink-staging-44148';

const stagingConfigKeys = [
  'VITE_GIGLINK_FIREBASE_STAGING_API_KEY',
  'VITE_GIGLINK_FIREBASE_STAGING_AUTH_DOMAIN',
  'VITE_GIGLINK_FIREBASE_STAGING_APP_ID',
  'VITE_GIGLINK_FIREBASE_STAGING_STORAGE_BUCKET',
  'VITE_GIGLINK_FIREBASE_STAGING_MESSAGING_SENDER_ID',
] as const;

export function resolveFirebaseWebConfig(
  env: Record<string, string | undefined>,
  productionConfig: FirebaseWebConfig
): FirebaseWebConfig {
  const rawTarget = env.VITE_GIGLINK_FIREBASE_TARGET?.trim().toLowerCase();
  const target: FirebaseTarget = rawTarget === undefined || rawTarget === ''
    ? 'production'
    : rawTarget === 'staging' || rawTarget === 'production'
      ? rawTarget
      : (() => {
          throw new Error(
            `Invalid VITE_GIGLINK_FIREBASE_TARGET '${rawTarget}'. Use 'staging' or 'production'.`
          );
        })();

  if (target === 'production') {
    return productionConfig;
  }

  const missingKeys = stagingConfigKeys.filter((key) => !env[key]?.trim());
  if (missingKeys.length > 0) {
    throw new Error(
      `Staging Firebase selected, but required configuration is missing: ${missingKeys.join(', ')}. Production Firebase was not initialized.`
    );
  }

  const projectId = env.VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID?.trim();
  if (projectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `Staging Firebase project must be '${STAGING_PROJECT_ID}', received '${projectId || '(missing)'}'. Production Firebase was not initialized.`
    );
  }

  return {
    apiKey: env.VITE_GIGLINK_FIREBASE_STAGING_API_KEY!.trim(),
    authDomain: env.VITE_GIGLINK_FIREBASE_STAGING_AUTH_DOMAIN!.trim(),
    projectId,
    appId: env.VITE_GIGLINK_FIREBASE_STAGING_APP_ID!.trim(),
    storageBucket: env.VITE_GIGLINK_FIREBASE_STAGING_STORAGE_BUCKET!.trim(),
    messagingSenderId: env.VITE_GIGLINK_FIREBASE_STAGING_MESSAGING_SENDER_ID!.trim(),
    ...(env.VITE_GIGLINK_FIREBASE_STAGING_MEASUREMENT_ID?.trim()
      ? { measurementId: env.VITE_GIGLINK_FIREBASE_STAGING_MEASUREMENT_ID.trim() }
      : {}),
    firestoreDatabaseId:
      env.VITE_GIGLINK_FIREBASE_STAGING_FIRESTORE_DATABASE_ID?.trim() || '(default)',
  };
}

export function resolveFirebaseApiKey(
  env: Record<string, string | undefined>,
  productionApiKey: string
): string {
  const rawTarget = env.VITE_GIGLINK_FIREBASE_TARGET?.trim().toLowerCase();
  if (rawTarget && rawTarget !== 'production' && rawTarget !== 'staging') {
    throw new Error(
      `Invalid VITE_GIGLINK_FIREBASE_TARGET '${rawTarget}'. Use 'staging' or 'production'.`
    );
  }

  if (rawTarget === 'staging') {
    const apiKey = env.VITE_GIGLINK_FIREBASE_STAGING_API_KEY?.trim();
    const projectId = env.VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID?.trim();
    if (!apiKey) {
      throw new Error('Staging Firebase selected, but VITE_GIGLINK_FIREBASE_STAGING_API_KEY is missing.');
    }
    if (projectId !== STAGING_PROJECT_ID) {
      throw new Error(
        `Staging Firebase project must be '${STAGING_PROJECT_ID}', received '${projectId || '(missing)'}'.`
      );
    }
    if (env.GCLOUD_PROJECT !== STAGING_PROJECT_ID) {
      throw new Error(`Staging Firebase selected, but GCLOUD_PROJECT must be '${STAGING_PROJECT_ID}'.`);
    }
    return apiKey;
  }

  return env.FIREBASE_API_KEY?.trim() || productionApiKey;
}

export interface DeduplicatedSyncRunner {
  run(signature: string): Promise<boolean>;
}

export function createDeduplicatedSyncRunner(
  synchronize: () => Promise<unknown>
): DeduplicatedSyncRunner {
  const inFlight = new Set<string>();
  const completed = new Set<string>();

  return {
    run(signature) {
      if (completed.has(signature) || inFlight.has(signature)) {
        return Promise.resolve(false);
      }

      inFlight.add(signature);
      return Promise.resolve()
        .then(synchronize)
        .then(() => {
          completed.add(signature);
          return true;
        })
        .finally(() => {
          inFlight.delete(signature);
        });
    },
  };
}
