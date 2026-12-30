import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const modal = readFileSync('src/components/passport/IdentityVerificationModal.tsx', 'utf8');

describe('identity verification submission messaging', () => {
  it('does not claim encryption or official evidence upload when only a masked reference and notes are submitted', () => {
    expect(modal).toContain('masked document reference and your notes');
    expect(modal).toContain('No identity document image or official evidence is attached yet');
    expect(modal).toContain('approval is not currently available');
    expect(modal).not.toContain('safely encrypted and submitted');
    expect(modal).not.toContain('Zero-Exposure Privacy Guarantee');
  });
});
