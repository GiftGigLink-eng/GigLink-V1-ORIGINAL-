export interface IdentityReviewQueueCursorState {
  pending: string | null;
  sync: string | null;
}

const MAX_CURSOR_LENGTH = 1024;
const MAX_DOCUMENT_ID_LENGTH = 150;

export function decodeIdentityReviewQueueCursor(rawCursor: unknown): IdentityReviewQueueCursorState | null {
  if (rawCursor === undefined || rawCursor === null || rawCursor === '') return { pending: null, sync: null };
  if (typeof rawCursor !== 'string' || rawCursor.length > MAX_CURSOR_LENGTH) return null;

  try {
    const decoded: unknown = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
    const value = decoded as Record<string, unknown>;
    const keys = Object.keys(value);
    if (keys.length !== 2 || !keys.includes('pending') || !keys.includes('sync')) return null;

    const validId = (id: unknown) =>
      id === null || (typeof id === 'string' && id.length > 0 &&
        id.length <= MAX_DOCUMENT_ID_LENGTH && !id.includes('/'));
    if (!validId(value.pending) || !validId(value.sync)) return null;
    if (value.pending === null && value.sync === null) return null;

    return { pending: value.pending as string | null, sync: value.sync as string | null };
  } catch {
    return null;
  }
}

export function encodeIdentityReviewQueueCursor(state: IdentityReviewQueueCursorState): string | null {
  if (state.pending === null && state.sync === null) return null;
  return Buffer.from(JSON.stringify(state)).toString('base64url');
}
