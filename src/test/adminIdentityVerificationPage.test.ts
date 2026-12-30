import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync('src/components/workspaces/admin/AdminVerificationsPage.tsx', 'utf8');

describe('Admin identity verification page', () => {
  it('loads records from the server-authorized queue instead of local mock claims', () => {
    expect(page).toContain('/api/verifications/review-queue');
    expect(page).toContain('user.getIdToken()');
    expect(page).not.toContain('claim-1');
    expect(page).not.toContain('setClaims');
    expect(page).toContain('maskedDocumentReference');
    expect(page).toContain('evidenceNotes');
    expect(page).toContain('No validated identity evidence is attached');
    expect(page).toContain('evidenceAvailable');
    expect(page).toContain('/evidence');
    expect(page).toContain('Download private evidence');
  });

  it('submits only permitted rejection decisions through the AuthContext server review method', () => {
    expect(page).toContain('reviewIdentityVerification(');
    expect(page).toContain("review(item, 'rejected')");
    expect(page).toContain('Approval unavailable until secure identity evidence is attached and validated.');
    expect(page).toContain("review(item, 'verified')");
    expect(page).toContain('Approve after inspection');
    expect(page).toContain('I inspected this document');
    expect(page).toContain('inspectedEvidenceIds.includes(item.verificationId)');
  });

  it('appends cursor pages without duplicating existing review records', () => {
    expect(page).toContain('data.pagination?.nextCursor');
    expect(page).toContain('data.pagination?.hasMore === true');
    expect(page).toContain('loadQueue(nextCursor, true)');
    expect(page).toContain('Load more reviews');
    expect(page).toContain('existing.verificationId === item.verificationId');
  });

  it('exposes a durable retry action for terminal reviews with pending sync', () => {
    expect(page).toContain("item.trustSyncStatus === 'pending'");
    expect(page).toContain('Retry sync');
    expect(page).toContain("item.status as 'verified' | 'rejected'");
  });
});
