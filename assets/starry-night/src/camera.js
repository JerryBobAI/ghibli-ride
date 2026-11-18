// 相机：底层呼吸 + 手动叠加偏移（停手 1.2 s 后指数归位）+ 键盘全套 + F 漫游模式。
// 模型与判据全部照 threejs-photoreal/references/camera-input.md：
// ① 底层时钟不被手打断，手动只叠一层偏移；
// ② 衰减只看时间戳——不加 !dragging 门（手指搭屏不动是双手握持常态，也必须归位）；
// ③ markInput 记在 move 上，不记在 down 上（只点一下不拖不该推迟归位）；
// ④ 鼠标键状态自己存 mouseBtn，不借触屏的拖拽状态（二合一笔记本实锤）；
// ⑤ 步长一律按场景可达范围归一，不写死像素系数；
// ⑥ 设备只认事件形状（ctrlKey=捏合 / 整数 deltaY=滚轮 / 小数 delta=触控板）；
// ⑦ 环绕模式里任何移动键都只叠偏移、绝不切模式——切模式是一次性显式动作（F / Esc）。

import * as THREE from '../vendor/three.module.js';
import { heightAt } from './terrain.js';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sgn = (x) => (x < 0 ? -1 : 1);

// 一屏的累计手势 ≈ 走完整个可用范围（技能 §二「步长按场景尺度归一」）
const RANGE_FRAC = 1.1;
// 双指整体拖 / 修饰键平移的可达范围（米）：够挪构图，又不至于把眼位推出景
const PAN_LIMIT = { x: 5.0, y: 2.6 };
// 滚轮一格走一档（符号步进）、捏合按增量比例——两者手感本来就不同（技能 §二）
const WHEEL_STEP = 0.13;
const PINCH_K = 0.010;
// 单步钳：一次惯性滑动能到几百，不钳会瞬间穿过整条轨道（技能 §五）
const WHEEL_CLAMP = 160;
// 捏合要真的动起来才算：10 px 阈值，否则「两次快速单击」会被读成抖了一下（技能 §三）
const PINCH_PX = 10;

// 键盘速率一律按帧累加（技能 §二「别做成按一下走一步」），同样按可达范围归一：
const KEY_DOLLY_RATE = 0.45;   // log 空间 / 秒：约 3 s 走完推拉全长
const KEY_PAN_RATE = 0.7;      // 屏/秒：约 1.4 s 走完平移全长
const KEY_LIFT_RATE = 0.7;
// 漫游（自由模式）
const FLY_SPEED = 14;          // m/s
const FLY_SHIFT = 2.7;         // 技能 §二：Shift ×2.7
const FLY_BOUNDS = { x: 380, z: [-55, 128], yMin: 3, yMax: 82 };
const TURN_DUR = 0.9;          // 漫游回环绕的补间时长

export class CameraRig {
  constructor(camera, spec) {
    this.camera = camera;
    const s = spec.camera;
    this.eyeX = s.position?.[0] ?? 0;
    this.eyeY = s.position?.[1] ?? 16;
    this.sceneZ = s.target?.[2] ?? -10;
    // 竖屏横向只有 ~38°，月亮（az +22°）会被裁到画外；机位略向右偏一点把它带进构图
    this.portraitYaw = (s.portraitYawDeg || 0) * D2R;
    this.baseYaw = 0;
    this.basePitch = 6.3 * D2R;
    this.baseDist = 80;
    this.yawLimit = (s.yawLimitDeg || 26) * D2R;
    this.pitchMin = (s.pitchRangeDeg?.[0] ?? -4) * D2R;
    this.pitchMax = (s.pitchRangeDeg?.[1] ?? 20) * D2R;
    this.distRange = s.distRange || [46, 118];

    // 手动叠加量
    this.oYaw = 0; this.oPitch = 0; this.oDist = 1;
    this.panX = 0; this.panY = 0;
    this.lastInput = -1e9;
    this.autoT = 0;              // 呼吸自己的时钟：Space 暂停时不前进，恢复时无跳变
    this.hold = false;
    this._pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };

    // 漫游模式
    this.mode = 'orbit';         // 'orbit' | 'fly'
    this.fly = { x: this.eyeX, y: this.eyeY, z: this.sceneZ + this.baseDist, yaw: 0, pitch: this.basePitch };
    this.trans = null;           // 回环绕的补间
    this.keys = new Set();

    this.touch = new Map();      // pointerId → { x, y }：每根手指各存各的，接力不补跳
    this.pinch = null;           // { d0, dPrev, active, cx, cy }
    this.mousePt = null;
    this.mouseBtn = 0;           // 0 未按 / 1 转视角 / 2 平移

    this._bind();
    this._bindKeys();
  }

  // —— 步长：一律从场景自己的可达范围反推（改范围只改一个常量）——
  _yawPerPx() { return (this.yawLimit * 2 * RANGE_FRAC) / Math.max(window.innerWidth, 360); }
  _pitchPerPx() { return ((this.pitchMax - this.pitchMin) * RANGE_FRAC) / Math.max(window.innerHeight, 360); }
  _panPerPx(axis) { return (PAN_LIMIT[axis] * 2 * RANGE_FRAC) / Math.max(axis === 'x' ? window.innerWidth : window.innerHeight, 360); }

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
        if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
        if (!e.repeat) this._markInput();
      }
      if (e.repeat) return;
      if (e.code === 'Space') { e.preventDefault(); this.hold = !this.hold; }
      else if (e.code === 'KeyR') this._resetView();
      else if (e.code === 'KeyF' || e.code === 'Escape') this.toggleMode();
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

  // R：环绕里清偏移回默认构图；漫游里回环绕
  _resetView() {
    if (this.mode === 'fly') { this.toggleMode(); return; }
    this.oYaw = 0; this.oPitch = 0; this.oDist = 1; this.panX = 0; this.panY = 0;
    this.lastInput = -1e9;
  }

  // F / Esc：环绕 ⇄ 漫游。切模式是唯一会打断底层运动的动作（技能 §二）。
  toggleMode() {
    if (this.trans) return;
    if (this.mode === 'orbit') {
      // 环绕 → 漫游：从当前姿态接手，零跳切
      const p = this._pose;
      this.fly.x = p.x; this.fly.y = p.y; this.fly.z = p.z;
      this.fly.yaw = p.yaw; this.fly.pitch = p.pitch;
      this.oYaw = 0; this.oPitch = 0; this.panX = 0; this.panY = 0;
      this.mode = 'fly';
      this._markInput();
      return;
    }
    // 漫游 → 环绕：本场景的环绕基准是固定机位，反解 yaw/dist 会把眼位拽回原点；
    // 改用 0.9 s 补间（位置 + 视线方向一起插值），观感同样是零跳切。
    const home = new THREE.Vector3(this.eyeX, this.eyeY, this.sceneZ + this.baseDist);
    this.trans = {
      t: 0,
      p0: new THREE.Vector3(this.fly.x, this.fly.y, this.fly.z),
      d0: this._dir(this.fly.yaw, this.fly.pitch),
      p1: home,
      d1: this._dir(this.baseYaw, this.basePitch),
    };
    this.mode = 'orbit';
    this.oYaw = 0; this.oPitch = 0; this.oDist = 1; this.panX = 0; this.panY = 0;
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
        if (this.mode === 'fly' || this.mouseBtn === 1) this._look(dx, dy);
        else {
          this.panX -= dx * this._panPerPx('x');
          this.panY += dy * this._panPerPx('y');
        }
        this._markInput();
        this._clampOffsets();
        return;
      }

      const p = this.touch.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this._markInput();                      // 记在 move 上

      if (this.pinch && this.touch.size === 2) {
        const [a, b] = [...this.touch.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        if (!this.pinch.active && Math.abs(d - this.pinch.d0) > PINCH_PX) this.pinch.active = true;
        if (this.pinch.active) {
          // 张开 = 拉近；单帧钳 0.9–1.1，大跨度手势也不会一帧跳完
          const k = clamp(d / this.pinch.dPrev, 0.9, 1.1);
          if (this.mode === 'fly') this._walkAlong(-Math.log(k) * 12);
          else this.oDist /= k;
          if (this.mode !== 'fly') {
            this.panX -= (cx - this.pinch.cx) * this._panPerPx('x');
            this.panY += (cy - this.pinch.cy) * this._panPerPx('y');
          }
        }
        this.pinch.dPrev = d; this.pinch.cx = cx; this.pinch.cy = cy;
        this._clampOffsets();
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
      const dx = clamp(e.deltaX * dm, -WHEEL_CLAMP, WHEEL_CLAMP);
      const dy = clamp(e.deltaY * dm, -WHEEL_CLAMP, WHEEL_CLAMP);

      if (e.ctrlKey) {
        // 捏合（Chrome/Safari 都把触控板捏合报成 ctrl+wheel）：增量比例
        if (this.mode === 'fly') this._walkAlong(-dy * 0.08);
        else this.oDist *= Math.exp(dy * PINCH_K);
      } else if (e.metaKey || e.altKey) {
        // ⌘/⌥ + 双指 = 升降 / 平移视点
        this.panY -= dy * this._panPerPx('y');
        this.panX += dx * this._panPerPx('x');
      } else if (this.mode === 'fly') {
        // 漫游里滚轮 = 沿视线前后（技能 §二 自由模式）
        this._walkAlong(-dy * 0.08);
      } else if (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50) {
        // 真鼠标滚轮：符号步进，一格一档
        this.oDist *= Math.exp(sgn(e.deltaY) * WHEEL_STEP);
      } else {
        // 触控板双指：转视角（Sketchfab 式，不是滚轮别名）
        this._look(dx, dy);
      }
      this._markInput();
      this._clampOffsets();
    }, { passive: false });
  }

  // 转视角：环绕里是「抓画框」的叠加偏移，漫游里直接改姿态、不衰减
  _look(dx, dy) {
    if (this.mode === 'fly') {
      this.fly.yaw -= dx * this._yawPerPx();
      // 自由相机 pitch 一律夹 ±74°（技能 §二：到 ±90° 附近走极端会翻画面）
      this.fly.pitch = clamp(this.fly.pitch + dy * this._pitchPerPx(), -74 * D2R, 74 * D2R);
      return;
    }
    this.oYaw -= dx * this._yawPerPx();
    this.oPitch += dy * this._pitchPerPx();
    this._clampOffsets();
  }

  setAspect(aspect) {
    this.baseYaw = aspect < 1.05 ? this.portraitYaw : 0;
  }

  _clampOffsets() {
    this.oYaw = clamp(this.oYaw, -this.yawLimit, this.yawLimit);
    this.oPitch = clamp(this.oPitch, this.pitchMin - this.basePitch, this.pitchMax - this.basePitch);
    const d = this.baseDist * this.oDist;
    this.oDist = clamp(d, this.distRange[0], this.distRange[1]) / this.baseDist;
    this.panX = clamp(this.panX, -PAN_LIMIT.x, PAN_LIMIT.x);
    this.panY = clamp(this.panY, -PAN_LIMIT.y, PAN_LIMIT.y);
  }

  // 漫游里沿视线前后（负 = 后退）
  _walkAlong(step) {
    const d = this._dir(this.fly.yaw, this.fly.pitch);
    this.fly.x += d.x * step;
    this.fly.y += d.y * step;
    this.fly.z += d.z * step;
    this._clampFly();
  }

  _clampFly() {
    this.fly.x = clamp(this.fly.x, -FLY_BOUNDS.x, FLY_BOUNDS.x);
    // 不能穿过第一道山幕（z=-95），也不退到相机起点之外
    this.fly.z = clamp(this.fly.z, FLY_BOUNDS.z[0], FLY_BOUNDS.z[1]);
    const floor = Math.max(FLY_BOUNDS.yMin, heightAt(this.fly.x, this.fly.z) + 2.2);
    this.fly.y = clamp(this.fly.y, floor, FLY_BOUNDS.yMax);
  }

  _updateFly(dt) {
    const has = (c) => this.keys.has(c);
    const shift = (has('ShiftLeft') || has('ShiftRight')) ? FLY_SHIFT : 1;
    const cp = Math.cos(this.fly.pitch);
    const fx = Math.sin(this.fly.yaw) * cp, fy = Math.sin(this.fly.pitch), fz = -Math.cos(this.fly.yaw) * cp;
    // 右向量只由 yaw 算：跟着俯仰算出来的「右」会按 cos(pitch) 缩短（技能 §四）
    const rx = Math.cos(this.fly.yaw), rz = Math.sin(this.fly.yaw);

    let dx = 0, dy = 0, dz = 0;
    if (has('KeyW') || has('ArrowUp')) { dx += fx; dy += fy; dz += fz; }
    if (has('KeyS') || has('ArrowDown')) { dx -= fx; dy -= fy; dz -= fz; }
    if (has('KeyD') || has('ArrowRight')) { dx += rx; dz += rz; }
    if (has('KeyA') || has('ArrowLeft')) { dx -= rx; dz -= rz; }
    if (has('KeyE')) dy += 1;
    if (has('KeyQ')) dy -= 1;

    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) {
      const sp = FLY_SPEED * shift * dt;
      this.fly.x += (dx / len) * sp;
      this.fly.y += (dy / len) * sp;
      this.fly.z += (dz / len) * sp;
      this._clampFly();
      this._markInput();
    }

    const p = new THREE.Vector3(this.fly.x, this.fly.y, this.fly.z);
    this.camera.position.copy(p);
    this.camera.lookAt(p.add(this._dir(this.fly.yaw, this.fly.pitch).multiplyScalar(1000)));
    this._pose = { x: this.fly.x, y: this.fly.y, z: this.fly.z, yaw: this.fly.yaw, pitch: this.fly.pitch };
  }

  update(dt, t) {
    // 回环绕的补间
    if (this.trans) {
      this.trans.t += dt / TURN_DUR;
      const u = Math.min(1, this.trans.t);
      const e = u * u * (3 - 2 * u);
      const p = this.trans.p0.clone().lerp(this.trans.p1, e);
      const d = this.trans.d0.clone().lerp(this.trans.d1, e).normalize();
      this.camera.position.copy(p);
      this.camera.lookAt(p.clone().add(d.multiplyScalar(1000)));
      this._pose = { x: p.x, y: p.y, z: p.z, yaw: this.baseYaw, pitch: this.basePitch };
      if (u >= 1) this.trans = null;
      return;
    }
    if (this.mode === 'fly') { this._updateFly(dt); return; }

    // —— 键盘：环绕里所有移动键都只叠偏移，绝不切模式（技能 §二）——
    const has = (c) => this.keys.has(c);
    const kFwd = has('KeyW') || has('ArrowUp');
    const kBack = has('KeyS') || has('ArrowDown');
    const kLeft = has('KeyA') || has('ArrowLeft');
    const kRight = has('KeyD') || has('ArrowRight');
    const kUp = has('KeyE'), kDown = has('KeyQ');
    if (kFwd || kBack || kLeft || kRight || kUp || kDown) {
      if (kFwd) this.oDist *= Math.exp(-dt * KEY_DOLLY_RATE);
      if (kBack) this.oDist *= Math.exp(dt * KEY_DOLLY_RATE);
      // A/D 是「机位横移」，不是「抓画框」：按 D 视点往右走，画面内容相应左滑
      if (kLeft) this.panX -= PAN_LIMIT.x * KEY_PAN_RATE * dt;
      if (kRight) this.panX += PAN_LIMIT.x * KEY_PAN_RATE * dt;
      if (kUp) this.panY += PAN_LIMIT.y * KEY_LIFT_RATE * dt;
      if (kDown) this.panY -= PAN_LIMIT.y * KEY_LIFT_RATE * dt;
      this._clampOffsets();
      this._markInput();
    }

    // 归位只看时间戳：手指搭在屏幕上不动（拖拽中但没在动）也算停手。
    if (performance.now() - this.lastInput > 1200) {
      const k = Math.exp(-dt / 0.65);
      this.oYaw *= k; this.oPitch *= k;
      this.oDist = 1 + (this.oDist - 1) * k;
      this.panX *= k; this.panY *= k;
      if (Math.abs(this.oYaw) < 2e-3) this.oYaw = 0;
      if (Math.abs(this.oPitch) < 2e-3) this.oPitch = 0;
      if (Math.abs(this.oDist - 1) < 2e-3) this.oDist = 1;
      if (Math.abs(this.panX) < 2e-3) this.panX = 0;
      if (Math.abs(this.panY) < 2e-3) this.panY = 0;
    }

    // 底层自动运动：极慢的镜头呼吸。Space 暂停时时钟不前进，恢复无跳变。
    if (!this.hold) this.autoT += dt;
    const at = this.autoT;
    const autoYaw = 0.03 * Math.sin(at * 0.052);
    const autoPitch = 0.010 * Math.sin(at * 0.037 + 1.2);
    const autoDist = 1 + 0.018 * Math.sin(at * 0.021 + 0.6);

    const yaw = this.baseYaw + autoYaw + this.oYaw;
    const pitch = clamp(this.basePitch + autoPitch + this.oPitch, this.pitchMin, this.pitchMax);
    const dist = clamp(this.baseDist * autoDist * this.oDist, this.distRange[0], this.distRange[1]);

    const ex = this.eyeX + this.panX;
    const ey = this.eyeY + this.panY;
    const ez = this.sceneZ + dist;

    this.camera.position.set(ex, ey, ez);
    const cp = Math.cos(pitch);
    this.camera.lookAt(
      ex + Math.sin(yaw) * cp * 1000,
      ey + Math.sin(pitch) * 1000,
      ez - Math.cos(yaw) * cp * 1000,
    );
    this._pose = { x: ex, y: ey, z: ez, yaw, pitch };
  }
}
