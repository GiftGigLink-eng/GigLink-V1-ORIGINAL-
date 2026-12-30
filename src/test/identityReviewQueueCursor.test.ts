import { describe, expect, it } from 'vitest';
import {
  decodeIdentityReviewQueueCursor,
  encodeIdentityReviewQueueCursor,
} from '../server/identityReviewQueueCursor';

describe('identity review queue cursor codec', () => {
  it('round-trips independent active-stream cursors', () => {
    const state = { pending: 'pending-doc-50', sync: 'sync-doc-100' };
    const encoded = encodeIdentityReviewQueueCursor(state);
    expect(encoded).toBeTypeOf('string');
    expect(decodeIdentityReviewQueueCursor(encoded)).toEqual(state);
  });

  it('preserves an exhausted stream as null while the other continues', () => {
    const state = { pending: null, sync: 'sync-doc-100' };
    expect(decodeIdentityReviewQueueCursor(encodeIdentityReviewQueueCursor(state))).toEqual(state);
  });

  it('returns the initial state when no cursor is supplied', () => {
    expect(decodeIdentityReviewQueueCursor(undefined)).toEqual({ pending: null, sync: null });
    expect(encodeIdentityReviewQueueCursor({ pending: null, sync: null })).toBeNull();
  });

  it.each([
    ['non-string', 42],
    ['oversized', 'a'.repeat(1025)],
    ['malformed base64 payload', Buffer.from('{bad json').toString('base64url')],
    ['array payload', Buffer.from('[]').toString('base64url')],
    ['missing stream key', Buffer.from(JSON.stringify({ pending: 'doc-1' })).toString('base64url')],
    ['extra key', Buffer.from(JSON.stringify({ pending: 'doc-1', sync: null, extra: true })).toString('base64url')],
    ['invalid document ID', Buffer.from(JSON.stringify({ pending: '../secret', sync: null })).toString('base64url')],
    ['empty document ID', Buffer.from(JSON.stringify({ pending: '', sync: null })).toString('base64url')],
    ['no continuation remains', Buffer.from(JSON.stringify({ pending: null, sync: null })).toString('base64url')],
  ])('rejects %s cursor input', (_label, cursor) => {
    expect(decodeIdentityReviewQueueCursor(cursor)).toBeNull();
  });
});
