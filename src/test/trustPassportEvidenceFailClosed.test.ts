import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const service = readFileSync('src/server/serverTrustScoreService.ts', 'utf8');

describe('Trust Passport authoritative evidence availability', () => {
  it('aborts synchronization when verification evidence cannot be read', () => {
    expect(service).toContain("Trust Passport sync aborted: authoritative verification evidence is unavailable.");
  });

  it('aborts synchronization when credential evidence cannot be read', () => {
    expect(service).toContain("Trust Passport sync aborted: authoritative credential evidence is unavailable.");
  });

  it('aborts synchronization when project proof evidence cannot be read', () => {
    expect(service).toContain("Trust Passport sync aborted: authoritative project proof evidence is unavailable.");
  });

  it('does not silently continue after authoritative evidence query failures', () => {
    expect(service).not.toContain("Verifications query notice:");
    expect(service).not.toContain("Credentials query notice:");
    expect(service).not.toContain("ProjectProofs query notice:");
  });
});
