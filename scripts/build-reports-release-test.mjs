import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = process.cwd(), output = resolve('.local-test/reports-release/preview');
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
if (execFileSync('git', ['status','--porcelain'], {encoding:'utf8'}).trim()) throw Error('Commit preview source');
const version = JSON.parse(await readFile('package.json','utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json','utf8')).version;
const buildId = `KY139-v${version}-${sourceCommit.slice(0,12)}`;
const app = await build({stdin:{loader:'tsx', resolveDir:root, contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import '@/global.css';
  import '@/features/management/management.css';
  import {TransactionExport} from '@/features/transaction-list/TransactionExport';
  import {AggregateExport} from '@/features/management/ReportsExport';
  import {compareGrowth} from '@/features/management/growthComparison';
  import {productSheets} from '@/features/management/report-spreadsheets';
  function Demo() {
    const [days,change]=useState(7);
    const daily=Array.from({length:days},(_,i)=>({day:new Date(Date.UTC(2026,11,27-days+i)).toISOString().slice(0,10),
      families_created:i%5,registrations_completed:i%8,opens:null,requests:null,errors:null}));
    const report={days,daily,source:'synthetic',snapshot:{families:300,registered_accounts:413},modules:null};
    const growth=compareGrowth(report);
    return <main className="demo"><h1>خانه‌یار · گزارش‌ها</h1><p>نسخهٔ آزمایشی با داده‌های ساختگی</p><bdi>${buildId}</bdi>
      <section><h2>برنامهٔ خانواده</h2><TransactionExport /></section>
      <section className="mg-app"><h2>گزارش مدیریت</h2><label>بازهٔ آمار <select value={days} onChange={e=>change(Number(e.target.value))}>
        <option value="7">۷ روز</option><option value="30">۳۰ روز</option><option value="90">۹۰ روز</option></select></label>
        <p>تغییر تعداد خانه‌های جدید نسبت به دورهٔ قبل: {growth.families_change.toLocaleString('fa-IR')}</p>
        <AggregateExport key={days} label="دریافت گزارش تجمیعی" name={'khaneyar-demo-'+days} data={{...report,growth_comparison:growth}} sheets={()=>productSheets(report,days)} />
      </section></main>;
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
  alias:{'@':resolve('src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'import.meta.env.MODE':'"preview"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'isolated-sample',setup(builder){
    builder.onResolve({filter:/AppProvider$|useFeatureAccess$/},()=>({path:'sample',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',resolveDir:root,contents:`
      import {createContext} from 'react';
      export const FeatureContext=createContext({});
      export function useApp(){return {cur:'تومان',currencyBusy:true,customCategories:[],homeSources:{transactions:'ready'},shoppingSync:{offline:false},
        txs:Array.from({length:36},(_,i)=>({id:String(i),familyId:'f',memberId:'a',accountId:'x',amount:String((i+1)*5000),note:'ردیف نمونه '+(i+1),
        category:'food',type:'expense',repeat:'none',date:new Date(Date.UTC(2026,11,26-i)).toISOString().slice(0,10),createdAt:'2026-12-26'})),
        members:[{id:'a',name:'سارا'}],accounts:[{id:'x',title:'حساب نمونه'}]}}
    `}));
  }}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>آزمایش گزارش‌های خانه‌یار</title><style>${file('.css')}
html,body,#root{height:auto!important;overflow:auto!important;display:block!important}.demo{max-width:690px;margin:auto;padding:16px;line-height:1.9;overflow-wrap:anywhere}.demo section{padding:16px;border:1px solid #82999666;border-radius:16px;margin:16px auto;min-height:0;display:block}.demo select,.demo button{max-width:100%;min-height:44px}.demo h2{font-size:18px}.demo h1{font-size:23px}.demo .mg-filter{flex-wrap:wrap}</style></head><body><div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const sourceHash=createHash('sha256').update(html).digest('hex');
const metadata={feature:'KY-139',version,managementVersion,sourceCommit,buildId,sourceHash,
  databaseRevision:'0049_transaction_entry_source',apiSourceContract:'0.22.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sourceHash}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId,sourceHash);
