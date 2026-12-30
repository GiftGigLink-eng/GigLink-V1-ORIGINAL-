import { describe, expect, it } from 'vitest';
import {
  IdentityReviewConflictError,
  isIdempotentIdentityReview,
} from '../server/identityReviewConsistency';

describe('identity review retry consistency', () => {
  it('accepts an exact retry by the original reviewer', () => {
    expect(isIdempotentIdentityReview({
      status: 'verified',
      verifierUid: 'reviewer-1',
      rejectionReason: null,
    }, 'verified', 'reviewer-1', null)).toBe(true);
  });

  it('accepts an exact rejection retry only with the same reason', () => {
    expect(isIdempotentIdentityReview({
      status: 'rejected',
      verifierUid: 'reviewer-1',
      rejectionReason: 'Document could not be validated.',
    }, 'rejected', 'reviewer-1', 'Document could not be validated.')).toBe(true);
  });

  it('rejects a different outcome, reviewer, or rejection reason', () => {
    const existing = {
      status: 'rejected',
      verifierUid: 'reviewer-1',
      rejectionReason: 'Document could not be validated.',
    };
    expect(isIdempotentIdentityReview(existing, 'verified', 'reviewer-1', null)).toBe(false);
    expect(isIdempotentIdentityReview(existing, 'rejected', 'reviewer-2', 'Document could not be validated.')).toBe(false);
    expect(isIdempotentIdentityReview(existing, 'rejected', 'reviewer-1', 'Different reason.')).toBe(false);
  });

  it('exposes a distinct conflict error for an already-reviewed request', () => {
    expect(new IdentityReviewConflictError('conflict')).toBeInstanceOf(Error);
  });
});
