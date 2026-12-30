export type IdentityReviewStatus = 'verified' | 'rejected';

export interface ExistingIdentityReview {
  status?: unknown;
  verifierUid?: unknown;
  rejectionReason?: unknown;
}

/**
 * A review retry is idempotent only when the terminal outcome, reviewer,
 * and rejection reason exactly match the already-committed decision.
 */
export function isIdempotentIdentityReview(
  existing: ExistingIdentityReview,
  requestedStatus: IdentityReviewStatus,
  reviewerUid: string,
  requestedRejectionReason: string | null
): boolean {
  const storedReason = typeof existing.rejectionReason === 'string'
    ? existing.rejectionReason
    : null;

  return existing.status === requestedStatus &&
    existing.verifierUid === reviewerUid &&
    storedReason === requestedRejectionReason;
}

export class IdentityReviewConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityReviewConflictError';
  }
}
