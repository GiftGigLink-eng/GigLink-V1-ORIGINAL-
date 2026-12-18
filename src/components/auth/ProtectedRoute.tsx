import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LoadingOverlay } from '../common/LoadingOverlay';
import { GigLinkRole, mapRoleToPersona, normalizeCanonicalPersona } from '../../types';
import {
  getPostSignInRedirect,
  getAuthenticatedGuardRedirect,
  getRoleGuardedRedirect,
} from '../../lib/authNavigationService';

interface RouteProps {
  children: React.ReactNode;
}

interface RoleGuardedRouteProps extends RouteProps {
  allowedRoles?: GigLinkRole[];
}

const ProfileLoadFailure: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="w-full flex flex-col items-center justify-center gap-3 p-8 text-center" role="alert">
    <p className="text-sm text-slate-700 dark:text-slate-300">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
    >
      Retry
    </button>
  </div>
);

export const GuestRoute: React.FC<RouteProps> = ({ children }) => {
  const { user, profile, loading, profileLoadStatus, profileLoadError, retryProfileLoad, activeRole, isTokenAdmin } = useAuth();
  const location = useLocation();

  if (loading || (user && !profile && profileLoadStatus !== 'error')) {
    return <LoadingOverlay message="Checking authentication status..." />;
  }
  if (user && !profile && profileLoadStatus === 'error') {
    return <ProfileLoadFailure message={profileLoadError || 'Your account profile could not be loaded.'} onRetry={retryProfileLoad} />;
  }

  if (user) {
    const fromPath = (location.state as any)?.from?.pathname;
    const targetRedirect = getPostSignInRedirect(user, profile, activeRole, fromPath, isTokenAdmin);
    return <Navigate to={targetRedirect} replace />;
  }

  return <>{children}</>;
};

export const AuthenticatedRoute: React.FC<RouteProps> = ({ children }) => {
  const { user, profile, loading, profileLoadStatus, profileLoadError, retryProfileLoad } = useAuth();
  const location = useLocation();

  if (loading || (user && !profile && profileLoadStatus !== 'error')) {
    return <LoadingOverlay message="Verifying session..." />;
  }
  if (user && !profile && profileLoadStatus === 'error') {
    return <ProfileLoadFailure message={profileLoadError || 'Your account profile could not be loaded.'} onRetry={retryProfileLoad} />;
  }

  const redirectPath = getAuthenticatedGuardRedirect(user, profile, location.pathname);
  if (redirectPath) {
    if (redirectPath === '/auth/login') {
      return <Navigate to="/auth/login" state={{ from: location }} replace />;
    }
    return <Navigate to={redirectPath} replace />;
  }

  return <>{children}</>;
};

export const RoleGuardedRoute: React.FC<RoleGuardedRouteProps> = ({ children, allowedRoles }) => {
  const { user, profile, loading, profileLoadStatus, profileLoadError, retryProfileLoad, activeRole, allowedRoles: userAllowedRoles, isTokenAdmin } = useAuth();
  const location = useLocation();

  if (loading || (user && !profile && profileLoadStatus !== 'error')) {
    return <LoadingOverlay message="Verifying role permissions..." />;
  }
  if (user && !profile && profileLoadStatus === 'error') {
    return <ProfileLoadFailure message={profileLoadError || 'Your account profile could not be loaded.'} onRetry={retryProfileLoad} />;
  }

  if (!user) {
    const redirectPath = getRoleGuardedRedirect(
      user,
      profile,
      userAllowedRoles,
      activeRole,
      allowedRoles,
      location.pathname
    );
    if (redirectPath === '/auth/login') {
      return <Navigate to="/auth/login" state={{ from: location }} replace />;
    }
    return <Navigate to={redirectPath || '/auth/login'} replace />;
  }

  // Route authorization is based on the account's canonical identity, not a
  // mutable active-role selector. Platform admin access remains claim-backed.
  const canonicalPersona = profile?.primaryPersona || profile?.activePersona;
  const normalizedPersona = canonicalPersona
    ? normalizeCanonicalPersona(canonicalPersona)
    : null;
  const personaAllowed = (allowedRoles || []).some((role) => {
    if (role === 'admin') return isTokenAdmin;
    return normalizedPersona === mapRoleToPersona(role);
  });

  if (!personaAllowed) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};


