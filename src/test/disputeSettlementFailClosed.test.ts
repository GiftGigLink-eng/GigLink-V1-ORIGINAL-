import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const service = readFileSync('src/lib/disputeService.ts', 'utf8');

describe('Dispute settlement provider-confirmation boundary', () => {
  it('does not write successful refund or payout ledger records from the client dispute service', () => {
    expect(service).not.toContain("import { appendLedgerRecord } from './financialLedgerService'");
    expect(service).not.toContain("type: 'refund_completed'");
    expect(service).not.toContain("type: 'milestone_released'");
    expect(service).not.toContain("status: 'succeeded'");
  });

  it('blocks mutual cancellation acceptance until provider-confirmed settlement is available', () => {
    expect(service).toContain('Cancellation acceptance is temporarily unavailable until provider-confirmed settlement is enabled');
    expect(service).toContain('Cancellation acceptance is unavailable until provider-confirmed settlement is enabled');
  });

  it('blocks admin arbitration until provider-confirmed refund and payout orchestration is available', () => {
    expect(service).toContain('Admin arbitration settlement is unavailable until provider-confirmed refund and payout orchestration is enabled');
    expect(service).toContain('No ledger or contract mutation without provider proof');
  });

  it('keeps proposal rejection available', () => {
    expect(service).toContain("status: 'rejected' as const");
  });
});
