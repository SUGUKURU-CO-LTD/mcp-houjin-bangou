import { describe, it, expect } from 'vitest';
import {
  encodeCursor,
  decodeCursor,
  computeNextCursor,
  encodeNameSearchCursor,
  decodeNameSearchCursor,
  validateNameSearchCursor,
} from '../../src/lib/pagination.js';

describe('pagination cursor', () => {
  it('encode/decode round-trip', () => {
    const encoded = encodeCursor(3, 'query-hash-abc');
    const decoded = decodeCursor(encoded);
    expect(decoded?.divide).toBe(3);
    expect(decoded?.queryKey).toBe('query-hash-abc');
  });

  it('undefined cursor returns null', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('')).toBeNull();
  });

  it('invalid cursor returns null', () => {
    expect(decodeCursor('not-a-cursor')).toBeNull();
    expect(decodeCursor('!@#$%')).toBeNull();
  });

  it('divide out of range returns null', () => {
    const bad = Buffer.from(JSON.stringify({ divide: 0 })).toString('base64url');
    expect(decodeCursor(bad)).toBeNull();
    const bad2 = Buffer.from(JSON.stringify({ divide: 100000 })).toString('base64url');
    expect(decodeCursor(bad2)).toBeNull();
  });

  it('computeNextCursor null when on last page', () => {
    expect(computeNextCursor(3, 3)).toBeNull();
    expect(computeNextCursor(5, 3)).toBeNull();
  });

  it('computeNextCursor returns next page cursor', () => {
    const next = computeNextCursor(1, 3, 'key');
    expect(next).not.toBeNull();
    const decoded = decodeCursor(next ?? undefined);
    expect(decoded?.divide).toBe(2);
    expect(decoded?.queryKey).toBe('key');
  });
});

describe('NameSearchCursor (B2 spec)', () => {
  it('encode/decode round-trip preserves offset and data_as_of', () => {
    const encoded = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2026-10-12',
      divide: 1,
      queryKey: 'tokyo-search',
    });
    const decoded = decodeNameSearchCursor(encoded);
    expect(decoded?.offset).toBe(10);
    expect(decoded?.data_as_of).toBe('2026-10-12');
    expect(decoded?.divide).toBe(1);
    expect(decoded?.queryKey).toBe('tokyo-search');
  });

  it('validateNameSearchCursor accepts valid cursor matching data_as_of', () => {
    const encoded = encodeNameSearchCursor({
      offset: 20,
      data_as_of: '2026-10-12',
    });
    const result = validateNameSearchCursor(encoded, '2026-10-12');
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.payload.offset).toBe(20);
    }
  });

  it('validateNameSearchCursor detects stale cursor when data_as_of differs', () => {
    const encoded = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2026-10-01',
    });
    const result = validateNameSearchCursor(encoded, '2026-10-12');
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('stale');
      expect(result.message).toContain('公表データが更新されたため');
    }
  });

  it('validateNameSearchCursor detects invalid cursor string', () => {
    const result = validateNameSearchCursor('bad-format-string', '2026-10-12');
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('malformed');
    }
  });

  it('rejects non-integer, negative, or >10000 offset and invalid divide', () => {
    for (const badPayload of [
      { offset: -1, data_as_of: '2026-10-12' },
      { offset: 1.5, data_as_of: '2026-10-12' },
      { offset: 10_001, data_as_of: '2026-10-12' },
      { offset: 10, data_as_of: '2026-10-12', divide: 0 },
      { offset: 10, data_as_of: '2026-10-12', divide: 100_000 },
      { offset: 10, data_as_of: '2026-10-12', divide: 1.2 },
      { offset: 10, data_as_of: '' },
    ]) {
      const encoded = Buffer.from(JSON.stringify(badPayload), 'utf-8').toString('base64url');
      expect(decodeNameSearchCursor(encoded)).toBeNull();
    }
  });

  it('validateNameSearchCursor rejects mismatched expectedQueryKey', () => {
    const encoded = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2026-10-12',
      queryKey: 'スグクル|46',
    });

    expect(validateNameSearchCursor(encoded, '2026-10-12', 'スグクル|46').valid).toBe(true);

    const mismatch = validateNameSearchCursor(encoded, '2026-10-12', '別の会社|13');
    expect(mismatch.valid).toBe(false);
    if (!mismatch.valid) {
      expect(mismatch.reason).toBe('query_mismatch');
    }
  });

  it('preserves valid target (1 or 3), defaults cleanly when omitted, and rejects invalid target values', () => {
    const encodedTarget3 = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2026-10-12',
      target: '3',
    });
    const decoded3 = decodeNameSearchCursor(encodedTarget3);
    expect(decoded3?.target).toBe('3');

    const encodedTarget1 = encodeNameSearchCursor({
      offset: 20,
      data_as_of: '2026-10-12',
      target: '1',
    });
    const decoded1 = decodeNameSearchCursor(encodedTarget1);
    expect(decoded1?.target).toBe('1');

    const encodedOmitted = encodeNameSearchCursor({
      offset: 30,
      data_as_of: '2026-10-12',
    });
    const decodedOmitted = decodeNameSearchCursor(encodedOmitted);
    expect(decodedOmitted).not.toBeNull();
    expect(decodedOmitted?.target).toBeUndefined();

    for (const badTarget of ['2', '4', '', 1, 3, null, true]) {
      const encoded = Buffer.from(
        JSON.stringify({ offset: 10, data_as_of: '2026-10-12', target: badTarget }),
        'utf-8',
      ).toString('base64url');
      expect(decodeNameSearchCursor(encoded)).toBeNull();
    }
  });

  it('preserves boolean zenginCore, defaults cleanly when omitted, and rejects non-boolean values', () => {
    const encodedTrue = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2026-10-12',
      zenginCore: true,
    });
    const decodedTrue = decodeNameSearchCursor(encodedTrue);
    expect(decodedTrue?.zenginCore).toBe(true);

    const encodedFalse = encodeNameSearchCursor({
      offset: 20,
      data_as_of: '2026-10-12',
      zenginCore: false,
    });
    const decodedFalse = decodeNameSearchCursor(encodedFalse);
    expect(decodedFalse?.zenginCore).toBe(false);

    const encodedOmitted = encodeNameSearchCursor({
      offset: 30,
      data_as_of: '2026-10-12',
    });
    const decodedOmitted = decodeNameSearchCursor(encodedOmitted);
    expect(decodedOmitted).not.toBeNull();
    expect(decodedOmitted?.zenginCore).toBeUndefined();

    for (const badZenginCore of ['true', 'false', 1, 0, null, {}]) {
      const encoded = Buffer.from(
        JSON.stringify({ offset: 10, data_as_of: '2026-10-12', zenginCore: badZenginCore }),
        'utf-8',
      ).toString('base64url');
      expect(decodeNameSearchCursor(encoded)).toBeNull();
    }
  });
});
