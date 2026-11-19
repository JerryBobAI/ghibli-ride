// 相机：一台自由游走相机 + 底层呼吸。
//
// 旧模型是「环绕偏移 + 停手 1.2 s 指数归位」，可动机位被锁在 x ±26 m、z 28..310 m
// 的一条走廊里：村庄（z ≈ -14）永远在 40 m 之外，按下 W 拉近一点，松手 1.2 s 又被弹回
// 原位；A/D 只能左右晃 26 m，俯仰只有 -12°..46°。地面片是 3600 × 3000，外围还布了
// 四座卫星村舍——可这些都走不到，所以「空间狭窄」的根源在相机，不在场景。
//
// 现在位置持久、WASD / 四方向键真的走位、R 回默认画框。
// 仍然成立的判据（threejs-photoreal/references/camera-input.md）：
// ① 底层呼吸不被手打断，手只叠一层视角偏移；
// ② 设备只认事件形状（ctrlKey = 捏合 / 整数 deltaY = 滚轮 / 小数 delta = 触控板）；
// ③ 步长按场景可达范围归一，不写死像素系数；
// ④ 移动键按帧累加，不做「按一下走一步」。

import * as THREE from '../vendor/three.module.js';
import { heightAt } from './terrain.js';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sgn = (x) => (x < 0 ? -1 : 1);

// —— 游走框 ——
// 地面片 3600 × 3000（x ±1800 / z ±1500）；天穹跟着相机平移（main.js 每帧同步 x/z），
// 所以机位跑多远都不会把画好的天空甩在身后。
// 北界停在第一道山幕（z = -95）前 27 m——再往北就贴到那张竖着画的山幕上了。
// 南界停在 z = 720 那道山幕之前；东西两翼留给环形山幕（半径 1300）兜住视线。
const ROAM = { x: [-760, 760], z: [-68, 690], yMin: 2.6, yMax: 240 };

// 走路速度：最近的山脚 95 m，最远的环形山 1300 m。26 m/s 从村口走到外野约 20 s，
// 慢走看得清笔触，按住 Shift 又够拉开距离
const WALK_SPEED = 26;
const WALK_SHIFT = 3.0;
// 滚轮一格（整数 deltaY）= 沿视线水平前进/后退一档
const DOLLY_NOTCH = 11;
// 单次事件最多认 6 格：一次惯性滑动能报出几百，不钳会一帧穿过整个村
const DOLLY_MAX_NOTCH = 6;
// 一屏宽的拖拽 ≈ 转 1.05 个水平视角
const LOOK_FRAC = 1.05;
// 平移视点：一屏宽 ≈ 0.25 个游走宽度（≈380 m）
const PAN_FRAC = 0.25;
// 捏合（ctrlKey 滚轮 / 双指张开）按增量比例，单次钳住，大跨度手势也不会一帧飞走
const PINCH_K = 0.06;
const PINCH_PX = 10;
const TURN_DUR = 0.9;          // R 回默认画框的补间时长

const PITCH_MIN = -70 * D2R, PITCH_MAX = 82 * D2R;

export class CameraRig {
  constructor(camera, spec) {
    this.camera = camera;
    const s = spec.camera;
    this.home = new THREE.Vector3(
      s.position?.[0] ?? 0,
      s.position?.[1] ?? 16,
      s.position?.[2] ?? 70,
    );
    // 略微抬头：把星空和涡旋带进首屏（spec 的 target 算出来是 -3.6°，画面就成了纯地面）
    this.homePitch = 6.3 * D2R;
    this.homeYaw = 0;
    // 竖屏横向只有 ~38°，月亮（az +22°）会被裁到画外；机位略向右偏一点把它带进构图
    this.portraitYaw = (s.portraitYawDeg || 0) * D2R;

    this.pos = this.home.clone();
    this.yaw = this.homeYaw;
    this.pitch = this.homePitch;

    this.autoT = 0;              // 呼吸自己的时钟：Space 暂停时不前进，恢复时无跳变
    this.hold = false;
    this.trans = null;           // R 复位补间
    this.keys = new Set();

    this.touch = new Map();      // pointerId → { x, y }：每根手指各存各的，接力不补跳
    this.pinch = null;           // { d0, dPrev, active, cx, cy }
    this.mousePt = null;
    this.mouseBtn = 0;           // 0 未按 / 1 转视角 / 2 平移
    this.lastInput = -1e9;       // 只给调试脚本用（旧版靠它判归位，现在不参与逻辑）

    this._bind();
    this._bindKeys();
  }

  // —— 步长：一律从场景自己的可达范围反推（改范围只改一个常量）——
  _lookPerPxX() {
    const hf = 2 * Math.atan(Math.tan((this.camera.fov * D2R) / 2) * Math.max(this.camera.aspect, 0.3));
    return (hf * LOOK_FRAC) / Math.max(window.innerWidth, 360);
  }
  _lookPerPxY() {
    return ((this.camera.fov * D2R) * LOOK_FRAC) / Math.max(window.innerHeight, 360);
  }
  _panPerPx(axis) {
    const span = axis === 'x' ? ROAM.x[1] - ROAM.x[0] : ROAM.z[1] - ROAM.z[0];
    return (span * PAN_FRAC) / Math.max(axis === 'x' ? window.innerWidth : window.innerHeight, 360);
  }

  _markInput() { this.lastInput = performance.now(); }

  _dir(yaw, pitch) {
    const cp = Math.cos(pitch);
    return new THREE.Vector3(Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
  }

  _bindKeys() {
    const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;   // ⌘R 之类留给浏览器
      if (MOVE.includes(e.code)) {
        this.keys.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
        this._markInput();
        return;
      }
      if (e.repeat) return;
      if (e.code === 'Space') { e.preventDefault(); this.hold = !this.hold; }
      else if (e.code === 'KeyR') this._resetView();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // 切走窗口要清键：alt-tab 期间松手，keyup 永远收不到，回来会一直往前走。
    // 但页面的 blur / visibilitychange 在某些环境里会在第一下按键前后假触发一次，
    // 直接清会把刚按下的键当成已松开；延迟 200 ms 清、期间收到 focus 就撤销，
    // 人真切走时不会 200 ms 就回来。
    let blurTimer = 0;
    window.addEventListener('blur', () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => this.keys.clear(), 200);
    });
    window.addEventListener('focus', () => clearTimeout(blurTimer));
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });
  }

  // R：0.9 s 补间回默认画框（位置 + 视线一起插值，观感是零跳切）
  _resetView() {
    this.keys.clear();
    this.trans = {
      t: 0,
      p0: this.pos.clone(),
      d0: this._dir(this.yaw, this.pitch),
      p1: this.home.clone(),
      d1: this._dir(this.homeYaw, this.homePitch),
    };
  }

  _bind() {
    const el = this.camera.userData.dom || document.body;
    el.style.touchAction = 'none';
    // 右键拖拽用来平移，但不该在松手时弹出系统菜单
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      if (e.pointerType === 'mouse') {
        // 鼠标键自己记：触屏按着屏幕时触控板划一下不该把视角转掉
        this.mouseBtn = (e.button === 2 || (e.button === 0 && e.altKey)) ? 2 : e.button === 0 ? 1 : 0;
        this.mousePt = { x: e.clientX, y: e.clientY };
        return;
      }
      // 触屏：每根 pointer 都要处理，否则双指永远凑不齐；down 不刷时间戳
      this.touch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touch.size === 2) {
        const [a, b] = [...this.touch.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.pinch = { d0: d, dPrev: d, active: false, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        const p = this.mousePt;
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (!this.mouseBtn) return;           // 悬停不算输入
        if (this.mouseBtn === 1) this._look(dx, dy);
        else this._pan(dx, dy);
        this._markInput();
        return;
      }

      const p = this.touch.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this._markInput();

      if (this.pinch && this.touch.size === 2) {
        const [a, b] = [...this.touch.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        if (!this.pinch.active && Math.abs(d - this.pinch.d0) > PINCH_PX) this.pinch.active = true;
        if (this.pinch.active) {
          // 张开 = 前进（拉近）；单帧钳 0.9–1.1，大跨度手势也不会一帧跳完
          const k = clamp(d / this.pinch.dPrev, 0.9, 1.1);
          this._dolly(Math.log(k) * 42);
          // 双指整体拖 = 平移视点
          this._pan(cx - this.pinch.cx, cy - this.pinch.cy);
        }
        this.pinch.dPrev = d; this.pinch.cx = cx; this.pinch.cy = cy;
        return;
      }

      this._look(dx, dy);
    });

    const end = (e) => {
      if (e.pointerType === 'mouse') { this.mouseBtn = 0; this.mousePt = null; return; }
      this.touch.delete(e.pointerId);
      if (this.touch.size < 2) this.pinch = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    // 滚轮 / 触控板：先判形状，再判动作
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dm = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
      const dx = clamp(e.deltaX * dm, -160, 160);
      const dy = clamp(e.deltaY * dm, -160, 160);

      if (e.ctrlKey) {
        // 捏合（Chrome/Safari 都把触控板捏合报成 ctrl+wheel）：增量比例
        this._dolly(-dy * PINCH_K);
      } else if (e.metaKey || e.altKey) {
        // ⌘/⌥ + 双指 = 平移视点
        this._pan(dx, dy);
      } else if (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50) {
        // 真鼠标滚轮：符号步进，一格一档
        const notches = clamp(Math.abs(dy) / 100, 1, DOLLY_MAX_NOTCH);
        this._dolly(-sgn(dy) * notches * DOLLY_NOTCH);
      } else {
        // 触控板双指：转视角（Sketchfab 式，不是滚轮别名）
        this._look(dx, dy);
      }
      this._markInput();
    }, { passive: false });
  }

  // 转视角：拖右 = 世界右移（视线左转），拖下 = 抬头
  _look(dx, dy) {
    this.yaw -= dx * this._lookPerPxX();
    this.pitch = clamp(this.pitch + dy * this._lookPerPxY(), PITCH_MIN, PITCH_MAX);
  }

  // 平移视点：横向沿「右向量」走，纵向改高度。
  // 两个符号都是「抓画框」：手指往右拖，画面跟着右移（机位左移），不是反着走
  _pan(dx, dy) {
    const s = -dx * this._panPerPx('x');
    this.pos.x += Math.cos(this.yaw) * s;
    this.pos.z += Math.sin(this.yaw) * s;
    this.pos.y += dy * this._panPerPx('y');
    this._clampPos();
  }

  // 沿视线的水平方向前/后（滚轮、捏合）
  _dolly(step) {
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += -Math.cos(this.yaw) * step;
    this._clampPos();
  }

  _clampPos() {
    this.pos.x = clamp(this.pos.x, ROAM.x[0], ROAM.x[1]);
    this.pos.z = clamp(this.pos.z, ROAM.z[0], ROAM.z[1]);
    // 眼位不能钻进地里；下限也挡住「贴着地面看穿地形背面」
    const floor = Math.max(ROAM.yMin, heightAt(this.pos.x, this.pos.z) + 2.4);
    this.pos.y = clamp(this.pos.y, floor, ROAM.yMax);
  }

  setAspect(aspect) {
    const nextYaw = aspect < 1.05 ? this.portraitYaw : 0;
    // 只在「还没动过」时跟着切换，否则拖窗口会把用户转到一半的视角掰回去
    if (Math.abs(this.yaw - this.homeYaw) < 1e-6) this.yaw = nextYaw;
    this.homeYaw = nextYaw;
  }

  // —— 键盘走位：W/S 前后、A/D 横移、Q/E 升降，全部按帧累加 ——
  _updateWalk(dt) {
    const has = (c) => this.keys.has(c);
    const shift = (has('ShiftLeft') || has('ShiftRight')) ? WALK_SHIFT : 1;
    const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    // 右向量只由 yaw 算：跟着俯仰算出来的「右」会按 cos(pitch) 缩短
    const rx = Math.cos(this.yaw), rz = Math.sin(this.yaw);

    let dx = 0, dz = 0, dy = 0;
    if (has('KeyW') || has('ArrowUp')) { dx += fx; dz += fz; }
    if (has('KeyS') || has('ArrowDown')) { dx -= fx; dz -= fz; }
    if (has('KeyD') || has('ArrowRight')) { dx += rx; dz += rz; }
    if (has('KeyA') || has('ArrowLeft')) { dx -= rx; dz -= rz; }
    if (has('KeyE')) dy += 1;
    if (has('KeyQ')) dy -= 1;

    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const sp = (WALK_SPEED * shift * dt) / len;
    this.pos.x += dx * sp;
    this.pos.y += dy * sp;
    this.pos.z += dz * sp;
    this._clampPos();
    this._markInput();
  }

  update(dt, t) {
    // R 复位补间
    if (this.trans) {
      this.trans.t += dt / TURN_DUR;
      const u = Math.min(1, this.trans.t);
      const e = u * u * (3 - 2 * u);
      const p = this.trans.p0.clone().lerp(this.trans.p1, e);
      const d = this.trans.d0.clone().lerp(this.trans.d1, e).normalize();
      this.camera.position.copy(p);
      this.camera.lookAt(p.clone().add(d.multiplyScalar(1000)));
      if (u >= 1) {
        this.pos.copy(this.home);
        this.yaw = this.homeYaw;
        this.pitch = this.homePitch;
        this.trans = null;
      }
      return;
    }

    this._updateWalk(dt);

    // 底层自动运动：极慢的镜头呼吸。Space 暂停时时钟不前进，恢复无跳变。
    if (!this.hold) this.autoT += dt;
    const at = this.autoT;
    const yaw = this.yaw + 0.028 * Math.sin(at * 0.052);
    const pitch = clamp(this.pitch + 0.009 * Math.sin(at * 0.037 + 1.2), PITCH_MIN, PITCH_MAX);

    const cp = Math.cos(pitch);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(
      this.pos.x + Math.sin(yaw) * cp * 1000,
      this.pos.y + Math.sin(pitch) * 1000,
      this.pos.z - Math.cos(yaw) * cp * 1000,
    );
  }
}
