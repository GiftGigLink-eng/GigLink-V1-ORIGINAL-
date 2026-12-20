import { describe, expect, it } from 'vitest';
import { mapPersonaToRole, normalizeCanonicalPersona } from '../types';

describe('canonical persona routing', () => {
  it.each([
    ['learner', 'talent'],
    ['partner', 'talent'],
    ['client', 'creator'],
    ['organization_admin', 'enterprise'],
  ] as const)('maps %s to the correct workspace role', (persona, role) => {
    expect(mapPersonaToRole(persona)).toBe(role);
  });

  it.each([
    ['learner', 'learner'],
    ['partner', 'partner'],
    ['client', 'client'],
    ['organization_admin', 'organization_admin'],
    ['enterprise', 'organization_admin'],
    ['admin', 'organization_admin'],
  ] as const)('normalizes %s to %s', (input, expected) => {
    expect(normalizeCanonicalPersona(input)).toBe(expected);
  });
});
