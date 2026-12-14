import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root = resolve('public/companion/v1.0-rc1');
const index = resolve('.local-test/companion/index.html');
const mime = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png' };
export const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1:5738').pathname);
    let file = index;
    if (/^\/meal-library\/(index|details-[a-f0-9]+)\.json$/.test(pathname)) {
      file = resolve('public', pathname.slice(1));
    } else if (pathname.startsWith('/companion/v1.0-rc1/')) {
      file = resolve(root, pathname.slice('/companion/v1.0-rc1/'.length));
      if (!file.startsWith(root + sep)) throw new Error('Path denied');
    } else if (pathname !== '/') { response.writeHead(404).end(); return; }
    const bytes = await readFile(file);
    response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(bytes);
  } catch { response.writeHead(404).end(); }
});
if (process.env.KY038_TEST_MODE !== 'embedded') {
  server.listen(5738, '127.0.0.1', () => console.log('Isolated companion preview: http://127.0.0.1:5738/'));
}
