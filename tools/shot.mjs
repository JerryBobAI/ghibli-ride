// 零依赖 CDP 截图：Node 26 自带 WebSocket / fetch，不需要 puppeteer。
// 用法: node tools/shot.mjs <相对路径> <输出文件> [--t=4] [--w=1600] [--h=1000]
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_PORT = 9333;
// 默认走 8900：8893 被另一 worktree 遗留的 python http.server（bind
// 127.0.0.1:8893）占着，截图打过去看的是旧分支的世界——「改了没生效」
// 的第二个坑。预览服务器统一 node tools/serve.mjs 8900。
const BASE = process.env.SHOT_BASE || 'http://localhost:8900';

const [, , relPath, outPath, ...rest] = process.argv;
if (!relPath || !outPath) {
  console.error('usage: node tools/shot.mjs <path> <out.png> [--t=4] [--w=1600] [--h=1000]');
  process.exit(1);
}
const opts = Object.fromEntries(
  rest.filter((r) => r.startsWith('--')).map((r) => {
    // 值里可能含 '='（比如 --eval 的 JS 表达式），只按第一个等号切。
    const body = r.slice(2);
    const i = body.indexOf('=');
    return i < 0 ? [body, true] : [body.slice(0, i), body.slice(i + 1)];
  }),
);
const W = parseInt(opts.w || '1600', 10);
const H = parseInt(opts.h || '1000', 10);
const T = opts.t ?? '4';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getJSON(url) {
  const res = await fetch(url);
  return res.json();
}

async function waitForChrome() {
  for (let i = 0; i < 120; i++) {
    try {
      const v = await getJSON(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (v && v.webSocketDebuggerUrl) return v;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来');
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

const userDir = '/tmp/photo10-chrome-profile';
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    // 不给 --remote-allow-origins=*：Node 的 WebSocket 不发 Origin，用不上；
    // 开了反而让任意网页都能驱动本机调试端口。
    '--remote-debugging-address=127.0.0.1',
    `--window-size=${W},${H}`,
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--use-angle=metal',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${userDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let ws;
try {
  const version = await waitForChrome();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const cdp = new CDP(ws);

  const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const attach = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const sessionId = attach.sessionId;

  const send = (method, params = {}) => cdp.send(method, params, sessionId);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: W,
    height: H,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  const u = new URL(relPath, BASE.endsWith('/') ? BASE : `${BASE}/`);
  u.searchParams.set('shot', '');
  if (String(T) !== 'none') u.searchParams.set('t', T);
  u.searchParams.set('cb', String(Date.now()));
  const url = u.toString();
  console.log('[shot] open', url);
  await send('Page.navigate', { url });

  let ready = opts.noWait === true;
  const deadline = Date.now() + 45000;
  // --noWait：静态页面（首页/文档）没有 WebGL 就绪信号，等 DOM 加载完成即可
  if (ready) {
    while (Date.now() < deadline) {
      const r = await send('Runtime.evaluate', {
        expression: "document.readyState === 'complete'",
        returnByValue: true,
      });
      if (r.result && r.result.value === true) break;
      await sleep(120);
    }
    await sleep(700);
  }
  while (!ready && Date.now() < deadline) {
    const r = await send('Runtime.evaluate', {
      expression: 'window.__ready === true',
      returnByValue: true,
    });
    if (r.result && r.result.value === true) {
      ready = true;
      break;
    }
    await sleep(250);
  }
  if (!ready) {
    const err = await send('Runtime.evaluate', {
      expression: 'window.__demoError || document.body.innerText.slice(0, 400)',
      returnByValue: true,
    });
    throw new Error(`页面未就绪: ${JSON.stringify(err.result?.value).slice(0, 500)}`);
  }
  await sleep(600);

  if (opts.evalFile || opts.eval) {
    let expression = opts.eval;
    if (opts.evalFile) expression = await readFile(opts.evalFile, 'utf8');
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    console.log('[eval]', JSON.stringify(r.result?.value ?? r.exceptionDetails, null, 2).slice(0, 4000));
    await sleep(300);
  }
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const out = resolve(process.cwd(), outPath);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, Buffer.from(shot.data, 'base64'));
  console.log('[shot] saved', out);
  await cdp.send('Target.closeTarget', { targetId: target.targetId });
} catch (err) {
  console.error('[shot] FAILED:', err.message);
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch {}
  chrome.kill('SIGTERM');
  await sleep(300);
  try { chrome.kill('SIGKILL'); } catch {}
}
