// 「降落到」面板的地标预览图批量生成：
// 每个地标一组固定机位（鸟位/相机位/目标点，patch controller.update 覆盖摆位）
// → 藏 HUD → 截图 → 裁中带缩到 124×80 jpg，产物 assets/landing/<id>.jpg。
// 新地标/世界改形后重拍：node tools/landing-thumbs.mjs [id...]
// 构图原则 = 玩家在观赏环上看到的主景，一眼认出是哪个地方。
import { spawn } from 'node:child_process';
import { rmSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'assets', 'landing');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9355;
const BASE = process.env.SHOT_BASE || 'http://localhost:8900';
const IDS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['castle', 'estate', 'lake', 'windmill', 'schloss', 'eastvale', 'westglow', 'northlake'];
const THUMB_W = 124, THUMB_H = 80;

// 机位表。北湖庄/西谷的三组抄自目检用过的 pose（schloss-front / castle-front /
// como-front）；主世界按地标坐标偏移——相机在环外侧上方、目标在地标。
// b=鸟 c=相机 t=lookAt。
const POSES = {
  schloss:  { b: [500, 260, -6060], c: [545, 200, -6150], t: [620, 185, -6390] },
  westglow: { b: [-4700, 330, 530], c: [-4812, 265, 545], t: [-5210, 215, 590] },
  northlake:{ b: [618, 215, -5150], c: [619, 170, -5250], t: [620, 105, -5960] },
  eastvale: { b: [5250, 230, -450], c: [5160, 190, -430], t: [4826, 50, -313] },
};

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'thumbs-'));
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
await send('Page.navigate', { url: `${BASE}/index.html?nosplash=1` });
for (let i = 0; i < 100; i++) {
  await sleep(500);
  const s = await evaljs(`!!window.__demo && !!window.__tour && document.body.classList.contains('started')`);
  if (s) break;
}
await sleep(2000);

// pose patch：原 update 跑完（世界/云/草照常推进）后强制覆盖鸟与相机摆位
await evaljs(`(() => {
  const c = window.__demo.controller, bird = c.bird, cam = window.__demo.camera;
  if (!c.__origUpdate) {
    c.__origUpdate = c.update;
    c.update = (t, dt) => {
      c.__origUpdate(t, dt);
      if (c.__pose) {
        const [bx, by, bz] = c.__pose.b, [cx, cy, cz] = c.__pose.cx3, [tx, ty, tz] = c.__pose.t;
        bird.position.set(bx, by, bz);
        bird.lookAt(tx, ty, tz);
        cam.position.set(cx, cy, cz);
        cam.lookAt(tx, ty, tz);
      }
    };
  }
})()`);
// 主世界地标坐标运行时查（places 副本带 x/z）
const coords = await evaljs(`Object.fromEntries(window.__tour.places().map((p) => [p.id, { x: p.x, z: p.z }]))`);

for (const id of IDS) {
  const p = coords[id] || { x: 0, z: 0 };
  // 通用机位：相机在地标东南 420m 上空看地标（圈外世界用表里手调的）
  const pose = POSES[id] || {
    b: [p.x + 360, 230, p.z + 360], c: [p.x + 430, 175, p.z + 430], t: [p.x, 60, p.z],
  };
  await evaljs(`window.__demo.controller.__pose = {
    b: ${JSON.stringify(pose.b)}, cx3: ${JSON.stringify(pose.c)}, t: ${JSON.stringify(pose.t)},
  }`);
  await sleep(900);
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
  // pose 目标居中：裁画面 22%~78% 高的中带（去天空与近地），缩到缩略图尺寸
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
  console.log(`  → assets/landing/${id}.jpg`);
}
cleanup();
process.exit(0);
