/**
 * Firestore identity and authorization regression suite.
 * Runs only against the isolated local Firestore Emulator (port 8888).
 */
import {
  initializeTestEnvironment,
  RulesTestEnvironment,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';

const PROJECT_ID = 'giglink-identity-rules-test';
const HOST = '127.0.0.1';
const PORT = 8888;

function userRecord(uid: string, persona: string) {
  return {
    uid,
    email: `${uid}@example.test`,
    displayName: 'Identity Test User',
    activePersona: persona,
    availablePersonas: [persona],
    allowedRoles: [persona === 'client' ? 'creator' : persona === 'organization_admin' ? 'enterprise' : 'talent'],
    activeRole: persona === 'client' ? 'creator' : persona === 'organization_admin' ? 'enterprise' : 'talent',
    onboardingCompleted: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

async function createCompletedUser(
  env: RulesTestEnvironment,
  uid: string,
  persona: 'learner' | 'partner' | 'client' | 'organization_admin'
) {
  const db = env.authenticatedContext(uid).firestore();
  await assertSucceeds(setDoc(doc(db, 'users', uid), userRecord(uid, persona)));
  await assertSucceeds(updateDoc(doc(db, 'users', uid), {
    primaryPersona: persona,
    onboardingCompleted: true,
    updatedAt: new Date().toISOString(),
  }));
  return db;
}

export async function runFirestoreIdentityRulesSuite(): Promise<{ total: number; passed: number; failed: number }> {
  const rules = readFileSync('firestore.rules', 'utf8');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: HOST, port: PORT, rules },
  });

  let total = 0;
  let passed = 0;
  let failed = 0;
  const check = async (name: string, action: () => Promise<unknown>, shouldSucceed: boolean) => {
    total++;
    try {
      await action();
      if (shouldSucceed) {
        passed++;
        console.log(`  ✓ [IDENTITY RULES] ${name}`);
      } else {
        failed++;
        console.error(`  ✗ [IDENTITY RULES] ${name} — expected denial but operation succeeded`);
      }
    } catch (error) {
      if (!shouldSucceed) {
        passed++;
        console.log(`  ✓ [IDENTITY RULES] ${name}`);
      } else {
        failed++;
        console.error(`  ✗ [IDENTITY RULES] ${name} — ${String(error)}`);
      }
    }
  };

  try {
    // User identity can be assigned at onboarding completion, but not at account creation.
    const learnerUid = 'identity_learner_01';
    const learnerDb = env.authenticatedContext(learnerUid).firestore();
    await check('Initial user record cannot self-assign a completed primary identity', () =>
      setDoc(doc(learnerDb, 'users', learnerUid), {
        ...userRecord(learnerUid, 'learner'),
        primaryPersona: 'learner',
      }), false);

    await check('New account can create its incomplete user record', () =>
      setDoc(doc(learnerDb, 'users', learnerUid), userRecord(learnerUid, 'learner')), true);
    await check('Onboarding can assign primaryPersona once while completing onboarding', () =>
      updateDoc(doc(learnerDb, 'users', learnerUid), {
        primaryPersona: 'learner',
        onboardingCompleted: true,
      }), true);
    await check('Completed account cannot change primaryPersona', () =>
      updateDoc(doc(learnerDb, 'users', learnerUid), { primaryPersona: 'partner' }), false);
    await check('Completed account cannot change activePersona', () =>
      updateDoc(doc(learnerDb, 'users', learnerUid), { activePersona: 'client' }), false);
    await check('Completed account cannot change activeRole or allowedRoles', () =>
      updateDoc(doc(learnerDb, 'users', learnerUid), {
        activeRole: 'creator',
        allowedRoles: ['creator'],
      }), false);

    // Partner service listings are available only to the Partner identity.
    const partnerDb = await createCompletedUser(env, 'identity_partner_02', 'partner');
    await check('Partner can create a Trust Passport containing service offerings', () =>
      setDoc(doc(partnerDb, 'trustPassports', 'identity_partner_02'), {
        userId: 'identity_partner_02',
        headline: 'Professional Partner',
        bio: 'Provides professional services.',
        identityVerified: false,
        partnerServices: [],
      }), true);

    const learnerDb2 = await createCompletedUser(env, 'identity_learner_03', 'learner');
    await check('Learner cannot create a Trust Passport with Partner service offerings', () =>
      setDoc(doc(learnerDb2, 'trustPassports', 'identity_learner_03'), {
        userId: 'identity_learner_03',
        headline: 'Learner',
        bio: 'Developing professional skills.',
        identityVerified: false,
        partnerServices: [],
      }), false);

    // Opportunity publishing follows the canonical public identity.
    const clientDb = await createCompletedUser(env, 'identity_client_06', 'client');
    const opportunityPayload = (creatorId: string) => ({
      title: 'Identity Rules Test Opportunity',
      creatorId,
      creatorName: 'Test Client',
      type: 'gig',
      category: 'software',
      description: 'A test opportunity used to verify persona-scoped publishing rules.',
      requiredSkills: ['TypeScript'],
      experienceLevel: 'all_levels',
      locationType: 'remote',
      compensationType: 'competitive',
      currency: 'NGN',
      status: 'open',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await check('Client can publish an individual opportunity', () =>
      setDoc(doc(clientDb, 'opportunities', 'opp_client_06'), opportunityPayload('identity_client_06')), true);
    await check('Learner cannot publish an individual opportunity', () =>
      setDoc(doc(learnerDb2, 'opportunities', 'opp_learner_03'), opportunityPayload('identity_learner_03')), false);

    // Organization membership and verification status are platform-controlled.
    const orgUid = 'identity_org_admin_04';
    const orgDb = env.authenticatedContext(orgUid).firestore();
    await assertSucceeds(setDoc(doc(orgDb, 'users', orgUid), userRecord(orgUid, 'learner')));
    const organizationBatch = writeBatch(orgDb);
    organizationBatch.update(doc(orgDb, 'users', orgUid), {
      activePersona: 'organization_admin',
      primaryPersona: 'organization_admin',
      activeRole: 'enterprise',
      onboardingCompleted: true,
      updatedAt: new Date().toISOString(),
    });
    organizationBatch.set(doc(orgDb, 'organizations', 'org_identity_04'), {
      name: 'Test Organization',
      type: 'company',
      description: 'Identity rules test organization',
      adminUserIds: [orgUid],
      memberUserIds: [orgUid],
      verifiedStatus: false,
      createdAt: new Date().toISOString(),
    });
    await check('Organization identity and pending organization record can be committed atomically', () =>
      organizationBatch.commit(), true);
    await check('Organization admin cannot add another administrator directly', () =>
      updateDoc(doc(orgDb, 'organizations', 'org_identity_04'), {
        adminUserIds: [orgUid, 'attacker_05'],
      }), false);
    await check('Organization admin cannot mark the organization verified', () =>
      updateDoc(doc(orgDb, 'organizations', 'org_identity_04'), {
        verifiedStatus: true,
      }), false);
    await check('Pending organization cannot publish organization opportunities', () =>
      setDoc(doc(orgDb, 'opportunities', 'opp_pending_org_04'), {
        ...opportunityPayload(orgUid),
        organizationId: 'org_identity_04',
      }), false);

    const platformAdminDb = env.authenticatedContext('identity_platform_admin', { role: 'admin' }).firestore();
    await check('Platform admin custom claim can complete organization verification', () =>
      updateDoc(doc(platformAdminDb, 'organizations', 'org_identity_04'), {
        verifiedStatus: true,
      }), true);
    await check('Verified Organization Admin can publish for its own organization', () =>
      setDoc(doc(orgDb, 'opportunities', 'opp_verified_org_04'), {
        ...opportunityPayload(orgUid),
        organizationId: 'org_identity_04',
      }), true);
  } finally {
    await env.cleanup();
  }

  console.log(`Firestore Identity Rules Suite: ${passed}/${total} passed; ${failed} failed.\n`);
  if (failed > 0) throw new Error(`Firestore identity rules suite failed: ${failed}/${total}`);
  return { total, passed, failed };
}

runFirestoreIdentityRulesSuite()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Firestore identity rules suite failed:', error);
    process.exit(1);
  });
