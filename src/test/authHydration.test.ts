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

describe('Authentication profile hydration', () => {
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
});
