import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

await mkdir('.local-test/companion', { recursive: true });
const result = { checks: [], errors: [], externalRequests: [], physicalPhone: false, productionWrites: 0 };
const origin = `http://127.0.0.1:${Number(process.env.KY038_TEST_PORT || 5738)}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'] });
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['data:', 'blob:'].includes(url.protocol) || url.origin === origin) await route.continue();
    else { result.externalRequests.push(url.origin + url.pathname); await route.abort(); }
  });
  page = await context.newPage();
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') result.errors.push(msg.text()); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  result.buildId = await page.locator('meta[name="khaneyar-test-build"]').getAttribute('content');
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.waitForFunction(() => document.querySelector('[data-companion-ready="true"]'), null, { timeout: 90000 });
  result.loadWaterfall = await page.evaluate(() => {
    const entries = performance.getEntriesByType('resource');
    const timing = suffix => {
      const entry = entries.find(item => item.name.endsWith(suffix));
      if (!entry) throw new Error(`Missing companion load timing: ${suffix}`);
      return { start: entry.startTime, end: entry.responseEnd, duration: entry.duration, transfer: entry.transferSize };
    };
    return {
      coreManifest: timing('/ActivityDefinitions/reference_core_r04.json'),
      master: timing('/Character/Export/companion_master_reference_mvp.glb'),
      coreAnimation: timing('/Animations/ReferenceCoreR04/animations.glb'),
      mvpManifest: timing('/ActivityDefinitions/reference_mvp_r05.json'),
      expansionManifest: timing('/ActivityDefinitions/reference_expansion_r05.json'),
    };
  });
  assert.ok(result.loadWaterfall.mvpManifest.start < result.loadWaterfall.coreManifest.end,
    'R05 activity manifest should start during the core manifest request');
  assert.ok(result.loadWaterfall.expansionManifest.start < result.loadWaterfall.coreManifest.end,
    'R05 expansion manifest should start during the core manifest request');
  assert.ok(Math.abs(result.loadWaterfall.master.start - result.loadWaterfall.coreAnimation.start) < 500,
    'Canonical master and R04 animation package should start together');
  result.checks.push('R05 manifests start during the core-manifest request; canonical model and R04 animation start in parallel');
  const inspection = await page.evaluate(() => document.querySelector('.companion-launcher').__companionRuntime.inspect());
  assert.equal(inspection.activityCount, 36); assert.equal(inspection.bones, 84);
  const outfitIds = await page.evaluate(() => [...document.querySelector('.companion-launcher').__companionRuntime.outfitDefinitions.keys()]);
  assert.deepEqual(outfitIds.filter(id => id !== 'plain').sort(), ['cleaning', 'cooking', 'repairs', 'shopping', 'studying']);
  result.checks.push('All five authored R05 outfits are available');
  const camera = await page.evaluate(() => {
    const runtime = document.querySelector('.companion-launcher').__companionRuntime;
    return { position: runtime.camera.position.toArray(),
      turnsAvailableToScheduler: runtime.corePoseScheduler.poses.some(pose => pose.id === 'turn'),
      dpr: runtime.renderer.getPixelRatio(), fps: runtime.quality.fps };
  });
  assert.ok(Math.abs(camera.position[0]) < .01, `Initial camera yaws away from front: ${camera.position}`);
  assert.ok(camera.position[2] > .5, `Camera is not in front: ${camera.position}`);
  assert.equal(camera.turnsAvailableToScheduler, false);
  assert.equal(camera.fps, 24);
  result.camera = camera;
  result.checks.push('Initial web view faces screen; full turn is excluded from autonomous poses; idle frame rate remains 24');
  assert.equal(await page.locator('[data-companion-activity],.companion-activities').count(), 0);
  assert.equal(await page.locator('.companion-options,.companion-menu').count(), 0);
  assert.equal(await page.locator('.companion-launcher select,.companion-launcher input').count(), 0);
  result.checks.push('No companion menu or user activity/pose/outfit/display selectors remain');
  result.checks.push('Real application initialized R04/R05 with 36 activities and 84 bones');
  result.activities = await page.evaluate(async () => {
    const runtime = document.querySelector('.companion-launcher').__companionRuntime;
    const original = runtime.updateRendering;
    runtime.updateRendering = function () { cancelAnimationFrame(this.frame); this.frame = 0; this.lastFrame = 0; };
    runtime.updateRendering();
    runtime.autonomousEnabled = false;
    const results = [];
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    try {
      for (const item of runtime.activities) {
        const phases = new Set();
        const event = value => phases.add(value.detail.phase);
        runtime.addEventListener('activity', event);
        check(await runtime.startActivity(item.id), `Did not start ${item.id}`);
        const activityView = runtime.activityViews[item.id].view, camera = runtime.camera.position;
        check(Math.abs(camera.x - activityView.target[0]) < .01 && camera.z - activityView.target[2] > .5,
          `Activity ${item.id} camera is not front-facing: ${camera.toArray()}`);
        check(runtime.props.length === item.props.length, `Missing props ${item.id}`);
        check(runtime.outfitId === item.outfit, `Wrong outfit ${item.id}`);
        const meshes = [];
        runtime.outfit?.traverse(mesh => { if (mesh.isSkinnedMesh) meshes.push(mesh); });
        check((item.outfit === 'plain' || meshes.length > 0) && meshes.every(mesh => mesh.skeleton.bones.every(bone => runtime.bones.get(bone.name) === bone)), `Independent outfit rig ${item.id}`);
        for (const prop of runtime.props) {
          const binding = item.props.find(value => value.instanceId === prop.name);
          check(prop.parent === runtime.propDrivers.get(binding.driver), `Prop driver ${item.id}`);
          const expected = binding.space === 'socket' ? runtime.socketCarriers.get(binding.socket) : runtime.character;
          check(prop.parent.parent === expected, `Prop socket ${item.id}`);
        }
        let frames = 0;
        while (runtime.currentActivity && frames++ < 1600) { runtime.step(1 / 30); if (frames % 60 === 0) runtime.renderOnce(); }
        runtime.removeEventListener('activity', event);
        check(!runtime.currentActivity && runtime.phase === 'idle' && runtime.motionId === 'idle', `Did not return idle ${item.id}`);
        check(['entry', 'loop', 'completion', 'exit'].every(phase => phases.has(phase)), `Incomplete phases ${item.id}`);
        check(runtime.props.length === 0, `Props retained ${item.id}`);
        results.push({ id: item.id, phases: [...phases], outfit: item.outfit, props: item.props.length, frames });
      }
      runtime.autonomousEnabled = false;
      const outfitByModule = { home: 'plain', family: 'plain', finance: 'studying', cooking: 'cooking', cleaning: 'cleaning', inventory: 'shopping', vehicles: 'repairs', repairs: 'repairs' };
      for (const [module, outfit] of Object.entries(outfitByModule)) {
        runtime.dispatch({ type: 'module.changed', module });
        for (let attempt = 0; runtime.outfitId !== outfit && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
        check(runtime.outfitId === outfit, `Wrong module outfit ${module}: ${runtime.outfitId}`);
      }
      runtime.autonomousEnabled = true; runtime.random = () => 0; runtime.scheduler.random = () => 0; runtime.corePoseScheduler.random = () => 0;
      runtime.dispatch({ type: 'module.changed', module: 'finance' }); runtime.nextAutonomousAt = runtime.simulationTime;
      const auto = runtime.runAutonomousBehavior();
      check(auto && typeof auto.then === 'function', 'Automatic module activity was not scheduled');
      check(await auto, 'Automatic module activity failed to initialize');
      check(runtime.currentActivity?.category === 'finance', `Automatic activity did not follow module: ${runtime.currentActivity?.id}`);
      results.push({ id: runtime.currentActivity.id, automatic: true, module: 'finance' });
      runtime.autonomousEnabled = false;
      let finishFrames = 0;
      while (runtime.currentActivity && finishFrames++ < 1600) runtime.step(1 / 30);
      check(!runtime.currentActivity, 'Automatic activity did not complete');
      runtime.autonomousEnabled = true; runtime.random = () => .99; runtime.nextAutonomousAt = runtime.simulationTime;
      const pose = runtime.runAutonomousBehavior();
      check(pose && runtime.corePoseScheduler.poses.some(item => item.id === pose) && runtime.motionId === pose, `Automatic core pose did not run: ${runtime.motionId}`);
      results.push({ id: pose, automatic: true, kind: 'core-pose' });
      runtime.autonomousEnabled = false;
      return results;
    } finally { runtime.updateRendering = original; runtime.updateRendering(); }
  });
  assert.equal(result.activities.filter(item => !item.automatic).length, 36);
  assert.equal(result.activities.filter(item => item.automatic).length, 2);
  result.checks.push('Contextual automatic finance activity and non-repeating core pose run without user selectors');
  result.checks.push('All 36 actual activities play entry/loop/completion/exit and return idle with shared live outfits and correct prop drivers/sockets');
  await page.getByRole('button', { name: 'بازکردن دستیار خانه‌یار', exact: true }).click();
  await page.locator('.household-assistant-sheet').waitFor({ state: 'visible', timeout: 5000 });
  result.checks.push('Existing assistant opens from the replacement launcher');
  await page.getByRole('button', { name: 'بستن پنجره' }).click();
  await page.locator('.household-assistant-sheet').waitFor({ state: 'hidden', timeout: 5000 });
  result.checks.push('Existing assistant closes without remounting the host');
  await page.screenshot({ path: '.local-test/companion/first-render.png' });
  const failureContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  let failedAssetRequested = false;
  await failureContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['data:', 'blob:'].includes(url.protocol) || url.origin === origin) return route.continue();
    result.externalRequests.push(url.origin + url.pathname); return route.abort();
  });
  await failureContext.route('**/companion/v1.0-rc1/Animations/ReferenceCoreR04/animations.glb', async route => {
    failedAssetRequested = true;
    await route.abort('failed');
  });
  const failurePage = await failureContext.newPage();
  failurePage.on('pageerror', error => result.errors.push(error.message));
  failurePage.on('console', message => {
    if (message.type() !== 'error') return;
    if (message.text().includes('net::ERR_FAILED')) { result.expectedAssetFailures ??= []; result.expectedAssetFailures.push(message.text()); }
    else result.errors.push(message.text());
  });
  await failurePage.goto(origin, { waitUntil: 'domcontentloaded' });
  await failurePage.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await failurePage.getByRole('status').getByText('نمایش همراه آماده نشد.').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(failedAssetRequested, true);
  assert.equal(await failurePage.getByRole('button', { name: 'تلاش دوباره' }).count(), 1);
  result.checks.push('Parallel asset failure aborts remaining startup safely and preserves the recovery action');
  await failureContext.close();
  result.passed = result.errors.length === 0 && result.externalRequests.length === 0;
} catch (error) {
  result.passed = false; result.failure = error.stack;
  if (page) { await page.screenshot({ path: '.local-test/companion/failure.png' }); await writeFile('.local-test/companion/failure.txt', await page.locator('body').innerText()); }
} finally {
  await browser.close(); await writeFile('.local-test/companion/browser.json', JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
