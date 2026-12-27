import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const output = resolve('.local-test/start-release/preview');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sourceCommit = git('rev-parse', 'HEAD');
if (git('status', '--porcelain')) throw Error('Commit preview source');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json', 'utf8')).version;
const buildId = `KY015-v${version}-${sourceCommit.slice(0,12)}`;
const sprite = (await readFile('index.html','utf8')).match(/<svg\b[\s\S]*?<\/svg>/)[0];
const hub = await readFile('src/pages/HubPage/HubPage.tsx','utf8');
// Use the candidate's home, mark and destinations with an in-memory family.
const home = hub.slice(hub.indexOf('function HomePlaceholder('), hub.indexOf('function SectionsView('));
const routes = hub.match(/const joinGuideRoutes = .*;/)[0];
if (!home.includes('join-guide-title')) throw Error('Home source changed');
const app = await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
  import {createRoot} from 'react-dom/client';
  import {useState,useRef} from 'react';
  import {Icon} from '@/shared/ui/Icon';
  import {CourtyardMark} from '@/shared/ui/CourtyardLoader';
  import {ShoppingPage} from '@/pages/ShoppingPage';
  import {TasksPage} from '@/pages/TasksPage';
  import {ToastProvider} from '@/app/providers/ToastProvider';
  import {Fixture} from '@/app/providers/AppProvider';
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
    const [round,setRound]=useState(0);
    const [dark,setDark]=useState(false);
    const show=value=>{setMode(value);setSeen(false);setPage('hub');setRound(n=>n+1)};
    const guide=seen||mode==='existing'?undefined:{canShop:mode!=='tasks',canViewTasks:mode!=='shopping',dismiss:()=>setSeen(true),open:route=>{setSeen(true);setPage(route)}};
    return <main className="sample"><header><CourtyardMark size={60}/><bdi>${buildId}</bdi>
      <button onClick={()=>{document.documentElement.dataset.theme=dark?'light':'dark';setDark(!dark)}}>{dark?'تم روز':'تم شب'}</button>
      <p>آزمایش آفلاین با دادهٔ ساختگی. تغییرها با «شروع دوباره» پاک می‌شوند.</p>
      <label>دسترسی عضو <select value={mode} onChange={e=>show(e.target.value)}>
        <option value="both">هر دو بخش</option><option value="tasks">فقط کارهای خانه</option>
        <option value="shopping">فقط خرید</option><option value="assigned">با کار واگذارشده</option><option value="existing">ورود بعدی</option>
      </select></label> <button onClick={()=>show(mode)}>شروع دوباره</button>
    </header>
    <Fixture key={round} assigned={mode==='assigned'}><ToastProvider>
      {page==='hub'?<HomePlaceholder guide={guide}/>:<><button onClick={()=>setPage('hub')}>بازگشت به خانه</button>
      {page==='tasks'?<TasksPage fromGuide/>:<ShoppingPage fromGuide/>}</>}
    </ToastProvider></Fixture>
    </main>
  }
  createRoot(document.getElementById('root')).render(<Demo/>);
`},outfile:'demo.js',write:false,platform:'browser',bundle:true,format:'iife',jsx:'automatic',target:'es2022',minify:true,
alias:{'@':resolve('src')},loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env':'{"MODE":"preview"}','process.env.NODE_ENV':'"production"'},
plugins:[{name:'sample-family',setup(b){
  b.onResolve({filter:/^@\/app\/providers\/AppProvider$/},()=>({path:'family',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',resolveDir:process.cwd(),contents:`
    import {createContext,useContext,useState} from 'react';
    const context=createContext(null);
    export const useApp=()=>useContext(context);
    const refreshTasks=async()=>({pendingCount:0});
    const member={id:'me',name:'سارا',role:'member',status:'active',membershipState:'active'};
    const owner={...member,id:'owner',role:'owner',name:'سامان'};
    const execute=fn=>({execute:async(...args)=>fn(...args)});
    export function Fixture({children,assigned}){
      const [tasks,setTasks]=useState([{id:'t1',title:'آب دادن به گلدان‌ها',createdBy:'owner',assigneeId:assigned?'me':'owner',completed:false,dueDate:null,revision:1}]);
      const [shoppingLists,setLists]=useState([]);
      const change=(id,fn)=>setLists(lists=>lists.map(l=>l.id===id?fn(l):l));
      const useCases={
        addShoppingList:execute(title=>{const list={id:String(Date.now()),title,items:[]};setLists(rows=>[...rows,list]);return list}),
        renameShoppingList:execute((id,title)=>change(id,l=>({...l,title}))),
        deleteShoppingList:execute(id=>setLists(ls=>ls.filter(l=>l.id!==id))),
        addShoppingItem:execute((id,input)=>change(id,l=>({...l,items:[...l.items,{id:String(Date.now()),qty:1,unit:'عدد',checked:false,price:null,...input}]}))),
        updateShoppingItem:execute((id,input)=>setLists(ls=>ls.map(l=>({...l,items:l.items.map(i=>i.id===id?{...i,...input}:i)})))),
        checkShoppingItem:execute((id,checked)=>useCases.updateShoppingItem.execute(id,{checked})),
        deleteShoppingItem:execute(id=>setLists(ls=>ls.map(l=>({...l,items:l.items.filter(i=>i.id!==id)})))),
        completeTrip:execute(()=>{throw Error('بستن خرید در آزمایش آفلاین در دسترس نیست.')}),
        addTask:execute(task=>setTasks(rows=>[...rows,{...task,id:String(Date.now()),createdBy:'me',completed:false,revision:1}])),
        updateTask:execute((id,task)=>setTasks(rows=>rows.map(t=>t.id===id?{...t,...task}:t))),
        deleteTask:execute(id=>setTasks(rows=>rows.filter(t=>t.id!==id))),
        setTaskCompleted:execute((id,completed)=>useCases.updateTask.execute(id,{completed}))
      };
      return <context.Provider value={{member,members:[member,owner],useCases,tasks,refreshTasks,shoppingLists,shoppingSync:{offline:false},homeSources:{shopping:'ready'},homeDataStatus:{loading:false},inventory:[],accounts:[],cur:'تومان',refreshData:async()=>{}}}>{children}</context.Provider>
    }
  `}));
}}]});
const file=ext=>app.outputFiles.find(f=>f.path.endsWith(ext)).text;
const html=`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>آزمایش اولین ورود</title><style>${file('.css')}
.sample>header{text-align:center}.sample>header svg{margin:auto}.sample>header bdi{display:block}.sample .page.active{position:relative;inset:auto;height:auto;min-height:540px}.sample .page.active .content{overflow:visible}
html,body,#root{height:auto!important;overflow:auto!important;display:block!important}.sample{max-width:560px;margin:auto;padding:12px;line-height:1.9;overflow-wrap:anywhere}.sample>header{margin-bottom:12px}.sample>header select,.sample>header button,.sample>button{margin-block:4px;max-width:100%;min-height:44px;font:inherit;padding:6px;color:var(--text);background:var(--surface-soft);border:1px solid var(--border);border-radius:10px}.sample bdi{font-size:13px}.sample>header p{margin:8px 0}</style></head><body>${sprite}<div id="root"></div><script>${file('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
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
