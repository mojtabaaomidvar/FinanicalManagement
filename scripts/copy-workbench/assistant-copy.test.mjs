import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectCatalog, prepareChanges } from './catalog.mjs';

test('assistant registry labels and evidence templates stay editable without changing contracts', async () => {
  const root = await mkdtemp(join(tmpdir(),'assistant-copy-'));
  const files = ['backend/app/services/assistant_catalog.py','backend/app/services/assistant_answer.py','backend/app/services/assistant_suggestions.py'];
  try {
    for (const file of files) {
      await mkdir(join(root,file,'..'),{recursive:true});
      await writeFile(join(root,file),await readFile(new URL('../../'+file,import.meta.url),'utf8'));
    }
    let catalog=await collectCatalog(root);
    const labels=catalog.entries.filter(entry=>entry.file.endsWith('/assistant_catalog.py'));
    assert.equal(labels.length,18);
    assert.ok(labels.every(entry=>entry.registered));
    assert.ok(catalog.entries.some(entry=>entry.id==='assistant.answer.month-expense' && entry.tokens.length===2));
    const entry=labels.find(entry=>entry.text==='انبار خانه'); assert.ok(entry);
    for(const text of ['Inventory','']) {
      const edits=await prepareChanges(root,catalog,{revision:catalog.revision,changes:[{id:entry.id,expectedText:catalog.entries.find(row=>row.id===entry.id).text,text}]});
      assert.equal(edits.length,1);
      assert.ok(edits[0].updated.includes('Capability("inventory", "inventory", "inventory",'));
      assert.ok(edits[0].updated.includes('"id title quantity unit category revision"'));
      await writeFile(join(root,edits[0].file),edits[0].updated);
      catalog=await collectCatalog(root);
      assert.equal(catalog.entries.find(row=>row.id===entry.id)?.text,text);
    }
    const monthly=catalog.entries.find(entry=>entry.id==='assistant.answer.month-expense');
    const edits=await prepareChanges(root,catalog,{revision:catalog.revision,changes:[{id:monthly.id,expectedText:monthly.text,
      text:'Recorded spending '+monthly.tokens.map(token=>token.token).join(' ')}]});
    assert.ok(edits[0].updated.includes('_money(summary["expense"])'));
    assert.ok(edits[0].updated.includes('{start}') && edits[0].updated.includes('{amount}'));
  } finally { await rm(root,{recursive:true,force:true}); }
});
