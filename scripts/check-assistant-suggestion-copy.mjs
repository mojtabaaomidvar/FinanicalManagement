import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { collectCatalog, prepareChanges } from './copy-workbench/catalog.mjs';

// Source Apply round trip only in a newly-created copy fixture. Never app source.
const directory = resolve('.local-test/assistant-suggestions/copy-roundtrip');
await mkdir(directory, { recursive: true });
const root = await mkdtemp(join(directory, 'source-'));
const file = 'src/suggestions.ts';
await mkdir(join(root, 'src'));
await writeFile(join(root, file), await readFile('src/features/household-assistant/model/suggestions.ts', 'utf8'));
const evaluate = source => {
  const context = { exports: {} };
  runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context);
  return context.exports.assistantSuggestions({ route: 'tasks', memberId: 'member', familyId: 'family', offline: false,
    loading: false, incomplete: false, disabledFeatures: [], tasks: [], shoppingLists: [], inventory: [] });
};
let catalog = await collectCatalog(root);
const entryId = 'assistant.suggestions.task-start';
for (const text of ['Please ask what task I need.', '', 'Ask for my task again.']) {
  const entry = catalog.entries.find(entry => entry.id === entryId); assert.ok(entry);
  const edits = await prepareChanges(root, catalog, { revision: catalog.revision,
    changes: [{ id: entry.id, expectedText: entry.text, text }] });
  assert.equal(edits.length, 1);
  const updated = evaluate(edits[0].updated);
  assert.equal(updated[0].id, 'task-start'); assert.equal(updated[0].prompt, text);
  assert.equal(updated[0].label, 'برنامه برای یک کار خانه');
  await writeFile(join(root, file), edits[0].updated);
  catalog = await collectCatalog(root);
  assert.equal(catalog.entries.find(entry => entry.id === entryId)?.text, text);
}
const result = { passed: true, feature: 'KY-003', entryId, states: ['English', 'empty', 'English again'], fixture: root, applicationSourceEdited: false };
await writeFile(join(directory, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
