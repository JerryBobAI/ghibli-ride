// 礁盘杂物：贝壳 / 白色卵石 / 碎珊瑚砾 / 海星 / 海胆
// 全部合并进一个 BufferGeometry（1 draw call），与珊瑚共用同一套水下材质。
//
// 分布律（不是「撒盐」，是真实礁盘上拍得到的样子）：
//   1. 成簇不成片 —— 低频噪声调制密度，大片净沙和密集碎屑带交替
//   2. 与珊瑚覆盖负相关 —— 珊瑚丛底下几乎没大件杂物（被挡光+被覆盖）
//   3. 重尾尺寸分布 —— 小碎屑极多、大贝壳极少（幂律，不是均匀分布）
//   4. 半埋 —— 下沉 20-45%，全躺在沙面上是「塑料玩具感」的最大来源
//   5. 朝向导 —— 贝壳凹面朝上平躺、海星贴地、海胆直立、卵石翻滚角任意
import * as THREE from 'three';
import { mulberry32, fbm, smoothstep, clamp } from './rng.js?v=20261118f';
import { heightAt } from './seabed.js?v=20261118f';
import { makeMaterial } from './water.js?v=20261118e';

const SEED = 91277;

function makeBuilder() {
  return {
    pos: [], nrm: [], col: [], ao: [],
    vert(p, n, c, a) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.col.push(c[0], c[1], c[2]);
      this.ao.push(a);
    },
    tri(a, b, c, col, ao) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      const n = [nx / l, ny / l, nz / l];
      this.vert(a, n, col, ao); this.vert(b, n, col, ao); this.vert(c, n, col, ao);
    },
    build() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      geo.setAttribute('aAO', new THREE.Float32BufferAttribute(this.ao, 1));
      return geo;
    },
  };
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// 把模板几何按 位置/欧拉/缩放 拍进合并缓冲
function emit(B, g, pos, eul, scl, col, ao) {
  _e.set(eul[0], eul[1], eul[2]);
  _q.setFromEuler(_e);
  _m4.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s.set(scl[0], scl[1], scl[2]));
  _nm.getNormalMatrix(_m4);
  const P = g.attributes.position, N = g.attributes.normal;
  for (let i = 0; i < P.count; i++) {
    _v.fromBufferAttribute(P, i).applyMatrix4(_m4);
    B.pos.push(_v.x, _v.y, _v.z);
    _v.fromBufferAttribute(N, i).applyMatrix3(_nm).normalize();
    B.nrm.push(_v.x, _v.y, _v.z);
    B.col.push(col[0], col[1], col[2]);
    B.ao.push(ao);
  }
}

// ---- 模板几何 ----
const GEO = {};
function initGeo() {
  if (GEO.pebble) return;
  // 小碎屑用 20 面的粗球：3cm 的石头在画面上只有几像素，80 面纯属浪费（2.4 万颗 = 560 万顶点）
  GEO.pebble = new THREE.IcosahedronGeometry(1, 0);
  GEO.stone = new THREE.IcosahedronGeometry(1, 1);
  // Cylinder/Cone 是索引几何，emit 逐顶点拍平必须先去索引
  GEO.rubble = new THREE.CylinderGeometry(0.72, 1.0, 1.0, 5, 1, false).toNonIndexed();
  GEO.shard = new THREE.CylinderGeometry(1.0, 0.55, 1.0, 3, 1, false).toNonIndexed();
  GEO.shell = shellGeo();
  GEO.star = starGeo();
  GEO.urchin = urchinGeo();
}

// 双壳贝壳的单瓣：铰合点在原点，向 X 张开 ±1.05rad，放射肋 + 边缘扇贝齿
function shellGeo() {
  const SPOKES = 10, RINGS = 3;
  const pos = [];
  const angs = [];
  for (let i = 0; i <= SPOKES; i++) angs.push(-1.05 + (2.10 * i) / SPOKES);
  const pt = (a, t, top) => {
    const rib = 1 + 0.055 * Math.sin(a * 11.0) + 0.02 * Math.sin(a * 23.0);
    const r = t * rib;
    const dome = top ? 0.36 * Math.sin(t * Math.PI * 0.5) : -0.05;
    return [Math.cos(a) * r, dome, Math.sin(a) * r];
  };
  const ts = [0.0, 0.34, 0.68, 1.0];
  for (const top of [true, false]) {
    for (let ri = 0; ri < RINGS; ri++) {
      for (let si = 0; si < SPOKES; si++) {
        const a0 = angs[si], a1 = angs[si + 1];
        const t0 = ts[ri], t1 = ts[ri + 1];
        const p00 = pt(a0, t0, top), p01 = pt(a1, t0, top);
        const p10 = pt(a0, t1, top), p11 = pt(a1, t1, top);
        if (top) { pos.push(p00, p10, p11, p00, p11, p01); }
        else { pos.push(p00, p11, p10, p00, p01, p11); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  const arr = new Float32Array(pos.length * 3);
  const nrm = new Float32Array(pos.length * 3);
  for (let i = 0; i < pos.length; i += 3) {
    arr[i * 3] = pos[i][0]; arr[i * 3 + 1] = pos[i][1]; arr[i * 3 + 2] = pos[i][2];
    const a = pos[i], b = pos[i + 1], c = pos[i + 2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (let k = 0; k < 3; k++) {
      nrm[(i + k) * 3] = nx / l; nrm[(i + k) * 3 + 1] = ny / l; nrm[(i + k) * 3 + 2] = nz / l;
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}

// 海星：5 臂顶面 + 底面
function starGeo() {
  const ARMS = 5, R0 = 0.30, R1 = 1.0;
  const ring = [];
  for (let i = 0; i < ARMS * 2; i++) {
    const a = (i / (ARMS * 2)) * 6.2831853 + 0.3;
    const arm = i % 2 === 0;
    const r = arm ? R1 : R0;
    ring.push([Math.cos(a) * r, arm ? 0.03 : 0.11, Math.sin(a) * r]);
  }
  const top = [0, 0.20, 0], bot = [0, -0.03, 0];
  const pos = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    pos.push(top, a, b);                 // 顶面
    pos.push(bot, b, a);                 // 底面（反绕）
  }
  const g = new THREE.BufferGeometry();
  const arr = new Float32Array(pos.length * 3);
  const nrm = new Float32Array(pos.length * 3);
  for (let i = 0; i < pos.length; i += 3) {
    const a = pos[i], b = pos[i + 1], c = pos[i + 2];
    arr[i * 3] = a[0]; arr[i * 3 + 1] = a[1]; arr[i * 3 + 2] = a[2];
    arr[(i + 1) * 3] = b[0]; arr[(i + 1) * 3 + 1] = b[1]; arr[(i + 1) * 3 + 2] = b[2];
    arr[(i + 2) * 3] = c[0]; arr[(i + 2) * 3 + 1] = c[1]; arr[(i + 2) * 3 + 2] = c[2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (let k = 0; k < 3; k++) { nrm[(i + k) * 3] = nx / l; nrm[(i + k) * 3 + 1] = ny / l; nrm[(i + k) * 3 + 2] = nz / l; }
  }
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}

// 海胆：压扁的球 + 12 根尖刺（把刺直接烘进几何，避免第二个 draw call）
function urchinGeo() {
  const body = new THREE.IcosahedronGeometry(1, 1);
  const bp = body.attributes.position;
  const pos = [];
  for (let i = 0; i < bp.count; i += 3) {
    const tri = [];
    for (let k = 0; k < 3; k++) {
      tri.push([bp.getX(i + k), bp.getY(i + k) * 0.82, bp.getZ(i + k)]);
    }
    pos.push(tri[0], tri[1], tri[2]);
  }
  const dirs = new THREE.IcosahedronGeometry(1, 0).attributes.position;
  const seen = new Set();
  for (let i = 0; i < dirs.count; i++) {
    const x = Math.round(dirs.getX(i) * 100), y = Math.round(dirs.getY(i) * 100), z = Math.round(dirs.getZ(i) * 100);
    const k = `${x},${y},${z}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const l = Math.hypot(dirs.getX(i), dirs.getY(i), dirs.getZ(i)) || 1;
    const dx = dirs.getX(i) / l, dy = dirs.getY(i) / l, dz = dirs.getZ(i) / l;
    // 每根刺：底圈三角锥，长 0.55-0.8
    const len = 0.62 + (Math.abs(dx * 7.1 + dz * 3.3) % 1) * 0.22;
    const tip = [dx * (1 + len), dy * (1 + len) * 0.9, dz * (1 + len)];
    // 与刺方向不平行的参考轴，叉乘出刺底圈的两个切向
    const ax = Math.abs(dy) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t1 = [dy * ax[2] - dz * ax[1], dz * ax[0] - dx * ax[2], dx * ax[1] - dy * ax[0]];
    const tl = Math.hypot(t1[0], t1[1], t1[2]) || 1;
    t1[0] /= tl; t1[1] /= tl; t1[2] /= tl;
    const t2 = [dy * t1[2] - dz * t1[1], dz * t1[0] - dx * t1[2], dx * t1[1] - dy * t1[0]];
    const w = 0.13;
    const base = [dx * 0.94, dy * 0.78, dz * 0.94];
    const ring = [];
    for (let s = 0; s < 4; s++) {
      const a = (s / 4) * 6.2831853;
      const c = Math.cos(a) * w, sn = Math.sin(a) * w;
      ring.push([base[0] + t1[0] * c + t2[0] * sn, base[1] + t1[1] * c + t2[1] * sn, base[2] + t1[2] * c + t2[2] * sn]);
    }
    for (let s = 0; s < 4; s++) pos.push(ring[s], ring[(s + 1) % 4], tip);
  }
  const g = new THREE.BufferGeometry();
  const arr = new Float32Array(pos.length * 3);
  const nrm = new Float32Array(pos.length * 3);
  for (let i = 0; i < pos.length; i += 3) {
    const a = pos[i], b = pos[i + 1], c = pos[i + 2];
    arr[i * 3] = a[0]; arr[i * 3 + 1] = a[1]; arr[i * 3 + 2] = a[2];
    arr[(i + 1) * 3] = b[0]; arr[(i + 1) * 3 + 1] = b[1]; arr[(i + 1) * 3 + 2] = b[2];
    arr[(i + 2) * 3] = c[0]; arr[(i + 2) * 3 + 1] = c[1]; arr[(i + 2) * 3 + 2] = c[2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (let k = 0; k < 3; k++) { nrm[(i + k) * 3] = nx / l; nrm[(i + k) * 3 + 1] = ny / l; nrm[(i + k) * 3 + 2] = nz / l; }
  }
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}

// ---- 色板（反照率，材质会再乘介质消光）----
// 卵石偏暖灰/沙褐：全白会读成碎玻璃，白色留给贝壳
const PEB = [[0.80, 0.76, 0.68], [0.72, 0.68, 0.60], [0.64, 0.61, 0.54], [0.88, 0.84, 0.76], [0.58, 0.56, 0.51], [0.82, 0.74, 0.62]];
const SHELL = [[0.86, 0.83, 0.77], [0.81, 0.77, 0.70], [0.76, 0.69, 0.63], [0.85, 0.75, 0.72], [0.72, 0.66, 0.60], [0.80, 0.75, 0.68]];
const RUBBLE = [[0.84, 0.82, 0.78], [0.76, 0.70, 0.62], [0.88, 0.78, 0.68], [0.70, 0.66, 0.60], [0.80, 0.74, 0.66]];
const STAR = [[0.72, 0.28, 0.12], [0.55, 0.22, 0.42], [0.24, 0.30, 0.48], [0.68, 0.36, 0.10]];
const URCH = [[0.10, 0.08, 0.12], [0.14, 0.09, 0.10], [0.09, 0.07, 0.09]];

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
const jit = (rng, c, amt) => {
  const k = 1 + (rng() - 0.5) * amt;
  return [c[0] * k, c[1] * k, c[2] * k];
};


export function buildDebris(scene, layout = [], { lowMem = false } = {}) {
  initGeo();
  const B = makeBuilder();
  const rng = mulberry32(SEED);
  // 手机档：数量是唯一杠杆（单件几何已经最简）。砍到 0.55 后远景密度略稀，
  // 但近景脚下的「沙子不干净」还在。
  const want = (n) => (lowMem ? Math.round(n * 0.55) : n);

  // ---- 珊瑚覆盖场：杂物只落在珊瑚丛之间的空地上 ----
  const CELL = 2.0;
  const cover = new Map();
  const key = (i, j) => i * 100003 + j;
  for (const c of layout) {
    const rad = Math.max(0.45, c.scale * 0.24);
    const i0 = Math.floor((c.x - rad) / CELL), i1 = Math.floor((c.x + rad) / CELL);
    const j0 = Math.floor((c.z - rad) / CELL), j1 = Math.floor((c.z + rad) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j);
      let b = cover.get(k);
      if (!b) cover.set(k, (b = []));
      b.push([c.x, c.z, rad]);
    }
  }
  const clearOfCoral = (x, z) => {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let best = 99;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const b = cover.get(key(i, j));
      if (!b) continue;
      for (const [cx, cz, cr] of b) {
        const d = Math.hypot(x - cx, z - cz) - cr;
        if (d < best) best = d;
      }
    }
    return best;
  };

  // ---- 采样：斑块密度场 × 沙道加成 × 珊瑚避让 × 近密远疏 ----
  // 范围要盖住整个可行走区（相机能走到 panZ=-26、侧移 ±16），否则走到边上看下去是「拖过的地板」
  const X0 = -26, X1 = 26, Z0 = -34, Z1 = 18;
  const densAt = (x, z) => {
    // 低频斑块：碎屑带与净沙交替
    const patch = fbm(x * 0.085 + 3.0, z * 0.085 - 5.0, SEED + 5, 3);
    let d = 0.45 + 0.55 * smoothstep(0.28, 0.70, patch);   // 斑块门（留 0.45 底：净沙区也得有碎石，否则像拖过的地板）
    // 沙道（参考图右下的净沙区）冲刷出更多贝壳/卵石
    const lane = smoothstep(5.2, 3.6, Math.abs(x - 3.1)) * smoothstep(-0.2, -1.4, z) * smoothstep(-7.4, -6.0, z);
    d = d * 0.80 + lane * 0.28;
    // 近密远疏：远处本来就被雾吃掉，把预算堆在相机常待的 15m 内
    d *= 0.34 + 0.66 * Math.exp(-(x * x + z * z) / (2 * 22 * 22));
    return clamp(d, 0, 1);
  };

  const sample = (want, minClear, maxClear) => {
    const pts = [];
    let guard = 0;
    while (pts.length < want && guard++ < want * 80) {
      const x = X0 + rng() * (X1 - X0);
      const z = Z0 + rng() * (Z1 - Z0);
      if (rng() > densAt(x, z)) continue;
      const cl = clearOfCoral(x, z);
      if (cl < minClear || cl > maxClear) continue;
      pts.push([x, z, cl]);
    }
    return pts;
  };

  // 重尾尺寸：绝大多数是小碎屑，大件极稀有
  const tail = (u, lo, hi) => clamp(lo * Math.pow(1 / Math.max(1 - u, 0.02), 0.75), lo, hi);

  // ---- 小碎屑：卵石 + 珊瑚砾 + 贝壳碎片（近景靠它们撑住「沙子不是干净的」）----
  // 埋深一律按**竖直半高**算，不能按水平半径：卵石压到 0.45×水平半径 就整颗不见了
  // 小碎屑不受珊瑚避让约束：丛底下本来就看不见，浪费掉的只是几十个三角面；
  // 反过来硬拒会让「丛与丛之间的缝」几乎全被否掉（近场 155 丛的覆盖圆已经连成片）
  for (const [x, z] of sample(want(7000), -999, 99)) {
    const y = heightAt(x, z);
    const s = tail(rng(), 0.016, 0.070);
    const kind = rng();
    if (kind < 0.55) {
      const vs = s * (0.60 + rng() * 0.40);
      const c = jit(rng, pick(rng, PEB), 0.16);
      emit(B, GEO.pebble, [x, y - vs * (0.15 + rng() * 0.30), z], [rng() * 6.28, rng() * 6.28, rng() * 6.28],
        [s * (0.8 + rng() * 0.7), vs, s * (0.8 + rng() * 0.6)], c, 0.62 + rng() * 0.30);
    } else if (kind < 0.85) {
      const rr = s * 0.6;
      const c = jit(rng, pick(rng, RUBBLE), 0.18);
      emit(B, GEO.rubble, [x, y - rr * 0.45, z], [Math.PI / 2 + (rng() - 0.5) * 0.9, rng() * 6.28, rng() * 6.28],
        [rr, s * (1.1 + rng() * 1.2), rr], c, 0.58 + rng() * 0.30);
    } else {
      const vy = s * 0.25;
      const c = jit(rng, pick(rng, SHELL), 0.12);
      emit(B, GEO.shard, [x, y - vy * 0.45, z], [rng() * 6.28, rng() * 6.28, rng() * 6.28],
        [s * 0.6, vy, s * 0.6], c, 0.68 + rng() * 0.26);
    }
  }

  // ---- 中件：白色卵石（参考图里最跳的是那几块白石头）----
  // 中件卵石：不是「白鸡蛋」，是压进沙里的暖灰扁石。压得越扁、埋得越深，
  // 越读成「长期被水推动的砾石滩」，圆滚滚浮在沙面上则是 3D 摆设。
  for (const [x, z] of sample(want(3600), 0.12, 99)) {
    const y = heightAt(x, z);
    const s = 0.036 + Math.pow(rng(), 1.7) * 0.080;
    const vs = s * (0.34 + rng() * 0.24);
    const c = jit(rng, pick(rng, PEB), 0.16);
    emit(B, GEO.stone, [x, y - vs * (0.30 + rng() * 0.34), z],
      [(rng() - 0.5) * 0.6, rng() * 6.28, (rng() - 0.5) * 0.6],
      [s * (0.95 + rng() * 0.55), vs, s * (0.90 + rng() * 0.50)], c, 0.62 + rng() * 0.30);
  }

  // 砾石带：礁盘上被水反复冲刷出的碎石滞后沉积，成片聚在一起而不是均匀撒开
  const gravelAt = (x, z) => smoothstep(0.46, 0.74, fbm(x * 0.16 + 7.0, z * 0.16 - 2.0, SEED + 31, 3));
  {
    let g = 0, guard = 0;
    while (g < 3200 && guard++ < 200000) {
      const x = X0 + rng() * (X1 - X0);
      const z = Z0 + rng() * (Z1 - Z0);
      if (rng() > gravelAt(x, z) * 0.95) continue;
      const y = heightAt(x, z);
      const s = 0.014 + Math.pow(rng(), 2.2) * 0.030;
      const vs = s * (0.40 + rng() * 0.30);
      const c = jit(rng, pick(rng, PEB), 0.22);
      emit(B, GEO.pebble, [x, y - vs * (0.30 + rng() * 0.40), z],
        [rng() * 6.28, rng() * 6.28, rng() * 6.28],
        [s * (0.85 + rng() * 0.7), vs, s * (0.8 + rng() * 0.6)], c, 0.55 + rng() * 0.30);
      g++;
    }
  }

  // ---- 贝壳：平躺，凹面朝上，埋掉底部 25-40% ----
  for (const [x, z] of sample(want(2200), 0.18, 99)) {
    const y = heightAt(x, z);
    const s = 0.034 + Math.pow(rng(), 1.8) * 0.085;
    const ys = s * (0.7 + rng() * 0.5);
    const c = jit(rng, pick(rng, SHELL), 0.10);
    const tilt = (rng() - 0.5) * 0.30;
    emit(B, GEO.shell, [x, y - 0.36 * ys * (0.25 + rng() * 0.30), z],
      [tilt, rng() * 6.28, (rng() - 0.5) * 0.30],
      [s, ys, s], c, 0.70 + rng() * 0.26);
  }

  // ---- 海星：贴地、五臂朝上，数量少但辨识度高 ----
  for (const [x, z] of sample(want(150), 0.30, 99)) {
    const y = heightAt(x, z);
    const s = 0.035 + rng() * 0.040;
    const c = jit(rng, pick(rng, STAR), 0.18);
    emit(B, GEO.star, [x, y - s * 0.10, z], [(rng() - 0.5) * 0.12, rng() * 6.28, (rng() - 0.5) * 0.12],
      [s, s * (0.85 + rng() * 0.3), s], c, 0.72 + rng() * 0.22);
  }

  // ---- 海胆：直立，常藏在珊瑚缝隙里（clearance 放宽一点）----
  for (const [x, z] of sample(want(90), 0.10, 1.8)) {
    const y = heightAt(x, z);
    const s = 0.022 + rng() * 0.022;
    const c = jit(rng, pick(rng, URCH), 0.3);
    emit(B, GEO.urchin, [x, y + s * 0.55, z], [0, rng() * 6.28, 0],
      [s, s, s], c, 0.55 + rng() * 0.25);
  }

  const geo = B.build();
  const mat = makeMaterial({ detailScale: 46, detailAmp: 0.9, spec: 0.09, wrap: 0.18, caustic: 0.9, causticScale: [0.78, 1.62] });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
