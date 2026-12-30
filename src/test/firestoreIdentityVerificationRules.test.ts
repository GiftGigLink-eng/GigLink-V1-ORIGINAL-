import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const rules = readFileSync('firestore.rules', 'utf8');

describe('Firestore identity verification authority', () => {
  it('does not define or accept generic verifier custom claims', () => {
    expect(rules).not.toContain('function isVerifier()');
    expect(rules).not.toContain('isVerifier()');
    expect(rules).not.toContain("request.auth.token.role == 'verifier'");
    expect(rules).not.toContain('request.auth.token.verifier == true');
  });

  it('restricts direct verification review writes to platform admins', () => {
    const verificationBlock = rules.slice(
      rules.indexOf('match /verifications/{verifId}'),
      rules.indexOf('match /organizations/{orgId}')
    );
    expect(verificationBlock).toContain('Review decisions are server-only');
    expect(verificationBlock).not.toContain('allow update: if isAdmin()');
    expect(verificationBlock).not.toContain('(isAdmin() && request.auth.uid != existing().userId');
    expect(verificationBlock).not.toContain('isVerifier()');
  });

  it('restricts private passport identity-field updates to platform admins or unchanged owner data', () => {
    const passportBlock = rules.slice(
      rules.indexOf('match /trustPassports/{passportId}'),
      rules.indexOf('match /publicTrustPassports/{passportId}')
    );
    expect(passportBlock).toContain('(isAdmin() && incoming().userId == existing().userId)');
    expect(passportBlock).toContain('incoming().identityVerified == existing().identityVerified');
    expect(passportBlock).not.toContain('isVerifier()');
  });

  it('validates the exact masked-document field written by the submission flow', () => {
    const verificationValidator = rules.slice(
      rules.indexOf('function isValidVerification'),
      rules.indexOf('function isValidOrganization')
    );
    expect(verificationValidator).toContain('data.documentNumberMasked is string');
    expect(verificationValidator).not.toContain('data.maskedNumber');
  });

});
