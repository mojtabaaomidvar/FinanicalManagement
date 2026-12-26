import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = process.cwd(), output = resolve('.local-test/growth-release/preview');
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
if (execFileSync('git', ['status','--porcelain'], {encoding:'utf8'}).trim()) throw Error('Commit preview source');
const version = JSON.parse(await readFile('package.json','utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json','utf8')).version;
const buildId = `KY013-v${version}-${sourceCommit.slice(0,12)}`;
const app = await build({stdin:{loader:'tsx', resolveDir:root, contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import '@/global.css';
  import '@/features/management/management.css';
  import {WeeklyConsent} from '@/pages/SettingsPage/WeeklyConsent';
  import {ClosedWeek} from '@/features/management/FamilyGrowth';
  function Demo() {
    const [adult,setAdult]=useState(true);
    const [status,change]=useState('measured');
    function metric(value){return {status,value:status==='measured'?value:null}}
    const week={start:'2026-12-19',end:'2026-12-25',active:metric(24),multi_module:metric(0.5)};
    return <main className="demo"><h1>آزمایش مشارکت هفتگی</h1>
      <p>این فایل با دادهٔ ساختگی کار می‌کند. انتخاب‌ها فقط تا بستن یا بازخوانی صفحه می‌مانند.</p>
      <bdi>${buildId}</bdi>
      <section><label>نوع حساب آزمایشی <select value={adult?'adult':'limited'} onChange={e=>setAdult(e.target.value==='adult')}>
        <option value="adult">بزرگسال واجد شرایط</option><option value="limited">حساب با محدودیت سنی</option></select></label>
        <WeeklyConsent key={String(adult)} memberId={adult?'adult':'limited'}/></section>
      <section><h2>نمونهٔ گزارش مالک سامانه</h2><p>این آمار نمونه، مستقل از انتخاب حساب بالاست.</p>
      <label>وضعیت هفته <select value={status} onChange={e=>change(e.target.value)}>
        <option value="measured">هفتهٔ کامل</option><option value="suppressed">گروه کوچک</option><option value="partial">پوشش ناقص</option>
      </select></label><div className="mg-app"><ClosedWeek week={week}/></div></section>
    </main>;
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
  alias:{'@':resolve('src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'import.meta.env.MODE':'"preview"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'isolated-sample',setup(builder){
    builder.onResolve({filter:/infrastructure\/(api\/restClient|repositories\/container)$/},args=>({path:args.path,namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`
      let enabled=false;
      export async function getContainer(){return {session:{load:async()=>({member:{id:document.querySelector('select').value}})}}}
      export class RestClient {
        async get(){return {eligible:document.querySelector('select').value==='adult',enabled,scheduled:enabled}}
        async put(path,body){enabled=body.enabled;return this.get()}
      }
    `}));
  }}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>آزمایش گزارش‌های خانه‌یار</title><style>${file('.css')}
html,body,#root{height:auto!important;overflow:auto!important;display:block!important}.demo{max-width:690px;margin:auto;padding:16px;line-height:1.9;overflow-wrap:anywhere}.demo section{padding:16px;border:1px solid #82999666;border-radius:16px;margin:16px auto;min-height:0;display:block}.demo select,.demo button{max-width:100%;min-height:44px}.demo h2{font-size:18px}.demo h1{font-size:23px}.demo .mg-app{display:block;height:auto;min-height:0}.demo .mg-analytics-stats{grid-template-columns:1fr}.demo bdi{font-size:13px}.demo p{margin-block:10px}</style></head><body><div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const sourceHash=createHash('sha256').update(html).digest('hex');
const metadata={feature:'KY-013',version,managementVersion,sourceCommit,buildId,sourceHash,
  databaseRevision:'0050_weekly_growth',apiSourceContract:'0.23.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sourceHash}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId,sourceHash);
