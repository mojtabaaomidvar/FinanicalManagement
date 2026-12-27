import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const output=resolve('.local-test/welcome-release/preview');
const metadata=JSON.parse(await readFile(resolve(output,'test-build.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});
const checks=[], screenshots=[], errors=[], external_requests=[];
try {
  for(const width of [320,375,390,1280]) {
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<600});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.route(/^https?:/,r=>{external_requests.push(r.request().url());return r.abort()});
    await page.goto(pathToFileURL(resolve(output,'index.html')).href);
    await page.getByText(metadata.buildId,{exact:true}).waitFor();
    const mode=page.getByLabel('دسترسی عضو');
    const button=name=>page.getByRole('button',{name,exact:true});
    const choices=page.locator('.join-choice');
    assert.equal(await choices.count(),2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    screenshots.push(width+'.png');
    await page.screenshot({path:resolve(output,width+'.png'),fullPage:true});
    await button('فعلاً رد می‌کنم').click();
    assert.equal(await choices.count(),0);
    await button('شروع دوباره').click();
    assert.equal(await choices.count(),2);
    for (const route of ['shopping','tasks']) {
      await mode.selectOption(route);
      assert.equal(await choices.count(),1);
      await choices.click();
      await page.getByRole('heading',{name:route==='tasks'?'کارهای خانه':'لیست خرید خانواده',exact:true}).waitFor();
      await button('بازگشت به خانه').click();
      assert.equal(await choices.count(),0);
    }
    await mode.selectOption('existing');
    assert.equal(await page.locator('.join-guide').count(),0);
    assert.deepEqual(errors,[]);assert.deepEqual(external_requests,[]);
    checks.push({width,shopping:true,tasks:true,skip:true,existing:true});await page.close();console.log('PASS',width);
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors,external_requests,screenshots}));
} finally {await browser.close()}
