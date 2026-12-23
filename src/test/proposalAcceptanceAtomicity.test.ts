import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('server.ts', 'utf8');
const proposals = readFileSync('src/lib/proposalService.ts', 'utf8');

describe('server-authoritative proposal award transaction', () => {
  it('queries all proposals from inside the Admin SDK transaction', () => {
    expect(server).toContain("app.post('/api/opportunities/accept-proposal', requirePaymentAuth");
    expect(server).toMatch(/adminDb\.runTransaction\(async \(transaction\) => \{[\s\S]*?transaction\.get\(proposalsQuery\)/);
  });

  it('commits contract creation, winner acceptance, competitor rejection, and opportunity lock together', () => {
    expect(server).toContain('transaction.create(contractRef, contract)');
    expect(server).toContain("transaction.update(targetSnapshot.ref, { status: 'accepted', contractId, updatedAt: now })");
    expect(server).toContain("status: 'rejected'");
    expect(server).toContain('transaction.update(opportunityRef, {');
  });

  it('routes the browser through the server and has no client transaction fallback', () => {
    const acceptanceFunction = proposals.slice(proposals.indexOf('export async function acceptOpportunityProposal(params:'));
    expect(acceptanceFunction).toContain("postApi<");
    expect(acceptanceFunction).toContain("'/api/opportunities/accept-proposal'");
    expect(acceptanceFunction).not.toContain('runTransaction(');
  });
});
