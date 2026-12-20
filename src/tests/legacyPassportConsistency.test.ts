import { classifyLegacyAccount } from '../lib/legacyAccountClassifier';

export async function runLegacyPassportConsistencyTests() {
  let total = 0, passed = 0, failed = 0;
  const details: string[] = [];
  const assert = (name: string, condition: boolean) => {
    total++;
    if (condition) passed++;
    else { failed++; details.push(name); console.error('[LEGACY-PASSPORT FAIL] ' + name); }
  };

  const missing = classifyLegacyAccount({
    user: { uid: 'u1', primaryPersona: 'learner', activePersona: 'learner', onboardingCompleted: true },
  });
  assert('Missing Trust Passport does not invalidate canonical account identity', missing.status === 'confirmed_canonical_identity' && missing.primaryPersona === 'learner');

  const conflict = classifyLegacyAccount({
    user: { uid: 'u2', primaryPersona: 'partner', activePersona: 'partner', onboardingCompleted: true },
    trustPassport: { activePersona: 'learner' },
  });
  assert('Conflicting Trust Passport remains a conflict and cannot override user identity', conflict.status === 'conflicting_records' && conflict.primaryPersona === null);
  assert('Conflict explanation explicitly preserves account identity priority', conflict.reasons.some((reason) => reason.includes('not allowed to override')));

  const publicConflict = classifyLegacyAccount({
    user: { uid: 'u3', primaryPersona: 'client', activePersona: 'client', onboardingCompleted: true },
    publicTrustPassport: { persona: 'learner' },
  });
  assert('Public projection disagreement does not override or invalidate canonical account identity', publicConflict.status === 'confirmed_canonical_identity' && publicConflict.primaryPersona === 'client');
  assert('Public projection disagreement is recorded only as a non-authoritative note', publicConflict.reasons.some((reason) => reason.includes('Public Passport projection conflicts')));

  const consistent = classifyLegacyAccount({
    user: { uid: 'u4', primaryPersona: 'partner', activePersona: 'partner', onboardingCompleted: true },
    trustPassport: { activePersona: 'partner' },
    publicTrustPassport: { persona: 'partner' },
  });
  assert('Consistent Passport evidence supports but does not replace canonical user identity', consistent.status === 'confirmed_canonical_identity' && consistent.primaryPersona === 'partner');

  const activityOnly = classifyLegacyAccount({
    user: { uid: 'u5' },
    activityRecords: [{ type: 'partner_service_created' }],
  });
  assert('Activity records alone never establish Partner identity', activityOnly.status === 'ambiguous_manual_review' && activityOnly.primaryPersona === null);

  return { total, passed, failed, details };
}
