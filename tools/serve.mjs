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
import { appendFile, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const PORT = parseInt(process.argv[2] || '8900', 10);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = process.cwd();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

// 文本资源一律 gzip：这个项目首屏要下 ~2.9MB 的 JS，压完 0.72MB。
// 手机上这直接决定首屏是 30s 还是 8s（1.6Mbps 实测 5.6MB→30.5s）。
// 音频/图片本来已压缩，跳过省 CPU。
const GZIP_EXT = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.gltf',
]);
// 每请求现压 main.js（620KB）要几十毫秒，按 mtime 缓存压缩结果。
// 键里带 size：只认 mtime 的话，`cp -p` / `rsync -p` / git checkout 把文件
// 换掉但保留了旧时间戳时，会一直发上一次的压缩包——改了的 JS 不生效，
// 而且两边都是 200，看不出来。
const gzCache = new Map();   // full -> { mtimeMs, size, gz }

// 真机排障口：页面用 sendBeacon 把状态 POST 到 /__probe，这里按行追加进日志
// （默认 /tmp/ghibli-probe.log，可用 PROBE_LOG 覆盖）。手机上没有 devtools，
// 「白屏是上下文被回收还是渲染进程被杀」只能靠这条时间线分辨：进程一死，
// beacon 就断在半句话上；页面还活着，日志里能看到它当时读到的像素特征。
// 只存在于预览服务器——发布产物是静态站，那条请求会 404。
const PROBE_LOG = process.env.PROBE_LOG || '/tmp/ghibli-probe.log';

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/__probe') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString('utf8').slice(0, 900) || url.search.slice(1, 900);
      const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      appendFile(PROBE_LOG, `${new Date().toISOString()} ${ip} ${body}\n`).catch(() => {});
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    // 目录穿越防护：归一化后必须仍在 ROOT 内
    const full = resolve(join(ROOT, normalize(path).replace(/^(\.\.[/\\])+/, '')));
    if (!full.startsWith(ROOT)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const ext = extname(full).toLowerCase();
    const st = await stat(full);
    // no-store 保持原样：预览要的是「改了立刻生效」，压缩不影响这条。
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Vary': 'Accept-Encoding',
    };
    let payload = await readFile(full);
    const wantsGzip = GZIP_EXT.has(ext) && /gzip/i.test(req.headers['accept-encoding'] || '');
    if (wantsGzip) {
      const hit = gzCache.get(full);
      let gz;
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) gz = hit.gz;
      else {
        gz = gzipSync(payload, { level: 6 });
        gzCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, gz });
      }
      payload = gz;
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = payload.length;
    res.writeHead(200, headers);
    res.end(payload);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }
}).listen(PORT, HOST, () => {
  console.log(`[serve] http://${HOST}:${PORT}/  (no-cache)`);
});
