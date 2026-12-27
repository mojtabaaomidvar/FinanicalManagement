import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const output = resolve('.local-test/welcome-release/preview');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sourceCommit = git('rev-parse', 'HEAD');
if (git('status', '--porcelain')) throw Error('Commit preview source');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json', 'utf8')).version;
const buildId = `KY015-v${version}-${sourceCommit.slice(0,12)}`;
const sprite = (await readFile('index.html','utf8')).match(/<svg\b[\s\S]*?<\/svg>/)[0];
const hub = await readFile('src/pages/HubPage/HubPage.tsx','utf8');
// Use the candidate's actual home content. The preview shell supplies fictional permissions and destinations.
const home = hub.slice(hub.indexOf('function HomePlaceholder('), hub.indexOf('function SectionsView('));
const routes = hub.match(/const joinGuideRoutes = .*;/)[0];
if (!home.includes('join-guide-title')) throw Error('Home source changed');
const app = await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
  import {createRoot} from 'react-dom/client';
  import {useState,useRef} from 'react';
  import {Icon} from '@/shared/ui/Icon';
  import {GROUP_THEMES} from '@/shared/ui/sectionThemes';
  import {HOME_GROUPS} from '@/domain/home/homePreferences.rules';
  import '@/global.css';
  import '@/pages/HubPage/HubPage.css';
  ${routes}
  ${home}
  function Demo() {
    const [mode,setMode]=useState('both');
    const [seen,setSeen]=useState(false);
    const [page,setPage]=useState('hub');
    const show=value=>{setMode(value);setSeen(false);setPage('hub')};
    const guide=seen||mode==='existing'?undefined:{canShop:mode!=='tasks',canViewTasks:mode!=='shopping',dismiss:()=>setSeen(true)};
    return <main className="sample"><header><bdi>${buildId}</bdi>
      <p>آزمایش اولین ورود با دادهٔ ساختگی. مقصدها نمونه‌اند و چیزی ذخیره نمی‌شود.</p>
      <label>دسترسی عضو <select value={mode} onChange={e=>show(e.target.value)}>
        <option value="both">هر دو بخش</option><option value="tasks">فقط کارهای خانه</option>
        <option value="shopping">فقط خرید</option><option value="existing">ورود بعدی</option>
      </select></label> <button onClick={()=>show(mode)}>شروع دوباره</button>
    </header>
    {page==='hub'?<HomePlaceholder guide={guide} onNav={route=>{setSeen(true);setPage(route)}}/>:
      <section className="home-placeholder-intro"><h2>{page==='tasks'?'کارهای خانه':'لیست خرید خانواده'}</h2>
      <p>{page==='tasks'?'نمونه: آب دادن به گلدان‌ها':'نمونه: نان و شیر'}</p>
      <button onClick={()=>setPage('hub')}>بازگشت به خانه</button></section>}
    </main>
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
alias:{'@':resolve('src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>آزمایش اولین ورود</title><style>${file('.css')}
html,body,#root{height:auto!important;overflow:auto!important;display:block!important}.sample{max-width:560px;margin:auto;padding:12px;line-height:1.9;overflow-wrap:anywhere}.sample header{margin-bottom:12px}.sample select,.sample button:not(.join-choice,.join-skip){margin-block:4px;max-width:100%;min-height:44px;font:inherit;padding:6px;color:var(--text);background:var(--surface-soft);border:1px solid var(--border);border-radius:10px}.sample bdi{font-size:13px}.sample header p{margin:8px 0}</style></head><body>${sprite}<div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
if (html.includes('api.khaanehyar.ir')) throw Error('External API');
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const sourceHash=createHash('sha256').update(html).digest('hex');
const metadata={feature:'KY-015',version,managementVersion,sourceCommit,buildId,sourceHash,
  databaseRevision:'0050_weekly_growth',apiSourceContract:'0.24.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sourceHash}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId, sourceHash);
