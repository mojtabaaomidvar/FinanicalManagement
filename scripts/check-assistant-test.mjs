import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const output=resolve('.local-test/assistant-evolution/preview');
const metadata=JSON.parse(await readFile(resolve(output,'build.json'),'utf8'));
const results={buildId:metadata.buildId,sourceHash:metadata.sourceHash,checks:[],errors:[],externalRequests:[],billedInference:0};
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const [name,file] of Object.entries(metadata.files)) {
    const bytes=await readFile(file.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
    for(const width of [375,1440]) {
      const context=await browser.newContext({viewport:{width,height:900},offline:true,reducedMotion:'reduce'});
      const page=await context.newPage();page.setDefaultTimeout(20000);
      page.on('request',request=>{if(/^https?:/.test(request.url()))results.externalRequests.push(request.url());});
      page.on('pageerror',error=>results.errors.push(error.message));
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForFunction(()=>window.__COPY_PREVIEW_OBSERVED__===true);
      assert.equal(await page.locator('meta[name="khaneyar-test-source"]').getAttribute('content'),metadata.sourceHash);
      assert.equal(await page.locator('.page-visit .assistant-suggestions').count(),0);
      await page.locator('.floating-assistant').click();
      const sheet=page.locator('.household-assistant-sheet');await sheet.locator('.assistant-suggestion').first().waitFor();
      if(name==='household')await sheet.getByRole('button',{name:'فعلاً نه',exact:true}).waitFor();
      else await sheet.getByText('هنوز اطلاعاتی ندارم که ازش وضعیت خونه رو بشناسم. این‌ها فقط نمونهٔ درخواستن.',{exact:true}).waitFor();
      await sheet.locator('.assistant-suggestion').first().click();
      assert.ok(await sheet.locator('textarea').inputValue());assert.equal(await sheet.locator('.assistant-results').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      await page.screenshot({path:resolve(output,`${name}-${width}.png`),animations:'disabled'});
      results.checks.push(`${name} ${width}: exact hash, isolated data, labelled feed, draft only, no external network`);
      await context.close();
    }
  }
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.externalRequests,[]);
} catch(error){results.errors.push(error.stack);process.exitCode=1;}
finally {await browser.close();await writeFile(resolve(output,'delivery-check.json'),JSON.stringify(results,null,2));}
console.log(JSON.stringify(results,null,2));
