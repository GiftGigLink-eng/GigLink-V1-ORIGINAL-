import { describe, expect, it } from 'vitest';
import { classifyFirestoreError, OperationType } from '../lib/firebaseErrors';
import {
  buildDefaultPassport,
  buildDefaultProfile,
  isAuthNetworkRequestError,
  mergeMissingHydrationData,
  shouldShowProfileRecovery,
} from '../lib/authHydration';
import { getAuthErrorMessage } from '../context/AuthContext';
import { getLandingPageRedirect, getPostSignInRedirect, getRoleGuardedRedirect } from '../lib/authNavigationService';
import {
  createDeduplicatedSyncRunner,
  resolveFirebaseApiKey,
  resolveFirebaseWebConfig,
} from '../lib/firebaseConfig';

describe('Authentication profile hydration', () => {
  it('sends a Partner to the dedicated Partner dashboard after sign-in', () => {
    const user = { uid: firebaseUser.uid, email: firebaseUser.email, emailVerified: true };
    const profile = buildDefaultProfile(firebaseUser);
    profile.primaryPersona = 'partner';
    profile.activePersona = 'partner';
    profile.onboardingCompleted = true;
    expect(getPostSignInRedirect(user, profile, 'talent')).toBe('/partner/dashboard');
    expect(getLandingPageRedirect(user, profile, 'talent')).toBe('/partner/dashboard');
  });

  it('returns a Partner to the Partner dashboard when a Learner-only route is requested', () => {
    const user = { uid: firebaseUser.uid, email: firebaseUser.email, emailVerified: true };
    const profile = buildDefaultProfile(firebaseUser);
    profile.primaryPersona = 'partner';
    profile.activePersona = 'partner';
    profile.availablePersonas = ['client'];
    profile.onboardingCompleted = true;
    expect(getRoleGuardedRedirect(user, profile, ['talent'], 'talent', ['creator'], '/creator/dashboard'))
      .toBe('/partner/dashboard');
  });

  it('does not redirect an unauthorized profile-stored admin role back to the admin route', () => {
    const user = { uid: firebaseUser.uid, email: firebaseUser.email, emailVerified: true };
    const profile = buildDefaultProfile(firebaseUser);
    profile.onboardingCompleted = true;
    const redirect = getRoleGuardedRedirect(user, profile, ['talent'], 'admin', ['admin'], '/admin/dashboard');
    expect(redirect).toBe('/talent/dashboard');
  });

  it('allows the admin route only when the verified token-derived role list includes admin', () => {
    const user = { uid: firebaseUser.uid, email: firebaseUser.email, emailVerified: true };
    const profile = buildDefaultProfile(firebaseUser);
    profile.onboardingCompleted = true;
    const redirect = getRoleGuardedRedirect(user, profile, ['admin'], 'admin', ['admin'], '/admin/dashboard');
    expect(redirect).toBeNull();
  });

  const firebaseUser = {
    uid: 'user_123',
    email: 'talent@example.com',
    displayName: 'Test Talent',
    photoURL: null,
  };

  it('creates profile and passport after successful registration', () => {
    const result = mergeMissingHydrationData(undefined, undefined, firebaseUser);
    expect(result.profileCreated).toBe(true);
    expect(result.passportCreated).toBe(true);
    expect(result.profile.uid).toBe(firebaseUser.uid);
    expect(result.passport.userId).toBe(firebaseUser.uid);
  });

  it('preserves an existing profile and passport during registration retry', () => {
    const existingProfile = buildDefaultProfile(firebaseUser);
    existingProfile.displayName = 'Existing Name';
    existingProfile.onboardingCompleted = true;
    const existingPassport = buildDefaultPassport(firebaseUser);
    existingPassport.headline = 'Existing headline';

    const result = mergeMissingHydrationData(existingProfile, existingPassport, firebaseUser);
    expect(result.profileCreated).toBe(false);
    expect(result.passportCreated).toBe(false);
    expect(result.profile.displayName).toBe('Existing Name');
    expect(result.profile.onboardingCompleted).toBe(true);
    expect(result.passport.headline).toBe('Existing headline');
  });

  it('creates only missing profile or passport data', () => {
    const existingPassport = buildDefaultPassport(firebaseUser);
    const result = mergeMissingHydrationData(undefined, existingPassport, firebaseUser);
    expect(result.profileCreated).toBe(true);
    expect(result.passportCreated).toBe(false);
    expect(result.passport).toBe(existingPassport);
  });

  it('creates only a missing passport when an existing profile is present', () => {
    const existingProfile = buildDefaultProfile(firebaseUser);
    existingProfile.displayName = 'Do not replace';
    const result = mergeMissingHydrationData(existingProfile, undefined, firebaseUser);
    expect(result.profileCreated).toBe(false);
    expect(result.passportCreated).toBe(true);
    expect(result.profile.displayName).toBe('Do not replace');
  });

  it('exposes a recovery screen for failed profile hydration', () => {
    expect(shouldShowProfileRecovery({ uid: firebaseUser.uid }, null, 'recovering')).toBe(true);
    expect(shouldShowProfileRecovery({ uid: firebaseUser.uid }, buildDefaultProfile(firebaseUser), 'ready')).toBe(false);
  });

  it('does not treat a successful registration retry as an auth network failure', () => {
    expect(getAuthErrorMessage({ code: 'auth/email-already-in-use' })).toContain('already exists');
  });

  it('classifies Firebase Authentication network failures separately', () => {
    expect(isAuthNetworkRequestError('auth/network-request-failed')).toBe(true);
    expect(isAuthNetworkRequestError('auth/invalid-credential')).toBe(false);
    expect(getAuthErrorMessage({ code: 'auth/network-request-failed' })).toContain('Firebase Authentication');
  });

  it('classifies Firestore permission errors as non-network recovery', () => {
    const result = classifyFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions' },
      OperationType.GET
    );
    expect(result.category).toBe('authorization');
    expect(result.isRecoverable).toBe(false);
  });

  it('classifies Firestore interruption as recoverable', () => {
    const result = classifyFirestoreError(
      { code: 'unavailable', message: 'The client is offline' },
      OperationType.GET
    );
    expect(result.category).toBe('network');
    expect(result.isRecoverable).toBe(true);
  });

  it('normalizes a missing profile to onboarding state', () => {
    const profile = buildDefaultProfile(firebaseUser);
    expect(profile.onboardingCompleted).toBe(false);
  });

  it('builds stable passport defaults for network recovery', () => {
    const passport = buildDefaultPassport(firebaseUser);
    expect(passport.id).toBe(firebaseUser.uid);
    expect(passport.identityVerified).toBe(false);
    expect(passport.isPublic).toBe(false);
  });

  it('selects the production configuration only for production or legacy unspecified target', () => {
    const productionConfig = {
      apiKey: 'production-key',
      authDomain: 'giglink-bf27b.firebaseapp.com',
      projectId: 'giglink-bf27b',
      appId: 'production-app',
      storageBucket: 'giglink-bf27b.appspot.com',
      messagingSenderId: 'production-sender',
    };
    expect(resolveFirebaseWebConfig({ VITE_GIGLINK_FIREBASE_TARGET: 'production' }, productionConfig))
      .toBe(productionConfig);
    expect(resolveFirebaseWebConfig({}, productionConfig)).toBe(productionConfig);
  });

  it('fails closed instead of falling back to production when staging config is incomplete', () => {
    const productionConfig = {
      apiKey: 'production-key',
      authDomain: 'giglink-bf27b.firebaseapp.com',
      projectId: 'giglink-bf27b',
      appId: 'production-app',
      storageBucket: 'giglink-bf27b.appspot.com',
      messagingSenderId: 'production-sender',
    };
    expect(() => resolveFirebaseWebConfig({
      VITE_GIGLINK_FIREBASE_TARGET: 'staging',
    }, productionConfig)).toThrow(/Production Firebase was not initialized/);
  });

  it('rejects staging config that targets any project other than the approved staging project', () => {
    const stagingEnv = {
      VITE_GIGLINK_FIREBASE_TARGET: 'staging',
      VITE_GIGLINK_FIREBASE_STAGING_API_KEY: 'staging-key',
      VITE_GIGLINK_FIREBASE_STAGING_AUTH_DOMAIN: 'giglink-staging-44148.firebaseapp.com',
      VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID: 'giglink-bf27b',
      VITE_GIGLINK_FIREBASE_STAGING_APP_ID: 'staging-app',
      VITE_GIGLINK_FIREBASE_STAGING_STORAGE_BUCKET: 'giglink-staging-44148.appspot.com',
      VITE_GIGLINK_FIREBASE_STAGING_MESSAGING_SENDER_ID: 'staging-sender',
    };
    expect(() => resolveFirebaseWebConfig(stagingEnv, {
      apiKey: 'production-key',
      authDomain: 'giglink-bf27b.firebaseapp.com',
      projectId: 'giglink-bf27b',
      appId: 'production-app',
      storageBucket: 'giglink-bf27b.appspot.com',
      messagingSenderId: 'production-sender',
    })).toThrow(/must be 'giglink-staging-44148'/);
  });

  it('resolves complete staging configuration to the approved project', () => {
    const config = resolveFirebaseWebConfig({
      VITE_GIGLINK_FIREBASE_TARGET: 'staging',
      VITE_GIGLINK_FIREBASE_STAGING_API_KEY: 'staging-key',
      VITE_GIGLINK_FIREBASE_STAGING_AUTH_DOMAIN: 'giglink-staging-44148.firebaseapp.com',
      VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID: 'giglink-staging-44148',
      VITE_GIGLINK_FIREBASE_STAGING_APP_ID: 'staging-app',
      VITE_GIGLINK_FIREBASE_STAGING_STORAGE_BUCKET: 'giglink-staging-44148.appspot.com',
      VITE_GIGLINK_FIREBASE_STAGING_MESSAGING_SENDER_ID: 'staging-sender',
      VITE_GIGLINK_FIREBASE_STAGING_FIRESTORE_DATABASE_ID: '(default)',
    }, {
      apiKey: 'production-key',
      authDomain: 'giglink-bf27b.firebaseapp.com',
      projectId: 'giglink-bf27b',
      appId: 'production-app',
      storageBucket: 'giglink-bf27b.appspot.com',
      messagingSenderId: 'production-sender',
    });
    expect(config.projectId).toBe('giglink-staging-44148');
    expect(config.apiKey).toBe('staging-key');
  });

  it('uses the staging API key only when the backend project is also staging', () => {
    const stagingEnv = {
      VITE_GIGLINK_FIREBASE_TARGET: 'staging',
      VITE_GIGLINK_FIREBASE_STAGING_API_KEY: 'staging-key',
      VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID: 'giglink-staging-44148',
      GCLOUD_PROJECT: 'giglink-staging-44148',
      FIREBASE_API_KEY: 'production-override',
    };
    expect(resolveFirebaseApiKey(stagingEnv, 'production-config-key')).toBe('staging-key');
    expect(() => resolveFirebaseApiKey({
      ...stagingEnv,
      GCLOUD_PROJECT: 'giglink-bf27b',
    }, 'production-config-key')).toThrow(/GCLOUD_PROJECT must be 'giglink-staging-44148'/);
  });

  it('preserves production API selection and rejects unknown targets', () => {
    expect(resolveFirebaseApiKey({
      VITE_GIGLINK_FIREBASE_TARGET: 'production',
      FIREBASE_API_KEY: 'existing-production-env-key',
    }, 'production-config-key')).toBe('existing-production-env-key');
    expect(resolveFirebaseApiKey({}, 'production-config-key')).toBe('production-config-key');
    expect(() => resolveFirebaseApiKey({
      VITE_GIGLINK_FIREBASE_TARGET: 'preview',
    }, 'production-config-key')).toThrow(/Invalid VITE_GIGLINK_FIREBASE_TARGET/);
  });

  it('deduplicates concurrent passport sync and allows retry after rejection', async () => {
    let attempts = 0;
    const runner = createDeduplicatedSyncRunner(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('temporary sync failure');
    });

    const first = runner.run('uid:updatedAt:public');
    const duplicate = runner.run('uid:updatedAt:public');
    await expect(first).rejects.toThrow('temporary sync failure');
    await expect(duplicate).resolves.toBe(false);
    await expect(runner.run('uid:updatedAt:public')).resolves.toBe(true);
    await expect(runner.run('uid:updatedAt:public')).resolves.toBe(false);
    expect(attempts).toBe(2);
  });
});
