// KY-024: package the same in-memory bill fixture used by check-offline-actions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain'),'');
const sourceCommit = git('rev-parse','HEAD');
const version = JSON.parse(await readFile('package.json','utf8')).version;
const buildId = `KY020-v${version}-${sourceCommit.slice(0,12)}`;
const folder = new URL('../.local-test/offline-release/preview/',import.meta.url);
await mkdir(folder,{recursive:true});
const preview = new URL('index.html',folder);
const source = await readFile('.local-test/offline-actions/index.html','utf8');
assert.ok(source.includes("connect-src 'none'"));
assert.ok(!/api\.khaanehyar\.ir|sourceMappingURL|[CD]:[\\/](?:AI-Storage|Users)|-----BEGIN .*PRIVATE KEY-----|github_pat_|ghp_[a-zA-Z0-9]{36}/i.test(source));
function connectivity() {
  const toggle = document.createElement('button');
  toggle.id = 'ky020-connection';
  toggle.type = 'button';
  toggle.style.cssText = 'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483647;background:#263349;color:white;border:0;border-radius:0 0 10px 10px;font:600 13px/32px Vazirmatn,sans-serif;padding:0 12px;white-space:nowrap';
  let online = true;
  function render() {
    toggle.textContent = online ? 'تست ۰٫۵۲٫۲ · قطع اینترنت' : 'تست ۰٫۵۲٫۲ · اتصال دوباره';
    Object.defineProperty(navigator,'onLine',{configurable:true,value:online});
  }
  toggle.onclick = () => {
    online = !online;
    render();
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  };
  render();
  document.body.append(toggle);
  // Keep the test control in the active portal when the app makes the background inert.
  new MutationObserver(() => {
    const overlay = Array.from(document.querySelectorAll('.modal-overlay')).reverse()
      .find(node => !node.closest('[inert],[hidden]'));
    const host = overlay ?? document.body;
    if (toggle.parentNode !== host) host.append(toggle);
    if (toggle.inert) toggle.inert = false;
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['inert','hidden']});
}
const end = source.lastIndexOf('</body>');
assert.ok(end > source.lastIndexOf('</script>'));
const html = source.slice(0,end) + `<script>(${connectivity})();</script>` + source.slice(end);
await writeFile(preview,html);
const checks = [];
const browser = await chromium.launch({channel:'chrome'});
try {
  for (const [width,height] of [[375,812],[320,640],[844,390],[1280,800]]) {
    const page = await browser.newPage({viewport:{width,height},offline:true,reducedMotion:'reduce'});
    const errors = [];
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external request')});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(preview.href);
    await page.locator('.bill-pay').first().click();
    const submit = page.locator('.bill-pay-sheet .btn-primary');
    const toggle = page.locator('#ky020-connection');
    await submit.waitFor();
    assert.ok(await submit.isEnabled());
    await toggle.click({timeout:5000});
    await page.locator('.bill-pay-sheet .btn-primary:disabled').waitFor();
    await page.screenshot({path:new URL(`offline-${width}.png`,folder).pathname.replace(/^\/(\w:)/,'$1')});
    await toggle.click();
    await page.locator('.bill-pay-sheet .btn-primary:enabled').waitFor();
    assert.deepEqual(errors,[]);
    checks.push({width,height,passed:true});
    await page.close();
  }
} finally {await browser.close()}
const sourceHash = createHash('sha256').update(html).digest('hex');
const webPreviewUrl = `https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`;
await writeFile(new URL('test-build.json',folder),JSON.stringify({version,sourceCommit,buildId,sourceHash,webPreviewUrl,
  apiSourceContract:'0.28.1',managementVersion:'0.8.0',databaseRevision:'0052_purchase_receipts',isolated:true},null,2));
await writeFile(new URL('test-browser-result.json',folder),JSON.stringify({sourceHash,checks,errors:[],external_requests:[],passed:true},null,2));
console.log(buildId,sourceHash,checks.length,'passed');
