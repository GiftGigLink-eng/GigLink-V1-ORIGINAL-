import { describe, expect, it } from 'vitest';
import { getCanonicalAllowedRoles, getPrimaryPersonaHomeRoute, mapPersonaToRole, normalizeCanonicalPersona, resolvePrimaryPersona } from '../types';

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

  it.each([
    ['learner', ['talent']],
    ['partner', ['talent']],
    ['client', ['creator']],
    ['organization_admin', ['enterprise']],
  ] as const)('grants only the workspace role for %s', (persona, roles) => {
    expect(getCanonicalAllowedRoles(persona)).toEqual(roles);
  });

  it('adds platform administration only when a verified claim is supplied', () => {
    expect(getCanonicalAllowedRoles('learner', true)).toEqual(['talent', 'admin']);
    expect(getCanonicalAllowedRoles('organization_admin', false)).toEqual(['enterprise']);
  });

  it.each([
    ['learner', '/talent/dashboard'],
    ['partner', '/partner/dashboard'],
    ['client', '/creator/dashboard'],
    ['organization_admin', '/enterprise/dashboard'],
  ] as const)('routes %s to its own home screen', (persona, route) => {
    expect(getPrimaryPersonaHomeRoute(persona)).toBe(route);
  });

  it('prefers immutable primary identity over active persona', () => {
    expect(resolvePrimaryPersona('partner', 'client')).toBe('partner');
  });

  it('falls back to active persona for legacy profiles', () => {
    expect(resolvePrimaryPersona(undefined, 'organization_admin')).toBe('organization_admin');
  });
});
