import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('server.ts', 'utf8');
const storageRules = readFileSync('storage.rules', 'utf8');
const firestoreRules = readFileSync('firestore.rules', 'utf8');
const admin = readFileSync('src/server/firebaseAdmin.ts', 'utf8');

describe('identity evidence security workflow', () => {
  it('denies every direct browser Storage read and write', () => {
    expect(storageRules).toContain('allow read, write: if false;');
    expect(storageRules).not.toContain('allow create:');
  });

  it('prevents applicants from creating forged server-owned evidence metadata', () => {
    const block = firestoreRules.slice(
      firestoreRules.indexOf('match /verifications/{verifId}'),
      firestoreRules.indexOf('match /organizations/{orgId}')
    );
    expect(block).toContain("incoming().keys().hasOnly([");
    expect(block).toContain("'documentNumberMasked', 'evidenceNotes'");
    expect(block).not.toContain("'evidenceVerified'");
    expect(block).not.toContain("'evidenceObjectPath'");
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
      server.indexOf("'/api/verifications/upload-evidence'"),
      server.indexOf("app.get('/api/verifications/:verificationId/evidence'")
    );
    expect(route).toContain('record.userId !== verifiedUser.uid');
    expect(route).toContain("record.status !== 'pending'");
    expect(route).toContain('validateIdentityEvidenceBytes(bytes, contentType)');
    expect(route).toContain('evidenceVerified: true');
    expect(server).toContain('evidenceInspected !== true');
    expect(route).toContain("collection('identityEvidenceAudit')");
    const reviewRoute = server.slice(
      server.indexOf("app.post('/api/verifications/review-identity'"),
      server.indexOf("app.get('/api/verifications/review-queue'")
    );
    expect(reviewRoute).toContain('const preflightSnapshot = await verifRef.get()');
    expect(reviewRoute).toContain('await evidenceFile.exists()');
    expect(reviewRoute).toContain('await evidenceFile.getMetadata()');
    expect(reviewRoute).toContain('await evidenceFile.download()');
    expect(reviewRoute).toContain('validateIdentityEvidenceBytes(bytes, contentType)');
    expect(reviewRoute).toContain('verification.evidenceSizeBytes !== validatedEvidence.sizeBytes');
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
