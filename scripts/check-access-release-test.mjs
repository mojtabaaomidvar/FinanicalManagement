import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true});
const output=resolve('.local-test/access-release/preview');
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
    const filters=page.locator('.behavior-filters select');
    const count=async n=>assert.ok((await page.locator('.behavior-summary').innerText()).includes(n+' هزینه'));
    const size=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await count('۴'); await size();
    await filters.first().selectOption('a'); await count('۲');
    await filters.last().selectOption('x'); await count('۱');
    await page.locator('.behavior-detail summary').last().click(); await size();
    await page.getByText('تنظیم دسترسی',{exact:true}).click();
    await page.locator('.mg-feature-notice summary').click();
    await page.locator('#mode').selectOption('premium');
    await page.getByLabel('متن پیام',{exact:true}).fill('پیام آزمایشی');
    assert.equal(await page.locator('.feature-notice p').innerText(),'پیام آزمایشی');
    await size();await page.screenshot({path:resolve(output,`${width}-panel.png`),fullPage:true});
    assert.deepEqual(errors,[]);results.push({width,errors});console.log('PASS',width);await page.close();
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks:results,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors:[],external_requests:[],screenshots:results.map(({width})=>`${width}-panel.png`)}));
} finally {await browser.close()}
