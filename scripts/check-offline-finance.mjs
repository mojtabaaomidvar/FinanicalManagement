// KY-020. Run after `node scripts/check-offline-actions.mjs` to use the same isolated fixture.
import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const file=new URL('../.local-test/offline-actions/index.html',import.meta.url);
const html=await readFile(file,'utf8');
assert.ok(html.includes("connect-src 'none'"));
const seededFile=new URL('finance-due-fixture.html',file);
// Today/tomorrow reminder uses a weekly expense exactly seven days before the fixture's current date.
function seedDue(){
  const original=window.fetch;
  window.fetch=async(input,init)=>{
    const response=await original(input,init);
    if((init?.method??input.method??'GET')!=='GET'||!String(input.url??input).split('?')[0].endsWith('/transactions'))return response;
    const rows=await response.json();
    const tx=rows.find(row=>row.note==='نمونه: پرداخت تکرارشونده');
    if(tx){
      const today=rows.find(row=>row.note==='نمونه: خرید مواد غذایی').date;
      Object.assign(tx,{date:new Date(Date.parse(today)-7*864e5).toISOString().slice(0,10),repeat:'weekly',recurring_plan:null,account_id:null});
    }
    return Response.json(rows);
  };
}
const marker='await window.__COPY_PREVIEW_READY__;';
await writeFile(seededFile,html.replace(marker,()=>marker+`(${seedDue})();`));
const browser=await chromium.launch({channel:'chrome'});
const cases=['early','early-fast','schedule-add','schedule-edit','schedule-stop','due','due-skip','due-check','due-read','due-pending','savings','wallet','vehicle','equipment','service-edit','equipment-cost','savings-pending','wallet-pending','vehicle-pending','equipment-pending','wallet-changed','savings-denied','wallet-accounts'];
const results=[];
try {
for (const test of cases) {
  if(process.argv.length>2 && !process.argv.slice(2).includes(test)) continue;
  const p=await browser.newPage({viewport:{width:375,height:812},reducedMotion:'reduce',timezoneId:'Asia/Tehran'});
  const r={test,external:0,errors:[]};results.push(r);
  p.setDefaultTimeout(12000);
  p.on('request',req=>{if(/^https?:/.test(req.url()))r.external++});
  p.on('pageerror',e=>r.errors.push(e.message));
  p.on('dialog',d=>d.accept());
  const btn=name=>p.getByRole('button',{name,exact:true}).last();
  const label=name=>p.getByLabel(name,{exact:true}).last();
  const nav=async route=>{
    await p.evaluate(route=>window.dispatchEvent(new CustomEvent('copy-workbench:navigate',{detail:{route}})),route);
    await p.locator(`.page-visit[data-route="${route}"]:visible`).waitFor();
  };
  const connect=async online=>{
    await p.context().setOffline(!online);
    await p.evaluate(value=>{Object.defineProperty(navigator,'onLine',{configurable:true,value});window.dispatchEvent(new Event(value?'online':'offline'))},online);
    await p.locator('.offline-bar:visible').waitFor({state:online?'hidden':'visible'});
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  };
  try {
    await p.goto(test.startsWith('due')?seededFile.href:file.href);await p.locator('.bill-pay').first().waitFor({timeout:16000});
    await p.evaluate(test=>{
      const original=window.fetch;
      window.writes=[];window.reads=[];window.balanceChecks=0;
      window.fetch=async (input,init)=>{
        const path=String(input.url??input).split('?')[0].replace(/^.*\/api\/v1/,'');
        const method=init?.method??input.method??'GET';
        const endpoint=path.replace(/[a-f\d-]{36}/ig,':id');
        if(method!=='GET' && /^\/(transactions|family-wallets|family-savings|equipment|vehicles|subcategories|uploads|sync)(\/|$)/.test(path)){
          const body=JSON.parse(init.body??'{}');
          if(body.operation_id){window.firstOperation??=body.operation_id;window.sameOperation=body.operation_id===window.firstOperation;}
          window.writes.push({method,endpoint,online:navigator.onLine,hasOperation:!!body.operation_id,hasCost:!!body.cost_amount});
          if(test.endsWith('-pending')&&!window.release){await new Promise(resolve=>{window.release=resolve});throw new TypeError('fixture response lost')}
          return Response.json({error:'SYNC_CONFLICT',message:'offline diagnostic'},{status:409});
        }
        if(!navigator.onLine && method==='GET') window.reads.push(endpoint);
        if(path.endsWith('/balance') && path.includes('/accounts/')){
          if(window.delay===path.split('/').at(-2)){
            window.balanceChecks++;
            window.held??=new Promise(resolve=>{window.release=resolve}); await window.held;
          }
          if(!navigator.onLine) throw new TypeError('offline');
          return Response.json({account_id:path.split('/').at(-2),revision:1,current_balance:'100000000',ledger_balance:'100000000',discrepancy:'0',active_reconciliation_id:null});
        }
        if(!navigator.onLine)throw new TypeError('offline');
        const response=await original(input,init);
        if(window.reconnected && test==='wallet-changed' && path==='/family-wallets'){
          const wallets=await response.json();wallets[0].revision++;return Response.json(wallets);
        }
        if(window.deny && path==='/family-savings')return Response.json({error:'FORBIDDEN'},{status:403});
        if(path==='/transactions' && method==='GET' && window.delayRead && !window.release){await new Promise(resolve=>{window.release=resolve})}
        if(test==='service-edit' && path==='/transactions' && method==='GET'){
          const rows=await response.json();const row=rows.find(t=>t.note==='نمونه: خرید مواد غذایی');
          if(row)Object.assign(row,{source_kind:'vehicle_service',account_id:null,subcategory_id:null,category:'transport'});
          return Response.json(rows);
        }
        return response;
      };
    },test);
    const wallet=await p.evaluate(async()=>(await(await fetch('/api/v1/accounts')).json()).find(a=>a.kind==='wallet').id);
    const form=p.locator('.tx-simple:visible');
    let field,submit,open,serviceCost;
    if(test.startsWith('schedule')){
      await nav('settings');await p.getByText('تراکنش‌های تکرارشونده',{exact:true}).first().click();
      if(test==='schedule-add'){
        await btn('افزودن تراکنش تکرارشونده').click();await label('مبلغ تراکنش تکرارشونده').fill('200');
        field=label('توضیح تراکنش تکرارشونده');await field.fill('نمونه ثبت تکرار');
        await btn('تاریخ پایان تکرار').click();await btn('امروز').click();submit=p.locator('.scheduled-form-sheet button[type=submit]');
      }else if(test==='schedule-edit'){
        await p.getByRole('button',{name:/ویرایش تکرار.*درآمد ماهانه/}).first().click();
        field=label('توضیح تراکنش تکرارشونده');await field.fill('ویرایش آزمایشی');submit=p.locator('.scheduled-form-sheet button[type=submit]');
      }else{field=submit=p.getByRole('button',{name:/توقف تکرار.*درآمد ماهانه/}).first()}
    }else if(test.startsWith('early')){
      await nav('settings');await p.getByText('تراکنش‌های تکرارشونده',{exact:true}).first().click();
      await p.getByRole('button',{name:/تسویهٔ درجا.*درآمد ماهانه/}).first().click();
      field=label('حساب تسویه');await field.selectOption(wallet);submit=btn('تأیید تسویه');
    }else if(test==='due-skip'){
      await nav('dashboard');field=submit=p.locator('.due-no').first();
    }else if(test.startsWith('due')){
      await nav('dashboard');await p.locator('.due-yes').first().click();
      field=label('حساب تراکنش');await field.selectOption(test==='due-check'?wallet:'');
      submit=form.locator('.tx-simple-save');
    }else if(test.startsWith('savings')||test.startsWith('wallet')){
      await nav(test==='wallet-accounts'?'accounts':'goals');
      if(test.startsWith('wallet')){
        open=async()=>{
          if(test==='wallet-accounts')await btn('ثبت تراکنش کیف').click();
          else {await p.locator('.savings-goal').first().click();await btn('ثبت تراکنش کیف این هدف').click()}
        };
        await open();await form.getByRole('tab',{name:'درآمد'}).click();field=form.locator('.tx-amount');await field.fill('150');
        await form.locator('.expense-category-trigger').click();await btn('حقوق').click();
        await form.locator('.tx-savings-review input').check();submit=form.locator('.tx-simple-save');
      }else{
        open=async()=>btn('ساخت هدف خانوادگی').click();await open();field=label('عنوان هدف خانوادگی');
        await field.fill('آزمون موقت');await label('مبلغ هدف').fill('100');submit=btn('تأیید و ساخت هدف');
      }
    }else if(test==='equipment-cost'){
      await nav('transactions');await btn('افزودن تراکنش').click();await btn('ثبت دستی').click();
      await form.locator('.tx-amount').fill('100');await label('حساب تراکنش').selectOption(wallet);
      await form.locator('.expense-category-trigger').click();await p.locator('.expense-category-sheet:visible [data-category-id="home"] .expense-category-parent').click();
      await form.locator('.tx-shares button').click();const select=form.locator('.tx-shares select');
      await select.selectOption(await select.locator('option[value^="equipment:"]').first().getAttribute('value'));
      field=form.locator('.tx-share-input input');await field.fill('100');submit=form.locator('.tx-simple-save');
    }else{
      const vehicle=!test.startsWith('equipment');await nav(vehicle?'vehicles':'equipment');
      await p.locator(vehicle?'.vehicle-details':'.equipment-details').first().click();
      if(test==='service-edit'){
        await btn('مشاهدهٔ هزینه در مالی').click();await form.getByText(/تمام هزینهٔ سرویس/).waitFor();
        field=form.locator('.tx-amount');await field.fill('55000');submit=form.locator('.tx-simple-save');
      }else{
        await btn('ثبت سرویس انجام‌شده').click();field=label('شرح سرویس');await field.fill('آزمون سرویس');
        if(vehicle){
          await label('کیلومتر انجام سرویس').fill('76000');
          serviceCost=p.getByRole('group',{name:'هزینهٔ سرویس'}).locator('input');
          await serviceCost.fill('50000');await label('حساب پرداخت هزینه').selectOption(wallet);
        }
        submit=btn(vehicle?'ثبت سرویس و هزینه':'ثبت سرویس');
      }
    }
    const readField=()=>['schedule-stop','due-skip'].includes(test)?field.textContent():field.inputValue();
    const costBefore=await serviceCost?.inputValue();
    await submit.waitFor();const before=await readField();r.ready=await submit.isEnabled();assert.ok(r.ready&&before!==undefined);
    if(test==='early-fast'){
      await submit.evaluate(el=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));el.click()});
    }
    const pending=test.endsWith('-pending'),checking=test==='due-check'||test==='due-read';
    if(pending||checking){
      if(test==='due-read')await form.evaluate(el=>el.addEventListener('submit',()=>{window.delayRead=true},{once:true}));
      if(test==='due-check')await form.evaluate((el,id)=>el.addEventListener('submit',()=>{window.delay=id},{once:true}),wallet);
      await submit.click();await p.waitForFunction(()=>!!window.release);
      if(checking){
        r.checking=await submit.isDisabled();r.held=await p.evaluate(()=>window.balanceChecks);
        assert.ok(r.checking);
      }
    }
    await connect(false);
    r.openOffline=await field.isVisible();r.enabledOffline=await submit.isVisible()&&await submit.isEnabled();
    if(test==='equipment-cost'){
      assert.ok(r.enabledOffline);await submit.click();await p.getByText('ثبت شد',{exact:true}).first().waitFor();
    }else if(open||test==='due-skip')assert.equal(r.openOffline,false);
    else {
      assert.ok(r.openOffline && !r.enabledOffline);
      if(test!=='schedule-stop'){
        const notice=p.locator('.modal-sheet:visible .connection-note,.tx-photo-offline').last();
        await notice.waitFor();
        assert.ok(await notice.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight && el.getBoundingClientRect().top>=0 && el.clientWidth+1>=el.scrollWidth));
      }
      if(!pending&&!checking)await submit.evaluate(el=>el.form?el.form.requestSubmit():el.click());
    }
    if(pending)await p.evaluate(()=>window.release());
    if(r.openOffline && !checking)await p.waitForFunction(()=>!document.querySelector('.modal-sheet [aria-busy=true],.modal-sheet fieldset:disabled'));
    if(test==='schedule-stop')await p.getByText(/برای تغییر برنامه یا تسویه/).waitFor();
    r.writesBeforeReconnect=await p.evaluate(()=>window.writes.length);
    assert.equal(r.writesBeforeReconnect,pending?1:0);
    await p.screenshot({path:`.local-test/offline-actions/verified-${test}.png`});
    await p.evaluate(test=>{window.reconnected=true;window.deny=test==='savings-denied'},test);
    await connect(true);
    if(checking)await p.evaluate(()=>window.release());
    if(open){
      if(test==='wallet-accounts')await nav('accounts');
      await p.locator('.family-savings:visible').waitFor();
      if(test==='savings-denied'){
        await p.locator('.family-savings [role=alert]').waitFor();
        await p.evaluate(()=>{window.deny=false});await p.locator('.family-savings').getByRole('button',{name:'تازه‌سازی'}).click();
      }
      if(pending){await btn('بررسی رسید عملیات قبلی').waitFor();r.receiptRequired=true;r.newGoalBlocked=await btn('ساخت هدف خانوادگی').isDisabled()}
      else if(!await field.isVisible())await open();
    }
    if(checking)await p.waitForFunction(()=>document.querySelector('.tx-simple-save:enabled'));
    if(test==='equipment-cost')await form.waitFor({state:'hidden'});
    // The reconnect refresh can temporarily detach a service sheet. Wait for the
    // visible form and read its actual values, without sampling isVisible mid-refresh.
    if(!(open&&pending)&&!['equipment-cost','due-skip'].includes(test)){
      await field.waitFor({state:'visible'});
      r.retained=(await readField())===before;
      if(serviceCost){
        assert.equal(await serviceCost.inputValue(),costBefore);
        assert.equal(await label('حساب پرداخت هزینه').inputValue(),wallet);
        assert.equal(await label('کیلومتر انجام سرویس').inputValue(),'76000');
      }
    }
    assert.equal(await p.evaluate(()=>window.writes.length),pending?1:0);
    if(open&&pending)assert.ok(r.receiptRequired&&r.newGoalBlocked);
    else if(test==='wallet-changed'||test==='savings-denied')assert.equal(await readField(),'');
    else if(!['equipment-cost','due-skip'].includes(test))assert.ok(r.retained,'draft changed');
    if(open&&!pending){
      if(test.startsWith('wallet')){
        assert.equal(await form.locator('.tx-savings-review input').isChecked(),false);
        assert.ok(await submit.isDisabled());
        if(test!=='wallet-changed')assert.equal(await form.getByRole('tab',{name:'درآمد'}).getAttribute('aria-selected'),'true');
        await form.getByRole('button',{name:'بستن',exact:true}).click();
      }else{
        if(test==='savings')assert.equal(await label('مبلغ هدف').inputValue(),'100');
        await btn('بستن پنجره').click();
      }
      await open();assert.equal(await readField(),'');
    }
    if(pending&&!open&&r.retained&&test!=='due-pending'){
      r.beforeManualRetry=await p.evaluate(()=>window.writes.length);
      await submit.click();await p.waitForFunction(()=>window.writes.length===2);
      r.sameOperation=await p.evaluate(()=>window.sameOperation);
      assert.ok(r.sameOperation);
    }
    if(!pending&&!open&&!['equipment-cost','due-skip'].includes(test)){
      await submit.click();await p.waitForFunction(()=>window.writes.length>0);
      assert.equal(await p.evaluate(()=>window.writes.length),1);
    }
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  }catch(e){r.errors.push(e.message.slice(0,170)+' '+e.stack.split('\n').find(line=>line.includes('check-offline-finance.mjs')));await p.screenshot({path:`.local-test/offline-actions/verified-${test}-error.png`});}
  Object.assign(r,await p.evaluate(()=>({writes:window.writes,reads:[...new Set(window.reads)]})));
  if(r.writes?.some(write=>!write.online)||r.reads.includes('/documents'))r.errors.push('unexpected offline request');
  if(r.errors.length||r.external){process.exitCode=1;console.error('FAIL',JSON.stringify(r))}
  else console.log('PASS',test);
  await p.close();
}
}finally{await browser.close()}
if(results.length===cases.length)await writeFile(new URL('finance-results.json',file),JSON.stringify(results,null,2));
