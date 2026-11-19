// starry-room.js — 琴房右墙（y0，朝北的那面）上的《星月夜》挂画。
//
// 钢琴那幅是活的 iframe（要演奏），这幅是**一张静帧**：星月夜的实景是独立
// 的 WebGL 页面，常驻在墙里会白吃一个渲染循环。所以墙上挂静帧（1280×720
// 的 JPEG），点进去才在遮罩之上起那个页面，关掉即销毁。
//
// 这块画面走**真 WebGL 平面**而不是 CSS3D：CSS3D 层压在画布之上、不参与
// 深度测试，人一走到画前面就会「嵌进画里」（实测）。静帧没有交互需求，
// 用贴图平面就能让走路的角色正常挡在画前面。
import * as THREE from 'three';
import { onKeydown, LAYER } from './src/lib/keybus.js?v=20261119b';

const ROOM_ID = 'music';
const PICTURE = { w: 3.2, h: 1.8 };             // 16:9
const WALL = { x: 19, y: 52.7 };                // y0 墙内侧面（室内从 y=52.6 起）
const FRAME_H = 1.85;                           // 画心离室内地坪的高度（m）
const NEAR = 16;
const NIGHT = '#101a3a';                        // 与星月夜页面 body 同色，转场看不出接缝
const WALL_SRC = './assets/starry-night/wall.jpg';

export function createStarryRoom({ scene, camera, estate, renderer }) {
  if (!estate) return null;

  // ── 画：一块贴图平面 ────────────────────────────────────────
  // 首屏不拉这张 350KB 的静帧：等真的走进琴房再补（首屏传输是算过账的）
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PICTURE.w, PICTURE.h), material);
  scene.add(mesh);

  let texLoaded = false;
  function loadWallTex() {
    if (texLoaded) return;
    texLoaded = true;
    new THREE.TextureLoader().load(WALL_SRC, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
      material.map = tex;
      material.needsUpdate = true;
    });
  }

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
  mesh.position.set(here.x, floorY + FRAME_H, here.z);
  mesh.rotation.y = Math.atan2(ahead.x - here.x, ahead.z - here.z);
  frame.position.copy(mesh.position);
  frame.rotation.y = mesh.rotation.y;

  // ── 显示门控：人在琴房里、离画不远 ──────────────────────────
  let shown = false;
  let veiled = false;
  const paintVis = () => {
    const vis = shown && !veiled;
    mesh.visible = vis;
    frame.visible = vis;
  };
  const setShown = (v) => {
    if (v === shown) return;
    shown = v;
    if (v) loadWallTex();
    paintVis();
  };
  paintVis();

  // ── 点画 → 钻进星月夜 ───────────────────────────────────────
  // 平面在 WebGL 里，点击要自己做射线；命中就吞掉这一下，别让背后的
  // 「点一下加速/转弯」跟着触发。
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const dom = renderer?.domElement ?? null;
  const hit = (e) => {
    if (!shown || veiled) return false;
    ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return raycaster.intersectObject(mesh, false).length > 0;
  };

  let full = null;
  let offKey = null;          // 键盘链上的注销函数（关掉全屏就解绑）
  let zoom = null;
  let busy = false;
  let swallowUp = false;

  const onKey = (e) => {
    // 全屏画压在最上层：组合键放行，其余键一律吃掉——WASD 不能在背后把
    // 飞机开走。吃掉 = 键盘链上后面的处理者都不再跑（见 src/lib/keybus.js）。
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') closeFull();
  };

  window.addEventListener('pointerdown', (e) => {
    if (e.button || !(e.target instanceof HTMLCanvasElement)) return;
    if (!hit(e)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    swallowUp = true;
    openFull();
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (!swallowUp) return;
    swallowUp = false;
    e.stopImmediatePropagation();
  }, true);
  let myPointer = false;
  window.addEventListener('pointermove', (e) => {
    if (!dom) return;
    const over = e.target instanceof HTMLCanvasElement && hit(e);
    if (over && !myPointer) { dom.style.cursor = 'pointer'; myPointer = true; }
    else if (!over && myPointer) { dom.style.cursor = ''; myPointer = false; }
  });

  function buildOverlay() {
    const root = document.createElement('div');
    root.id = 'starry-full';
    Object.assign(root.style, {
      position: 'fixed', inset: '0', zIndex: '92', background: NIGHT,
      opacity: '0', transition: 'opacity .34s ease',
    });
    const fr = document.createElement('iframe');
    // 页面自己带加载进度条，转场那 0.7s 里它已经在后台装好了
    fr.src = './assets/starry-night/index.html?v=20261119a';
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
    offKey = onKeydown(LAYER.overlay, onKey);
    const rect = screenRect();
    const cover = Math.max(
      window.innerWidth / Math.max(rect.w, 1),
      window.innerHeight / Math.max(rect.h, 1),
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
      mesh.scale.setScalar(1);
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
    offKey?.();
    offKey = null;
    veiled = false;
    paintVis();
    mesh.scale.setScalar(1.5);
    frame.scale.setScalar(1.5);
    zoom = {
      t0: performance.now(), dur: 520, from: 1.5, to: 1,
      ease: (k) => 1 - Math.pow(1 - k, 3),
      done: () => { busy = false; },
    };
    box.root.style.opacity = '0';
    setTimeout(() => box.root.remove(), 540);   // iframe 一起销毁，WebGL 上下文释放
  }

  // 画在屏幕上的投影矩形（QA/截图脚本要点它的中心）
  function screenRect() {
    const v = new THREE.Vector3();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [sx, sy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      v.set(sx * PICTURE.w, sy * PICTURE.h, 0).applyMatrix4(mesh.matrixWorld).project(camera);
      const px = (v.x * 0.5 + 0.5) * window.innerWidth;
      const py = (-v.y * 0.5 + 0.5) * window.innerHeight;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function update() {
    if (zoom) {
      const k = Math.min(1, (performance.now() - zoom.t0) / zoom.dur);
      const f = zoom.from + (zoom.to - zoom.from) * zoom.ease(k);
      mesh.scale.setScalar(f);
      frame.scale.setScalar(f);
      if (zoom.veilAt != null && !zoom.veiled && k >= zoom.veilAt) {
        zoom.veiled = true;
        zoom.box.root.style.opacity = '1';
      }
      if (k >= 1) { const done = zoom.done; zoom = null; if (done) done(); }
    }
    const room = estate.roomAt(camera.position.x, camera.position.z);
    const inRoom = !!room && room.id === ROOM_ID;
    const near = camera.position.distanceTo(mesh.position) < NEAR;
    setShown(inRoom && near);
  }

  // QA/截图用
  window.__starryRoom = {
    mesh, frame,
    get shown() { return shown; },
    get full() { return full; },
    screenRect,
    openFull, closeFull,
  };

  return { update, mesh, frame, openFull, closeFull };
}
