import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const output = resolve('.local-test/invite-release/preview');
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
const sourceCommit = git('rev-parse', 'HEAD');
if (git('status','--porcelain')) throw Error('Commit preview source');
const version = JSON.parse(await readFile('package.json','utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json','utf8')).version;
const buildId = `KY015-v${version}-${sourceCommit.slice(0,12)}`;
const mark = 'data:image/svg+xml;base64,' + (await readFile('public/khaneyar-mark.svg')).toString('base64');
const sprite = (await readFile('index.html','utf8')).match(/<svg\b[\s\S]*?<\/svg>/)[0];
const app = await build({stdin:{loader:'tsx', resolveDir:process.cwd(), contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import '@/global.css';
  import {ToastProvider} from '@/app/providers/ToastProvider';
  import {AuthFeature} from '@/features/auth/ui/AuthFeature';
  import {InviteAcceptFeature} from '@/features/auth/ui/InviteAcceptFeature';
  import {InviteFeature} from '@/features/invite/ui/InviteFeature';
  import {reset} from '@/app/providers/AppProvider';
  function Demo() {
    const [mode,setMode]=useState('valid');
    const [round,setRound]=useState(0);
    function show(value){reset();setMode(value);setRound(n=>n+1)}
    return <><header className="sample"><bdi>${buildId}</bdi>
      <p>آزمایش دعوت خانواده با دادهٔ ساختگی. اطلاعات واقعی وارد نکنید. پیامکی ارسال نمی‌شود.</p>
      <label>مسیر آزمایش <select value={mode} onChange={e=>show(e.target.value)}>
        <option value="valid">لینک معتبر</option><option value="retry">خطای موقت</option>
        <option value="expired">لینک منقضی</option><option value="otp">دعوت با پیامک</option>
        <option value="login">ورود و پیوستن با کد</option><option value="owner">دعوت از طرف مدیر</option>
      </select></label> <button onClick={()=>show(mode)}>شروع دوباره</button>
      <p>شماره: <bdi>09000000009</bdi>، رمز: <bdi>Test12345!</bdi>، کد: <bdi>123456</bdi></p>
    </header><ToastProvider key={round}>
      {mode==='login'?<AuthFeature/>:mode==='owner'?<div className="sample"><InviteFeature/></div>:
        <InviteAcceptFeature token={mode} onLogin={()=>show('login')}/>}
    </ToastProvider></>;
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
  alias:{'@':resolve('src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'import.meta.env.MODE':'"preview"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'isolated-sample',setup(builder){
    builder.onResolve({filter:/^@\/(app\/(providers\/AppProvider|pwaUpdate.tsx)|infrastructure\/(api\/restClient|repositories\/container))$/},()=>({path:'sample',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',resolveDir:process.cwd(),contents:`
      import {AppError} from '@/shared/lib/appError';
      let retried=false;
      export function reset(){retried=false}
      export const usePwaUpdateState=()=>({updateReady:false});
      export class RestClient {}
      export const getContainer=async()=>({});
      const familyName='خانوادهٔ نمونه';
      const pending={execute:async(input,code)=>{
        if(input.inviteToken==='otp' && code!=='123456')throw new Error('کد نمونه ۱۲۳۴۵۶ است.');
        return {familyName,supportCode:'DEMO-015'};
      }};
      const useCases={
        getPublicConfig:{execute:async()=>({otpEnabled:document.querySelector('.sample select').value==='otp'})},
        getInvite:{execute:async token=>{
          if(token==='expired') throw new AppError('INVALID_INVITE','');
          if(token==='retry'&&!retried){retried=true;throw new AppError('NETWORK','')}
          return {familyName};
        }},
        createInvite:{execute:async()=>'sample'}, requestOtp:{execute:async()=>({devCode:'123456'})},
        acceptInvite:pending,joinByCode:pending,checkPreRegistered:{execute:async()=>({preRegistered:false})},
        checkPassword:{execute:async()=>{throw Error('برای آزمایش، با کد خانواده بپیوندید.')}},
        register:{execute:async()=>{throw Error('ساخت حساب در این نمونه غیرفعال است.')}}
      };
      export const useApp=()=>({useCases,family:{name:familyName}});
    `}));
    builder.onLoad({filter:/useInviteModel\.ts$/},async args=>({loader:'ts',contents:(await readFile(args.path,'utf8'))
      .replace(/location\.origin\s*\+\s*location\.pathname/, '"https://example.invalid/"')
      .replace(/if \(navigator\.share\)[\s\S]*?\n  }/,'notify("اشتراک‌گذاری در نمونه غیرفعال است.");\n  }')}));
  }}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const js=file('.js').replaceAll('/khaneyar-mark.svg',mark).replace(/<\/script/gi,'<\\/script');
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>آزمایش دعوت خانواده</title><style>${file('.css')}
html,body,#root{height:auto!important;overflow:auto!important;display:block!important}.sample{max-width:560px;margin:auto;padding:16px;line-height:1.9;overflow-wrap:anywhere}.sample select,.sample button{max-width:100%;min-height:44px;font:inherit;padding:6px;color:var(--text-1);background:var(--surface-soft);border:1px solid var(--border);border-radius:10px}.sample bdi{font-size:13px}.page.auth-screen,.page.auth-page.active{min-height:0}.sample p{margin:8px 0}</style></head><body>${sprite}<div id="root"></div><script>${js}</script></body></html>`;
if(html.includes('api.khaanehyar.ir')||js.includes('navigator.share('))throw Error('Unexpected external dependency');
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'index.html'),html);
const sourceHash=createHash('sha256').update(html).digest('hex');
const metadata={feature:'KY-015',version,managementVersion,sourceCommit,buildId,sourceHash,
  databaseRevision:'0050_weekly_growth',apiSourceContract:'0.23.0',network:'disabled',productionInstallation:false,
  webPreviewUrl:`https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
  files:{'index.html':{bytes:Buffer.byteLength(html),sha256:sourceHash}}};
await writeFile(resolve(output,'test-build.json'),JSON.stringify(metadata,null,2));
console.log(buildId,sourceHash);
