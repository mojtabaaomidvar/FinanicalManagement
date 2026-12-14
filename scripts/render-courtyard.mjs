// Render the stationary frame from the same SVG used during startup.
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const result = await build({ stdin: { contents: `
  import {createRoot} from 'react-dom/client';
  import {CourtyardMark} from './src/shared/ui/CourtyardLoader';
  createRoot(document.body.appendChild(document.createElement('div'))).render(<CourtyardMark />);
`, loader:'tsx', resolveDir:process.cwd() }, bundle:true, write:false, jsx:'automatic', loader:{'.css':'empty'} });
const browser = await chromium.launch({channel:'msedge'});
try {
  const page = await browser.newPage({viewport:{width:1024,height:1024}});
  await page.setContent('<style>body{margin:0}</style>');
  await page.addScriptTag({content:result.outputFiles[0].text});
  const svg = await page.locator('svg').evaluate(el=>{
    el.setAttribute('xmlns','http://www.w3.org/2000/svg');
    return el.outerHTML.replace(/ (class|data-motion|aria-hidden|focusable)="[^"]*"/g,'');
  });
  for(const name of ['khaneyar-mark','khaneyar-mark-dark','khaneyar-mark-solid'])
    await writeFile(`public/${name}.svg`,svg+'\n');
  const horizontal = 'public/khaneyar-horizontal.svg';
  await writeFile(horizontal,(await readFile(horizontal,'utf8')).replace(/<g transform="translate\(204 0\)">[\s\S]*?<\/g>\s*(?=<text)/,svg.replace('<svg ','<svg x="204" width="96" height="96" ')+'\n  '));
  await page.screenshot({path:'.local-test/courtyard.png',omitBackground:true});
} finally {await browser.close();}
