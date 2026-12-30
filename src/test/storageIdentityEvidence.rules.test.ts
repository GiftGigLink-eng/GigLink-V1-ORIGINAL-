import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';
import { readFileSync } from 'node:fs';

const projectId = 'giglink-identity-storage-test';
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: 8888,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync('storage.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'verifications', 'verification_1'), {
      userId: 'applicant_1',
      status: 'pending',
      documentType: 'national_id',
      submittedAt: '2026-12-30T00:00:00.000Z',
    });
  });
});

afterAll(async () => env.cleanup());

describe('private identity evidence Storage rules', () => {
  it('allows an applicant to create one bounded JPEG at their own pending verification path', async () => {
    const storage = env.authenticatedContext('applicant_1').storage();
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    await assertSucceeds(uploadBytes(ref(storage, 'identityEvidence/applicant_1/verification_1/document'), file));
  });

  it('denies another user from uploading to the applicant path', async () => {
    const storage = env.authenticatedContext('attacker').storage();
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await assertFails(uploadBytes(ref(storage, 'identityEvidence/applicant_1/verification_1/document'), file));
  });

  it('denies unsupported MIME types and files larger than 5 MiB', async () => {
    const storage = env.authenticatedContext('applicant_1').storage();
    const path = 'identityEvidence/applicant_1/verification_1/document';
    await assertFails(uploadBytes(ref(storage, path), new Blob(['not an image'], { type: 'text/plain' })));
    await assertFails(uploadBytes(ref(storage, path), new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/jpeg' })));
  });

  it('denies client reads, overwrites, and deletes', async () => {
    const storage = env.authenticatedContext('applicant_1').storage();
    const object = ref(storage, 'identityEvidence/applicant_1/verification_1/document');
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await assertSucceeds(uploadBytes(object, file));
    await assertFails(getBytes(object));
    await assertFails(uploadBytes(object, file));
    await assertFails(deleteObject(object));
  });

  it('denies uploads after the verification is no longer pending or already has evidence metadata', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'verifications', 'verification_1'), {
        userId: 'applicant_1',
        status: 'rejected',
        evidenceObjectPath: 'identityEvidence/applicant_1/verification_1/document',
      });
    });
    const storage = env.authenticatedContext('applicant_1').storage();
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await assertFails(uploadBytes(ref(storage, 'identityEvidence/applicant_1/verification_1/document'), file));
  });
});
