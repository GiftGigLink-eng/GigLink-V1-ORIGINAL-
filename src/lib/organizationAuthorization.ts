export interface OrganizationAdminRecord {
  adminUserIds?: unknown;
  verifiedStatus?: unknown;
}

/**
 * Returns true only when the authoritative organization record explicitly lists
 * the user as an administrator. Request-body role flags are never consulted.
 */
export function isOrganizationAdminMember(
  userId: string,
  organization: OrganizationAdminRecord | null | undefined
): boolean {
  if (!userId || !organization || organization.verifiedStatus !== true || !Array.isArray(organization.adminUserIds)) {
    return false;
  }
  return organization.adminUserIds.includes(userId);
}
