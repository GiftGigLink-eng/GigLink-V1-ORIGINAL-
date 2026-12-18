import { classifyLegacyAccount } from '../lib/legacyAccountClassifier';

export async function runLegacyAccountClassificationTests() {
  let total = 0, passed = 0, failed = 0;
  const details: string[] = [];
  const assert = (name: string, condition: boolean) => {
    total++;
    if (condition) passed++;
    else { failed++; details.push(name); console.error('[LEGACY-ACCOUNT FAIL] ' + name); }
  };

  const confirmed = classifyLegacyAccount({
    user: { uid: 'u1', primaryPersona: 'client', activePersona: 'client', onboardingCompleted: true },
  });
  assert('Canonical primary persona with consistent completed profile is confirmed', confirmed.status === 'confirmed_canonical_identity' && confirmed.primaryPersona === 'client');

  const partner = classifyLegacyAccount({
    user: { uid: 'u2', primaryPersona: 'partner', activePersona: 'partner', activeRole: 'talent', onboardingCompleted: true },
  });
  assert('Canonical Partner identity is not downgraded by legacy talent role', partner.status === 'confirmed_canonical_identity' && partner.primaryPersona === 'partner');

  const talent = classifyLegacyAccount({ user: { uid: 'u3', activeRole: 'talent', onboardingCompleted: true } });
  assert('Legacy talent remains ambiguous between Learner and Partner', talent.status === 'ambiguous_manual_review' && talent.primaryPersona === null);

  const creator = classifyLegacyAccount({ user: { uid: 'u4', role: 'creator', onboardingCompleted: true } });
  assert('Legacy creator is only a Client candidate', creator.status === 'strong_candidate' && creator.candidatePersona === 'client' && creator.primaryPersona === null);

  const enterprise = classifyLegacyAccount({ user: { uid: 'u5', activeRole: 'enterprise', onboardingCompleted: true } });
  assert('Legacy enterprise is an Organization Admin candidate, not confirmed identity', enterprise.status === 'strong_candidate' && enterprise.candidatePersona === 'organization_admin');

  const conflict = classifyLegacyAccount({
    user: { uid: 'u6', primaryPersona: 'learner', activePersona: 'client', onboardingCompleted: true },
  });
  assert('Conflicting canonical identity fields are preserved for review', conflict.status === 'conflicting_records' && conflict.primaryPersona === null);

  const legacyConflict = classifyLegacyAccount({
    user: { uid: 'u8', primaryPersona: 'learner', activePersona: 'learner', role: 'creator', onboardingCompleted: true },
  });
  assert('A conflicting legacy role is surfaced without overriding canonical identity', legacyConflict.status === 'conflicting_records' && legacyConflict.primaryPersona === null);

  const partnerAlias = classifyLegacyAccount({ user: { uid: 'u7', role: 'partner', onboardingCompleted: true } });
  assert('Legacy partner role remains a candidate, not a confirmed primary identity', partnerAlias.status === 'strong_candidate' && partnerAlias.candidatePersona === 'partner');

  return { total, passed, failed, details };
}
