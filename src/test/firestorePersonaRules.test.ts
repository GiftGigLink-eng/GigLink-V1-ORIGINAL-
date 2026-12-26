import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const rules = readFileSync('firestore.rules', 'utf8');

describe('Firestore persona and organization authorization invariants', () => {
  it('defines primary-persona-aware authorization helpers', () => {
    expect(rules).toContain('function hasPersona(persona)');
    expect(rules).toContain('function hasSelectedPersona(persona)');
    expect(rules).toContain('function isVerifiedOrgAdmin(orgId)');
  });

  it('prevents clients from assigning primaryPersona at profile creation', () => {
    expect(rules).toMatch(/allow create:[\s\S]*?!\('primaryPersona' in incoming\(\)\)/);
  });

  it('locks completed active persona and primary identity', () => {
    expect(rules).toContain('incoming().activePersona == existing().activePersona');
    expect(rules).toContain("data.activeRole != 'admin'");
    expect(rules).toContain("!data.allowedRoles.hasAny(['admin'])");
    expect(rules).toContain('incoming().primaryPersona == existing().primaryPersona');
    expect(rules).toContain("incoming().primaryPersona == incoming().activePersona");
  });

  it('prevents organization admins from changing membership or verification state themselves', () => {
    expect(rules).toContain('incoming().adminUserIds == existing().adminUserIds');
    expect(rules).toContain('incoming().memberUserIds == existing().memberUserIds');
    expect(rules).toContain('incoming().verifiedStatus == existing().verifiedStatus');
  });

  it('requires the correct persona for opportunities, applications, proposals, and contracts', () => {
    expect(rules).toContain("hasPersona('client')");
    expect(rules).toContain("hasPersona('organization_admin') && isVerifiedOrgAdmin");
    expect(rules).toContain("(hasPersona('learner') || hasPersona('partner'))");
    expect(rules).toContain("hasPersona('partner')"); 
  });

  it('requires proposals to target the actual creator of an open, unawarded opportunity', () => {
    expect(rules).toContain('function isOpenOpportunityForProposal()');
    expect(rules).toContain('opportunity.status == \'open\'');
    expect(rules).toContain('opportunity.creatorId == incoming().creatorId');
    expect(rules).toContain('opportunity.selectedProposalId == null');
    expect(rules).toContain('opportunity.contractId == null');
    expect(rules).toContain('isOpenOpportunityForProposal()');
  });

  it('requires contract creation to reference the matching accepted application and opportunity', () => {
    expect(rules).toContain('function isAcceptedApplicationForContract(data)');
    expect(rules).toContain("get(applicationPath).data.status == 'accepted'");
    expect(rules).toContain('get(applicationPath).data.applicantId == data.talentId');
    expect(rules).toContain('get(applicationPath).data.opportunityId == data.opportunityId');
    expect(rules).toContain('get(applicationPath).data.opportunityCreatorId == data.creatorId');
    expect(rules).toContain('get(opportunityPath).data.creatorId == data.creatorId');
    expect(rules).toContain('isAcceptedApplicationForContract(incoming())');
  });

  it('protects final handover and contract completion from direct client writes', () => {
    expect(rules).toContain("!request.resource.data.diff(resource.data).affectedKeys().hasAny(['finalHandover', 'completedAt'])");
    expect(rules).toContain("incoming().status != 'completed' || existing().status == 'completed'");
  });

  it('restricts partner service fields to the Partner identity', () => {
    expect(rules).toContain("hasPersona('partner'))");
    expect(rules).toContain("affectedKeys().hasAny(['partnerServices'])");
  });
});
