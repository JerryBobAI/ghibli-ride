// starry-room.js — 琴房右墙（y0，朝北的那面）上的《星月夜》挂画。
//
// 钢琴那幅是活的 iframe（要演奏），这幅是**一张静帧**：星月夜的实景是独立
// 的 WebGL 页面，常驻在墙里会白吃一个渲染循环。所以墙上挂静帧（1280×720
// 的 JPEG），点进去才在遮罩之上起那个页面，关掉即销毁。
//
// 和 piano-room.js 是同一套路子：CSS3D 层压在 WebGL 画布上、不参与深度测试，
// 所以靠「相机在琴房里 + 离画不远」门控；进全屏走「放大 → 深蓝遮罩 → 换页」。
import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';

const ROOM_ID = 'music';
const PICTURE = { w: 3.2, h: 1.8 };             // 16:9
const PX = { w: 1280, h: 720 };
const WALL = { x: 19, y: 52.7 };                // y0 墙内侧面（室内从 y=52.6 起）
const FRAME_H = 1.85;                           // 画心离室内地坪的高度（m）
const NEAR = 16;
const NIGHT = '#101a3a';                        // 与星月夜页面 body 同色，转场看不出接缝

export function createStarryRoom({ scene, camera, estate }) {
  const wrap = document.getElementById('css3d');
  if (!wrap || !estate) return null;

  const cssRenderer = new CSS3DRenderer();
  cssRenderer.setSize(window.innerWidth, window.innerHeight);
  Object.assign(cssRenderer.domElement.style, {
    position: 'absolute', top: '0', left: '0', pointerEvents: 'none',
  });
  wrap.appendChild(cssRenderer.domElement);
  const cssScene = new THREE.Scene();

  // ── 画：一张静帧 ───────────────────────────────────────────
  const holder = document.createElement('div');
  Object.assign(holder.style, {
    width: `${PX.w}px`, height: `${PX.h}px`, background: 'transparent',
    position: 'relative', cursor: 'pointer',
  });
  const img = document.createElement('img');
  // 首屏不拉这张 350KB 的静帧：等真的走进琴房再补 src（首屏传输是算过账的）
  const WALL_SRC = './assets/starry-night/wall.jpg';
  img.alt = '星月夜';
  Object.assign(img.style, {
    width: '100%', height: '100%', display: 'block',
    pointerEvents: 'none', userSelect: 'none',
  });
  holder.appendChild(img);

  const obj = new CSS3DObject(holder);
  const BASE_SCALE = PICTURE.w / PX.w;
  obj.scale.setScalar(BASE_SCALE);
  cssScene.add(obj);

  // ── 画框：同钢琴那幅的深木色 ────────────────────────────────
  const frame = new THREE.Group();
  scene.add(frame);
  const border = 0.12;
  const thick = 0.09;
  {
    const mat = new THREE.MeshBasicMaterial({ color: 0x40301f });
    const outerW = PICTURE.w + border * 2;
    const outerH = PICTURE.h + border * 2;
    const bar = (w, h, x, y) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, thick), mat);
      m.position.set(x, y, -thick / 2);
      frame.add(m);
    };
    bar(outerW, border, 0, PICTURE.h / 2 + border / 2);
    bar(outerW, border, 0, -PICTURE.h / 2 - border / 2);
    bar(border, outerH, -PICTURE.w / 2 - border / 2, 0);
    bar(border, outerH, PICTURE.w / 2 + border / 2, 0);
  }

  // ── 落位 ────────────────────────────────────────────────────
  const here = estate.siteToWorld(WALL.x, WALL.y);
  const ahead = estate.siteToWorld(WALL.x, WALL.y + 1);   // 画面朝 +site y（屋里）
  const floorY = estate.groundY + 0.6;
  obj.position.set(here.x, floorY + FRAME_H, here.z);
  obj.rotation.set(0, Math.atan2(ahead.x - here.x, ahead.z - here.z), 0);
  frame.position.copy(obj.position);
  frame.rotation.y = obj.rotation.y;

  // ── 显示门控：人在琴房里、离画不远 ──────────────────────────
  let shown = false;
  let veiled = false;
  const paintVis = () => {
    const vis = shown && !veiled;
    holder.style.display = vis ? '' : 'none';
    holder.style.pointerEvents = vis ? 'auto' : 'none';
    frame.visible = vis;
  };
  const setShown = (v) => {
    if (v === shown) return;
    shown = v;
    if (v && !img.src) img.src = WALL_SRC;
    paintVis();
  };
  paintVis();

  const onResize = () => cssRenderer.setSize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', onResize);

  // ── 点画 → 钻进星月夜 ───────────────────────────────────────
  let full = null;
  let zoom = null;
  let busy = false;

  const onKey = (e) => {
    if (e.code === 'Escape') { e.stopPropagation(); closeFull(); }
    else e.stopImmediatePropagation();        // 别让 WASD 在背后把飞机开走
  };

  function buildOverlay() {
    const root = document.createElement('div');
    root.id = 'starry-full';
    Object.assign(root.style, {
      position: 'fixed', inset: '0', zIndex: '92', background: NIGHT,
      opacity: '0', transition: 'opacity .34s ease',
    });
    const fr = document.createElement('iframe');
    // 页面自己带加载进度条，转场那 0.7s 里它已经在后台装好了
    fr.src = './assets/starry-night/index.html?v=20261118a';
    Object.assign(fr.style, {
      width: '100%', height: '100%', border: '0', display: 'block', background: 'transparent',
      opacity: '0', transform: 'scale(1.04)',
      transition: 'opacity .34s ease, transform 1.15s cubic-bezier(.2,.7,.2,1)',
    });
    const close = document.createElement('button');
    close.textContent = '✕ 退出 (Esc)';
    Object.assign(close.style, {
      position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: '1',
      padding: '8px 14px', border: '1px solid rgba(255,255,255,.28)',
      borderRadius: '999px', background: 'rgba(20,17,14,.72)', color: '#f2ead9',
      font: '13px/1 system-ui, sans-serif', cursor: 'pointer',
      opacity: '0', transition: 'opacity .3s ease',
    });
    close.addEventListener('click', closeFull);
    fr.addEventListener('load', () => {
      try { fr.contentWindow.addEventListener('keydown', (e) => { if (e.code === 'Escape') closeFull(); }); }
      catch { /* 跨源就只靠按钮 */ }
    });
    root.append(fr, close);
    return { root, iframe: fr, close };
  }

  function openFull() {
    if (full || busy) return;
    busy = true;
    window.addEventListener('keydown', onKey, true);
    const rect = holder.getBoundingClientRect();
    const cover = Math.max(
      window.innerWidth / Math.max(rect.width, 1),
      window.innerHeight / Math.max(rect.height, 1),
    ) * 1.35;
    const box = buildOverlay();
    document.body.appendChild(box.root);
    zoom = {
      t0: performance.now(), dur: 700, from: 1, to: Math.max(3, cover),
      // 不叠 blur：后半程交给深蓝遮罩，糊掉的大图最假
      ease: (k) => k * k, veilAt: 0.62, box, veiled: false,
      done: () => finishOpen(box),
    };
  }

  function finishOpen(box) {
    box.root.style.opacity = '1';
    setTimeout(() => {
      veiled = true;
      paintVis();
      obj.scale.setScalar(BASE_SCALE);
      frame.scale.setScalar(1);
      box.iframe.style.opacity = '1';
      box.iframe.style.transform = 'scale(1)';
      box.close.style.opacity = '1';
      full = box;
      busy = false;
    }, 140);
  }

  function closeFull() {
    if (!full || busy) return;
    busy = true;
    const box = full;
    full = null;
    window.removeEventListener('keydown', onKey, true);
    veiled = false;
    paintVis();
    obj.scale.setScalar(BASE_SCALE * 1.5);
    frame.scale.setScalar(1.5);
    zoom = {
      t0: performance.now(), dur: 520, from: 1.5, to: 1,
      ease: (k) => 1 - Math.pow(1 - k, 3),
      done: () => { busy = false; },
    };
    box.root.style.opacity = '0';
    setTimeout(() => box.root.remove(), 540);   // iframe 一起销毁，WebGL 上下文释放
  }

  holder.addEventListener('click', (e) => { e.stopPropagation(); openFull(); });

  function update() {
    if (zoom) {
      const k = Math.min(1, (performance.now() - zoom.t0) / zoom.dur);
      const f = zoom.from + (zoom.to - zoom.from) * zoom.ease(k);
      obj.scale.setScalar(BASE_SCALE * f);
      frame.scale.setScalar(f);
      if (zoom.veilAt != null && !zoom.veiled && k >= zoom.veilAt) {
        zoom.veiled = true;
        zoom.box.root.style.opacity = '1';
      }
      if (k >= 1) { const done = zoom.done; zoom = null; if (done) done(); }
    }
    const room = estate.roomAt(camera.position.x, camera.position.z);
    const inRoom = !!room && room.id === ROOM_ID;
    const near = camera.position.distanceTo(obj.position) < NEAR;
    setShown(inRoom && near);
    if (shown) cssRenderer.render(cssScene, camera);
  }

  // QA/截图用
  window.__starryRoom = {
    obj, frame,
    get shown() { return shown; },
    get full() { return full; },
    openFull, closeFull,
  };

  return { update, obj, frame, openFull, closeFull };
}
