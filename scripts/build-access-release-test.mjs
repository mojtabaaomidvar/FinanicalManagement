import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = process.cwd();
const output = resolve(root, '.local-test/access-release/preview');
const sourceCommit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if (execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()) throw Error('Commit source before building');
const version=JSON.parse(await readFile('package.json','utf8')).version;
const managementVersion=JSON.parse(await readFile('management-version.json','utf8')).version;
const buildId=`KY137-v${version}-${sourceCommit.slice(0,12)}`;
const sha=data=>createHash('sha256').update(data).digest('hex');
const app = await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import '@/global.css';
  import '@/features/management/management.css';
  import {ExpenseBehaviorCard} from '@/widgets/monthly-report-panel/ExpenseBehaviorCard';
  import {NoticeFields} from '@/features/management/NoticeFields';
  import {stateLabels} from '@/shared/ui/FeatureNotice';
  function Demo(){
    const [panel,show]=useState(false);
    const [state,setState]=useState('restricted');
    const [notice,change]=useState({});
    return <main className="mg-app"><div className="demo">
      <header><bdi dir="ltr">${buildId} · Panel ${managementVersion}</bdi><h1>آزمایش گزارش هزینه و دسترسی امکانات</h1>
        <p>اطلاعات ساختگی است. تغییرات این صفحه فقط تا زمان بازخوانی در حافظه می‌مانند.</p>
        <nav><button className={panel?'':'mg-primary'} onClick={()=>show(false)}>گزارش هزینه‌ها</button>
        <button className={panel?'mg-primary':''} onClick={()=>show(true)}>تنظیم دسترسی</button></nav>
      </header>
      {panel?<section className="mg-section"><label>دسترسی به کارها<select id="mode" value={state} onChange={e=>setState(e.target.value)}>
        {Object.entries(stateLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label><NoticeFields label="کارها" state={state} notice={notice} change={change} readOnly={false}/></section>:
      <ExpenseBehaviorCard familyId="f" year={1405} month={8} resolve={key=>({name:key==='food'?'خوراک':'خانه'})}/>}
    </div></main>
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
  alias:{'@':resolve(root,'src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'import.meta.env.MODE':'"preview"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'local-samples',setup(builder){
     builder.onResolve({filter:/AppProvider$/},()=>({path:'sample',namespace:'app'}));
     builder.onLoad({filter:/.*/,namespace:'app'},()=>({loader:'tsx',resolveDir:root,contents:`
       import {useState} from 'react';
       import {jalaliToIso} from '@/shared/lib/jalali';
       const txs=[['a','x','manual','card','250000'],['a','y','bank_sms','online','400000'],['b','x','unknown',null,'75000'],['b','y','bank_sms','card','125000'],['a','x','manual','card','180000']].map(([memberId,accountId,entrySource,paymentMethod,amount],i)=>({id:String(i),familyId:'f',memberId,accountId,entrySource,paymentMethod,amount,category:i%2?'home':'food',type:'expense',repeat:'none',date:jalaliToIso([1405,i===4?7:8,i+1]),handledOccurrences:[],photos:[]}));
       export function useApp(){const [cur,changeDisplayCurrency]=useState('تومان');return {cur,changeDisplayCurrency,currencyBusy:true,txs,homeSources:{transactions:'ready'},shoppingSync:{offline:false},members:[{id:'a',name:'سارا',familyId:'f'},{id:'b',name:'امیر',familyId:'f'}],accounts:[{id:'x',title:'حساب اول',familyId:'f',kind:'bank'},{id:'y',title:'حساب دوم',familyId:'f',kind:'bank'}]}}
     `}));
  }}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>خانه‌یار · آزمایش گزارش و دسترسی</title><style>${file('.css')}
.demo{max-inline-size:760px;margin:auto;padding:clamp(12px,3vw,28px);padding-bottom:env(safe-area-inset-bottom)}.demo>header{padding-block:16px 24px}.demo>header bdi{color:var(--accent);font-size:13px;font-weight:700}.demo>header h1{font-size:clamp(21px,4vw,28px);margin-block:8px}.demo>header p{color:var(--text-2);font-size:14px;line-height:1.9}.demo nav{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.demo nav button{min-height:44px;flex:1;padding:8px;font-size:14px}.demo .mg-section{padding:clamp(12px,3vw,24px)}.demo .mg-section>p,.demo .mg-section>select{margin-block:8px}.demo .mg-section h2{font-size:19px}.demo .release-domain-editor summary{color:var(--accent)}.demo .mg-section select{font-size:16px}.demo .release-domain-editor{border-block:1px solid var(--border);padding-block:4px;margin-block:16px}.demo .release-domain-editor[open]{padding-bottom:16px}
.demo .mg-section fieldset,.demo .mg-section label{min-width:0}.demo select,.demo input{max-width:100%}.demo .mg-section label{display:grid;gap:8px}.demo .mg-check{display:flex!important}.demo>header bdi{overflow-wrap:anywhere}</style></head><body><div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const metadata={feature:'KY-137',version,managementVersion,sourceCommit,buildId,sourceHash:sha(html),
  databaseRevision:'0049_transaction_entry_source',apiSourceContract:'0.22.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sha(html)}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId,metadata.sourceHash);
