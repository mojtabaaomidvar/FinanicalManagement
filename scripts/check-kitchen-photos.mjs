import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve('.');
const preview = await readFile(resolve(root, '.local-test/companion/index.html'));
const library = resolve(root, 'public/meal-library');
const companion = resolve(root, 'public/companion/v1.0-rc1');
const companionBase = '/companion/v1.0-rc1/';
const errors = [], externalRequests = [], viewports = [], navigation = {}, attention = {};
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
    if (path === '/settings') { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(preview.toString().replace('"route":"hub"','"route":"settings"')); return; }
    if (path === '/') { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(preview); return; }
    const match = path.match(/^\/meal-library\/(index\.json|details-[a-f0-9]{2}\.json)$/);
    if (!match) { response.writeHead(404).end(); return; }
    const file = resolve(library, match[1]);
    if (!file.startsWith(library + sep)) { response.writeHead(403).end(); return; }
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [320, 375, 390, 844, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 844 ? 390 : 800 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname.startsWith(companionBase)) {
        if (width === 320) return route.abort();
        const file = resolve(companion, decodeURIComponent(url.pathname.slice(companionBase.length)));
        if (!file.startsWith(companion + sep)) { externalRequests.push(url.href); return route.abort(); }
        const ext = file.slice(file.lastIndexOf('.')).toLowerCase();
        const contentType = ext === '.json' ? 'application/json' : ext === '.png' ? 'image/png' : 'model/gltf-binary';
        return route.fulfill({path:file,contentType});
      }
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      externalRequests.push(url.origin + url.pathname); return route.abort();
    });
    await page.addInitScript(()=>{const mq=window.matchMedia.bind(window);window.matchMedia=q=>q==='(display-mode: standalone)'?mq('(min-width:0px)'):mq(q);});
    await page.goto(origin+'/settings');
    await page.locator('.set-version').first().waitFor();
    assert.equal(await page.locator('.settings-pages .icon-update').count(),0);
    await page.goto(origin);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.locator('.hub-overview[aria-busy="false"]').waitFor();
    await page.locator(width === 320 ? '.companion-error' : '[data-companion-ready="true"]').waitFor({state:'attached'});
    const tabs = page.locator('.floating-navigation button[data-nav-group]');
    assert.equal(await tabs.count(), 5);
    assert.deepEqual(await tabs.evaluateAll(nodes => nodes.map(node => node.dataset.navGroup)), ['money','daily','hub','belongings','family']);
    assert.equal(await tabs.nth(2).getAttribute('aria-current'), 'page');
    navigation[width] = await tabs.evaluateAll(nodes => nodes.map(node => ({group:node.dataset.navGroup,width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,label:node.innerText,active:node.getAttribute('aria-current')})));
    assert(await page.locator('.hub-bell').count());
    for (const [index, group] of ['money','daily','belongings','family'].entries()) {
      const tab=tabs.nth(index < 2 ? index : index + 1);
      await tab.click();
      await page.locator(`.home-group[data-home-group="${group}"]`).waitFor();
      assert.equal(await page.locator('.home-group:not([data-home-group="'+group+'"])').count(),0);
      assert.equal(await tab.getAttribute('aria-current'),'page');
    }
    await tabs.nth(2).click();
    await page.locator('.hub-overview[aria-busy="false"]').waitFor();
    attention[width] = {rows:await page.locator('.hub-overview [data-home-item-id]').count(),week:await page.locator('.hub-week summary').textContent()};
    assert(attention[width].rows > 0);
    {
      const center=await tabs.nth(2).boundingBox(),nav=await page.locator('.floating-navigation').boundingBox();
      assert(Math.abs(center.x+center.width/2-(nav.x+nav.width/2))<3);
      await page.screenshot({path:`.local-test/companion/home-navigation-${width}.png`});
    }
    assert(navigation[width].every(t=>t.width>=44 && t.height>=44));
    await page.locator('.hub-week summary').evaluate(el=>el.scrollIntoView({block:'center'}));
    await page.locator('.hub-week summary').click();
    await page.locator('.hub-week [data-home-item-id]').first().waitFor();
    await page.locator('.hub-bell:visible').click();
    await page.locator('.page-visit[data-route="notifications"]:visible').waitFor();
    await tabs.nth(1).click();
    await page.locator('[data-home-module="meals"]:visible').click();
    await page.locator('.meals-page').waitFor();
    assert.equal(await tabs.nth(1).getAttribute('aria-current'),'location');
    const hero = page.locator('.meal-kitchen-hero');
    assert.equal(await hero.locator('.meal-kitchen-photo').evaluate(image => image.naturalWidth > 0), true);
    assert.equal(await page.locator('.meal-plate,.meal-photo-credits').count(), 0);
    await page.locator('.meals-page .weekly-choice').first().waitFor();
    assert.equal(await page.locator('html').evaluate(node => node.scrollWidth <= innerWidth), true);
    assert.doesNotMatch(await hero.innerText(), /دفتر|قیمت|تومان/);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `.local-test/kitchen-photo/meals-${width}.png`, fullPage: true });
    viewports.push(width);
    {
      await page.locator('.meals-tabs').getByRole('button', { name: 'کتابخانهٔ غذاها', exact: true }).click();
      await page.locator('.meal-food-tile').first().waitFor();
      assert.equal(await page.locator('.meal-food-tile img').count(),24);
      await page.locator('.meal-food-tile img').evaluateAll(images => Promise.all(images.map(img=>{img.loading='eager';return img.decode()})));
      await page.getByRole('searchbox', { name: 'جست‌وجو در کتابخانهٔ غذاها' }).fill('عدس پلو');
      const recipe = page.getByRole('button', { name: /^مواد اولیهٔ عدس پلو/ }).first();
      await recipe.waitFor();
      assert.equal(await recipe.locator('img').evaluate(image => image.naturalWidth > 0), true);
      assert(await recipe.locator('img').evaluate(img=>img.clientWidth===56 && img.clientHeight===56 && getComputedStyle(img).borderRadius==='50%'));
      await page.screenshot({path:`.local-test/kitchen-photo/list-${width}.png`});
      await page.locator('.meal-library-grid').evaluate(el=>el.scrollIntoView({block:'center'}));
      await page.screenshot({path:`.local-test/kitchen-photo/results-${width}.png`});
      await recipe.click();
      await page.locator('.meal-library-detail').waitFor();
      await page.locator('.meal-name-ingredient').first().waitFor();
      await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{})))});
      await page.screenshot({path: `.local-test/kitchen-photo/dish-${width}.png`});
      const cover = page.locator('.meal-cover');
      assert(await cover.evaluate(image => image.naturalWidth > 0 && image.clientWidth > 240 && image.clientHeight<=136));
      console.error(width, await cover.evaluate(img=>[img.clientWidth,img.clientHeight,document.querySelector('.meal-name-ingredient').getBoundingClientRect().top]));
      if (width !== 390) {await page.close();continue;}
      const original = await cover.getAttribute('src');
      await page.locator('.meal-picture input').setInputFiles('src/features/meals/ui/tea.jpg');
      await page.getByRole('button',{name:'ذخیرهٔ عکس',exact:true}).click();
      await page.getByRole('button',{name:'حذف عکس من'}).click();
      assert.notEqual(await cover.getAttribute('src'),original);
      await page.getByRole('button',{name:'تأیید حذف عکس'}).click();
      await page.getByRole('button',{name:'افزودن عکس خانواده'}).waitFor();
      assert.equal(await cover.getAttribute('src'),original);
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  console.log(JSON.stringify({ passed: true, settings: true, navigation: true, attention: true, navigationMeasurements:navigation, attentionMeasurements:attention, buildId: JSON.parse(await readFile('.local-test/companion/preview.json')).buildId, viewports, dishPhoto: true, kitchenPhoto: true,
    externalRequests, errors }, null, 2));
} finally { await browser.close(); await new Promise(done => server.close(done)); }
