import { describe, expect, it } from 'vitest';
import { isDesignatedContractParty } from '../lib/contractPartyAuthorization';

const contract = { creatorId: 'client-1', talentId: 'partner-1' };

describe('contract signature party authorization', () => {
  it('allows only the named creator to sign as creator', () => {
    expect(isDesignatedContractParty(contract, 'client-1', 'creator')).toBe(true);
    expect(isDesignatedContractParty(contract, 'partner-1', 'creator')).toBe(false);
    expect(isDesignatedContractParty(contract, 'org-admin-1', 'creator')).toBe(false);
  });
  it('allows only the named talent to sign as talent', () => {
    expect(isDesignatedContractParty(contract, 'partner-1', 'talent')).toBe(true);
    expect(isDesignatedContractParty(contract, 'client-1', 'talent')).toBe(false);
    expect(isDesignatedContractParty(contract, 'org-admin-1', 'talent')).toBe(false);
  });
  it('fails closed for empty user identifiers', () => {
    expect(isDesignatedContractParty(contract, '', 'creator')).toBe(false);
    expect(isDesignatedContractParty(contract, '', 'talent')).toBe(false);
  });
});
