import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { validateReleaseHistory, projectReleaseHistory } from '../src/domain/release-history/release-history.ts';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = process.cwd();
const output = resolve(root, '.local-test/domains-release/preview');
const sourceCommit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if (execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()) throw Error('Commit source before building');
const source = validateReleaseHistory(JSON.parse(await readFile('release-history.json', 'utf8')));
const { domain_catalog } = source;
const version=JSON.parse(await readFile('package.json','utf8')).version;
const managementVersion=JSON.parse(await readFile('management-version.json','utf8')).version;
const buildId=`KY009-v${version}-${sourceCommit.slice(0,12)}`;
const sha=data=>createHash('sha256').update(data).digest('hex');
const rows = [
  ['pwa','0.99.0','2026-12-25',['wallet','transactions','security'],'گزارش هزینه‌ها در کیف پول، دسترسی هر عضو را هم در نظر می‌گیرد.'],
  ['pwa','0.98.0','2026-12-20',['inventory','calendar'],'برای اقلام رو به اتمام، یادآوری خرید بسازید.'],
  ['pwa','0.97.0','2026-12-10',['wallet','members','children'],'سهم هر فرزند را در کیف پول خانواده ببینید.'],
  ['pwa','0.96.0','2026-12-01',['vehicles','documents','calendar'],'برای تمدید بیمهٔ خودرو یادآوری تنظیم کنید.'],
  ['pwa','0.95.0','2026-11-24',[],'این نسخهٔ قدیمی هنوز حوزه‌ای ندارد.'],
  ['api','0.99.0','2026-12-24',['infrastructure','security'],'دسترسی به گزارش‌های اعضا بررسی می‌شود.'],
  ['api','0.97.0','2026-12-04',['pets','documents'],'پروندهٔ حیوانات خانگی به اسناد پیوند می‌خورد.'],
  ['management','0.99.0','2026-12-23',['settings','security'],'سطح دسترسی مدیران از بخش تنظیمات قابل مشاهده است.'],
  ['management','0.98.0','2026-12-18',['infrastructure'],'وضعیت سرویس‌ها در یک صفحه نمایش داده می‌شود.'],
];
const history=validateReleaseHistory({schema_version:1,domain_catalog,releases:rows.map(([component,sample,released_on,domains,summary],i)=>{
  if (i===0 || i===7) {
    const id=component+'-'+(i===0?version:managementVersion);
    const release=source.releases.find(item=>item.id===id);
    if (!release) throw Error('Missing '+id);
    return {...release,technical_notes:[]};
  }
  const sampleVersion='0.0.'+sample.split('.')[1];
  return {
  component,version:sampleVersion,id:`${component}-${sampleVersion}`,released_on,...(domains.length?{domains}:{}),notes_status:'complete',
  user_notes:{summary,features:[],improvements:[],fixes:[]},technical_notes:[]
};})});
const app = await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import '@/global.css';
  import '@/features/management/management.css';
  import {ReleaseHistoryPanel} from '@/features/management/ReleaseHistoryPanel';
  import {ReleaseHistoryDialog} from '@/features/release-history/ReleaseHistory';
  function Demo(){
    const [view,setView]=useState('');
    return <main className="mg-app"><div className="demo">
      <header><bdi dir="ltr">${buildId} · Panel ${managementVersion}</bdi><h1>آزمایش حوزه‌های نسخه‌ها</h1>
        <p>یادداشت‌های نسخه‌های جدید همراه چند نمونهٔ آزمایشی نمایش داده می‌شوند. با بارگذاری دوباره، انتخاب‌ها پاک می‌شوند.</p>
        <nav><button className="mg-primary" onClick={()=>setView('all')}>تاریخچه در برنامه</button>
        <button onClick={()=>setView('current')}>اعلان نسخهٔ جدید</button></nav>
      </header>
      <ReleaseHistoryPanel refresh={0} canDraft />
      {view && <ReleaseHistoryDialog open close={()=>setView('')} currentReleaseOnly={view==='current'} />}
    </div></main>
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
  alias:{'@':resolve(root,'src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'import.meta.env.MODE':'"preview"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'local-samples',setup(builder){
    builder.onResolve({filter:/^virtual:release-history$/},args=>({path:args.importer.endsWith('ReleaseHistory.tsx')?'pwa':'management',namespace:'samples'}));
    builder.onLoad({filter:/.*/,namespace:'samples'},args=>({loader:'json',contents:JSON.stringify({releases:projectReleaseHistory(history,args.path,version),domain_catalog,sources:{}})}));
    builder.onResolve({filter:/^\.\/api$/},args=>args.importer.endsWith('ReleaseHistoryPanel.tsx')?{path:'sample',namespace:'overview'}:undefined);
    builder.onLoad({filter:/.*/,namespace:'overview'},()=>({contents:`export const managementApi={get:async()=>({software_version:"${version}",management_version:"${managementVersion}"})}`}));
  }}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>خانه‌یار · آزمایش حوزه‌های نسخه‌ها</title><style>${file('.css')}
.demo{max-inline-size:760px;margin:auto;padding:clamp(12px,3vw,28px);padding-bottom:env(safe-area-inset-bottom)}.demo>header{padding-block:16px 24px}.demo>header bdi{color:var(--accent);font-size:13px;font-weight:700}.demo>header h1{font-size:clamp(21px,4vw,28px);margin-block:8px}.demo>header p{color:var(--text-2);font-size:14px;line-height:1.9}.demo nav{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.demo nav button{min-height:44px;flex:1;padding:8px;font-size:14px}.demo .mg-section{padding:clamp(12px,3vw,24px)}.demo .mg-section>p,.demo .mg-section>select{margin-block:8px}.demo .mg-section h2{font-size:19px}.demo .release-domain-editor summary{color:var(--accent)}.demo .mg-section select{font-size:16px}.demo .release-domain-editor{border-block:1px solid var(--border);padding-block:4px;margin-block:16px}.demo .release-domain-editor[open]{padding-bottom:16px}
</style></head><body><div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const metadata={feature:'KY-009',version,managementVersion,sourceCommit,buildId,sourceHash:sha(html),
  databaseRevision:'0048_transaction_allocations',apiSourceContract:'0.21.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sha(html)}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId,metadata.sourceHash);
