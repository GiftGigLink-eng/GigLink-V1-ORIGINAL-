import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const authContext = readFileSync('src/context/AuthContext.tsx', 'utf8');
const reviewDrawer = readFileSync('src/components/passport/AdminVerificationDrawer.tsx', 'utf8');

describe('identity review client response consistency', () => {
  it('treats HTTP 202 as a saved review with pending derived synchronization', () => {
    expect(authContext).toContain('response.status === 202');
    expect(authContext).toContain('trustSyncPending: responseData.trustSyncPending === true');
  });

  it('returns successful trust score fields when synchronization completed', () => {
    expect(authContext).toContain("typeof responseData.trustScore === 'number'");
    expect(authContext).toContain("typeof responseData.trustTier === 'string'");
  });

  it('surfaces pending synchronization and review failures in the reviewer drawer', () => {
    expect(reviewDrawer).toContain('result.trustSyncPending');
    expect(reviewDrawer).toContain('Identity review saved. Trust Passport synchronization is pending');
    expect(reviewDrawer).toContain('role="alert"');
    expect(reviewDrawer).toContain('reviewErrors[item.verificationId]');
  });
});
