import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const output = resolve('.local-test/mobile-feedback/before');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, offline: true, reducedMotion: 'reduce' });
const page = await context.newPage(), result = { buildId: build.buildId };
try {
  await page.goto(pathToFileURL(build.path).href);
  await page.locator('.floating-assistant').waitFor();
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty('--safe-bottom', '34px');
    root.style.setProperty('--app-viewport-height', '790px');
    root.style.setProperty('--app-viewport-top', '0px');
  });
  await page.screenshot({ path: resolve(output, 'nav.png'), animations: 'disabled' });
  result.bottomPadding = await page.locator('.floating-access').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route: 'settings' } })));
  const group = page.getByRole('radiogroup', { name: 'انتخاب ظاهر', exact: true });
  await group.scrollIntoViewIfNeeded();
  result.radios = await group.getByRole('radio').evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width, height: r.height };
  }));
  result.oldPill = await page.locator('.set-theme-pill').count();
  await page.screenshot({ path: resolve(output, 'appearance.png'), animations: 'disabled' });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route: 'hub' } })));
  await page.locator('.floating-assistant').click();
  result.inputFont = await page.locator('.household-assistant textarea').evaluate(node => getComputedStyle(node).fontSize);
  result.direction = await page.locator('.household-assistant textarea').getAttribute('dir');
  result.introVisible = await page.locator('.household-assistant > p').first().isVisible();
  await page.screenshot({ path: resolve(output, 'assistant.png'), animations: 'disabled' });
  await writeFile(resolve(output, 'observed.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally { await context.close(); await browser.close(); }
