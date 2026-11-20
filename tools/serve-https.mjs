// 局域网 HTTPS 静态服务：iOS 主屏 Web App 只有在 secure origin 下才把
// localStorage 当持久数据（HTTP 源的存储会被当可丢弃缓存驱逐）。证书见 certs/。
// 用法：node tools/serve-https.mjs [port]
import { createServer } from 'node:https';
import { createReadStream } from 'node:fs';
import { appendFile, readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// 根目录先取真实路径：后面所有包含性校验都拿规范路径比较，
// 否则 certs/ 或 .git 是符号链接时，前缀比较会被绕过。
const ROOT = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const CERTS_DIR = join(ROOT, 'certs');
const PORT = Number(process.argv[2] || 8894);
const CERT = join(CERTS_DIR, 'server.pem');
const KEY = join(CERTS_DIR, 'server-key.pem');
const CA_PEM = join(CERTS_DIR, 'ca.pem');
const PROBE_LOG = process.env.PROBE_LOG || '/tmp/ghibli-probe.log';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
};

// 文本资源 gzip：首屏 JS 约 2.9MB，压完 0.72MB；手机弱网实测这是
// 「首屏 30s 还是 8s」的分水岭。音频/图片已压缩过，跳过。
const GZIP_EXT = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.gltf',
]);
const gzCache = new Map();   // realFile -> { mtimeMs, gz }

const server = createServer({
  cert: await readFile(CERT),
  key: await readFile(KEY),
}, async (req, res) => {
  try {
    const url = new URL(req.url, 'https://local');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    // 真机排障口，和 tools/serve.mjs 的同款：页面 sendBeacon 把状态 POST 过来，
    // 按行追加进日志（PROBE_LOG，默认 /tmp/ghibli-probe.log）。主屏 Web App 走的是
    // 这个 https 服务，所以这条在这里也必须有——否则手机上什么都上报不出来。
    if (pathname === '/__probe') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString('utf8').slice(0, 900) || url.search.slice(1, 900);
      const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      appendFile(PROBE_LOG, `${new Date().toISOString()} ${ip} ${body}\n`).catch(() => {});
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    // 只给 iPhone 装根证书留一个公钥下载口；certs/ 里的 server-key.pem 和
    // ca-key.pem 绝不能通过静态服务出去。点开头的路径（.git / .claude）也一并拒绝。
    if (pathname === '/ca.crt') {
      const pem = await readFile(CA_PEM);
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': pem.length });
      res.end(pem);
      return;
    }
    // macOS 文件系统大小写不敏感：.GIT / .CLAUDE 也要按点开头拦。
    if (pathname.toLowerCase().split('/').some((seg) => seg.startsWith('.'))) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const file = normalize(join(ROOT, pathname));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    // 规范路径再校验一次：符号链接可能把 file 指到根目录外或 certs/ 里。
    let realFile;
    try { realFile = await realpath(file); } catch { res.writeHead(404).end('not found'); return; }
    if (realFile !== ROOT && !realFile.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (realFile === CERTS_DIR || realFile.startsWith(CERTS_DIR + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const st = await stat(realFile);
    if (!st.isFile()) { res.writeHead(404).end('not found'); return; }
    const ext = extname(realFile).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const head = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'Last-Modified': st.mtime.toUTCString(),
    };
    const range = req.headers.range;
    // 文本走 gzip（Range 请求都是音视频，不会命中这里）。
    // 压缩后是一次性发出的 Buffer，不再声明 Accept-Ranges——字节偏移
    // 指的是未压缩文件，声明了反而会误导播放器的 Range 探测。
    if (!range && GZIP_EXT.has(ext) && /gzip/i.test(req.headers['accept-encoding'] || '')) {
      let hit = gzCache.get(realFile);
      if (!hit || hit.mtimeMs !== st.mtimeMs) {
        hit = { mtimeMs: st.mtimeMs, gz: gzipSync(await readFile(realFile), { level: 6 }) };
        gzCache.set(realFile, hit);
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        'Last-Modified': st.mtime.toUTCString(),
        'Content-Encoding': 'gzip',
        'Vary': 'Accept-Encoding',
        'Content-Length': hit.gz.length,
      });
      if (req.method === 'HEAD') { res.end(); return; }
      res.end(hit.gz);
      return;
    }
    if (range && /^bytes=/.test(range)) {
      const [s, e] = range.replace(/^bytes=/, '').split('-');
      const start = s ? Number(s) : 0;
      const end = e ? Math.min(Number(e), st.size - 1) : st.size - 1;
      if (!Number.isFinite(start) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
        return;
      }
      res.writeHead(206, {
        ...head,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(realFile, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(realFile).pipe(res);
  } catch (e) {
    if (e?.code === 'ENOENT') res.writeHead(404).end('not found');
    else { console.error(e); res.writeHead(500).end('server error'); }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTPS on https://0.0.0.0:${PORT}  root=${ROOT}`);
});
