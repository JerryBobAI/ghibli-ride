// piano-room.js — 实验：把 colorfigures 的 2D SVG 钢琴放进庄园琴房。
//
// 钢琴本身是「纸面 → 正交投影 → SVG 线稿」，不是 3D 资产，没法当网格摆进世界。
// 这里走 CSS3DRenderer：把整页 iframe 当成场景里的一块平面，和场景共用同一个
// 相机。两种摆法（?piano=frame|stand，默认 frame）：
//   frame — 挂在琴房西墙上的木框画，走近才显示；
//   stand — 去掉纸底与画框，按地面线立在屋子中央，像一块立牌。
//
// 层级：CSS3D 层压在 WebGL 画布之上、HUD 之下（#css3d, z-index:10）。
// 代价是它不参与深度测试 —— 所以只在相机真的站进琴房里时才显示，
// 走出门立刻隐藏，避免隔墙透出来。
import * as THREE from 'three';
import { onKeydown, LAYER } from './src/lib/keybus.js?v=20261119b';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';

const ROOM_ID = 'music';                        // estate-data.js 的 building('music', '琴房', …)
const PICTURE = { w: 3.6, h: 2.025 };           // 16:9
const PX = { w: 1280, h: 720 };                 // iframe 的逻辑分辨率
const WALL = { x: 12.7, y: 59 };                // 西墙内侧（室内从 x=12.6 起）
const STAND = { x: 17.2, y: 59 };               // 落地立牌：屋内靠西、面朝东门
const FLOOR = { x: 17.6, y: 59 };               // 平铺：屋子中间偏西的地面
const FRAME_H = 1.86;                           // 画心离室内地坪的高度（m）
const BOTTOM_MARGIN = 28 / PX.h;                // 页面里舞台距底部的那圈留白
const NEAR = 16;

const EMBED_CSS = `
  html, body { background: transparent !important; overflow: hidden !important;
    padding: 0 !important; margin: 0 !important; }
  header, .controls, .made-with, .stats, .actions, .vset, .toast, .chips { display: none !important; }
  .stage { width: 100% !important; max-width: none !important; margin: 0 !important; }
  #fig { width: 100% !important; max-width: none !important; margin: 0 !important; }
`;

export function createPianoRoom({ scene, camera, estate, mode = 'frame', roomLamp = null }) {
  const wrap = document.getElementById('css3d');
  if (!wrap || !estate) return null;

  const cssRenderer = new CSS3DRenderer();
  cssRenderer.setSize(window.innerWidth, window.innerHeight);
  Object.assign(cssRenderer.domElement.style, {
    position: 'absolute', top: '0', left: '0', pointerEvents: 'none',
  });
  wrap.appendChild(cssRenderer.domElement);

  const cssScene = new THREE.Scene();

  // ── 那块「画」：一个 1280×720 的 iframe ──────────────────────
  const holder = document.createElement('div');
  Object.assign(holder.style, {
    width: `${PX.w}px`, height: `${PX.h}px`, background: 'transparent',
    position: 'relative',
  });
  const frameEl = document.createElement('iframe');
  // 墙上这幅是可交互的：点钢琴 → 就地自动演奏；点空白纸面 → 页面 postMessage 上来切全屏
  frameEl.src = './assets/piano/piano.html?embed=1&noshadow=1&v=20261118f';
  frameEl.setAttribute('allow', 'autoplay');
  Object.assign(frameEl.style, {
    width: '100%', height: '100%', border: '0',
    display: 'block', background: 'transparent',
  });
  frameEl.addEventListener('load', () => {
    try {
      const doc = frameEl.contentDocument;
      if (!doc) return;
      const st = doc.createElement('style');
      st.textContent = EMBED_CSS;
      doc.head.appendChild(st);
    } catch { /* 跨源就不改样式，整页照样能看 */ }
  });
  holder.appendChild(frameEl);


  const obj = new CSS3DObject(holder);
  const BASE_SCALE = PICTURE.w / PX.w;           // 元素按像素算，scale 换成米
  obj.scale.setScalar(BASE_SCALE);
  cssScene.add(obj);

  // ── 画框：WebGL 里的四根木条（只有 frame 模式有）────────────
  const frame = new THREE.Group();
  scene.add(frame);
  const border = 0.13;
  const thick = 0.09;
  {
    const mat = new THREE.MeshBasicMaterial({ color: 0x4a3527 });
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

  // ── 屋内暖光：庄园的室内灯跟着玩家走（本实验的截图机位里它是灭的），
  //    给钢琴这一角补一盏挂灯，让墙面和地板亮回来。
  const anchor = estate.siteToWorld(WALL.x, WALL.y);
  const inward = estate.siteToWorld(WALL.x + 2, WALL.y);
  const ix = inward.x - anchor.x;
  const iz = inward.z - anchor.z;
  // 正常游玩时庄园自带的室内跟随灯（roomLamp）是亮着的，这盏只是「灯没亮时」
  // （?pose 截图机位冻结了控制器）的补光 —— 两盏叠在一起会把白衣服照爆。
  const LAMP_I = 3.2;
  const lamp = new THREE.PointLight(0xffd8a4, LAMP_I, 12, 1.0);
  lamp.position.set(anchor.x + ix, estate.groundY + 3.35, anchor.z + iz);
  scene.add(lamp);

  // ── 两种摆法 ────────────────────────────────────────────────
  const here = estate.siteToWorld(WALL.x, WALL.y);
  const ahead = estate.siteToWorld(WALL.x + 1, WALL.y);
  const yawToRoom = Math.atan2(ahead.x - here.x, ahead.z - here.z);
  const floorY = estate.groundY + 0.6;          // 琴房 floor = ESTATE_Y + 0.6

  let shown = false;
  let current = mode;

  function place(m) {
    current = m;
    if (m === 'stand') {
      const s = estate.siteToWorld(STAND.x, STAND.y);
      // 画面对准东门：+Z 朝 site +x
      const a = estate.siteToWorld(STAND.x + 1, STAND.y);
      obj.position.set(s.x, floorY + 0.02 + PICTURE.h / 2 - BOTTOM_MARGIN * PICTURE.h, s.z);
      obj.rotation.set(0, Math.atan2(a.x - s.x, a.z - s.z), 0);
      frame.visible = false;
    } else if (m === 'floor') {
      const s = estate.siteToWorld(FLOOR.x, FLOOR.y);
      // 平铺在地面上：法线朝上（绕 X 转 -90°），再让「画面上方」指向屋里、
      // 画面下方（琴凳那侧）朝着东门——人从门口低头看就是正常的观看方向。
      obj.position.set(s.x, floorY + 0.02, s.z);
      const door = estate.siteToWorld(26, 59);
      const dx = s.x - door.x;
      const dz = s.z - door.z;
      const l = Math.hypot(dx, dz) || 1;
      obj.rotation.set(-Math.PI / 2, Math.atan2(-dx / l, -dz / l), 0, 'YXZ');
      frame.visible = false;
    } else {
      obj.position.set(here.x, floorY + FRAME_H, here.z);
      obj.rotation.set(0, yawToRoom, 0);
      frame.position.copy(obj.position);
      frame.rotation.y = obj.rotation.y;
      frame.visible = shown;
    }
  }
  place(mode);

  // ── 显示门控：相机在琴房里、且离画不远时才出 ─────────────────
  let veiled = false;          // 全屏页/转场期间把画让开
  let wasVis = false;
  const paintVis = () => {
    const vis = shown && !veiled;
    holder.style.display = vis ? '' : 'none';
    holder.style.pointerEvents = vis ? 'auto' : 'none';
    frame.visible = vis && current === 'frame';
    if (wasVis && !vis) say('piano:silence');   // 走出琴房 / 进全屏：别让画自己还在响
    wasVis = vis;
  };
  const setShown = (v) => {
    if (v === shown) return;
    shown = v;
    paintVis();
  };
  setShown(false);
  paintVis();

  const onResize = () => cssRenderer.setSize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', onResize);

  // ── 点画 → 一头钻进画里，落到全屏 2D 页面 ─────────────────────
  // 打开这一下是父页面里的真实点击；同源 iframe 会继承这次用户激活，
  // 页面自带的 autoStart 看到 AudioContext 已经 running，直接开演。
  //
  // 转场分三段，学的是城堡↔海底那套「遮罩先到位、再换页」的节奏：
  //   1) 画面绕自己中心放大到铺满视口（720ms，边放大边糊）
  //   2) 纸色遮罩淡上来盖住这次换页（不是硬切）
  //   3) 页面淡入，从 1.04 倍慢慢落到 1 倍
  // 页面 iframe 在第 1 段里就开始加载，所以换页时通常已经画好了。
  const PAPER = '#f2efe7';     // 与钢琴页 --paper 同色，遮罩和页面之间看不出接缝

  let full = null;
  let offKey = null;          // 键盘链上的注销函数（关掉全屏就解绑）             // { root, iframe }
  let zoom = null;             // { t0, dur, from, to, ease, blur, done }
  let busy = false;

  const onKey = (e) => {
    // 全屏画压在最上层：组合键放行，其余键一律吃掉——WASD 不能在背后把
    // 飞机开走。吃掉 = 键盘链上后面的处理者都不再跑（见 src/lib/keybus.js）。
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') closeFull();
  };

  function buildOverlay() {
    const root = document.createElement('div');
    root.id = 'piano-full';
    Object.assign(root.style, {
      position: 'fixed', inset: '0', zIndex: '90', background: PAPER,
      opacity: '0', transition: 'opacity .34s ease',
    });
    const fr = document.createElement('iframe');
    // 墙上正在弹哪一首，全屏页就接着弹哪一首（曲子换场景不换）
    let tune = '';
    try {
      const pw = frameEl.contentWindow.__pianoWall;
      tune = pw?.tuneName || pw?.pickName?.() || '';   // 画里没弹过就随机挑一首
    } catch { /* 还没加载完 */ }
    fr.src = `./assets/piano/piano.html?noshadow=1&v=20261118f&${tune ? `tune=${encodeURIComponent(tune)}` : 'play=1'}`;
    fr.setAttribute('allow', 'autoplay');
    Object.assign(fr.style, {
      width: '100%', height: '100%', border: '0', display: 'block', background: 'transparent',
      opacity: '0', transform: 'scale(1.04)',
      // 纸色遮罩已经把换页盖住了，页面淡入只用来收掉 UI 的「跳出来」，
      // 0.45s 会在空白纸面上停太久，收到 0.34s
      transition: 'opacity .34s ease, transform 1.15s cubic-bezier(.2,.7,.2,1)',
    });
    const close = document.createElement('button');
    close.textContent = '✕ 退出 (Esc)';
    Object.assign(close.style, {
      position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: '1',
      padding: '8px 14px', border: '1px solid rgba(255,255,255,.28)',
      borderRadius: '999px', background: 'rgba(20,17,14,.72)', color: '#f2ead9',
      font: '13px/1 system-ui, sans-serif', cursor: 'pointer',
      // 跟着页面一起淡入：放大那半程屏幕上只该有画和纸色，不该飘着一颗按钮
      opacity: '0', transition: 'opacity .3s ease',
    });
    close.addEventListener('click', closeFull);
    fr.addEventListener('load', () => {
      try {
        fr.contentWindow.addEventListener('keydown', (e) => { if (e.code === 'Escape') closeFull(); });
      } catch { /* 跨源就只靠按钮 */ }
    });
    root.append(fr, close);
    return { root, iframe: fr, close };
  }

  function openFull() {
    if (full || busy) return;
    busy = true;
    offKey = onKeydown(LAYER.overlay, onKey);
    say('piano:pause');                        // 画停在半句上，别和全屏页叠音
    // 放大多少才铺满：按画此刻在屏幕上的投影尺寸算，再留 35% 余量
    const rect = holder.getBoundingClientRect();
    const cover = Math.max(
      window.innerWidth / Math.max(rect.width, 1),
      window.innerHeight / Math.max(rect.height, 1),
    ) * 1.35;
    const box = buildOverlay();                // 页面在这 0.6s 里加载
    document.body.appendChild(box.root);
    zoom = {
      t0: performance.now(), dur: 620, from: 1, to: Math.max(3, cover),
      // 不要 blur：一糊就露馅。后半程改成纸色遮罩提前淡上来盖住
      ease: (k) => k * k, blur: 0, veilAt: 0.62, box, veiled: false,
      done: () => finishOpen(box),
    };
  }

  function finishOpen(box) {
    box.root.style.opacity = '1';              // 兜底（正常在放大途中就淡上来了）
    setTimeout(() => {
      veiled = true; paintVis();               // 遮住了才把画撤掉、复位
      obj.scale.setScalar(BASE_SCALE);
      frame.scale.setScalar(1);
      holder.style.filter = '';
      box.iframe.style.opacity = '1';          // 页面淡入，比遮罩晚一步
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
    // 画先回来，微放大着落回原位；遮罩同时退走 —— 像从画里退出来
    veiled = false;
    paintVis();
    obj.scale.setScalar(BASE_SCALE * 1.5);
    frame.scale.setScalar(1.5);
    zoom = {
      t0: performance.now(), dur: 520, from: 1.5, to: 1,
      ease: (k) => 1 - Math.pow(1 - k, 3), blur: 0,
      done: () => { busy = false; },
    };
    box.root.style.opacity = '0';
    setTimeout(() => box.root.remove(), 540);  // iframe 一起销毁，声音停
  }

  // 挂画页里点空白 → 切全屏（消息只认自己那个 iframe）
  window.addEventListener('message', (e) => {
    if (e.source !== frameEl.contentWindow || !e.data) return;
    if (e.data.type === 'piano:fullscreen') openFull();
  });
  const say = (type) => { try { frameEl.contentWindow.postMessage({ type }, '*'); } catch { /* 还没加载完 */ } };

  function update() {
    // 室内跟随灯亮着 → 补光退到 0；只有截图机位（灯被冻在 0）才补满
    const follow = roomLamp ? Math.min(1, roomLamp.intensity / 7) : 0;
    lamp.intensity = LAMP_I * (1 - follow);
    if (zoom) {
      const k = Math.min(1, (performance.now() - zoom.t0) / zoom.dur);
      const f = zoom.from + (zoom.to - zoom.from) * zoom.ease(k);
      obj.scale.setScalar(BASE_SCALE * f);
      frame.scale.setScalar(f);                // 框跟着一起放大，别把画漏出框外
      holder.style.filter = zoom.blur ? `blur(${(zoom.blur * k * k).toFixed(2)}px)` : '';
      if (zoom.veilAt != null && !zoom.veiled && k >= zoom.veilAt){
        zoom.veiled = true;
        zoom.box.root.style.opacity = '1';     // 纸色遮罩提前盖上来，把发虚的那半程吃掉
      }
      if (k >= 1) { const done = zoom.done; zoom = null; if (done) done(); }
    }
    const room = estate.roomAt(camera.position.x, camera.position.z);
    const inRoom = !!room && room.id === ROOM_ID;
    const near = camera.position.distanceTo(obj.position) < NEAR;
    setShown(inRoom && near);
    if (shown) cssRenderer.render(cssScene, camera);
  }

  // QA/截图用：强制显示、切摆法、读状态
  window.__pianoRoom = {
    obj, frame,
    get shown() { return shown; },
    get mode() { return current; },
    get full() { return full; },
    setMode: (m) => { place(m); setShown(shown); },
    show(v = true) { setShown(v); cssRenderer.render(cssScene, camera); },
    openFull, closeFull,
    iframe: frameEl,
  };

  return {
    update, obj, frame, iframe: frameEl,
    setMode: (m) => { place(m); setShown(shown); },
    get shown() { return shown; },
  };
}
