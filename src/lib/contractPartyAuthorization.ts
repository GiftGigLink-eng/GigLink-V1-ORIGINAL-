export type ContractPartyRole = 'creator' | 'talent';

export interface ContractPartyIds {
  creatorId: string;
  talentId: string;
}

/** Contract acceptance and activation are personal actions; organization membership
 * does not authorize a user to sign on behalf of either named party. */
export function isDesignatedContractParty(
  contract: ContractPartyIds,
  userId: string,
  role: ContractPartyRole
): boolean {
  if (!userId) return false;
  return role === 'creator'
    ? userId === contract.creatorId
    : userId === contract.talentId;
}
