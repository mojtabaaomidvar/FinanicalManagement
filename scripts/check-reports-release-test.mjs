import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const output=resolve('.local-test/reports-release/preview');
const metadata=JSON.parse(await readFile(resolve(output,'test-build.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});
const checks=[], screenshots=[], errors=[], external_requests=[];
try {
  for (const width of [320,375,390,1280]) {
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<600});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/,r=>{external_requests.push(r.request().url());return r.abort()});
    await page.goto(pathToFileURL(resolve(output,'index.html')).href);
    await page.getByText(metadata.buildId,{exact:true}).waitFor();
    await page.getByLabel('بازهٔ آمار').selectOption('90');
    const shot = `${width}-panel.png`;
    await page.screenshot({path:resolve(output,shot),fullPage:true}); screenshots.push(shot);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    for (const [label,format] of [['دریافت اکسل','xlsx'],['دریافت PDF','pdf'],['دریافت گزارش تجمیعی','xlsx'],['دریافت گزارش تجمیعی','pdf'],['دریافت گزارش تجمیعی','json']]) {
      if (label.includes('تجمیعی')) await page.getByLabel('قالب گزارش').selectOption(format);
      const event=page.waitForEvent('download');
      await page.getByRole('button',{name:label,exact:true}).click();
      const f=await event, data=await readFile(await f.path());
      assert.ok(f.suggestedFilename().endsWith('.'+format));
      if(format==='json') assert.equal(JSON.parse(data).growth_comparison.days,44);
      else if(format==='pdf') assert.ok(data.toString('latin1').match(/\/Type \/Page\b/g).length>=2);
      else assert.equal(data.subarray(0,2).toString(),'PK');
    }
    assert.deepEqual(errors,[]);assert.deepEqual(external_requests,[]);
    checks.push({width,downloads:5});await page.close();console.log('PASS',width);
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors,external_requests,screenshots}));
} finally {await browser.close()}
