// 开场「沿航线」面板的航线预览图批量生成：
// 每条航线用 ?route=<id> 起手（气候/环/机位角整包跟着路线走）→ ?shot&t=3
// 定帧 → 藏 HUD → 截图 → 裁中带缩到 124×80 jpg，产物 assets/routes/<id>.jpg。
// 构图原则 = 玩家点进这条航线看到的第一眼（起手机位），不是成片的 hero 帧
// ——巡游模式下 hero 秒对应的位置和录屏速率对不上，第一眼才有「选它」的
// 暗示性。新航线 / 环重塑后重拍：node tools/route-thumbs.mjs [id...]
import { spawn } from 'node:child_process';
import { rmSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'assets', 'routes');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9356;
const BASE = process.env.SHOT_BASE || 'http://localhost:8900';
const IDS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['castle-morning', 'outer-castle', 'castle-lift', 'lake-low',
    'winter-loop', 'lake-golden', 'castle-rain', 'outer-ridge'];
// ROUTE_T=18 node tools/route-thumbs.mjs lake-low —— 单张微调推进秒数
// （默认 3s 是起手第一眼；低飞类航线飞到湖心要 18s，见 lake-low 注释）。
const ROUTE_T = process.env.ROUTE_T || '3';
const THUMB_W = 124, THUMB_H = 80;

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'routethumbs-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--use-angle=metal', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
process.on('SIGTERM', () => { cleanup(); process.exit(1); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaljs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result?.value;
}

for (let i = 0; i < 50; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
  await sleep(200);
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((t) => t.type === 'page');
ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
};
await send('Runtime.enable');
await send('Page.enable');

for (const id of IDS) {
  await send('Page.navigate', { url: `${BASE}/index.html?nosplash=1&route=${id}&shot&t=${ROUTE_T}` });
  // ?shot 模式的就绪信号是 window.__ready（和 tools/shot.mjs 同款）。
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    await sleep(500);
    ready = await evaljs('window.__ready === true');
  }
  if (!ready) { console.error(`  ✗ ${id}: 45s 内未就绪，跳过`); continue; }
  await sleep(1200);
  await evaljs(`(() => {
    document.querySelectorAll('.hud, .splash-ui, .intro-card').forEach((el) => {
      el.dataset.thumbsHidden = el.style.visibility;
      el.style.visibility = 'hidden';
    });
  })()`);
  await sleep(250);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await evaljs(`(() => {
    document.querySelectorAll('[data-thumbs-hidden]').forEach((el) => {
      el.style.visibility = el.dataset.thumbsHidden;
      delete el.dataset.thumbsHidden;
    });
  })()`);
  // 起手画面裁 22%~78% 高的中带（去天空与近地），缩到缩略图尺寸
  const b64 = await evaljs(`(async () => {
    const buf = Uint8Array.from(atob(${JSON.stringify(shot.data)}), (c) => c.charCodeAt(0));
    const blob = new Blob([buf], { type: 'image/png' });
    const img = await createImageBitmap(blob);
    const bandH = Math.round(img.height * 0.56);
    const y0 = Math.round(img.height * 0.22);
    const c = document.createElement('canvas');
    c.width = ${THUMB_W * 2}; c.height = ${THUMB_H * 2};
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, y0, img.width, bandH, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  })()`);
  writeFileSync(join(OUT, `${id}.jpg`), Buffer.from(b64.split(',')[1], 'base64'));
  console.log(`  → assets/routes/${id}.jpg`);
}
cleanup();
process.exit(0);
