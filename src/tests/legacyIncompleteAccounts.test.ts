import { classifyLegacyAccount } from '../lib/legacyAccountClassifier';

export async function runLegacyIncompleteAccountTests() {
  let total = 0, passed = 0, failed = 0;
  const details: string[] = [];
  const assert = (name: string, condition: boolean) => {
    total++;
    if (condition) passed++;
    else { failed++; details.push(name); console.error('[LEGACY-INCOMPLETE FAIL] ' + name); }
  };

  const incomplete = classifyLegacyAccount({
    user: { uid: 'u1', primaryPersona: 'learner', activePersona: 'learner', onboardingCompleted: false },
  });
  assert('Incomplete onboarding is explicitly classified without assigning a persona', incomplete.status === 'incomplete_onboarding' && incomplete.primaryPersona === null);

  const authOnly = classifyLegacyAccount({ auth: { exists: true } });
  assert('Authentication-only account is distinct from a profile account', authOnly.status === 'auth_only_account');

  const noAuthNoProfile = classifyLegacyAccount({});
  assert('No evidence is retained for manual review, not auto-classified', noAuthNoProfile.status === 'ambiguous_manual_review');

  const passportWithoutUser = classifyLegacyAccount({
    trustPassport: { activePersona: 'partner' },
  });
  assert('Passport without user profile is manual review, not account identity', passportWithoutUser.status === 'ambiguous_manual_review' && passportWithoutUser.primaryPersona === null);

  const noPassport = classifyLegacyAccount({
    user: { uid: 'u5', primaryPersona: 'client', activePersona: 'client', onboardingCompleted: true },
  });
  assert('Completed account without Passport remains valid', noPassport.status === 'confirmed_canonical_identity');

  return { total, passed, failed, details };
}
