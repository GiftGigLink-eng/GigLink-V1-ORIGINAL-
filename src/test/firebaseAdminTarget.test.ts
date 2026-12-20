import { afterEach, describe, expect, it } from 'vitest';
import { getTargetProjectId } from '../server/firebaseAdmin';

const KEYS = ['GIGLINK_FIREBASE_TARGET', 'GIGLINK_FIREBASE_PROJECT_ID', 'GCLOUD_PROJECT'] as const;
const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]])) as Record<string, string | undefined>;

afterEach(() => {
  for (const key of KEYS) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

describe('Firebase Admin project isolation', () => {
  it('keeps production as the default target', () => {
    delete process.env.GIGLINK_FIREBASE_TARGET;
    delete process.env.GIGLINK_FIREBASE_PROJECT_ID;
    delete process.env.GCLOUD_PROJECT;
    expect(getTargetProjectId()).toBe('giglink-bf27b');
  });

  it('selects staging only through explicit matching target configuration', () => {
    process.env.GIGLINK_FIREBASE_TARGET = 'staging';
    process.env.GIGLINK_FIREBASE_PROJECT_ID = 'giglink-staging-44148';
    process.env.GCLOUD_PROJECT = 'giglink-staging-44148';
    expect(getTargetProjectId()).toBe('giglink-staging-44148');
  });

  it('refuses staging when runtime project conflicts', () => {
    process.env.GIGLINK_FIREBASE_TARGET = 'staging';
    process.env.GIGLINK_FIREBASE_PROJECT_ID = 'giglink-staging-44148';
    process.env.GCLOUD_PROJECT = 'giglink-bf27b';
    expect(() => getTargetProjectId()).toThrow(/GCLOUD_PROJECT does not match the staging project/i);
  });

  it('refuses implicit staging selection', () => {
    delete process.env.GIGLINK_FIREBASE_TARGET;
    process.env.GIGLINK_FIREBASE_PROJECT_ID = 'giglink-staging-44148';
    expect(() => getTargetProjectId()).toThrow(/requires explicit GIGLINK_FIREBASE_TARGET=staging/i);
  });

  it('rejects unknown Firebase targets', () => {
    process.env.GIGLINK_FIREBASE_TARGET = 'preview';
    expect(() => getTargetProjectId()).toThrow(/must be either production or staging/i);
  });
});
