import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const server = readFileSync('server.ts', 'utf8');
const proposals = readFileSync('src/lib/proposalService.ts', 'utf8');
const contractClient = readFileSync('src/lib/contractService.ts', 'utf8');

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

  it('records contract signatures and activation inside server transactions', () => {
    expect(server).toContain("app.post('/api/contracts/:contractId/acceptance', requirePaymentAuth");
    expect(server).toContain("app.post('/api/contracts/:contractId/activate', requirePaymentAuth");
    expect(server).toContain('transaction.update(contractRef, {');
    expect(server).toContain('status: bothAccepted ? \'active\' : \'pending_acceptance\'');
    expect(server).toContain('if (!current.creatorAcceptance?.accepted || !current.talentAcceptance?.accepted)');
  });


  it('submits and accepts final handover through server-authoritative transactions', () => {
    expect(server).toContain("app.post('/api/contracts/:contractId/final-handover/submit', requirePaymentAuth");
    expect(server).toContain("app.post('/api/contracts/:contractId/final-handover/accept', requirePaymentAuth");
    expect(server).toContain("current.finalHandover.submittedBy !== current.talentId");
    expect(server).toContain("status: 'completed'");
    expect(server).toContain("transaction.get(orgRef)");
  });

  it('does not write final handover or completion directly from the browser', () => {
    const handoverFunctions = contractClient.slice(
      contractClient.indexOf('export async function submitFinalHandover('),
      contractClient.indexOf('// =========================================================================\\n// PHASE 3: CONTRACT AMENDMENTS')
    );
    expect(handoverFunctions).toContain('/final-handover/submit');
    expect(handoverFunctions).toContain('/final-handover/accept');
    expect(handoverFunctions).toContain('postApi');
    expect(handoverFunctions).not.toContain('persistContract(');
  });

  it('does not persist contract signatures directly from the browser', () => {
    const acceptanceFunction = contractClient.slice(
      contractClient.indexOf('export async function acceptContract('),
      contractClient.indexOf('/**\n * Retrieve milestones for a specific contract')
    );
    expect(acceptanceFunction).toContain('/acceptance');
    expect(acceptanceFunction).toContain('postApi');
    expect(acceptanceFunction).not.toContain('persistContract(');
    expect(acceptanceFunction).not.toContain('runTransaction(');
  });
});
