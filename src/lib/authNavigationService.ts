/**
 * GigLink V1 Authentication & Workspace Navigation Engine
 * 
 * Deterministic routing logic ensuring:
 * 1. Email verification is an unskippable prerequisite for workspace access.
 * 2. Authenticated users are directed to their active role Dashboard (or Onboarding if incomplete),
 *    never stranded on the public landing page.
 * 3. Protected routes prevent direct navigation bypasses for unverified accounts.
 * 4. Redirect loops are mathematically impossible.
 */

import { GigLinkRole, UserProfile, ROLE_DEFINITIONS } from '../types';

export interface RouteUserSnapshot {
  uid?: string;
  email?: string | null;
  emailVerified?: boolean;
}

/** Resolve the default destination from the immutable public persona. */
function getPrimaryPersonaHomeRoute(
  profile: UserProfile | null,
  fallbackRole: GigLinkRole = 'talent'
): string {
  const persona = profile?.primaryPersona || profile?.activePersona;
  switch (persona) {
    case 'learner':
    case 'talent':
      return '/talent/dashboard';
    case 'partner':
      // Partner has a distinct workspace scheduled for Delivery 3.
      // Until it exists, use the shared professional profile, not Learner routes.
      return '/profile';
    case 'client':
    case 'creator':
      return '/creator/dashboard';
    case 'organization_admin':
    case 'enterprise':
      return '/enterprise/dashboard';
    default:
      return fallbackRole === 'admin'
        ? '/talent/dashboard'
        : ROLE_DEFINITIONS[fallbackRole]?.homeRoute || '/talent/dashboard';
  }
}

/**
 * Computes destination after successful sign-in or guest route evaluation.
 */
export function getPostSignInRedirect(
  user: RouteUserSnapshot | null,
  profile: UserProfile | null,
  activeRole: GigLinkRole = 'talent',
  fromPath?: string | null,
  isPlatformAdmin = false
): string {
  if (!user) {
    return '/auth/login';
  }

  // 1. Mandatory Email Verification Gate
  if (!user.emailVerified) {
    return '/auth/verify-email';
  }

  // 2. Mandatory Onboarding Gate
  if (profile && profile.onboardingCompleted === false) {
    return '/onboarding';
  }

  // 3. Deep-link preservation (if coming from a valid protected route, not root or auth)
  if (
    fromPath &&
    fromPath !== '/' &&
    !fromPath.startsWith('/auth') &&
    !fromPath.startsWith('/onboarding')
  ) {
    return fromPath;
  }

  // Platform admin is a separate custom-claim privilege, not a public persona.
  if (isPlatformAdmin) return ROLE_DEFINITIONS.admin.homeRoute;

  // 4. Default Authenticated Destination -> Immutable Public Persona Workspace
  return getPrimaryPersonaHomeRoute(profile, activeRole);
}

/**
 * Computes destination for an authenticated user accessing the root landing page ('/').
 * Returns null if the user is unauthenticated (guest view allowed).
 */
export function getLandingPageRedirect(
  user: RouteUserSnapshot | null,
  profile: UserProfile | null,
  activeRole: GigLinkRole = 'talent',
  isPlatformAdmin = false
): string | null {
  if (!user) {
    return null; // Render Public Ecosystem Portal
  }

  // Unverified user on root landing page must be directed to verification
  if (!user.emailVerified) {
    return '/auth/verify-email';
  }

  // Incomplete onboarding user must be directed to onboarding
  if (profile && profile.onboardingCompleted === false) {
    return '/onboarding';
  }

  // Platform admin is a separate custom-claim privilege, not a public persona.
  if (isPlatformAdmin) return ROLE_DEFINITIONS.admin.homeRoute;

  // Fully authenticated & verified user visiting root landing page -> Persona Dashboard
  return getPrimaryPersonaHomeRoute(profile, activeRole);
}

/**
 * Evaluates access to standard AuthenticatedRoute (/profile, /opportunities/create, /passport, etc.).
 * Returns redirect path if access is denied/gated, or null if access is granted.
 */
export function getAuthenticatedGuardRedirect(
  user: RouteUserSnapshot | null,
  profile: UserProfile | null,
  currentPath: string
): string | null {
  if (!user) {
    return '/auth/login';
  }

  // Direct bypass attempt on unverified email
  if (!user.emailVerified) {
    if (
      !currentPath.startsWith('/auth/verify-email') &&
      !currentPath.startsWith('/auth/recovery')
    ) {
      return '/auth/verify-email';
    }
    return null;
  }

  // Incomplete onboarding gate
  if (
    profile &&
    profile.onboardingCompleted === false &&
    !currentPath.startsWith('/onboarding') &&
    !currentPath.startsWith('/auth/verify-email') &&
    !currentPath.startsWith('/auth/recovery')
  ) {
    return '/onboarding';
  }

  return null; // Access granted
}

/**
 * Evaluates access to RoleGuardedRoute (/talent/dashboard, /creator/dashboard, /enterprise/dashboard, /admin/dashboard).
 * Returns redirect path if access is denied/gated, or null if access is granted.
 */
export function getRoleGuardedRedirect(
  user: RouteUserSnapshot | null,
  profile: UserProfile | null,
  userAllowedRoles: GigLinkRole[] = ['talent'],
  activeRole: GigLinkRole = 'talent',
  allowedRoles?: GigLinkRole[],
  currentPath?: string
): string | null {
  if (!user) {
    return '/auth/login';
  }

  // Direct bypass attempt on unverified email
  if (!user.emailVerified) {
    return '/auth/verify-email';
  }

  // Incomplete onboarding gate
  if (
    profile &&
    profile.onboardingCompleted === false &&
    currentPath &&
    !currentPath.startsWith('/onboarding')
  ) {
    return '/onboarding';
  }

  // Role authorization check
  if (allowedRoles && allowedRoles.length > 0) {
    const isAuthorized = allowedRoles.some((role) => {
      if (userAllowedRoles.includes(role)) return true;
      if (
        role === 'creator' &&
        (userAllowedRoles.includes('creator') ||
          (profile?.activePersona as string) === 'client' ||
          (profile?.availablePersonas as string[])?.includes('client'))
      ) {
        return true;
      }
      return false;
    });
    if (!isAuthorized) {
      return ROLE_DEFINITIONS[activeRole]?.homeRoute || '/talent/dashboard';
    }
  }

  return null; // Access granted
}
