import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const output=resolve('.local-test/growth-release/preview');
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
    await page.getByRole('button',{name:'با مشارکت اختیاری موافقم'}).click();
    await page.getByText(/رضایت شما ثبت شد/).waitFor();
    await page.getByRole('button',{name:'لغو مشارکت'}).click();
    await page.getByText(/مشارکت شما خاموش/).waitFor();
    await page.getByLabel('نوع حساب آزمایشی').selectOption('limited');
    await page.getByText(/مشارکت فقط برای/).waitFor();
    assert.equal(await page.getByRole('button').count(),0);
    assert.match(await page.locator('dd').first().innerText(),/۲۴/);
    for(const state of ['suppressed','partial','measured']){
      await page.getByLabel('وضعیت هفته').selectOption(state);
      assert.equal((await page.locator('dd').first().innerText()).includes('۲۴'),state==='measured');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await page.getByLabel('نوع حساب آزمایشی').selectOption('adult');
    await page.getByText(/مشارکت شما خاموش/).waitFor();
    screenshots.push(width+'.png');
    await page.screenshot({path:resolve(output,width+'.png'),fullPage:true});
    assert.deepEqual(errors,[]);assert.deepEqual(external_requests,[]);
    checks.push({width,consent:true,report:true});await page.close();console.log('PASS',width);
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors,external_requests,screenshots}));
} finally {await browser.close()}
