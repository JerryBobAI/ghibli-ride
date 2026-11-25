/**
 * dist 组装产物冒烟：随机端口伺服 dist/，打开主世界，断言 __ready 出画。
 *
 *   node tools/smoke-dist.mjs            # 先要求 dist/ 已组装（build-dist.mjs）
 *   node tools/smoke-dist.mjs --build    # 顺手先跑 build-dist.mjs
 *
 * 断言：
 *   A) window.__ready === true（首帧真的出画，src/lib/boot.js QA 契约）
 *   B) 无 pageerror（js 异常）
 *   C) 无资源 404（favicon 除外）
 * 退出码 0/1。依赖：playwright（annas-garden node_modules，同 sprite-ride verify.py 生态）。
 */
import { chromium } from 'file:///Users/baoxiehao/Jerry/annas-garden/node_modules/playwright/index.mjs';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
};

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('[smoke-dist] dist/index.html 不存在：先 node tools/build-dist.mjs（或加 --build）');
  process.exit(1);
}

const srv = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = join(DIST, p);
  if (!f.startsWith(DIST) || !existsSync(f) || !statSync(f).isFile()) {
    res.writeHead(404).end('nf');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal'] });
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
const page = await ctx.newPage();
const errors = [];
const notfound = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => {
  if (r.status() === 404 && !r.url().includes('favicon')) notfound.push(r.url());
});

await page.goto(`${base}/index.html?seed=2222&nosplash`, { waitUntil: 'domcontentloaded' });
let ready = false;
try {
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 45000 });
  ready = true;
} catch { /* __ready 超时 */ }

await browser.close();
srv.close();

let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails++;
};
check('__ready 出画', ready);
check('无 pageerror', errors.length === 0, errors.slice(0, 3).join(' | '));
check('无 404', notfound.length === 0, notfound.slice(0, 3).join(' | '));
console.log(fails === 0 ? 'SMOKE-DIST-PASS' : 'SMOKE-DIST-FAIL');
process.exit(fails === 0 ? 0 : 1);
