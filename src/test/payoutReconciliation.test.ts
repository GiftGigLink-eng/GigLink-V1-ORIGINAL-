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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ledgerSource = readFileSync(
  resolve(process.cwd(), 'src/server/payments/serverFinancialLedgerService.ts'),
  'utf8'
);
const serverSource = readFileSync(resolve(process.cwd(), 'server.ts'), 'utf8');
const paystackSource = readFileSync(
  resolve(process.cwd(), 'src/server/payments/PaystackAdapter.ts'),
  'utf8'
);

describe('Payout provider reference correlation', () => {
  it('requires the exact reserved reference before recording payout success', () => {
    expect(ledgerSource).toContain(
      "if (!payoutReference || milestone.providerPayoutReference !== payoutReference)"
    );
    expect(ledgerSource).toContain(
      'Payout confirmation reference does not match the reserved provider operation.'
    );
  });

  it('requires the exact reserved reference before recording payout failure', () => {
    expect(ledgerSource).toContain(
      'Payout failure reference does not match the reserved provider operation.'
    );
  });

  it('does not substitute a stored or event ID reference for a missing webhook reference', () => {
    expect(serverSource).toContain('const payoutRef = event.paymentReference;');
    expect(serverSource).toContain(
      "Transfer success did not match a reserved payout reference; no ledger state changed."
    );
    expect(serverSource).toContain(
      "Transfer failure did not match a reserved payout reference; no ledger state changed."
    );
  });

  it('preserves Paystack transfer reference during provider reconciliation', () => {
    expect(paystackSource).toContain(
      'const payoutId = transferData.reference || reference;'
    );
  });
});

describe('Immediate payout settlement response', () => {
  it('returns the provider-confirmed PAID_OUT snapshot when synchronous settlement succeeds', () => {
    expect(serverSource).toContain('milestone: payoutSettlement?.milestone || releaseResult.milestone');
    expect(serverSource).toContain('contract: payoutSettlement?.contract || releaseResult.contract');
    expect(serverSource).toContain('payoutLedgerRecord: payoutSettlement?.ledgerRecord || null');
  });

  it('keeps the intermediate RELEASED snapshot only when settlement recording must be reconciled', () => {
    expect(serverSource).toContain('payoutSettlement ?');
    expect(serverSource).toContain('Milestone payout is awaiting settlement confirmation.');
  });
});
