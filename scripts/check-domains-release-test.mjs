import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true});
const output=resolve('.local-test/domains-release/preview');
const metadata=JSON.parse(await readFile(resolve(output,'test-build.json'),'utf8'));
const local=pathToFileURL(resolve(output,'index.html')).href;
const results=[];
try {
  for(const width of [320,375,390,1280]){
    const url=local;
    const errors=[];
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<600});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
    page.on('request',r=>{if(r.url()!==url && /^https?:/.test(r.url()))errors.push(r.url())});
    await page.goto(url);
    const mg=page.locator('.mg-section'), rows=mg.locator('[data-release-id]');
    await rows.first().waitFor(); assert.equal(await rows.count(),5);
    const checkSize=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await checkSize();
    await page.screenshot({path:resolve(output,`${width}-panel.png`)});
    await mg.locator('.release-domain-filter select').selectOption('wallet');assert.equal(await rows.count(),1);
    await mg.locator('#management-history-component').selectOption('api');assert.equal(await rows.count(),2);
    await mg.locator('#management-history-component').selectOption('pwa');
    const editor=mg.locator('.release-domain-editor');await editor.locator('summary').click();
    await editor.locator('input[value=members]').check();await checkSize();
    const download=page.waitForEvent('download');await editor.locator('button').click();
    const draft=JSON.parse(await readFile(await (await download).path(),'utf8'));
    assert.deepEqual(draft.domains,['settings','members']);
    assert.equal(draft.release_id,`pwa-${metadata.version}`);
    await page.getByText('تاریخچه در برنامه',{exact:true}).click();
    const dialog=page.locator('[role=dialog]');await dialog.waitFor();
    assert.equal(await dialog.locator('[data-release-id]').count(),5);
    await dialog.locator('select').selectOption('inventory');assert.equal(await dialog.locator('[data-release-id]').count(),1);
    await checkSize();await dialog.locator('button').click();await dialog.waitFor({state:'hidden'});
    await page.getByText('اعلان نسخهٔ جدید',{exact:true}).click();await dialog.waitFor();
    assert.equal(await dialog.locator('[data-release-id]').count(),1);assert.equal(await dialog.locator('select').count(),0);
    assert.deepEqual(errors,[]);results.push({width,errors});console.log('PASS',width);await page.close();
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks:results,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors:[],external_requests:[],screenshots:results.map(({width})=>`${width}-panel.png`)}));
} finally {await browser.close()}
