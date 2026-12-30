import { FieldValue } from 'firebase-admin/firestore';
import { getAdminFirestore, getIdentityEvidenceBucket } from '../src/server/firebaseAdmin';
import { identityEvidenceObjectPath } from '../src/server/identityEvidence';

async function purgeExpiredIdentityEvidence() {
  const now = new Date().toISOString();
  const db = getAdminFirestore();
  const bucket = getIdentityEvidenceBucket();
  const expired = await db.collection('verifications')
    .where('evidenceRetentionUntil', '<=', now)
    .orderBy('evidenceRetentionUntil')
    .limit(100)
    .get();

  let deleted = 0;
  for (const snapshot of expired.docs) {
    const record = snapshot.data();
    if (!['pending', 'verified', 'rejected'].includes(String(record.status)) || record.evidenceVerified !== true) continue;

    const expectedPath = identityEvidenceObjectPath(String(record.userId || ''), snapshot.id);
    if (record.evidenceObjectPath !== expectedPath) {
      // Fail closed: never delete a path that does not match the immutable owner-bound convention.
      continue;
    }

    await bucket.file(expectedPath).delete({ ignoreNotFound: true });
    const deletedAt = new Date().toISOString();
    await snapshot.ref.update({
      evidenceVerified: false,
      evidenceRetentionStatus: 'deleted',
      evidenceDeletedAt: deletedAt,
      evidenceObjectPath: FieldValue.delete(),
      evidenceContentType: FieldValue.delete(),
      evidenceSizeBytes: FieldValue.delete(),
      evidenceUploadedAt: FieldValue.delete(),
      evidenceVerifiedAt: FieldValue.delete(),
    });
    await db.collection('identityEvidenceAudit').add({
      event: 'evidence_deleted_retention_expired',
      verificationId: snapshot.id,
      subjectUserId: record.userId,
      actorUid: 'retention_job',
      createdAt: deletedAt,
    });
    deleted += 1;
  }

  // Only aggregate counts are logged; never log identifiers, file names, or document data.
  console.info(`Identity evidence retention run complete. Deleted ${deleted} expired object(s).`);
}

purgeExpiredIdentityEvidence().catch((error) => {
  console.error('Identity evidence retention run failed:', error?.message || 'unknown error');
  process.exitCode = 1;
});
