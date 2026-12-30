import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';
import { readFileSync } from 'node:fs';

const projectId = 'giglink-identity-storage-test';
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId,
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync('storage.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await env.clearStorage();
});

afterAll(async () => env.cleanup());

describe('private identity evidence Storage rules', () => {
  it('denies browser uploads even when the caller is authenticated', async () => {
    const storage = env.authenticatedContext('applicant_1').storage();
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    await assertFails(uploadBytes(ref(storage, 'identityEvidence/applicant_1/verification_1/document'), file));
  });

  it('denies browser reads and deletes for authenticated applicants and reviewers', async () => {
    const applicantStorage = env.authenticatedContext('applicant_1').storage();
    const reviewerStorage = env.authenticatedContext('reviewer_1', { admin: true }).storage();
    const applicantObject = ref(applicantStorage, 'identityEvidence/applicant_1/verification_1/document');
    const reviewerObject = ref(reviewerStorage, 'identityEvidence/applicant_1/verification_1/document');
    await assertFails(getBytes(applicantObject));
    await assertFails(deleteObject(applicantObject));
    await assertFails(getBytes(reviewerObject));
    await assertFails(deleteObject(reviewerObject));
  });

  it('denies unauthenticated access to every identity evidence path', async () => {
    const storage = env.unauthenticatedContext().storage();
    const object = ref(storage, 'identityEvidence/applicant_1/verification_1/document');
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await assertFails(uploadBytes(object, file));
    await assertFails(getBytes(object));
  });
});
