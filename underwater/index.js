// 浅海珊瑚礁世界 —— 从 threejs-underwater 搬进 ghibli-ride 的适配层。
//
// 原项目自带 renderer / splash / 帧循环；这里只保留「一个世界」的边界：
// 场景构建、相机与输入、后处理。渲染器、时钟、resize 都由 ghibli-ride 的
// boot.js 提供，进出水只切换渲染路径。
//
// 模块 import 一律带 ?v=：静态服务器只发 Last-Modified，改水下代码后
// URL 不变浏览器会吃旧的 ES module。改动下面任一文件就递增这个版本号。
import * as THREE from 'three';
import { t } from '../src/lib/i18n.js?v=20261201a';
import { shared, SURFACE_Y } from './water.js?v=20261118e';
import { buildSeabed, heightAt } from './seabed.js?v=20261118f';
import { buildDebris } from './debris.js?v=20261118g';
import { buildReef } from './reef.js?v=20261118g';
import { buildBommies } from './bommies.js?v=20261118g';
import { colonyLayout, bommieLayout } from './reefLayout.js?v=20261118f';
import { buildFish } from './fish.js?v=20261118f';
import { buildWaterSurface, buildBackdrop } from './watersurface.js?v=20261118f';
import { buildShafts, buildParticles, buildSunGlow } from './lightshafts.js?v=20261118f';
import { createPost } from './post.js?v=20261118e';
import { onKeydown, LAYER } from '../src/lib/keybus.js?v=20261119b';

export function createSeaWorld({ renderer, onStage = null } = {}) {
  const qs = new URLSearchParams(location.search);
  // 手机/触屏走低内存档：默认珊瑚档 4120 万顶点 ≈ 900MB 缓冲，Safari 单标签
  // 内存上限约 1GB，真机上转场走完就崩，读作「海底世界进不去」。
  // 判据与飞行世界（main.js 的 MOBILE）一致。`?hq` / `?lq` 可强制对照。
  const TOUCH = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0;
  const LOW_MEM = qs.has('lq') || (!qs.has('hq') && TOUCH);
  // 场景 RT 的像素预算（见 resize 里的注释）。实测参考：1.5M→59.5fps、
  // 3.0M→54.5、14M→30.5（shader 早退后）。1.7M 在 Retina 笔记本全屏下
  // 约 pr≈1.07，是「肉眼不软 + 稳 60」的折中。`?px=2500000` 可现场调。
  // 手机 GPU 带不动同样的像素量：低档再压到 0.9M。
  const SEA_PIXEL_BUDGET = +(qs.get('px') || (LOW_MEM ? 0.9e6 : 1.7e6));

  const scene = new THREE.Scene();
  // 尺度只有几十米：near 0.05 让近景珊瑚枝不裁，far 500 足够包住背景球
  const camera = new THREE.PerspectiveCamera(74, 1, 0.05, 500);
  const parts = {};
  let fish = null;
  let post = null;
  let built = false;
  let layout = [];
  let bommies = [];

  // ── 相机：轨道 + 叠加偏移 ──────────────────────────────────────
  // 轨道中心钉在珊瑚毯中景（z≈-2.1）：多座礁丘散布时不能钉在某座丘上，
  // 否则环飞一圈会有半个行程在对着空沙
  const TARGET = new THREE.Vector3(0.05, 0.55, -2.10);
  const GROUND0 = heightAt(TARGET.x, TARGET.z);
  const cam = {
    yaw: 0, pitch: -0.20, dist: 5.2,        // 当前（含偏移）
    yawAuto: 0,
    yawOff: 0, pitchOff: 0, distTarget: 5.2,
    manualTimer: 9,
    panX: 0, panY: 0, panZ: 0, autoPaused: false, homeDist: 5.2,
  };
  const photoMode = qs.has('cam');
  // 默认机位沿用珊瑚毯那套构图：低眼高、贴近前景丛，
  // 礁丘靠中景的体量差去撑层次，不靠俯视
  const PHOTO = { pos: new THREE.Vector3(0.20, 1.72, 3.10), look: new THREE.Vector3(0.20, 0.10, -3.60) };
  // 调试机位：?pos=x,y,z&look=x,y,z 覆盖（只影响 ?cam 模式）
  if (qs.has('pos')) PHOTO.pos.fromArray(qs.get('pos').split(',').map(Number));
  if (qs.has('look')) PHOTO.look.fromArray(qs.get('look').split(',').map(Number));
  // 调试机位：?pan=x,y,z 直接给轨道中心偏移（验收边界用）
  const _panOff = new THREE.Vector3();
  const _lookTmp = new THREE.Vector3();
  if (qs.has('pan')) {
    const [px, py, pz] = qs.get('pan').split(',').map(Number);
    cam.panX = px; cam.panY = py; cam.panZ = pz;
  }

  // ── 构建 ────────────────────────────────────────────────────────
  // ?prof=1 打每个 builder 的耗时（启动优化只认这条数据）
  const PROF = qs.has('prof');
  const mark = (name) => {
    if (PROF) console.log(`[sea-prof] ${name}`);
  };

  async function build() {
    if (built) return;
    const t0 = performance.now();
    const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // 分段构建：每段之间让出一帧，转场页的进度条才能真的推进。
    // 构建本身仍是同步的（珊瑚场没法拆），等的是「画进度」这一次。
    const stage = async (label, frac, fn) => {
      onStage?.(label, frac);
      if (onStage) await nextPaint();
      const r = fn();
      mark(label);
      return r;
    };

    layout = colonyLayout();
    bommies = bommieLayout();
    parts.seabed = await stage(t('正在铺开海床'), 0.12, () => buildSeabed(scene, layout, bommies));
    parts.bommies = await stage(t('正在堆叠礁丘'), 0.30, () => buildBommies(scene, bommies, { lowMem: LOW_MEM }));
    parts.reef = await stage(t('正在长出珊瑚'), 0.78, () => buildReef(scene, { lowMem: LOW_MEM }));
    parts.debris = await stage(t('正在撒下碎石与贝壳'), 0.86, () => buildDebris(scene, layout, { lowMem: LOW_MEM }));
    await stage(t('正在注入天光'), 0.94, () => {
      parts.surface = buildWaterSurface(scene);
      parts.backdrop = buildBackdrop(scene);
      fish = buildFish(scene);
      parts.shafts = buildShafts(scene);
      parts.sunGlow = buildSunGlow(scene);
      parts.particles = buildParticles(scene);
    });

    // 截图/验收：?hide=reef,debris 逐层关掉定位问题
    const hidden = new Set((qs.get('hide') || '').split(',').filter(Boolean));
    for (const k of hidden) if (parts[k]) parts[k].visible = false;

    buildCameraColliders();
    post = createPost(renderer, scene, camera);
    resize(window.innerWidth, window.innerHeight);
    built = true;
    mark(`build 总耗时 ${(performance.now() - t0).toFixed(0)}ms`);
  }

  // 相机不许钻进珊瑚丛：视点落进丛的占地圆时抬到丛顶之上
  const CG_CELL = 2.0;
  const CG = new Map();
  const ckey = (i, j) => i * 100003 + j;
  function buildCameraColliders() {
    for (const c of layout) {
      const rad = Math.max(0.45, c.scale * 0.30);
      // 长在礁石上的丛要按岩顶算顶高，否则相机能钻进它们
      const base = c.y != null ? c.y : heightAt(c.x, c.z);
      const top = base + c.scale * 0.30;
      const i0 = Math.floor((c.x - rad) / CG_CELL), i1 = Math.floor((c.x + rad) / CG_CELL);
      const j0 = Math.floor((c.z - rad) / CG_CELL), j1 = Math.floor((c.z + rad) / CG_CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = ckey(i, j);
        let b = CG.get(k);
        if (!b) CG.set(k, (b = []));
        b.push(c.x, c.z, rad, top);
      }
    }
    // 礁石群本身也是障碍：几何顶可能比标称 h 高 ~12%
    for (const b of bommies) {
      const rad = b.r * 0.92;
      const top = b.y0 + b.h * 1.16;
      const i0 = Math.floor((b.x - rad) / CG_CELL), i1 = Math.floor((b.x + rad) / CG_CELL);
      const j0 = Math.floor((b.z - rad) / CG_CELL), j1 = Math.floor((b.z + rad) / CG_CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = ckey(i, j);
        let arr = CG.get(k);
        if (!arr) CG.set(k, (arr = []));
        arr.push(b.x, b.z, rad, top);
      }
    }
  }
  const colonyTopAt = (x, z) => {
    const ci = Math.floor(x / CG_CELL), cj = Math.floor(z / CG_CELL);
    let t = -1e9;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const b = CG.get(ckey(i, j));
      if (!b) continue;
      for (let k = 0; k < b.length; k += 4) {
        const dx = x - b[k], dz = z - b[k + 1];
        if (dx * dx + dz * dz < b[k + 2] * b[k + 2] && b[k + 3] > t) t = b[k + 3];
      }
    }
    return t;
  };

  // ── 输入 ────────────────────────────────────────────────────────
  // 所有监听都存引用：浮出水面时必须逐个解绑，否则 WASD 会同时改水下
  // pan 和飞行速度，而且 window 级的 pointermove 会一直留着闭包。
  // 键盘走全页那条链（src/lib/keybus.js）：它要能注销，记在自己的小表里，
  // 和 pointer 一起在 unbindInput 解绑
  const keyOffs = [];
  const listeners = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    listeners.push([target, type, fn, opts]);
  };
  function unbindInput() {
    for (const [t, ty, fn, o] of listeners) t.removeEventListener(ty, fn, o);
    listeners.length = 0;
    for (const off of keyOffs) off();
    keyOffs.length = 0;
  }

  const el = renderer.domElement;
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  const markInput = () => { cam.manualTimer = 0; };
  // 键盘按下态（下面 keydown/keyup 维护）。按住 ⌘ 的双指滑动在 Chrome/Safari
  // 里会被改写成 ctrlKey=true（浏览器靠这个标记触发页面缩放），光看事件本身
  // 分不出「真捏合」和「⌘+双指」，所以另记 Meta 的真实按下态来区分。
  const keys = new Set();
  const metaDown = () => keys.has('MetaLeft') || keys.has('MetaRight');

  // 步长一律按场景可达范围归一：一屏的累计手势 ≈ 走完整个可用范围。
  // lift 上限 5.5：水面提到 8.4m 后，升起来能看到光柱和礁丘的层次
  const RANGE = {
    lift: [-1.4, 5.5],      // panY 可达范围（米）
    side: [-16.0, 16.0],    // panX
    fwd:  [-26.0, 10.0],    // panZ（+ 是后退，- 是前进）
  };
  const LIFT_FRAC = 1.1;
  const liftPerPx = () => (RANGE.lift[1] - RANGE.lift[0]) * LIFT_FRAC / Math.max(window.innerHeight, 360);
  const sidePerPx = () => (RANGE.side[1] - RANGE.side[0]) * LIFT_FRAC / Math.max(window.innerWidth, 360);
  const fwdPerPx  = () => (RANGE.fwd[1] - RANGE.fwd[0]) * LIFT_FRAC / Math.max(window.innerHeight, 360);
  const doLift  = (px) => { cam.panY = clampN(cam.panY - px * liftPerPx(), RANGE.lift[0], RANGE.lift[1]); };
  const doSide  = (px) => { cam.panX = clampN(cam.panX + px * sidePerPx(), RANGE.side[0], RANGE.side[1]); };
  const doFwd   = (px) => { cam.panZ = clampN(cam.panZ + px * fwdPerPx(), RANGE.fwd[0], RANGE.fwd[1]); };
  const doYaw   = (px) => { cam.yawOff -= px * 6.283 / Math.max(window.innerWidth, 360) * 0.55; };
  const doPitch = (py) => {
    cam.pitchOff = clampN(cam.pitchOff - py * 3.2 / Math.max(window.innerHeight, 360), -0.9, 0.9);
  };
  const doDolly = (step) => { cam.distTarget = clampN(cam.distTarget * Math.exp(step), 0.9, 20); };

  // 鼠标：左键拖 = 绕主体转/抬高降低；右键或 ⌥ 拖 = 平移视点；⌘ 拖 = 升降
  let btn = 0, lx = 0, ly = 0;
  on(el, 'pointerdown', (e) => {
    if (e.pointerType === 'touch' || !e.isPrimary) return;
    btn = (e.button === 2 || e.altKey) ? 2 : (e.metaKey ? 3 : 1);
    lx = e.clientX; ly = e.clientY;
  });
  on(window, 'pointermove', (e) => {
    if (e.pointerType === 'touch' || !btn || !e.isPrimary) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    if (btn === 2) { doSide(-dx * (cam.dist / 3.4)); doLift(-dy * (cam.dist / 3.4)); }
    else if (btn === 3) { doLift(dy); doSide(dx); }
    else { doYaw(dx); doPitch(dy); }
    markInput();
  });
  on(window, 'pointerup', (e) => { if (e.pointerType !== 'touch') btn = 0; });
  on(el, 'contextmenu', (e) => e.preventDefault());

  // 触控板/滚轮。顺序：⌘平移 → 捏合 → ⌥平移 → 鼠标滚轮 → 无修饰环绕。
  // ⌘ 必须排在捏合前面且用 metaDown() 判：浏览器会把 ⌘+双指重写成
  // ctrlKey=true，只看 e.ctrlKey 会把平移误判成缩放。
  on(window, 'wheel', (e) => {
    if (!built) return;
    // 绑在 window 上是为了不被 HUD 遮挡；但面板内部的滚动要还给面板自己
    if (e.target?.closest?.('.sound-panel, .help-panel, .climate-panel, .land-panel')) return;
    e.preventDefault();
    markInput();
    const dy = e.deltaY, dx = e.deltaX;
    const isMouseWheel = dx === 0 && Number.isInteger(dy) && Math.abs(dy) >= 50;
    if (e.metaKey || metaDown()) {
      // ⌘+双指：上下升降 + 左右横移
      doLift(dy); doSide(dx);
    } else if (e.ctrlKey) {
      // 捏合：一次连发几十个小 delta，按比例增量走，单帧钳 ±0.22
      doDolly(clampN(dy * 0.012, -0.22, 0.22));
    } else if (e.altKey) {
      doSide(-dx); doLift(-dy);
    } else if (isMouseWheel) {
      doDolly(Math.sign(dy) * 0.13);
    } else {
      doYaw(dx); doPitch(dy);
    }
  }, { passive: false });

  // 触屏：单指环绕 / 双指捏合+平移
  const pts = new Map();
  let pinch = null;
  on(el, 'pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
  });
  on(window, 'pointermove', (e) => {
    if (e.pointerType !== 'touch') return;
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 1) {
      doYaw(dx); doPitch(dy);
    } else if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const nd = Math.hypot(a.x - b.x, a.y - b.y);
      const nmx = (a.x + b.x) / 2, nmy = (a.y + b.y) / 2;
      // 捏合按帧比例缩放，单帧钳 0.9–1.1，和触控板捏合共用 distTarget 通道
      if (nd > 1 && pinch.d > 1) doDolly(Math.log(clampN(nd / pinch.d, 0.9, 1.1)));
      doSide(-(nmx - pinch.mx)); doLift(-(nmy - pinch.my));
      pinch.d = nd; pinch.mx = nmx; pinch.my = nmy;
    }
    markInput();
  });
  const endTouch = (e) => {
    if (e.pointerType !== 'touch') return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
  };
  on(window, 'pointerup', endTouch);
  on(window, 'pointercancel', endTouch);

  keyOffs.push(onKeydown(LAYER.drive, (e) => {
    if (e.code === 'Space') { cam.autoPaused = !cam.autoPaused; e.preventDefault(); return; }
    keys.add(e.code); markInput();
  }));
  on(window, 'keyup', (e) => keys.delete(e.code));
  // 切窗口/失焦时收不到 keyup：不清空会一直按着「按住」态飞出去
  on(window, 'blur', () => { keys.clear(); btn = 0; });

  function updateCamera(dt) {
    // 展示型慢速环绕
    if (!photoMode && !cam.autoPaused) cam.yawAuto += dt * 0.020;
    cam.manualTimer += dt;
    // 归位只看时间戳，不加 !dragging 门：手指搭在屏幕不动也是「停手」。
    // 位置（panX/panY/panZ）是持久状态，不回弹。
    if (cam.manualTimer > 1.2) {
      const k = Math.exp(-dt * 2.4);
      cam.yawOff *= k; cam.pitchOff *= k;
      cam.distTarget = cam.homeDist + (cam.distTarget - cam.homeDist) * k;
    }
    cam.panX = clampN(cam.panX, RANGE.side[0], RANGE.side[1]);
    cam.panY = clampN(cam.panY, RANGE.lift[0], RANGE.lift[1]);
    cam.panZ = clampN(cam.panZ, RANGE.fwd[0], RANGE.fwd[1]);
    // 键盘是持续态：按每秒算，同样从可达范围反推（≈0.35 屏/秒）
    const liftSpd = (RANGE.lift[1] - RANGE.lift[0]) * 0.40 * dt;
    const fwdSpd  = (RANGE.fwd[1] - RANGE.fwd[0]) * 0.13 * dt;
    cam.dist += (cam.distTarget - cam.dist) * Math.min(1, dt * 6);
    const yaw = cam.yawAuto + cam.yawOff;
    const pitch = clampN(-0.27 + cam.pitchOff, -1.1, 0.6);

    // W/S 是「走」不是「推拉」：推拉交给滚轮/捏合。方向必须按**当前视线**
    // 算，不能按世界轴——转台在慢慢转，世界轴的 W 会变成横走甚至倒走。
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = -fz, rz = fx;
    let mvx = 0, mvz = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) { mvx += fx; mvz += fz; }
    if (keys.has('KeyS') || keys.has('ArrowDown')) { mvx -= fx; mvz -= fz; }
    if (keys.has('KeyD') || keys.has('ArrowRight')) { mvx += rx; mvz += rz; }
    if (keys.has('KeyA') || keys.has('ArrowLeft')) { mvx -= rx; mvz -= rz; }
    if (mvx || mvz) {
      // 斜走不该比直走快；横纵共用同一个步长，否则 45° 输入会走成 54°
      const ml = Math.hypot(mvx, mvz);
      cam.panX = clampN(cam.panX + (mvx / ml) * fwdSpd, RANGE.side[0], RANGE.side[1]);
      cam.panZ = clampN(cam.panZ + (mvz / ml) * fwdSpd, RANGE.fwd[0], RANGE.fwd[1]);
    }
    if (keys.has('KeyE')) cam.panY = clampN(cam.panY + liftSpd, RANGE.lift[0], RANGE.lift[1]);
    if (keys.has('KeyQ')) cam.panY = clampN(cam.panY - liftSpd, RANGE.lift[0], RANGE.lift[1]);
    if (keys.size) markInput();

    // 轨道中心跟着地形走：礁坡在 z=-24 一带抬到 1.6m，中心钉死会让相机
    // 贴着沙面爬
    const tx = TARGET.x + cam.panX, tz = TARGET.z + cam.panZ;
    const ty = TARGET.y + cam.panY + (heightAt(tx, tz) - GROUND0);
    const cp = Math.cos(pitch);
    let ex = tx + Math.sin(yaw) * cam.dist * cp;
    let ez = tz + Math.cos(yaw) * cam.dist * cp;
    let ey = ty - Math.sin(pitch) * cam.dist;

    // 碰撞：不穿沙地、不破水面、不钻珊瑚
    ey = Math.max(ey, heightAt(ex, ez) + 0.85);
    const ctop = colonyTopAt(ex, ez);
    if (ctop > -1e8) ey = Math.max(ey, ctop + 0.18);
    ey = Math.min(ey, SURFACE_Y - 0.35);

    camera.position.set(ex, ey, ez);
    camera.lookAt(tx, ty, tz);

    if (photoMode) {
      // ?pan 也叠加到固定机位上：验收边界时要能「站在参考机位上往后走 26m 看」
      _panOff.set(cam.panX, cam.panY + (heightAt(PHOTO.pos.x + cam.panX, PHOTO.pos.z + cam.panZ) - GROUND0), cam.panZ);
      camera.position.copy(PHOTO.pos).add(_panOff);
      camera.lookAt(_lookTmp.copy(PHOTO.look).add(_panOff));
    }
  }

  // ── 帧更新 ──────────────────────────────────────────────────────
  // t 由外部时钟给（ghibli-ride 的 storyTime），dt=0 表示冻结（?t= 截图）
  function update(t, dt = 0) {
    if (!built) return;
    shared.uTime.value = t;
    shared.uCamPos.value.copy(camera.position);
    updateCamera(dt);
    // 光柱场跟着相机平移：光束是竖直的平行光，钉死在场景某处的话，
    // 相机一离开默认机位就一根都看不到
    parts.shafts.position.set(camera.position.x, 0, camera.position.z);
    fish.update(t);
  }

  function render(t) {
    if (post) post.render(t);
  }

  function resize(w, h) {
    if (!built) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      return;
    }
    const pr = renderer.getPixelRatio();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // 场景 RT 走像素预算，不跟 DPR 走：珊瑚材质每像素 ~10 次噪声采样 + 两次焦散网，
    // 实测帧率与渲染像素数近乎线性（0.8M→60fps、3.2M→38、13.9M→20，与窗口大小无关）。
    // 后处理（bloom/grade）在全分辨率下几乎免费，所以只压场景 RT，最后一遍 grade
    // 仍输出到 canvas 全尺寸——观感代价只是场景略软，远小于整条链降分辨率。
    const prSea = Math.min(pr, Math.sqrt(SEA_PIXEL_BUDGET / Math.max(w * h, 1)));
    post.setSize(Math.floor(w * prSea), Math.floor(h * prSea));
  }

  function dispose() {
    unbindInput();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m.dispose();
      }
    });
    post?.dispose();
    scene.clear();
    CG.clear();
    pts.clear();
    keys.clear();
    // dispose() 只放掉 GPU 那份，顶点 TypedArray 还挂在 parts / 窗口钩子上：
    // 上浮是一次整页跳转（单程票），不把 JS 这侧也交出去，bfcache 快照里
    // 会继续钉住 178MB 顶点缓冲，下一次入海就是两份海底一起算。
    for (const k of Object.keys(parts)) delete parts[k];
    layout = [];
    bommies = [];
    try { delete window.__sea; } catch { /* 别处还挂着就算了 */ }
    post = null;
    fish = null;
    built = false;
  }

  // QA 钩子（截图工具读相机/场景）
  const expose = () => {
    window.__sea = { scene, camera, cam, parts, update, render, resize, dispose, lowMem: LOW_MEM };
  };

  return {
    get built() { return built; },
    get scene() { return scene; },
    get camera() { return camera; },
    get cam() { return cam; },
    build,
    update,
    render,
    resize,
    dispose,
    expose,
  };
}
