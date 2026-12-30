import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('server.ts', 'utf8');
const reviewRoute = server.slice(
  server.indexOf("app.post('/api/verifications/review-identity'"),
  server.indexOf('// In-memory rate limiting for IL AI endpoints')
);

describe('Identity verification reviewer authorization', () => {
  it('requires the server-derived platform-owner authorization', () => {
    expect(reviewRoute).toContain('const isPrivilegedVerifier = verifiedUser.isCeo;');
  });

  it('does not grant reviewer access from generic token role or verifier claims', () => {
    expect(reviewRoute).not.toContain('verifiedUser.claims?.role');
    expect(reviewRoute).not.toContain('verifiedUser.claims?.admin');
    expect(reviewRoute).not.toContain('verifiedUser.claims?.verifier');
  });

  it('prevents self-review', () => {
    expect(reviewRoute).toContain('verifiedUser.uid === subjectUserId');
  });

  it('checks the verification belongs to the requested subject and is pending', () => {
    expect(reviewRoute).toContain('verification.userId !== subjectUserId');
    expect(reviewRoute).toContain("verification.status !== 'pending'");
    expect(reviewRoute).toContain('allowedIdentityDocumentTypes.includes(documentType)');
  });

  it('updates verification and identity flags in one Firestore transaction', () => {
    expect(reviewRoute).toContain('adminDb.runTransaction');
    expect(reviewRoute).toContain('transaction.update(verifRef');
    expect(reviewRoute).toContain('transaction.set(subjectPassportRef');
    expect(reviewRoute).toContain('transaction.update(subjectUserRef');
  });

  it('blocks new approvals while submissions have no independently verified identity evidence', () => {
    expect(reviewRoute).toContain("if (status === 'verified')");
    expect(reviewRoute).toContain('Approval is unavailable until independently validated identity evidence is securely attached.');
    expect(reviewRoute).toContain('verification.evidenceVerified !== true');
    expect(reviewRoute).toContain('evidenceInspected !== true');
    expect(reviewRoute).toContain('evidenceInspectedBy: verifiedUser.uid');
    expect(reviewRoute).toContain('identityEvidenceObjectPath(subjectUserId, verificationId)');
    expect(reviewRoute).toContain('Exact same-decision retries remain allowed to repair derived synchronization.');
  });

  it('requires a bounded rejection reason for rejected requests', () => {
    expect(reviewRoute).toContain("status === 'rejected'");
    expect(reviewRoute).toContain('normalizedRejectionReason.length > 1000');
  });

  it('allows only an exact same-review retry and returns conflicts for changed decisions', () => {
    expect(reviewRoute).toContain('isIdempotentIdentityReview(');
    expect(reviewRoute).toContain('new IdentityReviewConflictError');
    expect(reviewRoute).toContain('res.status(409)');
  });

  it('keeps identity verified when another approved identity document exists', () => {
    expect(reviewRoute).toContain(".where('status', '==', 'verified')");
    expect(reviewRoute).toContain("const hasVerifiedIdentity = status === 'verified'");
    expect(reviewRoute).toContain('identityVerified: hasVerifiedIdentity');
  });

  it('reports a saved review separately when Trust Passport sync is pending', () => {
    expect(reviewRoute).toContain('res.status(202)');
    expect(reviewRoute).toContain('trustSyncPending: true');
    expect(reviewRoute).toContain('retry the same review to synchronize it');
  });
});

describe('Identity verification queue authorization and durable sync state', () => {
  const queueRoute = server.slice(server.indexOf("app.get('/api/verifications/review-queue'"), server.indexOf("app.post('/api/verifications/review-identity'"));
  it('requires server-derived CEO authorization for queue access', () => {
    expect(queueRoute).toContain('verifiedUser.isCeo');
    expect(queueRoute).toContain('CEO authorization required');
  });
  it('returns only minimized review metadata and never raw identity evidence', () => {
    expect(queueRoute).toContain('verificationId: doc.id');
    expect(queueRoute).toContain("subjectUserId: String(data.userId || '')");
    expect(queueRoute).not.toMatch(/data\.documentNumber(?!Masked)/);
    expect(queueRoute).not.toMatch(/data\.evidenceObjectPath/);
    expect(queueRoute).not.toMatch(/data\.evidenceBytes/);
    expect(queueRoute).toContain('evidenceAvailable: data.evidenceVerified === true');
  });
  it('uses independent stable document-ID cursors for both active queue streams', () => {
    expect(queueRoute).toContain('decodeIdentityReviewQueueCursor(req.query.cursor)');
    expect(queueRoute).toContain('cursorState.pending');
    expect(queueRoute).toContain('cursorState.sync');
    expect(queueRoute).toContain('FieldPath.documentId()');
    expect(queueRoute).toContain('query.startAfter(cursorSnapshot)');
    expect(queueRoute).toContain("Review queue cursor is no longer valid. Refresh the queue and try again.");
    expect(queueRoute).toContain("res.status(400)");
    expect(queueRoute).toContain('encodeIdentityReviewQueueCursor(nextCursorState)');
    expect(queueRoute).toContain('nextCursor');
    expect(queueRoute).toContain('pageSize + 1');
    expect(queueRoute).not.toContain('pendingHasMore');
    expect(queueRoute).not.toContain('syncPendingHasMore');
  });
  it('keeps legacy terminal reviews separate and marks their sync state unknown', () => {
    expect(queueRoute).toContain("data.status");
    expect(queueRoute).toContain("trustSyncStatus: 'unknown_legacy'");
    expect(queueRoute).toContain('requiresManualSyncAudit: true');
    expect(queueRoute).toContain('legacyAudit');
    expect(queueRoute).toContain("trustSyncStatus: 'unknown_legacy'");
    expect(queueRoute).toContain("trustSyncStatus: data.trustSyncStatus === 'pending' ? 'pending' : data.trustSyncStatus === 'synced' ? 'synced' : 'unknown'");
  });
  it('persists pending and synced Trust Passport states', () => {
    expect(reviewRoute).toContain("trustSyncStatus: 'pending'");
    expect(reviewRoute).toContain("trustSyncStatus: 'synced'");
  });
});
