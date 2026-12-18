import { classifyLegacyAccount } from '../lib/legacyAccountClassifier';

export async function runLegacyPrivilegeClassificationTests() {
  let total = 0, passed = 0, failed = 0;
  const details: string[] = [];
  const assert = (name: string, condition: boolean) => {
    total++;
    if (condition) passed++;
    else { failed++; details.push(name); console.error('[LEGACY-PRIVILEGE FAIL] ' + name); }
  };

  const profileAdmin = classifyLegacyAccount({ user: { uid: 'u1', activeRole: 'admin' } });
  assert('Profile admin role alone never proves platform admin privilege', profileAdmin.platformPrivilege.status === 'review_required' && profileAdmin.status === 'privileged_claim_review');

  const profileVerifier = classifyLegacyAccount({ user: { uid: 'u2', role: 'verifier' } });
  assert('Profile verifier role alone requires review', profileVerifier.platformPrivilege.status === 'review_required');

  const unverifiedAdmin = classifyLegacyAccount({ auth: { exists: true, customClaims: { role: 'admin' } } });
  assert('Claim-shaped data without trusted-source attestation cannot prove admin privilege', unverifiedAdmin.platformPrivilege.status === 'review_required');

  const customAdmin = classifyLegacyAccount({
    auth: { exists: true, customClaims: { role: 'admin' }, customClaimsSource: 'firebase_admin_sdk' },
  });
  assert('Firebase Admin SDK admin custom claim is represented separately', customAdmin.platformPrivilege.status === 'confirmed_admin');

  const customVerifier = classifyLegacyAccount({
    auth: { exists: true, customClaims: { verifier: true }, customClaimsSource: 'firebase_admin_sdk' },
  });
  assert('Firebase Admin SDK verifier custom claim is represented separately', customVerifier.platformPrivilege.status === 'confirmed_verifier');

  const misleadingAllowedRole = classifyLegacyAccount({
    user: { uid: 'u5', primaryPersona: 'learner', activePersona: 'learner', allowedRoles: ['admin'], onboardingCompleted: true },
  });
  assert('allowedRoles admin does not override persona or prove privilege', misleadingAllowedRole.status === 'confirmed_canonical_identity' && misleadingAllowedRole.primaryPersona === 'learner' && misleadingAllowedRole.platformPrivilege.status === 'review_required');

  const noClaims = classifyLegacyAccount({ auth: { exists: true, customClaims: {} } });
  assert('Auth account without elevated custom claims has no confirmed privilege', noClaims.platformPrivilege.status === 'none');

  return { total, passed, failed, details };
}
