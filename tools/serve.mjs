// 预览静态服务器：所有响应带 no-cache。
//
// 为什么不用 python http.server：它只发 Last-Modified，Chrome 的启发式
// 缓存（10% × 资源年龄）会把 index.html/main.js 钉在旧版上——版本号
// bump 都做在 import 链上，入口 main.js 的 URL 不变，整条链就一起失效，
// 「改了没生效」的缓存坑就是这么来的。预览场景永远拿最新文件才是对的。
//
// 用法: node tools/serve.mjs [端口]  （默认 8900，服务当前目录）
// 默认绑定 127.0.0.1，只对本机可见；需要手机/平板同网预览时
// HOST=0.0.0.0 node tools/serve.mjs 8900 显式放开。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const PORT = parseInt(process.argv[2] || '8900', 10);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = process.cwd();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    // 目录穿越防护：归一化后必须仍在 ROOT 内
    const full = resolve(join(ROOT, normalize(path).replace(/^(\.\.[/\\])+/, '')));
    if (!full.startsWith(ROOT)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const body = await readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      // no-store：不进任何缓存，包括后退/前进。预览要的是永远新鲜。
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Content-Length': body.length,
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }
}).listen(PORT, HOST, () => {
  console.log(`[serve] http://${HOST}:${PORT}/  (no-cache)`);
});
