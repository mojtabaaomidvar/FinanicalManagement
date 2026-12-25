import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectCatalog, prepareChanges } from './catalog.mjs';
import { scanReleaseHistory } from './release-history.mjs';
import { prepareDomainEdit } from '../release-domains.mjs';

const source = await readFile(new URL('../../release-history.json', import.meta.url), 'utf8');
test('reviewed drafts edit only domains and reject conflicts, extra fields and ambiguous JSON', () => {
  const data = JSON.parse(source);
  const release = data.releases[0];
  delete release.domains;
  const draft = { schema_version: 1, release_id: release.id, previous: [], domains: ['wallet', 'security'] };
  const base = JSON.stringify(data, null, 2);
  const edit = (text, changes = {}) => prepareDomainEdit(text, JSON.stringify({ ...draft, ...changes })).updated;
  const applied = edit(base);
  release.domains = draft.domains;
  assert.deepEqual(JSON.parse(applied), data);
  assert.equal(edit(applied, { previous: draft.domains, domains: [] }), applied.replace('["wallet","security"]', '[]'));
  assert.throws(() => edit(applied), /changed since export/);
  for (const changes of [{ release_id: 'api-99.99.99' }, { domains: ['fixes'] }, { domains: ['wallet', 'wallet'] }, { user_notes: null }]) {
    assert.throws(() => edit(base, changes));
  }
  assert.throws(() => prepareDomainEdit(base, JSON.stringify(draft).replace('{', '{"previous":[], ')));
});

test('catalog labels are editable by stable ID, including English and empty text', async () => {
  const root = await mkdtemp(join(tmpdir(), 'history-domains-'));
  try {
    const file = join(root, 'release-history.json');
    const data = JSON.parse(source);
    data.releases[0].domains = ['wallet'];
    data.domain_catalog.reverse();
    await writeFile(file, JSON.stringify(data));
    const id = 'release-history.domains.wallet';
    for (const text of ['Wallet', '', 'Restored']) {
      const catalog = await collectCatalog(root);
      const entries = catalog.entries.filter(entry => entry.id.startsWith('release-history.domains.'));
      assert.equal(entries.length, data.domain_catalog.length);
      const expectedText = entries.find(item => item.id === id).text;
      const [change] = await prepareChanges(root, catalog, { revision: catalog.revision, changes: [{ id, expectedText, text }] });
      data.domain_catalog.find(item => item.id === 'wallet').label = text;
      assert.deepEqual(JSON.parse(change.updated), data);
      await writeFile(file, change.updated);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('history display fields survive English, empty, escaped text and reordering without editing contracts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'history-copy-'));
  try {
    const file = join(root, 'release-history.json');
    await writeFile(file, source);
    await writeFile(join(root, 'private.json'), '{"text":"NEVER_SCAN_PRIVATE"}');
    let catalog = await collectCatalog(root);
    assert.ok(catalog.entries.length > 50);
    assert.ok(catalog.entries.every(entry => entry.file === 'release-history.json' && entry.registered));
    const id = 'release-history.pwa-0.12.0.notes.wallet-cards';
    const initial = JSON.parse(source), contracts = data => data.releases.map(item => ({ id: item.id, version: item.version, status: item.notes_status }));
    for (const text of ['English', '', 'A "quote"\n<script> remains text']) {
      const entry = catalog.entries.find(item => item.id === id);
      const [change] = await prepareChanges(root, catalog, { revision: catalog.revision, changes: [{ id, expectedText: entry.text, text }] });
      const updated = JSON.parse(change.updated);
      assert.deepEqual(contracts(updated), contracts(initial));
      assert.equal(updated.releases.find(item => item.id === 'pwa-0.12.0').user_notes.improvements.find(item => item.id === 'wallet-cards').text, text);
      await writeFile(file, change.updated);
      catalog = await collectCatalog(root);
      assert.equal(catalog.entries.find(item => item.id === id).text, text);
    }
    const reordered = JSON.parse(await readFile(file, 'utf8'));
    reordered.releases.find(item => item.id === 'pwa-0.12.0').user_notes.improvements.reverse();
    await writeFile(file, JSON.stringify(reordered));
    assert.equal((await collectCatalog(root)).entries.find(item => item.id === id).text, 'A "quote"\n<script> remains text');
    await assert.rejects(prepareChanges(root, catalog, { revision: catalog.revision, changes: [{ id, expectedText: '', text: 'stale' }] }), { code: 'STALE_CATALOG' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('duplicate JSON keys cannot redirect a text edit to another source field', () => {
  assert.throws(() => scanReleaseHistory(source.replace('"summary":', '"summary":"duplicate", "summary":')));
});
