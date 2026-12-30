import { describe, expect, it } from 'vitest';
import {
  IDENTITY_EVIDENCE_MAX_BYTES,
  identityEvidenceObjectPath,
  identityEvidenceRetentionDeadline,
  validateIdentityEvidenceBytes,
} from '../server/identityEvidence';

describe('identity evidence validation', () => {
  it('derives a fixed owner-bound object path and rejects path injection', () => {
    expect(identityEvidenceObjectPath('user_1', 'verification_1'))
      .toBe('identityEvidence/user_1/verification_1/document');
    expect(() => identityEvidenceObjectPath('user/other', 'verification_1')).toThrow();
    expect(() => identityEvidenceObjectPath('user_1', '../other')).toThrow();
  });

  it('accepts JPEG, PNG, and PDF only when their bytes match their declared type', () => {
    expect(validateIdentityEvidenceBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg').valid).toBe(true);
    expect(validateIdentityEvidenceBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png').valid).toBe(true);
    expect(validateIdentityEvidenceBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), 'application/pdf').valid).toBe(true);
    expect(validateIdentityEvidenceBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'image/jpeg').valid).toBe(false);
    expect(validateIdentityEvidenceBytes(new Uint8Array([1, 2, 3]), 'text/plain').valid).toBe(false);
  });

  it('sets a fixed 90-day retention deadline after final review', () => {
    const reviewedAt = new Date('2026-12-30T00:00:00.000Z');
    expect(identityEvidenceRetentionDeadline(reviewedAt)).toBe('2027-03-30T00:00:00.000Z');
  });

  it('rejects empty and oversized payloads', () => {
    expect(validateIdentityEvidenceBytes(new Uint8Array(), 'image/jpeg').valid).toBe(false);
    expect(validateIdentityEvidenceBytes(new Uint8Array(IDENTITY_EVIDENCE_MAX_BYTES + 1), 'image/jpeg').valid).toBe(false);
  });
});
