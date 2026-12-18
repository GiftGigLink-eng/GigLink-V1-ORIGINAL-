/**
 * Read-only legacy account classification.
 * This module never reads from or writes to Firebase. Callers must supply
 * already-retrieved evidence; Firebase Auth custom claims must come from a
 * trusted server-side/Admin SDK inspection.
 */
export type CanonicalPersona = 'learner' | 'partner' | 'client' | 'organization_admin';
export type ClassificationStatus =
  | 'confirmed_canonical_identity'
  | 'strong_candidate'
  | 'ambiguous_manual_review'
  | 'privileged_claim_review'
  | 'auth_only_account'
  | 'incomplete_onboarding'
  | 'conflicting_records';

export interface LegacyClassificationInput {
  user?: Record<string, unknown> | null;
  trustPassport?: Record<string, unknown> | null;
  publicTrustPassport?: Record<string, unknown> | null;
  organization?: Record<string, unknown> | null;
  auth?: {
    exists?: boolean;
    customClaims?: Record<string, unknown> | null;
    customClaimsSource?: 'firebase_admin_sdk' | 'unverified';
  } | null;
  activityRecords?: unknown[];
}

export interface LegacyClassificationResult {
  status: ClassificationStatus;
  primaryPersona: CanonicalPersona | null;
  candidatePersona: CanonicalPersona | null;
  organizationMembership: 'confirmed' | 'review_only' | 'none' | 'conflict';
  organizationId: string | null;
  organizationType: 'company' | 'institution' | null;
  platformPrivilege: {
    status: 'confirmed_admin' | 'confirmed_verifier' | 'review_required' | 'none';
    evidence: string[];
  };
  reasons: string[];
}

const CANONICAL = new Set<CanonicalPersona>(['learner', 'partner', 'client', 'organization_admin']);

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null;
}

function canonical(value: unknown): CanonicalPersona | null {
  const candidate = clean(value);
  return candidate && CANONICAL.has(candidate as CanonicalPersona)
    ? candidate as CanonicalPersona
    : null;
}

function legacyCandidate(value: unknown): CanonicalPersona | 'ambiguous' | 'privileged' | null {
  switch (clean(value)) {
    case 'creator':
    case 'client':
      return 'client';
    case 'partner':
      return 'partner';
    case 'learner':
      return 'learner';
    case 'talent':
      return 'ambiguous';
    case 'enterprise':
    case 'agency':
    case 'organization':
    case 'organization_admin':
      return 'organization_admin';
    case 'admin':
    case 'verifier':
    case 'platform_admin':
      return 'privileged';
    default:
      return null;
  }
}

function includesUid(value: unknown, uid: string | null): boolean {
  return !!uid && Array.isArray(value) && value.includes(uid);
}

export function classifyLegacyAccount(input: LegacyClassificationInput): LegacyClassificationResult {
  const user = input.user ?? null;
  const passport = input.trustPassport ?? null;
  const publicPassport = input.publicTrustPassport ?? null;
  const org = input.organization ?? null;
  const uid = user && typeof user.uid === 'string' ? user.uid : null;
  const reasons: string[] = [];

  const primary = canonical(user?.primaryPersona);
  const active = canonical(user?.activePersona);
  const passportPersona = canonical(passport?.primaryPersona) ?? canonical(passport?.activePersona) ?? canonical(passport?.persona);
  const publicPersona = canonical(publicPassport?.primaryPersona) ?? canonical(publicPassport?.activePersona) ?? canonical(publicPassport?.persona);

  const roleValues = [user?.activeRole, user?.role, ...(Array.isArray(user?.allowedRoles) ? user.allowedRoles : [])];
  const roleEvidence = roleValues.map(legacyCandidate).filter((value) => value !== null);
  const roleCandidates = roleEvidence.filter((value): value is CanonicalPersona =>
    value !== 'ambiguous' && value !== 'privileged'
  );
  const hasPrivilegedRole = roleEvidence.includes('privileged');

  // Never treat caller-supplied or unverified claim-shaped data as privilege proof.
  // The caller must explicitly attest that claims were fetched server-side via Firebase Admin SDK.
  const authClaimsTrusted = input.auth?.customClaimsSource === 'firebase_admin_sdk';
  const authClaims = authClaimsTrusted ? input.auth?.customClaims ?? null : null;
  const suppliedClaims = input.auth?.customClaims ?? null;
  const unverifiedElevatedClaim = !authClaimsTrusted && !!suppliedClaims && (
    suppliedClaims.role === 'admin' || suppliedClaims.role === 'verifier' ||
    suppliedClaims.admin === true || suppliedClaims.verifier === true
  );
  const adminClaim = authClaims?.role === 'admin' || authClaims?.admin === true;
  const verifierClaim = authClaims?.role === 'verifier' || authClaims?.verifier === true;
  const privilegeEvidence: string[] = [];
  if (adminClaim) privilegeEvidence.push('Firebase Authentication custom claim confirms admin');
  if (verifierClaim) privilegeEvidence.push('Firebase Authentication custom claim confirms verifier');
  if (!adminClaim && !verifierClaim && hasPrivilegedRole) {
    privilegeEvidence.push('Legacy profile role requests elevated review but is not privilege proof');
  }
  if (unverifiedElevatedClaim) {
    privilegeEvidence.push('Claim-shaped data was not identified as Firebase Admin SDK evidence and is not privilege proof');
  }
  const platformPrivilege: LegacyClassificationResult['platformPrivilege'] = {
    status: adminClaim ? 'confirmed_admin'
      : verifierClaim ? 'confirmed_verifier'
      : (hasPrivilegedRole || unverifiedElevatedClaim) ? 'review_required' : 'none',
    evidence: privilegeEvidence,
  };

  const organizationId = typeof user?.organizationId === 'string' && user.organizationId.trim()
    ? user.organizationId.trim() : null;
  const orgId = org && typeof org.id === 'string' ? org.id : null;
  const orgIdConflict = !!organizationId && !!orgId && organizationId !== orgId;
  const canonicalAdmin = includesUid(org?.adminUserIds, uid);
  const canonicalMember = includesUid(org?.memberUserIds, uid);
  const aliasAdmin = includesUid(org?.adminUids, uid) || (!!uid && org?.ownerUid === uid);
  const organizationMembership: LegacyClassificationResult['organizationMembership'] =
    orgIdConflict ? 'conflict'
      : canonicalAdmin || canonicalMember ? 'confirmed'
      : aliasAdmin ? 'review_only' : 'none';
  const organizationType = org?.type === 'company' || org?.type === 'institution' ? org.type : null;

  // Public Passport is a sanitized projection, not identity or migration authority.
  // It may be noted for review, but it must never create an identity conflict.
  const canonicalEvidence = [primary, active, passportPersona].filter(
    (value): value is CanonicalPersona => value !== null
  );
  const identityConflict = canonicalEvidence.some((value) => value !== canonicalEvidence[0]);
  const roleConflict = !!primary && roleCandidates.some((value) => value !== primary);
  const candidateSet = new Set<CanonicalPersona>(roleCandidates);
  canonicalEvidence.forEach((value) => candidateSet.add(value));
  const candidatePersona = candidateSet.size === 1 ? Array.from(candidateSet)[0] : null;

  let status: ClassificationStatus;
  let primaryPersona: CanonicalPersona | null = null;

  if (identityConflict || roleConflict || orgIdConflict || organizationMembership === 'conflict') {
    status = 'conflicting_records';
    reasons.push('Conflicting identity or organization evidence must be reviewed; no persona is assigned.');
  } else if (user && user.onboardingCompleted === false) {
    status = 'incomplete_onboarding';
    reasons.push('Account profile exists but onboarding is not complete.');
  } else if (primary) {
    primaryPersona = primary;
    status = user?.onboardingCompleted === true ? 'confirmed_canonical_identity' : 'strong_candidate';
    reasons.push('Canonical primaryPersona is the highest-priority account identity evidence.');
  } else if (active) {
    primaryPersona = active;
    status = user?.onboardingCompleted === true ? 'strong_candidate' : 'ambiguous_manual_review';
    reasons.push('activePersona is supporting evidence; primaryPersona is absent.');
  } else if (candidatePersona && roleCandidates.length > 0) {
    status = 'strong_candidate';
    reasons.push('Legacy role fields suggest a candidate persona but do not establish canonical identity.');
  } else if (hasPrivilegedRole) {
    status = 'privileged_claim_review';
    reasons.push('Legacy elevated role requires independent Firebase Authentication custom-claim review.');
  } else if (!user && input.auth?.exists) {
    status = 'auth_only_account';
    reasons.push('Authentication account exists without a corresponding user profile.');
  } else if (!user && (passport || publicPassport)) {
    status = 'ambiguous_manual_review';
    reasons.push('Passport data without a user profile is supporting evidence only.');
  } else {
    status = 'ambiguous_manual_review';
    reasons.push('Insufficient authoritative identity evidence; preserve for manual review.');
  }

  if (passportPersona && primary && passportPersona !== primary) {
    reasons.push('Trust Passport conflicts with account identity and is not allowed to override it.');
  }
  if (publicPersona && primary && publicPersona !== primary) {
    reasons.push('Public Passport projection conflicts with account identity and is not migration authority.');
  }
  if (organizationMembership === 'review_only') {
    reasons.push('Organization membership is suggested by legacy aliases only; Firestore authorization uses adminUserIds.');
  }
  if (organizationType === null && org) {
    reasons.push('Organization type is not inferred from persona or legacy role.');
  }
  if (input.activityRecords?.length) {
    reasons.push('Activity records are supplementary evidence only and do not determine identity.');
  }
  if (!passport && user) reasons.push('Missing Trust Passport does not invalidate the account identity.');

  return {
    status,
    primaryPersona,
    candidatePersona,
    organizationMembership,
    organizationId,
    organizationType,
    platformPrivilege,
    reasons,
  };
}
