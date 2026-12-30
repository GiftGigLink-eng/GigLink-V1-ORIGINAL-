import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

const projectId = 'giglink-identity-rules-test';
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: 8888,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'subject_user'), {
      uid: 'subject_user',
      email: 'subject@example.test',
      displayName: 'Subject User',
      activePersona: 'learner',
      primaryPersona: 'learner',
      onboardingCompleted: true,
      identityVerified: false,
      isIdentityVerified: false,
    });
    await setDoc(doc(db, 'trustPassports', 'subject_user'), {
      userId: 'subject_user',
      headline: 'Learner',
      bio: 'Test profile',
      identityVerified: false,
    });
    await setDoc(doc(db, 'verifications', 'verification_1'), {
      userId: 'subject_user',
      status: 'pending',
      documentType: 'national_id',
      documentNumberMasked: '****1234',
      submittedAt: '2026-12-30T00:00:00.000Z',
      verifierUid: null,
      reviewedAt: null,
      rejectionReason: null,
    });
  });
});

afterAll(async () => {
  await env.cleanup();
});

describe('Firestore identity and Trust Passport authorization (emulator)', () => {
  it('allows the subject to read their own private verification record', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    await assertSucceeds(getDoc(doc(db, 'verifications', 'verification_1')));
  });

  it('denies an unrelated user access to a private verification record', async () => {
    const db = env.authenticatedContext('unrelated_user').firestore();
    await assertFails(getDoc(doc(db, 'verifications', 'verification_1')));
  });

  it('denies a user from promoting their own identityVerified flag', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    await assertFails(updateDoc(doc(db, 'users', 'subject_user'), { identityVerified: true }));
    await assertFails(updateDoc(doc(db, 'users', 'subject_user'), { isIdentityVerified: true }));
  });

  it('denies a user from changing identityVerified on their private Trust Passport', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    await assertFails(updateDoc(doc(db, 'trustPassports', 'subject_user'), { identityVerified: true }));
  });

  it('denies ordinary users from creating or updating public Trust Passports', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    const publicPassport = doc(db, 'publicTrustPassports', 'subject_user');
    await assertFails(setDoc(publicPassport, {
      userId: 'subject_user',
      displayName: 'Subject User',
      headline: 'Verified',
      trustScore: 99,
      trustTier: 'verified',
      identityVerified: true,
    }));
  });

  it('denies the applicant from changing the verification review outcome', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    await assertFails(updateDoc(doc(db, 'verifications', 'verification_1'), {
      status: 'verified',
    }));
  });

  it('denies applicants from forging server-validated evidence metadata', async () => {
    const db = env.authenticatedContext('subject_user').firestore();
    await assertFails(updateDoc(doc(db, 'verifications', 'verification_1'), {
      evidenceObjectPath: 'identityEvidence/subject_user/verification_1/document',
      evidenceContentType: 'image/jpeg',
      evidenceSizeBytes: 4,
      evidenceUploadedAt: '2026-12-30T00:00:00.000Z',
      evidenceVerified: true,
    }));
  });

  it('denies admin-claim clients from changing the verification review outcome directly', async () => {
    const db = env.authenticatedContext('reviewer_user', { admin: true, role: 'admin' }).firestore();
    await assertFails(updateDoc(doc(db, 'verifications', 'verification_1'), {
      status: 'verified',
      verifierUid: 'reviewer_user',
      reviewedAt: '2026-12-30T00:01:00.000Z',
    }));
  });
});
