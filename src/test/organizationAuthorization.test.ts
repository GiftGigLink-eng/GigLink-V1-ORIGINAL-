import { describe, expect, it } from 'vitest';
import { isOrganizationAdminMember } from '../lib/organizationAuthorization';

describe('organization administrator membership', () => {
  it('accepts a user explicitly listed in the organization admin list', () => {
    expect(isOrganizationAdminMember('admin-1', { verifiedStatus: true, adminUserIds: ['admin-1', 'member-1'] })).toBe(true);
  });

  it('rejects ordinary members and users absent from the admin list', () => {
    expect(isOrganizationAdminMember('member-1', { verifiedStatus: true, adminUserIds: ['admin-1'] })).toBe(false);
    expect(isOrganizationAdminMember('outsider', { verifiedStatus: true, adminUserIds: ['admin-1'] })).toBe(false);
  });

  it('rejects administrators of organizations that are not verified', () => {
    expect(isOrganizationAdminMember('admin-1', { verifiedStatus: false, adminUserIds: ['admin-1'] })).toBe(false);
    expect(isOrganizationAdminMember('admin-1', { adminUserIds: ['admin-1'] })).toBe(false);
    expect(isOrganizationAdminMember('admin-1', { verifiedStatus: 'true', adminUserIds: ['admin-1'] })).toBe(false);
  });

  it('fails closed for missing or malformed organization records', () => {
    expect(isOrganizationAdminMember('admin-1', null)).toBe(false);
    expect(isOrganizationAdminMember('admin-1', undefined)).toBe(false);
    expect(isOrganizationAdminMember('admin-1', { verifiedStatus: true, adminUserIds: 'admin-1' })).toBe(false);
    expect(isOrganizationAdminMember('', { verifiedStatus: true, adminUserIds: [''] })).toBe(false);
  });
});
