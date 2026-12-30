export const IDENTITY_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const IDENTITY_EVIDENCE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

export type IdentityEvidenceContentType = typeof IDENTITY_EVIDENCE_CONTENT_TYPES[number];

export function identityEvidenceObjectPath(userId: string, verificationId: string): string {
  if (!userId || !verificationId || userId.includes('/') || verificationId.includes('/')) {
    throw new Error('Invalid identity evidence owner or verification identifier.');
  }
  return `identityEvidence/${userId}/${verificationId}/document`;
}

export function isIdentityEvidenceContentType(value: unknown): value is IdentityEvidenceContentType {
  return typeof value === 'string' &&
    IDENTITY_EVIDENCE_CONTENT_TYPES.includes(value as IdentityEvidenceContentType);
}

export function validateIdentityEvidenceBytes(
  bytes: Uint8Array,
  contentType: unknown
): { valid: boolean; reason?: string } {
  if (!isIdentityEvidenceContentType(contentType)) return { valid: false, reason: 'Unsupported identity evidence content type.' };
  if (bytes.byteLength === 0 || bytes.byteLength > IDENTITY_EVIDENCE_MAX_BYTES) {
    return { valid: false, reason: 'Identity evidence must be between 1 byte and 5 MiB.' };
  }

  const startsWith = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const isJpeg = contentType === 'image/jpeg' && startsWith(0xff, 0xd8, 0xff);
  const isPng = contentType === 'image/png' &&
    startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const isPdf = contentType === 'application/pdf' &&
    startsWith(0x25, 0x50, 0x44, 0x46, 0x2d);

  return isJpeg || isPng || isPdf
    ? { valid: true }
    : { valid: false, reason: 'File contents do not match the declared identity evidence type.' };
}

export const IDENTITY_EVIDENCE_RETENTION_DAYS = 90;

export function identityEvidenceRetentionDeadline(reviewedAt: Date): string {
  const deadline = new Date(reviewedAt.getTime() + IDENTITY_EVIDENCE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  return deadline.toISOString();
}
