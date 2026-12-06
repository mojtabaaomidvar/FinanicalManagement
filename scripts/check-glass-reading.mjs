import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const preview = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || '../preview');
const output = resolve(process.env.KHANEHYAR_PULL_ROBOT_OUTPUT || '../checks');
const build = JSON.parse(await readFile(resolve(preview, 'build.json'), 'utf8'));
await mkdir(output, { recursive: true });
const result = { buildId: build.buildId, observations: [], errors: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const routes = ['hub', 'sections', 'notifications', 'dashboard', 'transactions', 'budgets', 'shopping', 'inventory', 'tasks',
  'documents', 'meals', 'equipment', 'vehicles', 'market', 'goals', 'activities', 'children', 'pets'];
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, offline: true, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(build.path).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const route of routes) {
      await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
      const visit = page.locator(`.page-visit[data-route="${route}"]:not([hidden])`);
      await visit.waitFor();
      for (const position of [0, .5, 1]) {
        await visit.locator('.page-scroll').first().evaluate((node, fraction) => { node.scrollTop = (node.scrollHeight - node.clientHeight) * fraction; }, position);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const labels = await page.locator('.floating-navigation button').evaluateAll(nodes => nodes.map(node => {
          const label = node.querySelector(':scope > span:last-child'), box = label.getBoundingClientRect();
          const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
          const ctx = canvas.getContext('2d'); ctx.fillStyle = getComputedStyle(node).color; ctx.fillRect(0, 0, 1, 1);
          return { label: label.textContent, color: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3),
            x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) };
        }));
        await page.evaluate(() => { const style = document.createElement('style'); style.id = 'glass-reading-hide';
          style.textContent = '.floating-navigation button > * { visibility: hidden !important; }'; document.head.append(style); });
        const image = await page.screenshot({ animations: 'disabled' });
        const rows = await page.evaluate(async ({ data, labels }) => {
          const image = new Image();
          await new Promise((done, fail) => { image.onload = done; image.onerror = fail; image.src = 'data:image/png;base64,' + data; });
          const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
          const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
          const luminance = rgb => { const c = rgb.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126*c[0] + .7152*c[1] + .0722*c[2]; };
          return labels.map(label => {
            const background = [...ctx.getImageData(label.x, label.y, 1, 1).data].slice(0, 3);
            const a = luminance(label.color), b = luminance(background);
            return { ...label, background, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          });
        }, { data: image.toString('base64'), labels });
        await page.evaluate(() => document.getElementById('glass-reading-hide').remove());
        result.observations.push({ theme, route, position, rows });
        for (const row of rows) assert.ok(row.ratio >= 4.5, JSON.stringify({ theme, route, position, ...row }));
      }
    }
    await context.close();
  }
  assert.deepEqual(result.errors, []);
  result.passed = true;
  result.minimumContrast = Math.min(...result.observations.flatMap(row => row.rows.map(label => label.ratio)));
} catch (error) { result.passed = false; result.failure = String(error.stack || error); process.exitCode = 1; }
finally {
  await browser.close();
  await writeFile(resolve(output, 'glass-reading.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, observations: result.observations.length, minimumContrast: result.minimumContrast, failure: result.failure }, null, 2));
}
