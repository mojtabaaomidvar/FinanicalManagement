import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash as nativeHash } from 'node:crypto';
import { createHash, randomUUID } from './portable-fixture-crypto.mjs';

test('portable fixture fingerprints equal Node SHA-256 for UTF-8 and block boundaries', () => {
  const samples = ['', 'abc', 'خرید بزرگ خانواده 🏡', ...[55, 56, 63, 64, 65, 127, 128, 129, 1000].map(size => 'a'.repeat(size)),
    JSON.stringify(['transaction-id', '150.25', '2026-12-08', 'personal-account', 'family-wallet', 'member-id', 'transfer'])];
  for (const text of samples) {
    assert.equal(createHash('sha256').update(text).digest('hex'), nativeHash('sha256').update(text).digest('hex'));
  }
  assert.equal(createHash('sha256').update('خرید').update(' بزرگ').digest('hex'), nativeHash('sha256').update('خرید بزرگ').digest('hex'));
  assert.match(randomUUID(), /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
});

test('portable fixture adapter rejects unsupported algorithms and encodings', () => {
  assert.throws(() => createHash('sha1'), TypeError);
  assert.throws(() => createHash('sha256').update(new Uint8Array()), TypeError);
  assert.throws(() => createHash('sha256').update('x').digest('base64'), TypeError);
});
