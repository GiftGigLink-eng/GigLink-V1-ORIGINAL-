import { describe, expect, it } from 'vitest';
import { deriveContractFinancialSummary } from '../lib/financialService';
import { GigLinkContract } from '../types';

function contractWithPaymentState(paymentState: string): GigLinkContract {
  return {
    id: 'contract_financial_test',
    scopeLock: { totalAmount: 100, currency: 'USD' },
    milestones: [
      {
        id: 'milestone_1',
        amount: 100,
        currency: 'USD',
        paymentState,
        fundedAmount: 100,
      },
    ],
  } as unknown as GigLinkContract;
}

describe('Contract financial summary settlement accuracy', () => {
  it.each(['release_pending', 'released', 'payout_pending'])(
    'does not count %s as settled earnings',
    (paymentState) => {
      const summary = deriveContractFinancialSummary(contractWithPaymentState(paymentState));
      expect(summary.totalPayoutPending).toBe(100);
      expect(summary.totalReleased).toBe(0);
      expect(summary.netTalentEarned).toBe(0);
      expect(summary.isFullySettled).toBe(false);
    }
  );

  it('counts only provider-confirmed paid_out as settled earnings', () => {
    const summary = deriveContractFinancialSummary(contractWithPaymentState('paid_out'));
    expect(summary.totalPayoutPending).toBe(0);
    expect(summary.totalReleased).toBe(100);
    expect(summary.netTalentEarned).toBe(95);
    expect(summary.isFullySettled).toBe(true);
  });
});
