import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('server.ts', 'utf8');
const storageRules = readFileSync('storage.rules', 'utf8');
const firestoreRules = readFileSync('firestore.rules', 'utf8');
const admin = readFileSync('src/server/firebaseAdmin.ts', 'utf8');

describe('identity evidence security workflow', () => {
  it('restricts browser Storage writes to the applicant own pending record and create-only evidence object', () => {
    expect(storageRules).toContain("request.auth.uid == userId");
    expect(storageRules).toContain("verification().userId == userId");
    expect(storageRules).toContain("verification().status == 'pending'");
    expect(storageRules).toContain("allow get, list, update, delete: if false");
    expect(storageRules).toContain('request.resource.size <= 5 * 1024 * 1024');
  });

  it('makes verification documents immutable to client updates', () => {
    const block = firestoreRules.slice(
      firestoreRules.indexOf('match /verifications/{verifId}'),
      firestoreRules.indexOf('match /organizations/{orgId}')
    );
    expect(block).toContain('allow update: if false;');
  });

  it('requires explicit staging-only Storage bucket configuration', () => {
    expect(admin).toContain("getTargetProjectId() !== STAGING_FIREBASE_PROJECT_ID");
    expect(admin).toContain('GIGLINK_IDENTITY_STORAGE_BUCKET');
    expect(admin).toContain('expectedBucketName');
  });

  it('validates evidence bytes before attaching server-trusted metadata', () => {
    const route = server.slice(
      server.indexOf("app.post('/api/verifications/finalize-evidence'"),
      server.indexOf("app.get('/api/verifications/:verificationId/evidence'")
    );
    expect(route).toContain('record.userId !== verifiedUser.uid');
    expect(route).toContain("record.status !== 'pending'");
    expect(route).toContain('validateIdentityEvidenceBytes(bytes, contentType)');
    expect(route).toContain('evidenceVerified: true');
    expect(server).toContain('evidenceInspected !== true');
    expect(route).toContain("collection('identityEvidenceAudit')");
  });

  it('serves evidence only through CEO-authenticated no-store attachment responses', () => {
    const route = server.slice(
      server.indexOf("app.get('/api/verifications/:verificationId/evidence'"),
      server.indexOf('// 8A. Server-authorized identity review queue.')
    );
    expect(route).toContain('if (!verifiedUser.isCeo)');
    expect(route).toContain("Content-Disposition");
    expect(route).toContain("Cache-Control', 'private, no-store");
    expect(route).not.toContain('getSignedUrl');
    expect(route).toContain("event: 'evidence_accessed'");
  });

  it('sets a retention deadline after final review and includes a purge job', () => {
    expect(server).toContain('identityEvidenceRetentionDeadline(new Date(now))');
    expect(readFileSync('scripts/purgeIdentityEvidence.ts', 'utf8')).toContain("evidenceRetentionStatus: 'deleted'");
  });
});
