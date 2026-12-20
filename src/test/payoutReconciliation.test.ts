import { describe, expect, it } from 'vitest';
import { requiresReleaseCommitBeforePayoutSuccess } from '../server/payments/paymentStateMachine';

describe('Payout reconciliation state handling', () => {
  it('commits RELEASED before PAID_OUT when payout starts from held escrow', () => {
    expect(requiresReleaseCommitBeforePayoutSuccess('held')).toBe(true);
  });

  it('commits RELEASED before PAID_OUT when payout is reserved', () => {
    expect(requiresReleaseCommitBeforePayoutSuccess('release_pending')).toBe(true);
  });

  it.each(['released', 'payout_pending', 'payout_failed', 'paid_out'] as const)(
    'does not repeat RELEASED transition when payout is already in %s',
    (state) => {
      expect(requiresReleaseCommitBeforePayoutSuccess(state)).toBe(false);
    }
  );

  it.each(['unfunded', 'funding_pending', 'funding_failed', 'refunded', 'refund_pending'] as const)(
    'does not treat %s as a valid payout-finalization starting point',
    (state) => {
      expect(requiresReleaseCommitBeforePayoutSuccess(state)).toBe(false);
    }
  );
});
