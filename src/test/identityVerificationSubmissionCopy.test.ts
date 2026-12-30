import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const modal = readFileSync('src/components/passport/IdentityVerificationModal.tsx', 'utf8');
const passportPage = readFileSync('src/components/passport/PrivatePassportPage.tsx', 'utf8');

describe('identity verification submission messaging', () => {
  it('does not claim encryption or official evidence upload when only a masked reference and notes are submitted', () => {
    expect(modal).toContain('identity document has been uploaded to private staging storage');
    expect(modal).toContain('file signature was validated');
    expect(modal).toContain('identity-evidence-file');
    expect(modal).toContain('Maximum 5 MiB');
    expect(modal).not.toContain('safely encrypted and submitted');
    expect(modal).not.toContain('Zero-Exposure Privacy Guarantee');
    expect(modal).toContain('retention job must be scheduled before live use');
    expect(passportPage).not.toContain('against official registries');
    expect(passportPage).not.toContain('instantly unlock +40');
  });
});
