/**
 * GigLink AuthContext & User Persona Provider
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User as FirebaseUser,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  confirmPasswordReset,
  sendEmailVerification,
  applyActionCode,
  updateProfile,
} from 'firebase/auth';
import { doc, setDoc, deleteDoc, onSnapshot, getDoc, runTransaction, writeBatch } from 'firebase/firestore';
import { getStorage, ref as storageRef, uploadBytes } from 'firebase/storage';
import { app, auth, db } from '../config/firebase';
import {
  UserProfile,
  UserPersona,
  GigLinkRole,
  mapPersonaToRole,
  getCanonicalAllowedRoles,
  mapRoleToPersona,
  normalizeCanonicalPersona,
  resolvePrimaryPersona,
  TrustPassport,
  PublicTrustPassport,
  OrganizationProfile,
  StructuredLocation,
  SkillItem,
  ProjectProof,
  ExperienceItem,
  EducationItem,
  CertificationItem,
  PartnerServiceOffering,
  SocialLinks,
  UnifiedProfileData,
  IdentityDocumentType,
  IdentityVerificationSubmission,
} from '../types';
import { classifyFirestoreError, handleFirestoreError, OperationType } from '../lib/firebaseErrors';
import {
  AuthHydrationStatus,
  createDeduplicatedSyncRunner,
  mergeMissingHydrationData,
  PROFILE_HYDRATION_TIMEOUT_MS,
} from '../lib/authHydration';
import { getSkillByName } from '../lib/catalogue/skills';
import { sanitizeStructuredLocation } from '../lib/catalogue/locations';
import {
  getUnifiedProfileData,
  buildPassportUpdatePayload,
  validateProfileImageUrl,
} from '../lib/profileService';
import { requestAuthoritativeTrustRecalculation } from '../lib/trustSyncClient';
import { postApi } from '../lib/apiClient';

export function getAuthErrorMessage(error: any): string {
  if (!error) return 'An unexpected error occurred.';
  const code = error.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please check your credentials or create a new account.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact platform support or an administrator.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Access temporarily disabled. Try again later or reset password.';
    case 'auth/expired-action-code':
      return 'This verification/reset link has expired. Please request a new one.';
    case 'auth/invalid-action-code':
      return 'This verification/reset link is invalid or has already been used.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/unauthorized-domain': {
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Domain unauthorized for Google Sign-In: please add "${currentHost}" to Firebase Console (Authentication > Settings > Authorized domains), or sign in with Email & Password.`;
    }
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is disabled in your Firebase project settings. Please enable Email/Password in the Firebase Console (Authentication > Sign-in method) or sign in with Google.';
    case 'auth/network-request-failed':
    case 'auth/timeout':
      return 'Firebase Authentication could not be reached. Check the Firebase service/network connection and try again.';
    default:
      return error.message || 'Authentication failed. Please try again.';
  }
}

interface AuthContextType {
  user: FirebaseUser | null;
  profile: UserProfile | null;
  passport: TrustPassport | null;
  unifiedProfile: UnifiedProfileData | null;
  activeRole: GigLinkRole;
  allowedRoles: GigLinkRole[];
  activePersona: UserPersona;
  loading: boolean;
  firestoreConnected: boolean;
  profileHydrationStatus: AuthHydrationStatus;
  profileHydrationError: string | null;
  retryProfileHydration: () => void;
  signInWithGoogle: () => Promise<void>;
  signUpWithEmail: (email: string, pass: string, displayName: string) => Promise<void>;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  confirmResetPassword: (oobCode: string, newPass: string) => Promise<void>;
  verifyEmailCode: (oobCode: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  sendOtpCode: (targetEmail?: string, force?: boolean) => Promise<{ success: boolean; cooldownRemaining: number; devCode?: string }>;
  verifyOtpCode: (otp: string, targetEmail?: string) => Promise<boolean>;
  reloadUser: () => Promise<FirebaseUser | null>;
  checkEmailVerified: () => Promise<boolean>;
  signOut: () => Promise<void>;
  switchRole: (newRole: GigLinkRole) => Promise<void>;
  switchPersona: (newPersona: UserPersona) => Promise<void>;
  completeIndividualOnboarding: (data: {
    persona: UserPersona;
    displayName: string;
    headline: string;
    bio: string;
    location?: string;
    structuredLocation?: StructuredLocation | null;
    skills?: string[];
    portfolioUrl?: string;
    githubUrl?: string;
    linkedinUrl?: string;
    twitterUrl?: string;
    initialProjectProof?: Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>;
    initialExperience?: Omit<ExperienceItem, 'id'>;
    partnerServices?: PartnerServiceOffering[];
    hiringInterests?: string[];
    talentTypes?: string[];
    customHiringNeed?: string;
    publishHiringFocus?: boolean;
  }) => Promise<void>;
  completeOrganizationOnboarding: (data: {
    persona: UserPersona;
    orgName: string;
    orgType: 'company' | 'institution';
    description: string;
    website?: string;
    hqLocation?: string;
    industry?: string;
    companySize?: string;
    hiringScope?: string[];
    adminTitle?: string;
    institutionType?: string;
    officialEmailDomain?: string;
    accreditationDetails?: string;
    issuedCredentialTypes?: string[];
  }) => Promise<void>;
  updatePassportVisibility: (isPublic: boolean) => Promise<void>;
  updatePassportDetails: (
    data: Partial<
      Pick<
        TrustPassport,
        | 'headline'
        | 'bio'
        | 'location'
        | 'structuredLocation'
        | 'skills'
        | 'experience'
        | 'workHistory'
        | 'education'
        | 'certifications'
        | 'certificates'
        | 'socialLinks'
        | 'portfolioUrl'
        | 'availability'
        | 'partnerServices'
        | 'hiringInterests'
        | 'talentTypes'
        | 'customHiringNeed'
        | 'publishHiringFocus'
      >
    >
  ) => Promise<void>;
  updateProfilePicture: (photoURL: string) => Promise<void>;
  submitIdentityVerification: (
    documentType: IdentityDocumentType,
    documentNumberMasked: string,
    evidenceNotes: string | undefined,
    evidenceFile: File
  ) => Promise<void>;
  reviewIdentityVerification: (
    verificationId: string,
    subjectUserId: string,
    status: 'verified' | 'rejected',
    rejectionReason?: string,
    evidenceInspected?: boolean
  ) => Promise<{ trustSyncPending: boolean; trustScore?: number; trustTier?: string }>;
  addProjectProof: (proof: Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>) => Promise<void>;
  updateProjectProof: (
    projectId: string,
    updates: Partial<Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>>
  ) => Promise<void>;
  deleteProjectProof: (proofId: string) => Promise<void>;
  addExperienceItem: (exp: Omit<ExperienceItem, 'id' | 'verificationStatus'>) => Promise<void>;
  deleteExperienceItem: (expId: string) => Promise<void>;
  addEducationItem: (edu: Omit<EducationItem, 'id' | 'verificationStatus'>) => Promise<void>;
  deleteEducationItem: (eduId: string) => Promise<void>;
  addCertificationItem: (cert: Omit<CertificationItem, 'id' | 'verificationStatus'>) => Promise<void>;
  deleteCertificationItem: (certId: string) => Promise<void>;
  updateSocialLinks: (links: SocialLinks) => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [passport, setPassport] = useState<TrustPassport | null>(null);
  const [activeRole, setActiveRole] = useState<GigLinkRole>('talent');
  const [activePersona, setActivePersona] = useState<UserPersona>('learner');
  const [loading, setLoading] = useState(true);
  const [firestoreConnected, setFirestoreConnected] = useState(false);
  const [isTokenAdmin, setIsTokenAdmin] = useState(false);
  const [profileHydrationStatus, setProfileHydrationStatus] = useState<AuthHydrationStatus>('loading');
  const [profileHydrationError, setProfileHydrationError] = useState<string | null>(null);
  const [profileHydrationRetry, setProfileHydrationRetry] = useState(0);

  // Compute dual-read unified profile data whenever user, profile, or passport changes
  const unifiedProfile = user
    ? getUnifiedProfileData(profile, passport, user.emailVerified)
    : null;

  // A completed account receives only the workspace role derived from its immutable primary identity.
  // Platform administration is an additional capability granted only by a verified Firebase custom claim.
  const primaryPersona = resolvePrimaryPersona(profile?.primaryPersona, profile?.activePersona);
  const allowedRoles: GigLinkRole[] = getCanonicalAllowedRoles(primaryPersona, isTokenAdmin);

  useEffect(() => {
    if (!profile) return;
    const identityRole = mapPersonaToRole(resolvePrimaryPersona(profile.primaryPersona, profile.activePersona));
    const storedRole = profile.activeRole as string | undefined;
    const resolvedRole: GigLinkRole = isTokenAdmin && storedRole === 'admin' ? 'admin' : identityRole;
    setActiveRole(resolvedRole);
  }, [profile, isTokenAdmin]);

  // Test initial connection to Firestore backend per Firebase Integration guidelines
  useEffect(() => {
    let isMounted = true;
    async function testConnection() {
      try {
        await getDoc(doc(db, 'publicTrustPassports', 'connection-probe'));
        if (isMounted) setFirestoreConnected(true);
      } catch (error: any) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          if (isMounted) setFirestoreConnected(false);
        } else {
          // Other responses indicate server reached or permission checked
          if (isMounted) setFirestoreConnected(true);
        }
      }
    }
    testConnection();
    return () => {
      isMounted = false;
    };
  }, []);

  // Sync Auth State & Firestore Profile
  useEffect(() => {
    let unsubUser: (() => void) | null = null;
    let unsubPassport: (() => void) | null = null;
    let active = true;
    let hydrationTimer: ReturnType<typeof setTimeout> | null = null;
    const bootstrapStates = new Map<string, { inFlight: boolean; attempted: boolean }>();
    let bootstrapOwnerUid: string | null = null;
    let profileReady = false;
    const isCurrentUser = (uid: string) => active && auth.currentUser?.uid === uid;

    const cleanupListeners = () => {
      if (unsubUser) {
        unsubUser();
        unsubUser = null;
      }
      if (unsubPassport) {
        unsubPassport();
        unsubPassport = null;
      }
    };

    const clearHydrationTimer = () => {
      if (hydrationTimer) {
        clearTimeout(hydrationTimer);
        hydrationTimer = null;
      }
    };

    const markHydrationRecovery = (error: unknown, operation: OperationType) => {
      clearHydrationTimer();
      const classification = classifyFirestoreError(error, operation);
      setProfileHydrationStatus('recovering');
      setProfileHydrationError(
        classification.category === 'network'
          ? 'Your profile could not be loaded because Firestore is temporarily unavailable. The authentication session is still active.'
          : classification.category === 'authorization'
            ? 'Your profile is not accessible with the current account permissions.'
            : classification.userFacingMessage
      );
      setLoading(false);
    };

    const ensureProfileBootstrap = async (currentUser: FirebaseUser) => {
      const state = bootstrapStates.get(currentUser.uid);
      if (!state || state.inFlight || state.attempted || !isCurrentUser(currentUser.uid)) return;
      state.inFlight = true;
      state.attempted = true;

      const userRef = doc(db, 'users', currentUser.uid);
      const passportRef = doc(db, 'trustPassports', currentUser.uid);

      try {
        const result = await runTransaction(db, async (transaction) => {
          const [profileSnap, passportSnap] = await Promise.all([
            transaction.get(userRef),
            transaction.get(passportRef),
          ]);
          const existingProfile = profileSnap.exists()
            ? (profileSnap.data() as UserProfile)
            : undefined;
          const existingPassport = passportSnap.exists()
            ? (passportSnap.data() as TrustPassport)
            : undefined;

          const merged = mergeMissingHydrationData(existingProfile, existingPassport, currentUser);

          if (merged.profileCreated) {
            transaction.set(userRef, merged.profile);
          }
          if (merged.passportCreated) {
            transaction.set(passportRef, merged.passport);
          }
          return merged;
        });

        if (!isCurrentUser(currentUser.uid)) return;
        setProfile(result.profile);
        setPassport(result.passport);

        const rawRole = (result.profile.activeRole as string) === 'client'
          ? 'creator'
          : result.profile.activeRole;
        const derivedRole = rawRole || mapPersonaToRole(result.profile.activePersona);
        setActiveRole(derivedRole);
        setActivePersona(resolvePrimaryPersona(result.profile.primaryPersona, result.profile.activePersona || mapRoleToPersona(derivedRole)));
        profileReady = true;
        setProfileHydrationStatus('ready');
        setProfileHydrationError(null);
        setLoading(false);
        clearHydrationTimer();
      } catch (error) {
        if (isCurrentUser(currentUser.uid)) {
          markHydrationRecovery(error, OperationType.WRITE);
        }
      } finally {
        state.inFlight = false;
      }
    };

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!active || (auth.currentUser?.uid ?? null) !== (currentUser?.uid ?? null)) return;
      cleanupListeners();

      setUser(currentUser);
      if (!currentUser) {
        bootstrapStates.clear();
        bootstrapOwnerUid = null;
        setProfile(null);
        setPassport(null);
        setIsTokenAdmin(false);
        setProfileHydrationStatus('ready');
        setProfileHydrationError(null);
        setLoading(false);
        clearHydrationTimer();
        return;
      }

      if (bootstrapOwnerUid !== currentUser.uid) {
        bootstrapStates.clear();
        bootstrapOwnerUid = currentUser.uid;
      }
      if (!bootstrapStates.has(currentUser.uid)) {
        bootstrapStates.set(currentUser.uid, { inFlight: false, attempted: false });
      }
      profileReady = false;
      let publicSyncInFlight = false;
      let publicSyncSignature = '';
      let privateDeleteSignature = '';
      const publicSyncRunner = createDeduplicatedSyncRunner(async () => {
        const result = await requestAuthoritativeTrustRecalculation(currentUser.uid);
        if (!result.success) {
          throw new Error(result.error || 'Trust Passport synchronization failed.');
        }
      });
      setProfile(null);
      setPassport(null);
      setProfileHydrationStatus('loading');
      setProfileHydrationError(null);
      setLoading(true);
      clearHydrationTimer();
      hydrationTimer = setTimeout(() => {
        if (!profileReady && isCurrentUser(currentUser.uid)) {
          setProfileHydrationStatus('recovering');
          setProfileHydrationError(
            'Profile hydration timed out. Your authentication session is preserved; retry profile recovery.'
          );
          setLoading(false);
        }
      }, PROFILE_HYDRATION_TIMEOUT_MS);

      // Check for cryptographic admin claim in token
      currentUser
        .getIdTokenResult()
        .then((tokenResult) => {
          if (!isCurrentUser(currentUser.uid)) return;
          const claims = (tokenResult?.claims as any) || {};
          const hasAdminClaim = Boolean(claims.admin === true || claims.role === 'admin');
          setIsTokenAdmin(hasAdminClaim);
        })
        .catch((err) => {
          if (!isCurrentUser(currentUser.uid)) return;
          console.warn('[AuthContext] Could not inspect ID token claims:', err);
          setIsTokenAdmin(false);
        });

      const userRef = doc(db, 'users', currentUser.uid);
      const passportRef = doc(db, 'trustPassports', currentUser.uid);

      // Listen to User Profile updates
      unsubUser = onSnapshot(
        userRef,
        (docSnap) => {
          if (!isCurrentUser(currentUser.uid)) return;
          if (docSnap.exists()) {
            const data = docSnap.data() as UserProfile;
            setProfile(data);
            const rawRole = (data.activeRole as string) === 'client' ? 'creator' : data.activeRole;
            const resolvedPersona = resolvePrimaryPersona(data.primaryPersona, data.activePersona);
            const personaFallback = mapPersonaToRole(resolvedPersona);
            const derivedRole: GigLinkRole =
              rawRole === 'admin' && !isTokenAdmin ? personaFallback : (rawRole as GigLinkRole) || personaFallback;
            setActiveRole(derivedRole);
            setActivePersona(resolvedPersona);
            profileReady = true;
            setProfileHydrationStatus('ready');
            setProfileHydrationError(null);
            setLoading(false);
            clearHydrationTimer();
          } else {
            void ensureProfileBootstrap(currentUser);
          }
        },
        (error) => {
          if (isCurrentUser(currentUser.uid)) {
            markHydrationRecovery(error, OperationType.GET);
          }
        }
      );

      // Listen to Trust Passport updates and mirror to sanitized publicTrustPassports if isPublic
      unsubPassport = onSnapshot(
        passportRef,
        (docSnap) => {
          if (!isCurrentUser(currentUser.uid)) return;
          if (docSnap.exists()) {
            const currentPass = docSnap.data() as TrustPassport;
            setPassport(currentPass);

            const publicPassportRef = doc(db, 'publicTrustPassports', currentUser.uid);
            if (currentPass.isPublic === true) {
              const syncSignature = `${currentUser.uid}:${currentPass.updatedAt || ''}:public`;
              if (publicSyncInFlight || publicSyncSignature === syncSignature) return;
              publicSyncInFlight = true;
              publicSyncSignature = syncSignature;
              void publicSyncRunner
                .run(syncSignature)
                .catch((syncError) => {
                  if (publicSyncSignature === syncSignature) publicSyncSignature = '';
                  if (isCurrentUser(currentUser.uid)) {
                    console.warn('[TrustSync] Public passport synchronization failed:', syncError);
                  }
                })
                .finally(() => {
                  publicSyncInFlight = false;
                });
            } else {
              const deleteSignature = `${currentUser.uid}:${currentPass.updatedAt || ''}:private`;
              if (privateDeleteSignature === deleteSignature) return;
              privateDeleteSignature = deleteSignature;
              try {
                void deleteDoc(publicPassportRef).catch(() => undefined);
              } catch {
                // Public projection deletion is best-effort.
              }
            }
          } else {
            void ensureProfileBootstrap(currentUser);
          }
        },
        (error) => {
          if (isCurrentUser(currentUser.uid)) {
            markHydrationRecovery(error, OperationType.GET);
          }
        }
      );
    });

    const handleWindowFocus = async () => {
      if (auth.currentUser && !auth.currentUser.emailVerified) {
        try {
          await auth.currentUser.reload();
          if (auth.currentUser.emailVerified) {
            setUser({ ...auth.currentUser });
          }
        } catch {
          // Gracefully ignore focus reload failures
        }
      }
    };

    window.addEventListener('focus', handleWindowFocus);

    return () => {
      active = false;
      cleanupListeners();
      unsubscribe();
      window.removeEventListener('focus', handleWindowFocus);
      clearHydrationTimer();
    };
  }, [profileHydrationRetry]);

  const signInWithGoogle = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (error: any) {
      if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
        console.info('Google sign-in popup was dismissed by the user.');
      } else {
        console.error('Sign in with Google failed:', error);
      }
      throw error;
    }
  };

  const signUpWithEmail = async (email: string, pass: string, displayName: string) => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (cred.user) {
        try {
          await updateProfile(cred.user, { displayName });
        } catch (profileError) {
          console.warn('[AuthContext] Firebase Auth display-name update failed after account creation:', profileError);
        }
        try {
          await sendEmailVerification(cred.user);
        } catch (e) {
          console.warn('Initial verification email failed to send:', e);
        }
      }
    } catch (error: any) {
      if (error?.code !== 'auth/email-already-in-use') {
        console.error('Sign up failed:', error);
      } else {
        console.warn('Sign up attempt with already registered email:', email);
      }
      throw error;
    }
  };

  const signInWithEmail = async (email: string, pass: string) => {
    try {
      await signInWithEmailAndPassword(auth, email, pass);
    } catch (error: any) {
      if (
        error?.code === 'auth/invalid-credential' ||
        error?.code === 'auth/user-not-found' ||
        error?.code === 'auth/wrong-password' ||
        error?.code === 'auth/invalid-email'
      ) {
        console.warn('[AuthContext] Sign in rejected invalid credentials:', error?.code);
      } else {
        console.error('Sign in failed:', error);
      }
      throw error;
    }
  };

  const sendPasswordReset = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (error) {
      console.error('Password reset failed:', error);
      throw error;
    }
  };

  const confirmResetPassword = async (oobCode: string, newPass: string) => {
    try {
      await confirmPasswordReset(auth, oobCode, newPass);
    } catch (error) {
      console.error('Confirm reset password failed:', error);
      throw error;
    }
  };

  const reloadUser = async (): Promise<FirebaseUser | null> => {
    if (!auth.currentUser) return null;
    try {
      await auth.currentUser.reload();
      const updatedUser = auth.currentUser;
      setUser({ ...updatedUser });
      return updatedUser;
    } catch (error) {
      console.warn('Failed to reload current user auth state:', error);
      return auth.currentUser;
    }
  };

  const checkEmailVerified = async (): Promise<boolean> => {
    const updated = await reloadUser();
    return !!updated?.emailVerified;
  };

  const verifyEmailCode = async (oobCode: string) => {
    try {
      await applyActionCode(auth, oobCode);
      await reloadUser();
    } catch (error) {
      console.error('Verify email code failed:', error);
      throw error;
    }
  };

  const sendOtpCode = async (
    _targetEmail?: string,
    _force?: boolean
  ): Promise<{ success: boolean; cooldownRemaining: number; devCode?: string }> => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Please sign in before requesting email verification.');
    const idToken = await currentUser.getIdToken(true);
    const data = await postApi('/api/auth/otp/send', {}, { Authorization: `Bearer ${idToken}` });
    return { success: Boolean(data.success), cooldownRemaining: 60 };
  };

  // A numeric code is not authoritative evidence of Firebase email ownership.
  // Only a freshly reloaded Firebase Auth record can confirm verification.
  const verifyOtpCode = async (_otp: string, _targetEmail?: string): Promise<boolean> => {
    const updatedUser = await reloadUser();
    return Boolean(updatedUser?.emailVerified);
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('No user is currently signed in.');
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (error: any) {
      if (error?.code === 'auth/too-many-requests') {
        const enhancedError = new Error('Too many verification requests. Please wait a minute before requesting another email.');
        (enhancedError as any).code = 'auth/too-many-requests';
        throw enhancedError;
      }
      console.error('Resend verification email failed:', error);
      throw error;
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const retryProfileHydration = () => {
    setLoading(true);
    setProfileHydrationStatus('loading');
    setProfileHydrationError(null);
    setProfileHydrationRetry((value) => value + 1);
  };

  // Identity selection is available only before onboarding is completed.
  const switchRole = async (newRole: GigLinkRole) => {
    if (!user || profile?.onboardingCompleted === true) return;
    if (newRole === 'admin' || !allowedRoles.includes(newRole)) {
      console.warn('Blocked role switch outside the account onboarding flow.');
      return;
    }
    await switchPersona(mapRoleToPersona(newRole));
  };

  const switchPersona = async (newPersona: UserPersona) => {
    if (!user || profile?.onboardingCompleted === true) {
      console.warn('Primary identity cannot be changed after onboarding is completed.');
      return;
    }
    const canonicalPersona = normalizeCanonicalPersona(newPersona);
    if (canonicalPersona !== 'learner' && canonicalPersona !== 'partner' && canonicalPersona !== 'client' && canonicalPersona !== 'organization_admin') {
      throw new Error('A valid GigLink identity is required.');
    }
    const mappedRole = mapPersonaToRole(canonicalPersona);
    const userRef = doc(db, 'users', user.uid);
    try {
      await setDoc(
        userRef,
        {
          activePersona: canonicalPersona,
          activeRole: mappedRole,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setActivePersona(canonicalPersona);
      setActiveRole(mappedRole);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      throw err;
    }
  };

  const completeIndividualOnboarding = async (data: {
    persona: UserPersona;
    displayName: string;
    headline: string;
    bio: string;
    location?: string;
    structuredLocation?: StructuredLocation | null;
    skills?: string[];
    portfolioUrl?: string;
    githubUrl?: string;
    linkedinUrl?: string;
    twitterUrl?: string;
    initialProjectProof?: Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>;
    initialExperience?: Omit<ExperienceItem, 'id'>;
    partnerServices?: PartnerServiceOffering[];
    hiringInterests?: string[];
    talentTypes?: string[];
    customHiringNeed?: string;
    publishHiringFocus?: boolean;
  }) => {
    if (!user) throw new Error('User must be authenticated to complete onboarding.');
    if (profile?.onboardingCompleted === true) throw new Error('Onboarding has already been completed. Primary identity is locked.');
    const primaryPersona = normalizeCanonicalPersona(data.persona);
    if (primaryPersona !== 'learner' && primaryPersona !== 'partner' && primaryPersona !== 'client') throw new Error('Individual onboarding requires a Learner, Partner, or Client identity.');
    const userRef = doc(db, 'users', user.uid);
    const passportRef = doc(db, 'trustPassports', user.uid);

    const now = new Date().toISOString();

    // Map skill names to canonical SkillItem objects
    const mappedSkills: SkillItem[] = (data.skills || []).map((skillName, idx) => {
      const canonical = getSkillByName(skillName);
      return {
        id: `skill_${idx}_${Date.now()}`,
        name: canonical?.name || skillName,
        category: canonical?.category || 'General',
        proficiency: 'intermediate',
        verifiedCount: 0,
      };
    });

    // Optional initial project proof
    const initialProofs: ProjectProof[] = data.initialProjectProof
      ? [
          {
            id: `proof_init_${Date.now()}`,
            ...data.initialProjectProof,
            verificationStatus: 'unverified',
          },
        ]
      : [];

    // Optional initial experience
    const initialExp: ExperienceItem[] = data.initialExperience
      ? [
          {
            id: `exp_init_${Date.now()}`,
            ...data.initialExperience,
          },
        ]
      : [];

    try {
      const sanitizedLoc = sanitizeStructuredLocation(data.structuredLocation);
      const batch = writeBatch(db);

      batch.set(
        userRef,
        {
          activePersona: primaryPersona,
          primaryPersona,
          activeRole: mapPersonaToRole(primaryPersona),
          displayName: data.displayName,
          onboardingCompleted: true,
          updatedAt: now,
          ...(data.hiringInterests ? { hiringInterests: data.hiringInterests } : {}),
          ...(data.talentTypes ? { talentTypes: data.talentTypes } : {}),
          ...(data.customHiringNeed ? { customHiringNeed: data.customHiringNeed } : {}),
        },
        { merge: true }
      );

      batch.set(
        passportRef,
        {
          id: user.uid,
          userId: user.uid,
          headline: data.headline,
          bio: data.bio,
          location: data.location || (sanitizedLoc ? sanitizedLoc.formattedAddress : ''),
          structuredLocation: sanitizedLoc,
          skills: mappedSkills,
          portfolioUrl: data.portfolioUrl || '',
          socialLinks: {
            github: data.githubUrl || '',
            linkedin: data.linkedinUrl || '',
            twitter: data.twitterUrl || '',
          },
          ...(initialProofs.length > 0 ? { projectProofs: initialProofs } : {}),
          ...(initialExp.length > 0 ? { experience: initialExp } : {}),
          ...(data.partnerServices ? { partnerServices: data.partnerServices } : {}),
          ...(data.hiringInterests ? { hiringInterests: data.hiringInterests } : {}),
          ...(data.talentTypes ? { talentTypes: data.talentTypes } : {}),
          ...(data.customHiringNeed ? { customHiringNeed: data.customHiringNeed } : {}),
          publishHiringFocus: data.publishHiringFocus === true,
          identityVerified: false,
          updatedAt: now,
        },
        { merge: true }
      );
      await batch.commit();
      setActivePersona(primaryPersona);
      setActiveRole(mapPersonaToRole(primaryPersona));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
      throw err;
    }
  };

  const completeOrganizationOnboarding = async (data: {
    persona: UserPersona;
    orgName: string;
    orgType: 'company' | 'institution';
    description: string;
    website?: string;
    hqLocation?: string;
    industry?: string;
    companySize?: string;
    hiringScope?: string[];
    adminTitle?: string;
    institutionType?: string;
    officialEmailDomain?: string;
    accreditationDetails?: string;
    issuedCredentialTypes?: string[];
  }) => {
    if (!user) throw new Error('User must be authenticated to complete onboarding.');
    if (profile?.onboardingCompleted === true) throw new Error('Onboarding has already been completed. Primary identity is locked.');
    const primaryPersona = normalizeCanonicalPersona(data.persona);
    if (primaryPersona !== 'organization_admin') throw new Error('Organization onboarding requires the Organization Admin identity.');
    const orgId = `org_${user.uid}`;
    const userRef = doc(db, 'users', user.uid);
    const orgRef = doc(db, 'organizations', orgId);

    const now = new Date().toISOString();

    const orgDoc: OrganizationProfile & {
      hqLocation?: string;
      industry?: string;
      companySize?: string;
      hiringScope?: string[];
      adminTitle?: string;
      institutionType?: string;
      officialEmailDomain?: string;
      accreditationDetails?: string;
      issuedCredentialTypes?: string[];
    } = {
      id: orgId,
      name: data.orgName,
      type: data.orgType,
      description: data.description,
      website: data.website || '',
      adminUserIds: [user.uid],
      memberUserIds: [user.uid],
      verifiedStatus: false,
      createdAt: now,
      hqLocation: data.hqLocation,
      industry: data.industry,
      companySize: data.companySize,
      hiringScope: data.hiringScope,
      adminTitle: data.adminTitle,
      institutionType: data.institutionType,
      officialEmailDomain: data.officialEmailDomain,
      accreditationDetails: data.accreditationDetails,
      issuedCredentialTypes: data.issuedCredentialTypes,
    };

    try {
      const batch = writeBatch(db);
      batch.set(orgRef, orgDoc);
      batch.set(
        userRef,
        {
          activePersona: primaryPersona,
          primaryPersona,
          activeRole: mapPersonaToRole(primaryPersona),
          organizationId: orgId,
          onboardingCompleted: true,
          updatedAt: now,
        },
        { merge: true }
      );
      await batch.commit();
      setActivePersona(primaryPersona);
      setActiveRole(mapPersonaToRole(primaryPersona));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}`);
      throw err;
    }
  };

  const updatePassportVisibility = async (isPublic: boolean) => {
    if (!user) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);
    try {
      await setDoc(
        passportRef,
        {
          isPublic,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const updatePassportDetails = async (
    data: Partial<
      Pick<
        TrustPassport,
        | 'headline'
        | 'bio'
        | 'location'
        | 'structuredLocation'
        | 'skills'
        | 'experience'
        | 'workHistory'
        | 'education'
        | 'certifications'
        | 'certificates'
        | 'socialLinks'
        | 'portfolioUrl'
        | 'availability'
        | 'partnerServices'
        | 'hiringInterests'
        | 'talentTypes'
        | 'customHiringNeed'
        | 'publishHiringFocus'
      >
    >
  ) => {
    if (!user) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);
    try {
      const payload = buildPassportUpdatePayload(passport, data);
      await setDoc(passportRef, payload, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const updateProfilePicture = async (newPhotoURL: string) => {
    if (!auth.currentUser || !user) {
      throw new Error('User must be authenticated to update profile picture.');
    }

    const validation = validateProfileImageUrl(newPhotoURL, { allowEmpty: true });
    if (!validation.isValid) {
      throw new Error(validation.error || 'Invalid profile picture URL.');
    }

    const sanitized = validation.sanitizedUrl || '';
    const now = new Date().toISOString();
    const userRef = doc(db, 'users', user.uid);

    try {
      // 1. Authoritative write to users/{uid}
      await setDoc(userRef, { photoURL: sanitized, updatedAt: now }, { merge: true });

      // 2. Synchronize Firebase Auth currentUser profile
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, { photoURL: sanitized || '' });
      }

      // 3. Synchronize publicTrustPassports projection if public
      if (passport?.isPublic === true) {
        try {
          await requestAuthoritativeTrustRecalculation(user.uid);
        } catch (syncErr) {
          console.warn('[TrustSync] Public passport recalculation deferred after photoURL update:', syncErr);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const submitIdentityVerification = async (
    documentType: IdentityDocumentType,
    documentNumberMasked: string,
    evidenceNotes: string | undefined,
    evidenceFile: File
  ) => {
    if (!user) throw new Error('User must be authenticated.');
    if (app.options.projectId !== 'giglink-staging-44148' ||
        app.options.storageBucket !== 'giglink-staging-44148.firebasestorage.app') {
      throw new Error('Secure identity evidence upload is currently enabled only for the explicitly configured GigLink staging Storage bucket.');
    }
    if (!evidenceFile || evidenceFile.size <= 0 || evidenceFile.size > 5 * 1024 * 1024) {
      throw new Error('Choose an identity document file between 1 byte and 5 MiB.');
    }
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(evidenceFile.type)) {
      throw new Error('Only JPEG, PNG, or PDF identity documents are accepted.');
    }

    const verifId = `verif_id_${user.uid}_${Date.now()}`;
    const verifRef = doc(db, 'verifications', verifId);
    const submission: IdentityVerificationSubmission = {
      verificationId: verifId,
      userId: user.uid,
      userDisplayName: profile?.displayName || user.displayName || 'Applicant',
      userEmail: user.email || '',
      documentType,
      documentNumberMasked,
      evidenceNotes: evidenceNotes || '',
      status: 'pending',
      submittedAt: new Date().toISOString(),
    };

    try {
      await setDoc(verifRef, submission);
      const objectPath = `identityEvidence/${user.uid}/${verifId}/document`;
      await uploadBytes(storageRef(getStorage(app), objectPath), evidenceFile, {
        contentType: evidenceFile.type,
        customMetadata: { verificationId: verifId },
      });
      const idToken = await user.getIdToken();
      const response = await fetch('/api/verifications/finalize-evidence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ verificationId: verifId }),
      });
      const responseData = await response.json().catch(() => ({}));
      if (!response.ok || responseData.evidenceAttached !== true) {
        throw new Error(responseData.error || 'The uploaded file could not be validated and attached.');
      }
    } catch (err: any) {
      console.error('[submitIdentityVerification] Evidence submission failed:', err?.message || 'unknown error');
      throw new Error(err?.message || 'Failed to submit identity evidence. No approval is possible until evidence is securely attached and validated.');
    }
  };

  const reviewIdentityVerification = async (
    verificationId: string,
    subjectUserId: string,
    status: 'verified' | 'rejected',
    rejectionReason?: string,
    evidenceInspected = false
  ): Promise<{ trustSyncPending: boolean; trustScore?: number; trustTier?: string }> => {
    if (!user) throw new Error('User must be authenticated to review.');
    if (user.uid === subjectUserId) {
      throw new Error('Unauthorized: You cannot review your own verification submission.');
    }

    try {
      const idToken = await user.getIdToken();
      const response = await fetch('/api/verifications/review-identity', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          verificationId,
          subjectUserId,
          status,
          rejectionReason: rejectionReason || null,
          evidenceInspected,
        }),
      });

      const responseData = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error: any = new Error(
          responseData.error || `Server verification review failed with status ${response.status}`
        );
        error.status = response.status;
        throw error;
      }

      // HTTP 202 is a successful authoritative review with derived Trust Passport
      // synchronization pending. Preserve that distinction for the calling UI.
      return {
        trustSyncPending: responseData.trustSyncPending === true || response.status === 202,
        ...(typeof responseData.trustScore === 'number' ? { trustScore: responseData.trustScore } : {}),
        ...(typeof responseData.trustTier === 'string' ? { trustTier: responseData.trustTier } : {}),
      };
    } catch (err: any) {
      console.error('[reviewIdentityVerification] Failed:', err);
      handleFirestoreError(err, OperationType.WRITE, `verifications/${verificationId}`);
      throw err;
    }
  };

  const addProjectProof = async (
    proof: Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>
  ) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const newProject: ProjectProof = {
      ...proof,
      id: `proj_${Date.now()}`,
      status: proof.status || 'published',
      isFeatured: proof.isFeatured || false,
      // For initial unverified submissions, set verificationStatus to pending/unverified
      verificationStatus: 'pending',
    };

    const currentProjects = passport.projects || [];
    const updatedProjects = [...currentProjects, newProject];

    try {
      await setDoc(
        passportRef,
        {
          projects: updatedProjects,
          metrics: {
            ...passport.metrics,
            completedProjectsCount: updatedProjects.length,
          },
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const updateProjectProof = async (
    projectId: string,
    updates: Partial<Omit<ProjectProof, 'id' | 'verificationStatus' | 'verifierUid' | 'verifierName' | 'verifiedAt'>>
  ) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const currentProjects = passport.projects || [];
    const updatedProjects = currentProjects.map((p) => {
      if (p.id === projectId) {
        return {
          ...p,
          ...updates,
          // Preserved authoritative fields - strictly protected from tampering
          id: p.id,
          verificationStatus: p.verificationStatus,
          verifierUid: p.verifierUid,
          verifierName: p.verifierName,
          verifiedAt: p.verifiedAt,
        };
      }
      return p;
    });

    try {
      await setDoc(
        passportRef,
        {
          projects: updatedProjects,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const deleteProjectProof = async (proofId: string) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const currentProjects = passport.projects || [];
    const updatedProjects = currentProjects.filter((p) => p.id !== proofId);

    try {
      await setDoc(
        passportRef,
        {
          projects: updatedProjects,
          metrics: {
            ...passport.metrics,
            completedProjectsCount: updatedProjects.length,
          },
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const addExperienceItem = async (exp: Omit<ExperienceItem, 'id' | 'verificationStatus'>) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const newExp: ExperienceItem = {
      ...exp,
      id: `exp_${Date.now()}`,
      verificationStatus: 'unverified',
    };

    const currentExp = passport.experience || passport.workHistory || [];
    const updatedExp = [...currentExp, newExp];

    try {
      await setDoc(
        passportRef,
        {
          experience: updatedExp,
          workHistory: updatedExp,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const deleteExperienceItem = async (expId: string) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const currentExp = passport.experience || passport.workHistory || [];
    const updatedExp = currentExp.filter((e) => e.id !== expId);

    try {
      await setDoc(
        passportRef,
        {
          experience: updatedExp,
          workHistory: updatedExp,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const addEducationItem = async (edu: Omit<EducationItem, 'id' | 'verificationStatus'>) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const newEdu: EducationItem = {
      ...edu,
      id: `edu_${Date.now()}`,
      verificationStatus: 'unverified',
    };

    const currentEdu = passport.education || [];
    const updatedEdu = [...currentEdu, newEdu];

    try {
      await setDoc(
        passportRef,
        {
          education: updatedEdu,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const deleteEducationItem = async (eduId: string) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const currentEdu = passport.education || [];
    const updatedEdu = currentEdu.filter((e) => e.id !== eduId);

    try {
      await setDoc(
        passportRef,
        {
          education: updatedEdu,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const addCertificationItem = async (cert: Omit<CertificationItem, 'id' | 'verificationStatus'>) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const newCert: CertificationItem = {
      ...cert,
      id: `cert_${Date.now()}`,
      verificationStatus: cert.credentialUrl ? 'verified' : 'unverified',
    };

    const currentCerts = passport.certifications || passport.certificates || [];
    const updatedCerts = [...currentCerts, newCert];

    try {
      await setDoc(
        passportRef,
        {
          certifications: updatedCerts,
          certificates: updatedCerts,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const deleteCertificationItem = async (certId: string) => {
    if (!user || !passport) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);

    const currentCerts = passport.certifications || passport.certificates || [];
    const updatedCerts = currentCerts.filter((c) => c.id !== certId);

    try {
      await setDoc(
        passportRef,
        {
          certifications: updatedCerts,
          certificates: updatedCerts,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  const updateSocialLinks = async (links: SocialLinks) => {
    if (!user) throw new Error('User must be authenticated.');
    const passportRef = doc(db, 'trustPassports', user.uid);
    try {
      await setDoc(
        passportRef,
        {
          socialLinks: links,
          portfolioUrl: links.portfolio || '',
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trustPassports/${user.uid}`);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        passport,
        unifiedProfile,
        activeRole,
        allowedRoles,
        activePersona,
        loading,
        firestoreConnected,
        profileHydrationStatus,
        profileHydrationError,
        retryProfileHydration,
        signInWithGoogle,
        signUpWithEmail,
        signInWithEmail,
        sendPasswordReset,
        confirmResetPassword,
        verifyEmailCode,
        resendVerificationEmail,
        sendOtpCode,
        verifyOtpCode,
        reloadUser,
        checkEmailVerified,
        signOut,
        switchRole,
        switchPersona,
        completeIndividualOnboarding,
        completeOrganizationOnboarding,
        updatePassportVisibility,
        updatePassportDetails,
        updateProfilePicture,
        submitIdentityVerification,
        reviewIdentityVerification,
        addProjectProof,
        updateProjectProof,
        deleteProjectProof,
        addExperienceItem,
        deleteExperienceItem,
        addEducationItem,
        deleteEducationItem,
        addCertificationItem,
        deleteCertificationItem,
        updateSocialLinks,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

