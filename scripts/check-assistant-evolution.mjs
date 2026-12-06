import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { createWorkbench } from './copy-workbench/server.mjs';

// UI fixtures only, private loopback, no provider, deployment or manual database.
const output=resolve('.local-test/assistant-evolution'); await mkdir(output,{recursive:true});
const workbench=await createWorkbench({port:0}); await workbench.initialized;
assert.equal(workbench.status().ready,true,workbench.status().message);
const base=workbench.origin, browser=await chromium.launch({channel:'msedge',headless:true});
const result={checks:[],errors:[],externalRequests:[],billedInference:0,manualWrites:0}, contexts=[];
const root=await browser.newPage(); await root.goto(base);
const token=await root.evaluate(()=>window.__COPY_WORKBENCH__.csrfToken); await root.close();
async function session(scenario='assistant-bread-zero',width=375) {
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'Asia/Tehran'}); contexts.push(context);
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(['http:','https:'].includes(url.protocol)&&url.origin!==base) {result.externalRequests.push(url.origin+url.pathname);await route.abort();}
    else await route.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js',async route=>{
    const response=await route.fetch(); const body=(await response.text()).replace("location.port !== '5701'",`location.port !== '${new URL(base).port}'`);
    await route.fulfill({response,body});
  });
  const response=await context.request.post(base+'/__copy/preview',{headers:{Origin:base,'X-Copy-Workbench-Token':token},data:{scenarioId:scenario,route:'hub'}});
  assert.equal(response.status(),200);
  const page=await context.newPage(); page.setDefaultTimeout(15000); page.calls=[];
  page.on('pageerror',error=>result.errors.push(error.message));
  page.on('request',request=>{if(request.url().includes('/api/v1/assistant/'))page.calls.push(new URL(request.url()).pathname);});
  await page.goto(base+(await response.json()).url); await page.locator('.floating-assistant').waitFor(); return page;
}
const sheet=page=>page.locator('.household-assistant-sheet');
const calls=(page,part)=>page.calls.filter(path=>path.includes(part)).length;
async function open(page) {await page.locator('.floating-assistant').click();await sheet(page).waitFor();}
async function ready(page) {await sheet(page).locator('.assistant-suggestion').first().waitFor();}
async function capture(page,name) {await page.screenshot({path:resolve(output,name+'.png'),animations:'disabled'});}
async function check(name,work) {
  try {await work();result.checks.push(name);console.log('PASS '+name);}
  catch(error) {result.errors.push(name+': '+error.stack);console.log('FAIL '+name+': '+error.message);}
}
try {
  await check('member/family switch rejects held feed and never transfers the draft',async()=>{
    const bundle=await build({stdin:{sourcefile:'assistant-identity.tsx',resolveDir:resolve('.'),loader:'tsx',contents:`
      import React, {useEffect} from 'react';
      import {createRoot} from 'react-dom/client';
      import {useHouseholdAssistant} from './src/features/household-assistant/model/useHouseholdAssistant';
      const held=[],counts={reports:0,prepares:0,executes:0};
      const useCases={assistantDraft:{read:async()=>null,write:async()=>{}},
        assistantCapabilities:{execute:async()=>({status:'ready',protocol_version:2,kinds:['transaction','shopping_item','task']})},
        contextualHousehold:{suggestions:()=>new Promise(resolve=>held.push(resolve)),
          report:async()=>{counts.reports++},prepare:async()=>{counts.prepares++},execute:async()=>{counts.executes++}}};
      function Harness({member,family}){const model=useHouseholdAssistant(useCases,family,member,false);
        useEffect(()=>{window.__MODEL__=model});return <textarea value={model.text} onChange={e=>model.change(e.target.value)}/>;}
      const root=createRoot(document.getElementById('root'));
      window.__COUNTS__=counts;window.__HELD__=held;
      window.__SWITCH__=(member,family)=>root.render(<Harness member={member} family={family}/>);
      window.__SWITCH__('first','family-one');
    `},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',alias:{'@':resolve('src')},define:{'process.env.NODE_ENV':'"production"'}});
    const context=await browser.newContext();contexts.push(context);const page=await context.newPage();
    page.on('pageerror',error=>result.errors.push(error.message));await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForFunction(()=>window.__MODEL__&&!window.__MODEL__.restoring);
    await page.evaluate(()=>window.__MODEL__.chooseSuggestion('پیش‌نویس عضو اول'));
    await page.waitForFunction(()=>window.__HELD__.length===1);
    await page.evaluate(()=>window.__SWITCH__('second','family-two'));
    await page.waitForFunction(()=>!window.__MODEL__.open&&!window.__MODEL__.restoring&&window.__MODEL__.text==='');
    await page.evaluate(()=>window.__MODEL__.show());await page.waitForFunction(()=>window.__HELD__.length===2);
    const feed={catalog_revision:'test',generated_at:new Date().toISOString(),inferences:0,mode:'starter',knowledge:'empty',incomplete:false,
      topics:[{id:'inventory',label:'انبار'}],preferences:{hidden_topics:[]},suggestions:[{id:'new',kind:'starter',topic:'inventory',label:'NEW MEMBER',prompt:'بررسی کن'}]};
    await page.evaluate(feed=>window.__HELD__[1](feed),feed);
    await page.waitForFunction(()=>window.__MODEL__.suggestions.feed?.suggestions[0]?.label==='NEW MEMBER');
    await page.evaluate(feed=>window.__HELD__[0]({...feed,suggestions:[{...feed.suggestions[0],label:'OLD MEMBER'}]}),feed);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(()=>window.__MODEL__.suggestions.feed.suggestions[0].label),'NEW MEMBER');
    assert.deepEqual(await page.evaluate(()=>window.__COUNTS__),{reports:0,prepares:0,executes:0});await context.close();
  });
  await check('Home has no AI cards or suggestion reads; opening alone performs no inference',async()=>{
    const page=await session(); assert.equal(await page.locator('.page-visit .assistant-suggestions').count(),0);
    assert.equal(calls(page,'/suggestions'),0); await capture(page,'home-mobile'); await open(page); await ready(page);
    assert.equal(calls(page,'/suggestions'),1); assert.equal(calls(page,'/report'),0); assert.equal(calls(page,'/execute'),0);
    assert.ok(await sheet(page).locator('.assistant-suggestion-card').first().innerText());
    await capture(page,'grounded-mobile'); await page.context().close();
  });
  await check('data-free household sees labelled examples; choice only fills text',async()=>{
    const page=await session('empty-owner'); await open(page); await ready(page);
    await sheet(page).getByText('هنوز اطلاعاتی ندارم که ازش وضعیت خونه رو بشناسم. این‌ها فقط نمونهٔ درخواستن.',{exact:true}).waitFor();
    await capture(page,'starter-mobile'); await sheet(page).locator('.assistant-suggestion').first().click();
    assert.ok(await sheet(page).locator('textarea').inputValue()); assert.equal(calls(page,'/report'),0); assert.equal(calls(page,'/execute'),0);
    await page.context().close();
  });
  await check('dismissal persists across reopen and never disables the topic',async()=>{
    const page=await session(); await open(page); await ready(page);
    await sheet(page).getByRole('button',{name:'فعلاً نه',exact:true}).click();
    await sheet(page).getByText('فعلاً پیشنهاد تازه‌ای ندارم؛ می‌تونی درخواستت رو خودت بنویسی یا پیشنهادها رو دوباره بگیری.',{exact:true}).waitFor();
    assert.equal(calls(page,'/suggestions/feedback'),1); assert.equal(calls(page,'/execute'),0);
    await page.keyboard.press('Escape'); await open(page); await ready(page);
    assert.equal(await sheet(page).getByRole('button',{name:'فعلاً نه',exact:true}).count(),0);
    await sheet(page).getByText('موضوع پیشنهادها و سابقهٔ من',{exact:true}).click();
    assert.equal(await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).isChecked(),true);
    await page.context().close();
  });
  await check('explicit topic choice and reset are usable and separate from feedback',async()=>{
    const page=await session();await open(page);await ready(page);
    await sheet(page).getByText('موضوع پیشنهادها و سابقهٔ من',{exact:true}).click();
    const target=await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).boundingBox();
    assert.ok(target.width<40 && target.height<40);
    await capture(page,'preferences-mobile');
    await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).uncheck(); await ready(page);
    assert.notEqual(await sheet(page).locator('.assistant-preferences').getAttribute('open'),null);
    assert.equal(await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).isChecked(),false);
    page.once('dialog',dialog=>dialog.accept());
    await sheet(page).getByRole('button',{name:'پاک‌کردن سابقه و بازنشانی موضوع‌ها',exact:true}).click();
    await sheet(page).getByRole('button',{name:'فعلاً نه',exact:true}).waitFor();
    assert.equal(calls(page,'/preferences'),2);assert.equal(calls(page,'/execute'),0);await page.context().close();
  });
  await check('failed suggestion read remains an error without invented examples',async()=>{
    const page=await session(); await page.route('**/api/v1/assistant/suggestions',route=>route.fulfill({status:503,json:{error:'UNAVAILABLE',message:'دریافت پیشنهاد نمونه ناموفق بود'}}));
    await open(page);await sheet(page).getByRole('alert').filter({hasText:'دریافت پیشنهاد نمونه ناموفق بود'}).waitFor();
    assert.equal(await sheet(page).locator('.assistant-suggestion').count(),0);assert.equal(calls(page,'/report'),0);
    await capture(page,'failed-read-mobile');await page.context().close();
  });
  await check('failed preference save restores the checkbox and retains open controls',async()=>{
    const page=await session();await open(page);await ready(page);
    await page.route('**/api/v1/assistant/preferences',route=>route.fulfill({status:503,json:{error:'UNAVAILABLE',message:'انتخاب موضوع ذخیره نشد'}}));
    await sheet(page).getByText('موضوع پیشنهادها و سابقهٔ من',{exact:true}).click();
    await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).click();
    await sheet(page).getByRole('alert').filter({hasText:'انتخاب موضوع ذخیره نشد'}).waitFor();
    assert.equal(await sheet(page).getByRole('checkbox',{name:'انبار خانه',exact:true}).isChecked(),true);
    assert.notEqual(await sheet(page).locator('.assistant-preferences').getAttribute('open'),null);
    await page.context().close();
  });
  await check('expired feed is visibly disabled and never refreshed automatically',async()=>{
    const page=await session();await page.route('**/api/v1/assistant/suggestions',async route=>{
      const response=await route.fetch(),value=await response.json();value.generated_at=new Date(Date.now()-960000).toISOString();await route.fulfill({response,json:value});
    });
    await open(page);await ready(page);await sheet(page).getByText('زمان این پیشنهادها گذشته؛ برای استفاده، دوباره بگیرشون.',{exact:true}).waitFor();
    assert.equal(await sheet(page).locator('.assistant-suggestion').first().isEnabled(),false);
    assert.equal(calls(page,'/suggestions'),1);assert.equal(calls(page,'/report'),0);await page.context().close();
  });
  await check('closing invalidates held feed; late response cannot replace new opening',async()=>{
    const page=await session();let release,reached,first=true;
    const gate=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{reached=resolve;});
    await page.route('**/api/v1/assistant/suggestions',async route=>{
      const response=await route.fetch();if(!first){await route.fulfill({response});return;}first=false;
      const value=await response.json();value.suggestions[0].label='STALE FEED';reached();await gate;await route.fulfill({response,json:value});
    });
    await open(page);await started;await page.keyboard.press('Escape');await open(page);await ready(page);release();
    await page.waitForResponse(response=>response.url().endsWith('/assistant/suggestions'));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await sheet(page).getByText('STALE FEED',{exact:true}).count(),0);assert.equal(calls(page,'/report'),0);await page.context().close();
  });
  await check('conversational response comes before collapsible evidence on desktop and phone',async()=>{
    const page=await session('assistant-bread-zero',1440);await open(page);await ready(page);
    await sheet(page).locator('textarea').fill('صبحونه چی بخوریم؟');await sheet(page).getByRole('button',{name:'ارسال',exact:true}).click();
    await sheet(page).locator('.assistant-answer').waitFor();assert.equal(await sheet(page).locator('.assistant-findings').getAttribute('open'),null);
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');await page.emulateMedia({reducedMotion:'reduce'});await capture(page,'answer-desktop-dark');
    for(const viewport of [{width:375,height:844},{width:844,height:390}]) {
      await page.setViewportSize(viewport);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    }
    await capture(page,'answer-landscape');assert.equal(calls(page,'/execute'),0);await page.context().close();
  });
} finally {
  await Promise.all(contexts.map(context=>context.close().catch(()=>{})));await browser.close();await workbench.close();
  await writeFile(resolve(output,'results.json'),JSON.stringify(result,null,2));
}
if(result.errors.length||result.externalRequests.length){console.error(result.errors);process.exitCode=1;}
else console.log(`Assistant evolution: ${result.checks.length} checks passed; no billed inference or manual-data writes.`);
