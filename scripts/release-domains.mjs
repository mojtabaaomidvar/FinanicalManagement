import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import ts from 'typescript';
import { reviewDomainDraft, validateReleaseHistory } from '../src/domain/release-history/release-history.ts';
import { scanReleaseHistory } from './copy-workbench/release-history.mjs';

// Preserve hand formatting and Copy Studio offsets outside the edited field.
export function prepareDomainEdit(source, draftText) {
  const history = validateReleaseHistory(JSON.parse(source));
  scanReleaseHistory(source); // Reject ambiguous duplicate keys in the reference file.
  const draft = reviewDomainDraft(history, JSON.parse(draftText));
  const draftKeys = ts.parseJsonText('draft.json', draftText).statements[0].expression.properties;
  if (draftKeys.length !== Object.keys(draft).length) throw new Error('Duplicate draft field');
  const file = ts.parseJsonText('release-history.json', source);
  const field = (node, key) => node.properties.find(p => p.name.text === key)?.initializer;
  const releases = field(file.statements[0].expression, 'releases').elements;
  const record = releases[history.releases.findIndex(item => item.id === draft.release_id)];
  const existing = field(record, 'domains');
  const position = existing ?? field(record, 'version');
  const start = existing ? existing.getStart(file) : position.end;
  const replacement = (existing ? '' : ', "domains": ') + JSON.stringify(draft.domains);
  const updated = source.slice(0, start) + replacement + source.slice(position.end);
  validateReleaseHistory(JSON.parse(updated));
  return { draft, updated };
}

if (import.meta.main) {
  const [path, option, ...extra] = process.argv.slice(2);
  if (!path || (option && option !== '--apply') || extra.length) {
    throw new Error('Usage: node scripts/release-domains.mjs <draft.json> [--apply]');
  }
  const file = new URL('../release-history.json', import.meta.url);
  const source = await readFile(file, 'utf8');
  const { draft, updated } = prepareDomainEdit(source, await readFile(path, 'utf8'));
  console.log(draft.release_id, draft.previous, '=>', draft.domains);
  if (option === '--apply') {
    const temp = new URL(`./release-history.${process.pid}.tmp`, file);
    await writeFile(temp, updated, { flag: 'wx' });
    try {
      if (await readFile(file, 'utf8') !== source) throw new Error('Source changed; retry review');
      await rename(temp, file);
    } finally { await rm(temp, { force: true }); }
  } else console.log('Review only. Use --apply to update release-history.json.');
}
