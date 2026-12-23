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

  it('protects final handover and contract completion from direct client writes', () => {
    expect(rules).toContain("!request.resource.data.diff(resource.data).affectedKeys().hasAny(['finalHandover', 'completedAt'])");
    expect(rules).toContain("incoming().status != 'completed' || existing().status == 'completed'");
  });

  it('restricts partner service fields to the Partner identity', () => {
    expect(rules).toContain("hasPersona('partner'))");
    expect(rules).toContain("affectedKeys().hasAny(['partnerServices'])");
  });
});
