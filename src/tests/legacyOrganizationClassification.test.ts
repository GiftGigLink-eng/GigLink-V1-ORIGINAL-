import { classifyLegacyAccount } from '../lib/legacyAccountClassifier';

export async function runLegacyOrganizationClassificationTests() {
  let total = 0, passed = 0, failed = 0;
  const details: string[] = [];
  const assert = (name: string, condition: boolean) => {
    total++;
    if (condition) passed++;
    else { failed++; details.push(name); console.error('[LEGACY-ORG FAIL] ' + name); }
  };

  const admin = classifyLegacyAccount({
    user: { uid: 'owner-1', organizationId: 'org-1', primaryPersona: 'organization_admin', activePersona: 'organization_admin', onboardingCompleted: true },
    organization: { id: 'org-1', type: 'company', adminUserIds: ['owner-1'], memberUserIds: ['owner-1'], verifiedStatus: false },
  });
  assert('Canonical adminUserIds membership is confirmed separately from persona', admin.organizationMembership === 'confirmed' && admin.primaryPersona === 'organization_admin');
  assert('Explicit company organization type is preserved', admin.organizationType === 'company');

  const institution = classifyLegacyAccount({
    user: { uid: 'member-1', organizationId: 'org-2', primaryPersona: 'learner', onboardingCompleted: true },
    organization: { id: 'org-2', type: 'institution', memberUserIds: ['member-1'] },
  });
  assert('Institution type and member status are independent of personal persona', institution.organizationType === 'institution' && institution.organizationMembership === 'confirmed' && institution.primaryPersona === 'learner');

  const aliases = classifyLegacyAccount({
    user: { uid: 'owner-2', organizationId: 'org-3', activeRole: 'enterprise', onboardingCompleted: true },
    organization: { id: 'org-3', type: 'company', adminUids: ['owner-2'], ownerUid: 'owner-2' },
  });
  assert('Legacy organization aliases are review evidence, not confirmed membership', aliases.organizationMembership === 'review_only');
  assert('Alias membership does not grant confirmed identity or privilege', aliases.primaryPersona === null && aliases.platformPrivilege.status === 'none');

  const mismatch = classifyLegacyAccount({
    user: { uid: 'u4', organizationId: 'org-a' },
    organization: { id: 'org-b', type: 'company' },
  });
  assert('Mismatched organization identifiers require conflict review', mismatch.status === 'conflicting_records' && mismatch.organizationMembership === 'conflict');

  const unknownType = classifyLegacyAccount({
    user: { uid: 'u5', organizationId: 'org-5' },
    organization: { id: 'org-5', type: 'unknown' },
  });
  assert('Unknown organization type is not inferred', unknownType.organizationType === null);

  return { total, passed, failed, details };
}
