import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { inferenceAPI } from './inference.mjs';
import { createWorldService } from './world-service.mjs';
const ai = inferenceAPI();
const worlds = createWorldService({
  directory:
    process.env.ORIGIN_DATA_DIR || fileURLToPath(new URL('./.runtime/worlds', import.meta.url)),
  infer: ai.infer,
});
setInterval(() => worlds.tick(), 5000).unref();
worlds.tick();
ai.ready.then((ok) => console.log(ok ? '本机语言模型已就绪' : '当前使用本地行为策略'));
const root = resolve(dirname(fileURLToPath(import.meta.url)), 'dist');
const port = Number(process.env.PORT || 4173);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.vrm': 'model/gltf-binary',
};
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/api/world') return await worlds.handle(req, res);
    if (req.url?.startsWith('/api/')) return await ai.handle(req, res);
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const content = req.method === 'HEAD' ? undefined : await readFile(file);
    res.writeHead(200, {
      'Content-Type': mime[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log('源界已启动  http://127.0.0.1:' + server.address().port);
});
