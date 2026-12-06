import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import ts from 'typescript';
import { collectCatalog } from './copy-workbench/catalog.mjs';
import { createPortablePackage } from './copy-workbench/portable-package.mjs';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

// Self-contained owner UI test from current React. Fictional data only; this
// file does not ship a Python backend or make provider/production requests.
const root=resolve('.'),output=resolve('.local-test/assistant-evolution/preview');
async function files(directory) {
  const entries=await readdir(directory,{withFileTypes:true});
  return (await Promise.all(entries.filter(entry=>!entry.isSymbolicLink()&&entry.name!=='__pycache__')
    .map(entry=>entry.isDirectory()?files(join(directory,entry.name)):join(directory,entry.name)))).flat();
}
const sourceFiles=[...await files(join(root,'src')),...await files(join(root,'backend/app')),
  ...await files(join(root,'backend/alembic/versions')),
  ...['index.html','package.json','release-history.json','scripts/build-assistant-test.mjs',
    'scripts/copy-workbench/fixtures.mjs','scripts/copy-workbench/portable-runtime.mjs',
    'tools/copy-workbench/portable-preview.js','tools/copy-workbench/preview-bridge.js'].map(file=>join(root,file))].sort();
const hash=createHash('sha256');
for(const file of sourceFiles){hash.update(relative(root,file).replaceAll('\\','/')).update('\0').update(await readFile(file)).update('\0');}
const sourceHash=hash.digest('hex'),buildId='KY026-dev-'+sourceHash.slice(0,12);
const catalog=await collectCatalog(root),portable=await createPortablePackage(root,catalog,{interactive:true});
const preview=await buildPortablePreview(root,portable,{catalog});
const bankLogos={};
for(const name of await readdir(join(root,'public/bank-logos'))) {
  if(/^[a-z0-9-]+\.png$/.test(name))bankLogos[name.slice(0,-4)]='data:image/png;base64,'+(await readFile(join(root,'public/bank-logos',name))).toString('base64');
}
const app=ts.createSourceFile('portable-app.js',preview.appJS,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),edits=[];
function visit(node) {
  if(ts.isTemplateExpression(node)&&node.head.text==='/bank-logos/'&&node.templateSpans.length===1&&node.templateSpans[0].literal.text==='.png')
    edits.push({start:node.getStart(app),end:node.end,value:`__previewBankLogos[${node.templateSpans[0].expression.getText(app)}]`});
  ts.forEachChild(node,visit);
}
visit(app);assertOneAsset();
function assertOneAsset(){if(edits.length!==1)throw new Error('Expected the existing bank-logo template');}
let appJS=preview.appJS;
for(const edit of edits.sort((a,b)=>b.start-a.start))appJS=appJS.slice(0,edit.start)+edit.value+appJS.slice(edit.end);
appJS='(()=>{const __previewBankLogos='+JSON.stringify(bankLogos)+';'+appJS+'})();';
const script=text=>'<script>'+text.replace(/<\/script/gi,'<\\/script')+'</script>';
const bridge='(()=>{const start=()=>{'+preview.bridgeJS+'};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();})();';
const baseSettings={portable:true,packageId:portable.packageId,session:portable.packageId,route:'hub',buildId};
await mkdir(output,{recursive:true});
const metadata={buildId,sourceHash,baseline:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  createdAt:new Date().toISOString(),files:{},features:['KY-026','KY-027','KY-003'],network:'disabled',
  data:'Fictional in-memory fixtures; reset on reload. No server, provider, source write or production connection.',
  limits:'UI demonstration only. Real inference, API permissions and database migration are verified separately; real-phone access and acceptance are not claimed.'};
for(const [name,scenario] of [['household','assistant-bread-zero'],['new-family','empty-owner']]) {
  const settings={...baseSettings,scenario:preview.scenarios.find(item=>item.id===scenario)};
  if(!settings.scenario)throw new Error('Missing isolated test scenario');
  const file=buildId+'-'+name+'.html';
  const html=preview.html.replace(/<title>[\s\S]*?<\/title>/i,'<title>خانه‌یار — تست دستیار '+buildId+'</title>')
    .replace('</head>',()=>`<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${sourceHash}"><style>`+preview.appCSS.replace(/<\/style/gi,'<\\/style')+'</style></head>')
    .replace('</body>',()=>script('window.__COPY_PREVIEW__='+JSON.stringify(settings).replaceAll('<','\\u003c')+';')
      +[preview.fixturesJS,preview.adapterJS,bridge,appJS].map(script).join('')+'</body>');
  const path=join(output,file);await writeFile(path,html);
  metadata.files[name]={path,sha256:createHash('sha256').update(html).digest('hex'),bytes:Buffer.byteLength(html),scenario};
}
await writeFile(join(output,'build.json'),JSON.stringify(metadata,null,2));
console.log(JSON.stringify(metadata,null,2));
