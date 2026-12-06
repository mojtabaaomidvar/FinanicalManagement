import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { createWorkbench } from './copy-workbench/server.mjs';

// Current application with fictional in-memory sessions. No provider or manual DB.
const output = resolve(process.env.KHANEHYAR_SUGGESTIONS_OUTPUT || '.local-test/assistant-suggestions');
const filter = process.env.KHANEHYAR_SUGGESTIONS_FILTER || '';
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const contexts = [];
const results = { feature: 'KY-003', checks: [], errors: [], externalRequests: [], screenshots: [], providerCalls: 0, manualWrites: 0 };
const root = await browser.newPage(); await root.goto(base);
const token = await root.evaluate(() => window.__COPY_WORKBENCH__.csrfToken); await root.close();
const catalog = await (await fetch(base + '/__copy/catalog')).json();
async function session({ scenario = 'full-owner', route = 'hub', width = 390, height = 844, disabled = [], unavailable = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Tehran' });
  contexts.push(context);
  await context.route('**/*', async request => {
    const url = new URL(request.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      results.externalRequests.push(url.origin + url.pathname); await request.abort();
    } else await request.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async request => {
    const response = await request.fetch();
    const source = await response.text(); assert.ok(source.includes("location.port !== '5701'"));
    await request.fulfill({ response, body: source.replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`) });
  });
  for (const feature of disabled) await context.route('**/api/v1/' + feature, request => request.fulfill({ status: 503,
    json: { error: 'FEATURE_DISABLED', message: 'synthetic disabled module' } }));
  if (unavailable) await context.route('**/api/v1/assistant/capabilities', request => request.fulfill({ json: { status: 'unavailable', protocol_version: null, kinds: [] } }));
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { scenarioId: scenario, route },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.calls = [];
  page.on('pageerror', error => results.errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/v1/') && !['GET', 'HEAD'].includes(request.method())) page.calls.push({ path, method: request.method() });
  });
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.floating-assistant').waitFor();
  return page;
}
const sheet = page => page.locator('.household-assistant-sheet');
const home = page => page.locator('.page-visit:not([hidden]) .assistant-suggestions-home');
const field = page => sheet(page).locator('textarea');
const starter = page => sheet(page).locator('.assistant-suggestion');
async function open(page) { await page.locator('.floating-assistant').click(); await sheet(page).waitFor(); }
async function close(page) { await sheet(page).getByRole('button', { name: 'بستن دستیار', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden' }); }
async function api(page, path) { return page.evaluate(async path => (await fetch('/api/v1' + path)).json(), path); }
async function snapshot(page) {
  return Object.fromEntries(await Promise.all(['/accounts', '/transactions', '/sms', '/shopping/lists', '/tasks', '/inventory'].map(async path => [path, await api(page, path)])));
}
async function draw(page, name) { const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); results.screenshots.push(path); }
async function check(name, run) {
  if (filter && !name.includes(filter)) return;
  try { await run(); results.checks.push(name); console.log('PASS ' + name); }
  catch (error) { results.errors.push(name + ': ' + error.stack); console.log('FAIL ' + name + ': ' + error.message); }
}
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
}
try {
  await check('real assistant model isolates member/family drafts, rejects replacement and never persists a selected starter', async () => {
    const bundle = await build({ stdin: { sourcefile: 'suggestions-harness.tsx', resolveDir: resolve('.'), loader: 'tsx', contents: `
      import React, { useEffect } from 'react';
      import { createRoot } from 'react-dom/client';
      import { useHouseholdAssistant } from './src/features/household-assistant/model/useHouseholdAssistant';
      const counts = { writes: 0, reports: 0, prepares: 0, executes: 0 };
      const useCases = {
        assistantDraft: { read: async () => null, write: async () => { counts.writes++; } },
        assistantCapabilities: { execute: async () => ({ status: 'ready', protocol_version: 2, contextual: true, max_inferences: 2, kinds: ['transaction','shopping_item','task'] }) },
        contextualHousehold: { report: async () => { counts.reports++; }, prepare: async () => { counts.prepares++; }, execute: async () => { counts.executes++; } },
      };
      function Harness({ member, family, offline }) {
        const model = useHouseholdAssistant(useCases, family, member, offline);
        useEffect(() => { window.__MODEL__ = model; });
        return <textarea value={model.text} onChange={e => model.change(e.target.value)} />;
      }
      const root = createRoot(document.getElementById('root'));
      window.__COUNTS__ = counts;
      window.__SWITCH__ = (member, family, offline = false) => root.render(<Harness member={member} family={family} offline={offline} />);
      window.__SWITCH__('first', 'family-one');
    ` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
      alias: { '@': resolve('src') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const context = await browser.newContext(); contexts.push(context);
    const page = await context.newPage(); await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.__MODEL__ && !window.__MODEL__.restoring);
    const before = await page.evaluate(() => ({ ...window.__COUNTS__ }));
    assert.equal(await page.evaluate(() => window.__MODEL__.chooseSuggestion('پیش‌نویس عضو اول', 'transactions')), true);
    await page.waitForFunction(() => window.__MODEL__.text === 'پیش‌نویس عضو اول');
    assert.equal(await page.evaluate(() => window.__MODEL__.chooseSuggestion('جایگزین نشود')), false);
    assert.deepEqual(await page.evaluate(() => window.__COUNTS__), before);
    await page.evaluate(() => window.__SWITCH__('second', 'family-two'));
    await page.waitForFunction(() => window.__MODEL__.text === '' && !window.__MODEL__.open && !window.__MODEL__.restoring);
    assert.equal(await page.evaluate(() => window.__MODEL__.contextRoute), 'hub');
    assert.equal(await page.evaluate(() => window.__MODEL__.chooseSuggestion('متن عضو دوم')), true);
    await page.waitForFunction(() => window.__MODEL__.text === 'متن عضو دوم');
    assert.deepEqual(await page.evaluate(() => window.__COUNTS__), before);
    await context.close();
  });
  await check('home click only edits a draft, retains exact financial snapshot and restores focus', async () => {
    const page = await session(), before = await snapshot(page);
    await home(page).locator('button:enabled').first().waitFor();
    const opener = home(page).locator('button').first(); await opener.scrollIntoViewIfNeeded();
    await draw(page, 'home-390-light');
    const calls = page.calls.length;
    await opener.click(); await sheet(page).waitFor();
    assert.ok((await field(page).inputValue()).length > 0);
    assert.equal(await field(page).evaluate(el => el === document.activeElement), true);
    assert.equal(page.calls.length, calls);
    assert.deepEqual(await snapshot(page), before);
    await field(page).fill('متن خودم را ویرایش کردم'); assert.equal(await starter(page).count(), 0);
    await draw(page, 'draft-390-light');
    await close(page); assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    await open(page); assert.equal(await field(page).inputValue(), ''); await close(page);
    await page.context().close();
  });
  await check('window starters follow route and require a separate explicit send', async () => {
    const page = await session({ route: 'shopping' }); await open(page);
    assert.match(await starter(page).first().innerText(), /خرید/);
    const before = await snapshot(page), calls = page.calls.length;
    await starter(page).first().focus(); await page.keyboard.press('Enter');
    assert.ok((await field(page).inputValue()).length > 0); assert.equal(page.calls.length, calls);
    await field(page).fill('نون نداریم برای صبحونه');
    await sheet(page).getByRole('button', { name: 'ارسال', exact: true }).click();
    await sheet(page).getByRole('heading', { name: 'گزارشِ اطلاعات ثبت‌شده', exact: true }).waitFor();
    assert.equal(page.calls.filter(item => item.path.endsWith('/assistant/report')).length, 1);
    assert.deepEqual(await snapshot(page), before); await close(page);
    await navigate(page, 'transactions'); await open(page);
    assert.equal(await starter(page).first().innerText(), 'مرور هزینه‌های ثبت‌شدهٔ من');
    await starter(page).first().click(); assert.match(await field(page).inputValue(), /هیچ تراکنشی ثبت یا تغییر نده/);
    assert.equal(page.calls.filter(item => item.path.endsWith('/assistant/execute')).length, 0);
    await page.context().close();
  });
  await check('empty, loading, failed and ordinary-member sessions offer editable starters without automatic reports', async () => {
    for (const scenario of ['empty-owner', 'loading', 'errors', 'full-member']) {
      const page = await session({ scenario }); await open(page);
      await starter(page).first().waitFor(); const calls = page.calls.length;
      await starter(page).first().click(); assert.ok((await field(page).inputValue()).length > 0);
      assert.equal(page.calls.length, calls); assert.equal(page.calls.filter(item => item.path.includes('/assistant/')).length, 0);
      await draw(page, scenario + '-390'); await page.context().close();
    }
  });
  await check('offline allows drafting and reconnect never sends it', async () => {
    const page = await session(); await open(page);
    await page.context().setOffline(true);
    await sheet(page).getByText('آفلاین هستی؛ می‌توانی متن را آماده کنی و پس از اتصال، خودت ارسال کنی.', { exact: true }).waitFor();
    await starter(page).first().click(); const text = await field(page).inputValue();
    assert.equal(await sheet(page).getByRole('button', { name: 'ارسال', exact: true }).isDisabled(), true);
    await page.context().setOffline(false);
    await page.waitForFunction(() => !document.querySelector('.household-assistant .assistant-primary')?.disabled);
    assert.equal(await field(page).inputValue(), text);
    assert.equal(page.calls.filter(item => item.path.includes('/assistant/')).length, 0);
    await page.context().close();
  });
  await check('disabled finance sources hide their starter and unavailable assistant still permits drafting', async () => {
    const page = await session({ route: 'transactions', disabled: ['transactions'], unavailable: true }); await open(page);
    assert.equal(await starter(page).filter({ hasText: 'مرور هزینه‌های ثبت‌شدهٔ من' }).count(), 0);
    await starter(page).first().click(); assert.ok((await field(page).inputValue()).length > 0);
    assert.equal(await sheet(page).getByRole('button', { name: 'ارسال', exact: true }).isDisabled(), true);
    assert.equal(page.calls.filter(item => item.path.includes('/assistant/')).length, 0); await page.context().close();
  });
  await check('copy catalogue includes every prompt and English/empty display labels preserve editability', async () => {
    const prompts = catalog.entries.filter(row => row.id.startsWith('assistant.suggestions.'));
    assert.equal(prompts.length, 17);
    const page = await session({ route: 'meals' }); await open(page);
    const label = catalog.entries.find(row => row.file.endsWith('/suggestions.ts') && row.text === 'با مواد خانه چه بپزیم؟'); assert.ok(label);
    for (const text of ['Plan a meal', '', 'Plan a meal']) {
      await page.evaluate(draft => window.postMessage({ type: 'copy-drafts', drafts: [draft] }, location.origin),
        { id: label.id, original: label.text, text, matchingIds: [label.id], tokens: [] });
      await page.waitForFunction(text => document.querySelector('.household-assistant .assistant-suggestion')?.textContent === text, text);
    }
    await starter(page).first().click(); assert.ok((await field(page).inputValue()).length > 0);
    assert.equal(page.calls.filter(item => item.path.includes('/assistant/')).length, 0); await page.context().close();
  });
  for (const [width, height] of [[320, 740], [390, 844], [844, 390], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await check(`RTL starter targets and keyboard ${width}x${height} ${theme}`, async () => {
      const page = await session({ width, height }); await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await open(page); await starter(page).first().waitFor();
      assert.equal(await field(page).evaluate(el => getComputedStyle(el).direction), 'rtl');
      const geometry = await starter(page).evaluateAll(buttons => buttons.map(el => {
        const r = el.getBoundingClientRect(); return { width: r.width, height: r.height, left: r.left, right: r.right };
      }));
      assert.ok(geometry.every(r => r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= width + 1));
      await field(page).focus(); await page.keyboard.press('Tab');
      assert.equal(await starter(page).first().evaluate(el => el === document.activeElement), true);
      assert.equal(await starter(page).first().evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
      await draw(page, `starters-${width}-${theme}`); await page.keyboard.press('Space');
      assert.equal(await field(page).evaluate(el => el === document.activeElement), true);
      assert.ok((await field(page).inputValue()).length > 0); await page.context().close();
    });
  }
} finally {
  await Promise.all(contexts.map(context => context.close().catch(() => {})));
  await browser.close(); await workbench.close();
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2));
}
if (results.errors.length || results.externalRequests.length) { console.error(results.errors); process.exitCode = 1; }
else console.log(`KY-003: ${results.checks.length} browser groups passed; no provider calls or manual data writes.`);
