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
import { extname, join, normalize, resolve, sep } from 'node:path';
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
// 这些走 206 分块（Range）。与 GZIP_EXT 不相交——压缩过的字节流没法按
// 原文件的字节区间切。
const MEDIA_EXT = new Set(['.m4a', '.ogg', '.mp3', '.mp4', '.wav']);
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
    // iPhone 要装根 CA 才能走 https（主屏 Web App 才全屏），而「下载根证书」
    // 这一步只能发生在 http 上——先有鸡还是先有蛋。这里只开这一个口子，
    // 顺手把整个 certs/ 关掉：ca-key.pem 是根私钥，预览服务器没道理发它。
    if (url.pathname === '/ca.crt') {
      const pem = await readFile(join(ROOT, 'certs', 'ca.pem'));
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Length': pem.length,
        'Cache-Control': 'no-store',
      });
      res.end(pem);
      return;
    }
    // 先解码再归一化，最后才判断「是不是 certs/」——顺序反了就能绕过：
    // `/x/../certs/ca-key.pem` 不匹配 /^\/certs/，归一化之后却正好落在
    // certs/ 里。前缀检查只是快刀，真正兜底的是下面按**解析后的绝对路径**
    // 再查一次（`%2e` / `%2f` 这些编码已经被 decode 抹平了）。
    let path = normalize(decodeURIComponent(url.pathname));
    if (path === '/certs' || path.toLowerCase().startsWith('/certs/')) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (path.endsWith('/') || path.endsWith(sep)) path += 'index.html';
    // 目录穿越防护：归一化后必须仍在 ROOT 内
    const full = resolve(join(ROOT, path.replace(/^(\.\.[/\\])+/, '')));
    // 两边都转小写：macOS 的默认文件系统不区分大小写，`/Certs/ca-key.pem`
    // 在磁盘上是同一个文件，但字符串比较会放过它。
    const certsDir = join(ROOT, 'certs').toLowerCase();
    const fullLC = full.toLowerCase();
    if (!full.startsWith(ROOT + sep) || fullLC === certsDir || fullLC.startsWith(certsDir + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const ext = extname(full).toLowerCase();
    const st = await stat(full);
    const isMedia = MEDIA_EXT.has(ext);
    // 代码/文档：no-cache 而不是 no-store——每次都回服务器，但内容没变时
    // 用 ETag 回 304。这个项目是整页跳转的双世界（下潜/上浮各算一次导航），
    // no-store 意味着每跳一次都要把 2.9MB 的 JS 重下一遍，手机上就是
    // 「回来之后好久才出声」。304 仍然是「改了立刻生效」，只是没改就零字节。
    // 音频反过来：1.9MB 的配乐直接放行长缓存——文件名不带内容指纹，版本号
    // 走页面里的 ?v=（见 index.html 的 <source>），换素材时递增那一个数。
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isMedia
        ? 'public, max-age=604800'
        : 'no-cache, must-revalidate',
      'Vary': 'Accept-Encoding',
      'ETag': etag,
    };
    if (!isMedia && req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers).end();
      return;
    }
    let payload = await readFile(full);
    // 媒体必须支持 Range。iOS Safari 的媒体栈先发一个 Range 探针，服务器
    // 回 200 全量的话它会一直等到整段缓冲完才出声——真机上读到的「点了
    // 屏幕，过一会才响」一大半出在这里（预览服务器原本只会回 200）。
    if (isMedia) {
      headers['Accept-Ranges'] = 'bytes';
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (m) {
        const size = payload.length;
        let start = m[1] ? Number(m[1]) : 0;
        let end = m[2] ? Number(m[2]) : size - 1;
        // bytes=-N：取末尾 N 字节
        if (!m[1] && m[2]) { start = Math.max(0, size - Number(m[2])); end = size - 1; }
        if (start >= 0 && start <= end && end < size) {
          headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
          headers['Content-Length'] = end - start + 1;
          res.writeHead(206, headers);
          res.end(payload.subarray(start, end + 1));
          return;
        }
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return;
      }
    }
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
