import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const output=resolve('.local-test/invite-release/preview');
const metadata=JSON.parse(await readFile(resolve(output,'test-build.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});
const checks=[], screenshots=[], errors=[], external_requests=[];
try {
  for (const width of [320,375,390,1280]) {
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<600});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.route(/^https?:/,r=>{external_requests.push(r.request().url());return r.abort()});
    await page.goto(pathToFileURL(resolve(output,'index.html')).href);
    await page.getByText(metadata.buildId,{exact:true}).waitFor();
    const mode=page.getByLabel('مسیر آزمایش');
    const button=name=>page.getByRole('button',{name,exact:true});
    const checkWidth=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByText(/شما به خانواده «/).waitFor();await checkWidth();
    await mode.selectOption('expired');await page.getByText(/از مدیر خانواده لینک تازه/).waitFor();
    assert.equal(await page.locator('form').count(),0);await checkWidth();
    await mode.selectOption('retry');await button('تلاش دوباره').click();
    await page.getByText(/شما به خانواده «/).waitFor();
    for(const kind of ['valid','otp','login']){
      await mode.selectOption(kind);
      if(kind==='login'){
        await button('با کد خانواده بپیوندید').click();
        await page.locator('.otp-input').fill('۱۲۳۴۵۶');
      }
      await page.locator('form input[placeholder^="نام"]').fill('آزمایشی');
      await page.locator('form select').selectOption('همسر');
      await page.locator('form input[autocomplete=tel]').fill('09000000009');
      await page.locator('form input[type=password]').fill('Test12345!');
      await button('ارسال درخواست عضویت').click();
      if(kind==='otp'){
        await page.getByLabel('کد تأیید پیامکی').fill('123456');
        await button('تأیید و ارسال درخواست عضویت').click();
      }
      await page.getByText('درخواست شما ثبت شد').waitFor();
      await page.getByText('DEMO-015').waitFor();await checkWidth();
      assert.equal(await page.locator('.join-suggestions li').count(),2);
      if(kind==='valid'){
        screenshots.push(width+'.png');
        await page.screenshot({path:resolve(output,width+'.png'),fullPage:true});
      }
      await button('بازگشت به ورود').click();await page.locator('.auth-track:not(.reg)').waitFor();
    }
    await mode.selectOption('owner');await button('ساخت لینک دعوت').click();
    await page.locator('.invite-sheet canvas').waitFor();
    assert.equal(await page.locator('#family-invite-link').inputValue(),'https://example.invalid/?invite=sample');
    assert.deepEqual(errors,[]);assert.deepEqual(external_requests,[]);
    checks.push({width,owner:true,link:true,code:true,otp:true,expired:true,retry:true});await page.close();console.log('PASS',width);
  }
  await writeFile(resolve(output,'test-browser-result.json'),JSON.stringify({passed:true,checks,build_id:metadata.buildId,source_hash:metadata.sourceHash,errors,external_requests,screenshots}));
} finally {await browser.close()}
