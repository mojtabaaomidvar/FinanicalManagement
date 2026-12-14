import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve('.');
const preview = await readFile(resolve(root, '.local-test/kitchen-photo/Kitchen-App.html'));
const library = resolve(root, 'public/meal-library');
const errors = [], externalRequests = [], viewports = [];
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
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
const browser = await chromium.launch({ channel: 'msedge' });
try {
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      externalRequests.push(url.origin + url.pathname); return route.abort();
    });
    await page.goto(origin);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.locator('.meals-page').waitFor();
    const hero = page.locator('.meal-kitchen-hero');
    assert.equal(await hero.locator('.meal-kitchen-photo').evaluate(image => image.naturalWidth > 0), true);
    assert.equal(await page.locator('.meal-plate,.meal-photo-credits').count(), 0);
    await page.locator('.weekly-choice').first().waitFor();
    assert.equal(await page.locator('html').evaluate(node => node.scrollWidth <= innerWidth), true);
    assert.doesNotMatch(await hero.innerText(), /دفتر|قیمت|تومان/);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `.local-test/kitchen-photo/meals-${width}.png`, fullPage: true });
    viewports.push(width);
    if (width === 390) {
      await page.locator('.meals-tabs').getByRole('button', { name: 'کتابخانهٔ غذاها', exact: true }).click();
      await page.locator('.meal-food-tile').first().waitFor();
      assert.equal(await page.locator('.meal-food-tile img').count(),24);
      await page.locator('.meal-food-tile img').evaluateAll(images => Promise.all(images.map(img=>{img.loading='eager';return img.decode()})));
      await page.getByRole('searchbox', { name: 'جست‌وجو در کتابخانهٔ غذاها' }).fill('عدس پلو');
      const recipe = page.getByRole('button', { name: /^مواد اولیهٔ عدس پلو/ }).first();
      await recipe.waitFor();
      assert.equal(await recipe.locator('img').evaluate(image => image.naturalWidth > 0), true);
      await recipe.click();
      await page.locator('.meal-library-detail').waitFor();
      await page.locator('.meal-name-ingredient').first().waitFor();
      await page.screenshot({path: '.local-test/kitchen-photo/dish.png'});
      const cover = page.locator('.meal-cover');
      assert(await cover.evaluate(image => image.naturalWidth > 0 && image.clientWidth > 250));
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
  console.log(JSON.stringify({ passed: true, build: 'KY005-dev photo preview', viewports, dishPhoto: true, kitchenPhoto: true,
    externalRequests, errors }, null, 2));
} finally { await browser.close(); await new Promise(done => server.close(done)); }
