// 轻量视觉回归：固定机位组拍图 → 与入库基线逐像素对比。
//
//   npm run shots              拍图 + 对比，超阈值退出码 1
//   npm run shots -- --update  拍图并写回基线（改画面的人显式做这一步）
//   npm run shots -- --only=sea 只跑名字含 sea 的机位
//
// 前提是 `?shot&t=N` 的确定性：同一 seed 下逐字节可复现（实测两轮 sha256
// 相同）。所以阈值只是给 Chrome/驱动升级留的余量，平时应当全绿。
//
// 自己起 tools/serve.mjs（8972），不依赖外部预览服务在跑。
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { decodePng, diffImages } from './png-io.mjs';
import { LIMITS, verdict, fmt } from './visual-diff.mjs';

setTimeout(() => { console.error('[shots] WATCHDOG timeout'); cleanup(3); }, 420000);

const ROOT = resolve(import.meta.dirname, '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_PORT = 9334;
const SERVE_PORT = 8972;
const BASE = `http://127.0.0.1:${SERVE_PORT}`;
// 960×600：结构、色彩、光照的回归都看得清，八张图合计压到几 MB；
// 1280×800 单组就 15MB，视觉回归不该比仓库本身还重。
const W = 960;
const H = 600;
const OUT_DIR = resolve(ROOT, 'tools/visual-out');
const BASE_DIR = resolve(ROOT, 'tools/visual-baseline');

const CASES = [
  { name: 'flight-t00', url: '/?seed=2222&shot&t=0' },
  { name: 'flight-t08', url: '/?seed=2222&shot&t=8' },
  { name: 'flight-t16', url: '/?seed=2222&shot&t=16' },
  { name: 'flight-t24', url: '/?seed=2222&shot&t=24' },
  { name: 'sea-t02', url: '/?sea=1&notrans&seed=2222&shot&t=2' },
  { name: 'sea-t10', url: '/?sea=1&notrans&seed=2222&shot&t=10' },
  { name: 'sea-t18', url: '/?sea=1&notrans&seed=2222&shot&t=18' },
  { name: 'sea-t26', url: '/?sea=1&notrans&seed=2222&shot&t=26' },
];

const argv = process.argv.slice(2);
const UPDATE = argv.includes('--update');
const ONLY = (argv.find((a) => a.startsWith('--only=')) || '').slice(7);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;
let chrome = null;
let exiting = false;

function cleanup(code = 0) {
  if (exiting) return;
  exiting = true;
  try { chrome?.kill('SIGKILL'); } catch {}
  try { server?.kill('SIGKILL'); } catch {}
  process.exit(code);
}
process.on('SIGINT', () => cleanup(130));
process.on('SIGTERM', () => cleanup(143));
process.on('exit', () => { try { chrome?.kill('SIGKILL'); } catch {} try { server?.kill('SIGKILL'); } catch {} });

async function waitHttp(url) {
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* not up */ }
    await sleep(150);
  }
  throw new Error(`服务没起来: ${url}`);
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, reject) => {
      this.pending.set(id, { resolve: res, reject });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }
}

async function shootCase(cdp, c) {
  const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Emulation.setDeviceMetricsOverride', {
      width: W, height: H, deviceScaleFactor: 1, mobile: false,
    });
    await send('Page.navigate', { url: BASE + c.url });
    const deadline = Date.now() + 45000;
    let ready = false;
    while (Date.now() < deadline) {
      const r = await send('Runtime.evaluate', { expression: 'window.__ready === true', returnByValue: true });
      if (r.result?.value === true) { ready = true; break; }
      await sleep(150);
    }
    if (!ready) throw new Error('页面 45s 未就绪');
    await sleep(400);
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await mkdir(OUT_DIR, { recursive: true });
    const out = resolve(OUT_DIR, `${c.name}.png`);
    await writeFile(out, Buffer.from(shot.data, 'base64'));
    return out;
  } finally {
    await cdp.send('Target.closeTarget', { targetId: target.targetId }).catch(() => {});
  }
}

const exists = (p) => access(p).then(() => true, () => false);

async function main() {
  const cases = ONLY ? CASES.filter((c) => c.name.includes(ONLY)) : CASES;
  if (!cases.length) {
    console.error(`[shots] --only=${ONLY} 没匹配到机位`);
    cleanup(2);
  }

  server = spawn(process.execPath, ['tools/serve.mjs', String(SERVE_PORT)], {
    cwd: ROOT, stdio: 'ignore', env: { ...process.env, HOST: '127.0.0.1' },
  });
  await waitHttp(`${BASE}/index.html`);

  // 不要加 --remote-allow-origins=*：那等于让任意网页都能连本机调试端口
  // 拿到 CDP（可执行任意 JS）。Node 的 WebSocket 不发 Origin，本来就不需要。
  chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--remote-debugging-address=127.0.0.1',
    `--window-size=${W},${H}`,
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--use-angle=metal',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--user-data-dir=/tmp/ghibli-visual-chrome',
    'about:blank',
  ], { stdio: 'ignore' });

  let version;
  for (let i = 0; i < 160; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
      if (version?.webSocketDebuggerUrl) break;
    } catch { /* not up */ }
    await sleep(150);
  }
  if (!version?.webSocketDebuggerUrl) throw new Error('Chrome 调试端口没起来');

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const cdp = new CDP(ws);

  await mkdir(BASE_DIR, { recursive: true });
  const rows = [];
  let failed = 0;
  for (const c of cases) {
    let out;
    try {
      out = await shootCase(cdp, c);
    } catch (err) {
      rows.push({ name: c.name, err: err.message });
      failed++;
      continue;
    }
    const baseline = resolve(BASE_DIR, `${c.name}.png`);
    if (UPDATE) {
      await copyFile(out, baseline);
      rows.push({ name: c.name, updated: true });
      continue;
    }
    if (!(await exists(baseline))) {
      rows.push({ name: c.name, err: '缺基线，先跑 npm run shots -- --update' });
      failed++;
      continue;
    }
    try {
      const m = diffImages(decodePng(await readFile(baseline)), decodePng(await readFile(out)));
      const ok = verdict(m);
      if (!ok) failed++;
      rows.push({ name: c.name, m, ok });
    } catch (err) {
      rows.push({ name: c.name, err: err.message });
      failed++;
    }
  }
  ws.close();

  const nameW = Math.max(...rows.map((r) => r.name.length), 10) + 2;
  console.log(`\n阈值  mean ≤ ${LIMITS.mean}   p99 ≤ ${LIMITS.p99}   坏点 ≤ ${(LIMITS.badFrac * 100).toFixed(1)}%\n`);
  for (const r of rows) {
    if (r.err) console.log(`${r.name.padEnd(nameW)}FAILED  ${r.err}`);
    else if (r.updated) console.log(`${r.name.padEnd(nameW)}基线已更新`);
    else console.log(`${r.name.padEnd(nameW)}${fmt(r.m)}  ${r.ok ? 'OK' : 'FAIL'}`);
  }
  console.log(`\n${rows.length - failed}/${rows.length} 通过${UPDATE ? '（基线已写回 tools/visual-baseline/）' : ''}`);
  console.log(`本次产物: ${OUT_DIR}`);
  cleanup(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('[shots] FAILED:', err.message);
  cleanup(1);
});
