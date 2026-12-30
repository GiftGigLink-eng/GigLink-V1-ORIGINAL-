import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const paymentAuth = readFileSync('src/server/payments/paymentAuth.ts', 'utf8');

describe('Firebase payment token revocation enforcement', () => {
  it('checks revocation and disabled-user status during Admin SDK token verification', () => {
    expect(paymentAuth).toContain('adminAuth.verifyIdToken(token, true)');
  });

  it('does not derive CEO authorization from request-supplied fields', () => {
    expect(paymentAuth).toContain("process.env.CEO_UID");
    expect(paymentAuth).toContain('uid === configuredCeoUid');
  });
});
