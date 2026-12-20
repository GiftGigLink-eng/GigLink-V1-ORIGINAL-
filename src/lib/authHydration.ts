import { TrustPassport, UserProfile } from '../types';
import { createDeduplicatedSyncRunner } from './firebaseConfig';

export type AuthHydrationStatus = 'loading' | 'ready' | 'recovering';

export const PROFILE_HYDRATION_TIMEOUT_MS = 12_000;

export { createDeduplicatedSyncRunner };

export function shouldShowProfileRecovery(
  user: unknown,
  profile: unknown,
  status: AuthHydrationStatus
): boolean {
  return Boolean(user) && !profile && status === 'recovering';
}

export function isAuthNetworkRequestError(code: unknown): boolean {
  return code === 'auth/network-request-failed' || code === 'auth/timeout';
}

export function buildDefaultProfile(user: {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
}): UserProfile {
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || 'New User',
    photoURL: user.photoURL || '',
    activeRole: 'talent',
    allowedRoles: ['talent', 'creator', 'enterprise'],
    activePersona: 'learner',
    availablePersonas: ['learner', 'partner', 'client', 'organization_admin'],
    onboardingCompleted: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function buildDefaultPassport(user: { uid: string }): TrustPassport {
  return {
    id: user.uid,
    userId: user.uid,
    headline: 'Aspiring Professional on GigLink',
    bio: 'Building skills, verifying credentials, and creating verifiable proof of capabilities.',
    location: '',
    locationVerificationStatus: 'self_declared',
    identityVerified: false,
    isPublic: false,
    skills: [],
    projects: [],
    certificates: [],
    education: [],
    workHistory: [],
    reviews: [],
    metrics: {
      verificationScore: 0,
      completedProjectsCount: 0,
      verifiedSkillsCount: 0,
      endorsementsCount: 0,
      activeStreakDays: 1,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function mergeMissingHydrationData(
  existingProfile: UserProfile | undefined,
  existingPassport: TrustPassport | undefined,
  user: { uid: string; email?: string | null; displayName?: string | null; photoURL?: string | null }
): { profile: UserProfile; passport: TrustPassport; profileCreated: boolean; passportCreated: boolean } {
  const profileCreated = !existingProfile;
  const passportCreated = !existingPassport;
  return {
    profile: existingProfile || buildDefaultProfile(user),
    passport: existingPassport || buildDefaultPassport(user),
    profileCreated,
    passportCreated,
  };
}
