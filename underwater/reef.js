// 珊瑚礁场：全部丛合并进一个 BufferGeometry（1 draw call）。
// 参考图的关键（不是旧项目的管状珊瑚）：
//   枝径 1.5-2.5cm 的细枝 / 每丛数百枝梢 / 梢部浅色生长点 / 丛与丛互相搭接
// 形态：staghorn 鹿角、bushy 圆冠灌木、finger 指状，另有 dome 脑珊瑚与 table 桌形。
import * as THREE from 'three';
import { mulberry32, smoothstep, clamp } from './rng.js?v=20261118f';
import { colonyLayout } from './reefLayout.js?v=20261118f';
import { heightAt } from './seabed.js?v=20261118f';
import { makeMaterial } from './water.js?v=20261118e';

const SEED = 55021;

// 顶点缓冲必须用可增长的 Float32Array，不能是普通数组：
// 普通数组每个数字是 packed double（8 字节），29M 顶点 × 10 个分量 = 2.3GB，
// V8 老生代直接 OOM（实测 headless 在 2.4GB 处崩溃）。Float32Array 同样信息只要一半，
// 且落在 ArrayBuffer 上（外部内存），不占 JS 堆。
// 顶点属性打包：位置留 float32（它直接就是几何精度），法线 Int8、顶点色 Uint8、
// AO Uint8，40 B/顶点降到 19 B。4100 万顶点、1.36 倍余量下缓冲从 2.24GB 缩到 1.06GB，
// 首帧上传实测省 ~300ms（`?hide=reef` 对照：firstFrame 705→94ms 全是这块数据的上传）。
// 顶点色开 2 倍量程（着色器里 uVCol 乘回去）：枝梢泛白处 c 会到 1.16，
// 直接收进 0-1 会把生长点的亮头压灰。
const q8 = (v, s) => { const x = Math.round(v * s); return x < 0 ? 0 : x > 255 ? 255 : x; };
const qn = (v) => { const x = Math.round(v * 127); return x < -127 ? -127 : x > 127 ? 127 : x; };

function makeBuilder() {
  const GROW = 1.36;
  let cap = 1 << 17;
  let pos = new Float32Array(cap * 3);
  let nrm = new Int8Array(cap * 3);
  let col = new Uint8Array(cap * 3);
  let ao = new Uint8Array(cap);
  let n = 0;
  const reserve = (need) => {
    if (n + need <= cap) return;
    let c2 = cap;
    while (c2 < n + need) c2 = Math.ceil(c2 * GROW);
    const p2 = new Float32Array(c2 * 3); p2.set(pos); pos = p2;
    const n2 = new Int8Array(c2 * 3); n2.set(nrm); nrm = n2;
    const l2 = new Uint8Array(c2 * 3); l2.set(col); col = l2;
    const a2 = new Uint8Array(c2); a2.set(ao); ao = a2;
    cap = c2;
  };
  return {
    get tri() { return n; },
    vert(p, nn, c, a) {
      if (n >= cap) reserve(Math.max(1024, cap >> 3));
      const i3 = n * 3;
      pos[i3] = p[0]; pos[i3 + 1] = p[1]; pos[i3 + 2] = p[2];
      nrm[i3] = qn(nn[0]); nrm[i3 + 1] = qn(nn[1]); nrm[i3 + 2] = qn(nn[2]);
      col[i3] = q8(c[0], 127.5); col[i3 + 1] = q8(c[1], 127.5); col[i3 + 2] = q8(c[2], 127.5);
      ao[n] = q8(a, 255);
      n++;
    },
    build() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm.subarray(0, n * 3), 3, true));
      geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, n * 3), 3, true));
      geo.setAttribute('aAO', new THREE.BufferAttribute(ao.subarray(0, n), 1, true));
      return geo;
    },
  };
}

const _v = new THREE.Vector3();
const _t1 = new THREE.Vector3();

// 圆锥台段（6 边）
function segment(B, a, b, ra, rb, ca, cb, aoA, aoB, sides = 8) {
  const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-6) return;
  _v.set(ax / len, ay / len, az / len);
  if (Math.abs(_v.y) > 0.95) _t1.set(1, 0, 0); else _t1.set(0, 1, 0);
  const t1 = _v.clone().cross(_t1).normalize();
  const t2 = _v.clone().cross(t1).normalize();
  const N = sides;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * 6.2831853, a1 = ((i + 1) / N) * 6.2831853;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const d0 = [t1.x * c0 + t2.x * s0, t1.y * c0 + t2.y * s0, t1.z * c0 + t2.z * s0];
    const d1 = [t1.x * c1 + t2.x * s1, t1.y * c1 + t2.y * s1, t1.z * c1 + t2.z * s1];
    const p00 = [a[0] + d0[0] * ra, a[1] + d0[1] * ra, a[2] + d0[2] * ra];
    const p01 = [a[0] + d1[0] * ra, a[1] + d1[1] * ra, a[2] + d1[2] * ra];
    const p10 = [b[0] + d0[0] * rb, b[1] + d0[1] * rb, b[2] + d0[2] * rb];
    const p11 = [b[0] + d1[0] * rb, b[1] + d1[1] * rb, b[2] + d1[2] * rb];
    const nA = [d0[0] * ra + _v.x * (rb - ra), d0[1] * ra + _v.y * (rb - ra), d0[2] * ra + _v.z * (rb - ra)];
    const nB = [d1[0] * ra + _v.x * (rb - ra), d1[1] * ra + _v.y * (rb - ra), d1[2] * ra + _v.z * (rb - ra)];
    const la = Math.hypot(nA[0], nA[1], nA[2]) || 1, lb = Math.hypot(nB[0], nB[1], nB[2]) || 1;
    B.vert(p00, [nA[0] / la, nA[1] / la, nA[2] / la], ca, aoA);
    B.vert(p01, [nB[0] / lb, nB[1] / lb, nB[2] / lb], ca, aoA);
    B.vert(p10, [nA[0] / la, nA[1] / la, nA[2] / la], cb, aoB);
    B.vert(p01, [nB[0] / lb, nB[1] / lb, nB[2] / lb], ca, aoA);
    B.vert(p11, [nB[0] / lb, nB[1] / lb, nB[2] / lb], cb, aoB);
    B.vert(p10, [nA[0] / la, nA[1] / la, nA[2] / la], cb, aoB);
  }
}

// 梢部生长点：沿枝轴方向的**半球帽**（4 个侧面三角形 / 12 顶点），颜色靠调用方给。
// 历史：最早是 20 面二十面体（60 顶点），全场 78.7 万个梢 → 4700 万顶点，
// 占总量 60%，是启动慢的头号原因（每次还要 new 一个 IcosahedronGeometry）。
// 换成整颗八面体（24 顶点）后仍有 1900 万，而这颗球的下半球**一直埋在枝管里**，
// 从来没被看见——只发上半球，顶点再砍一半。
// 法线用「相对球心」的方向（球面平滑），1–3cm 的梢看不出面。
function tipBall(B, p, r, c, ao, dir) {
  const d = dir || [0, 1, 0];
  const ax = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let ux = ax[1] * d[2] - ax[2] * d[1];
  let uy = ax[2] * d[0] - ax[0] * d[2];
  let uz = ax[0] * d[1] - ax[1] * d[0];
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = d[1] * uz - d[2] * uy, vy = d[2] * ux - d[0] * uz, vz = d[0] * uy - d[1] * ux;
  // 顶心只推到 0.55r：推到 r 就是一枚尖锥，近景整丛读成「针扎」。
  // 真实鹿角珊瑚的梢是钝圆头，浅穹顶才是对的形状
  const hA = r * 0.55;
  const apex = [p[0] + d[0] * hA, p[1] + d[1] * hA, p[2] + d[2] * hA];
  const ring = [];
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    const nx = ux * ca + vx * sa, ny = uy * ca + vy * sa, nz = uz * ca + vz * sa;
    ring.push([[p[0] + nx * r, p[1] + ny * r, p[2] + nz * r], [nx, ny, nz]]);
  }
  for (let i = 0; i < 4; i++) {
    const A = ring[i], Bv = ring[(i + 1) & 3];
    B.vert(A[0], A[1], c, ao);
    B.vert(Bv[0], Bv[1], c, ao);
    B.vert(apex, d, c, ao);
  }
}

// 局部坐标 → 世界（位置与法线共用同一套线性变换）
// 坡面外倾：长在礁丘腰上的丛不能笔直向上——45° 以上的侧壁上，上方岩体会把
// 整丛吞掉，只剩梢头露出来。把整丛绕水平切向轴转到坡面法线附近才读成
// 「长在侧壁上」。只转**径向-竖直**平面内的分量，周向不动；
// 两个方向一起转会把丛拧成斜切的一团。
function makeFrame(x, z, scale, rotY, baseY, o) {
  const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
  const TL = o.tilt ?? 0;
  const ct = Math.cos(TL), st = Math.sin(TL);
  const ox = o.ox ?? 1, oz = o.oz ?? 0;
  const lin = (p) => {
    const lx = p[0] * cosR + p[2] * sinR;
    const ly = p[1];
    const lz = -p[0] * sinR + p[2] * cosR;
    if (TL === 0) return [lx, ly, lz];
    const vr = lx * ox + lz * oz;          // 径向分量
    const vr2 = vr * ct + ly * st;         // 向上 → 向坡外倾
    const vy2 = -vr * st + ly * ct;
    const dv = vr2 - vr;
    return [lx + dv * ox, vy2, lz + dv * oz];
  };
  const W = (p) => {
    const l = lin(p);
    return [x + l[0] * scale, baseY + l[1] * scale, z + l[2] * scale];
  };
  const N = (n) => {
    const l = lin(n);
    const len = Math.hypot(l[0], l[1], l[2]) || 1;
    return [l[0] / len, l[1] / len, l[2] / len];
  };
  return { W, N };
}

const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// 逐枝色噪：同一丛的花纹不该处处均匀（照片里珊瑚有明显的斑驳）
const hash3 = (a, b, c) => {
  const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

// 分支递归。o 内含形态参数与 rnd。
function growColony(B, x, z, scale, rotY, pal, o) {
  // 长在礁石顶上的丛由布点给出 y（岩顶高度），不再查海床
  const baseY = o.baseY != null ? o.baseY : heightAt(x, z) - (o.sink ?? 0.03);
  const light = o.light ?? 1.0;
  const SIDES = o.sides ?? 8;
  const { W } = makeFrame(x, z, scale, rotY, baseY, o);
  const colorAt = (hLocal, tipT, p) => {
    const t = clamp(hLocal / (o.levels * o.segLen * 0.85), 0, 1);
    let c = mix3(pal[0], pal[1], Math.min(1, t * 1.45));
    c = mix3(c, pal[2], clamp(tipT, 0, 1));
    const wt = Math.max(0, tipT - 0.55) * 1.6;
    c = mix3(c, [1.0, 1.0, 1.0], wt * 0.45);
    const n = p ? 0.82 + 0.34 * hash3(p[0] * 7.3, p[1] * 5.1, p[2] * 9.7) : 1.0;
    return [c[0] * light * n, c[1] * light * n, c[2] * light * n];
  };
  // 丛内遮挡：底部与内圈压得更黑（照片里枝丛内部是暗团，不是均匀亮枝）
  const aoAt = (hLocal, radial) =>
    clamp(0.10 + 0.78 * smoothstep(0, o.levels * o.segLen * 0.6, hLocal) + 0.20 * smoothstep(0, 0.9, radial), 0.10, 1.05);

  // 与 d 垂直的某单位向量
  const perp = (d) => {
    const ax = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = [d[1] * ax[2] - d[2] * ax[1], d[2] * ax[0] - d[0] * ax[2], d[0] * ax[1] - d[1] * ax[0]];
    const l = Math.hypot(u[0], u[1], u[2]) || 1;
    return [u[0] / l, u[1] / l, u[2] / l];
  };

  // 中段短小枝：鹿角珊瑚是密网不是平行杆，只在主枝末端分叉会读成箭束
  const twig = (p0, d0, rad, hL) => {
    let p = p0.slice(), d = d0.slice(), h = hL, r = rad;
    for (let i = 0; i < 2; i++) {
      const u = perp(d);
      const vx = d[1] * u[2] - d[2] * u[1], vy = d[2] * u[0] - d[0] * u[2], vz = d[0] * u[1] - d[1] * u[0];
      const roll = o.rnd() * 6.2831853, cr = Math.cos(roll), sr = Math.sin(roll);
      const px = u[0] * cr + vx * sr, py = u[1] * cr + vy * sr, pz = u[2] * cr + vz * sr;
      const th = Math.tan(0.42 + o.rnd() * 0.55);
      const nd = [d[0] + px * th, d[1] + py * th, d[2] + pz * th];
      const nl = Math.hypot(nd[0], nd[1], nd[2]) || 1;
      d = [nd[0] / nl, nd[1] / nl, nd[2] / nl];
      const len = o.segLen * 0.72 * (0.8 + o.rnd() * 0.4);
      const q = [p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len];
      const rn = r * 0.8;
      const mp = [(p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5, (p[2] + q[2]) * 0.5];
      segment(B, W(p), W(q), r * scale, rn * scale,
        colorAt(h, 0.08, mp), colorAt(h + len, 0.16, mp),
        aoAt(h, Math.hypot(p[0], p[2])), aoAt(h + len, Math.hypot(q[0], q[2])), 5);
      p = q; r = rn; h += len;
    }
    tipBall(B, W(p), r * 0.95, colorAt(h, 0.14, p), aoAt(h, Math.hypot(p[0], p[2])), d);
  };

  function grow(p, dir, radius, level, hLocal) {
    // 停止阈值随细枝一起下调：0.0028 在 taper 0.87 下只能走到第 5 级，
    // 分叉密度上不去，枝端会集体停在同一个粗细上
    if (level > o.levels || radius < 0.0018) {
      // 梢部生长点：同色略浅的小球（不做纯白珠——那会读成塑料玩具上的装饰）
      tipBall(B, W(p), radius * 1.0, colorAt(hLocal, 0.12, p), aoAt(hLocal, Math.hypot(p[0], p[2])),
              [dir[0], dir[1], dir[2]]);
      return;
    }
    const lt = level / o.levels;
    const upAmt = o.upTropism * (0.25 + 1.5 * lt * lt);
    let dx = dir[0] + (o.wobble ? Math.sin(hLocal * 19 + x * 3.1) * o.wobble : 0);
    let dy = dir[1] + upAmt;
    let dz = dir[2];
    dx += (o.rnd() - 0.5) * o.spread * 0.45;
    dz += (o.rnd() - 0.5) * o.spread * 0.45;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    const len = o.segLen * (0.75 + o.rnd() * 0.5) * (1 - 0.04 * level);
    const q = [p[0] + dx * len, p[1] + dy * len, p[2] + dz * len];
    const rb = radius * o.taper;
    // 色噪按段取样（两端同值）：逐顶点哈希会碎成噪点，逐段才有枝干斑驳
    const mp = [(p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5, (p[2] + q[2]) * 0.5];
    // 逐枝遮挡：丛内部总有被挡住的枝，全都一样亮就会读成一束塑料
    const bAO = 0.36 + 0.64 * hash3(p[0] * 11.3, p[1] * 7.7, p[2] * 13.1);
    segment(B, W(p), W(q), radius * scale, rb * scale,
      colorAt(hLocal, 0.10, mp), colorAt(hLocal + len, 0.22, mp),
      aoAt(hLocal, Math.hypot(p[0], p[2])) * bAO, aoAt(hLocal + len, Math.hypot(q[0], q[2])) * bAO,
      // 4 边管壁在近景会读成「扁棱」，整丛变成一排刀片——5 边的代价只有 2.5% 顶点，不值得省
      SIDES);

    // 侧枝密度是「密网」而非「放射束」的关键：短侧枝填满丛内的空隙
    if (level >= 1 && level < o.levels - 1 && rb > 0.0060 && o.rnd() < (o.twigProb ?? 0.40)) {
      const tt = 0.3 + o.rnd() * 0.35;
      twig([p[0] + (q[0] - p[0]) * tt, p[1] + (q[1] - p[1]) * tt, p[2] + (q[2] - p[2]) * tt],
        [dx, dy, dz], radius * 0.45, hLocal + len * tt);
    }

    const bp = o.branchProb * (1 - 0.22 * lt);
    if (o.rnd() < bp) {
      const n = o.rnd() < 0.16 ? 3 : 2;
      const sx = o.rnd() - 0.5, sz = o.rnd() - 0.5;
      let axx = dy * sz, ayy = dz * sx - dx * sz, azz = -dy * sx;
      const al = Math.hypot(axx, ayy, azz) || 1;
      axx /= al; ayy /= al; azz /= al;
      const spread = o.spread * (0.7 + o.rnd() * 0.7);
      for (let k = 0; k < n; k++) {
        const ang = (k - (n - 1) / 2) * spread * (n === 3 ? 0.75 : 1.0) + (o.rnd() - 0.5) * 0.15;
        const cA = Math.cos(ang), sA = Math.sin(ang);
        const cx = ayy * dz - azz * dy, cy = azz * dx - axx * dz, cz = axx * dy - ayy * dx;
        const dv = axx * dx + ayy * dy + azz * dz;
        const nd = [
          dx * cA + cx * sA + axx * dv * (1 - cA),
          dy * cA + cy * sA + ayy * dv * (1 - cA),
          dz * cA + cz * sA + azz * dv * (1 - cA),
        ];
        grow(q, nd, rb * (0.9 + o.rnd() * 0.14), level + 1, hLocal + len);
      }
    } else {
      grow(q, [dx, dy, dz], rb, level + 1, hLocal + len);
    }
  }

  for (let i = 0; i < o.nBase; i++) {
    const az = (i / o.nBase) * 6.2831853 + (o.rnd() - 0.5) * 0.5;
    const polar = o.basePolar[0] + o.rnd() * (o.basePolar[1] - o.basePolar[0]);
    const dir = [Math.sin(polar) * Math.cos(az), Math.cos(polar), Math.sin(polar) * Math.sin(az)];
    grow([(o.rnd() - 0.5) * 0.14, 0.01, (o.rnd() - 0.5) * 0.14], dir, o.baseR * (0.8 + o.rnd() * 0.4), 0, 0);
  }
}

// ---- 团块状珊瑚（lumpy）----
// 参考图里整头裹成一大坨的滨珊瑚：表面是一块块瘤状隆起互相咬合，
// 既不是枝，也不是一颗光滑球。做法：一个压扁的主团 + 一圈副团，
// 每个团用球面参数化 + 两级径向噪声；法线走参数曲面的有限差分——
// 用径向法线会把瘤块的明暗全部抹平，远看只剩一个塑料球。
// 团的底部沉到 y<0：石珊瑚是**长在岩上**的，盆底悬空会露出黑缝。
function growLumpy(B, x, z, scale, rotY, pal, o) {
  const baseY = o.baseY != null ? o.baseY : heightAt(x, z) - (o.sink ?? 0.03);
  const { W, N } = makeFrame(x, z, scale, rotY, baseY, o);
  const rnd = o.rnd;
  const light = o.light ?? 1.0;

  // 团块表：主团压扁居中，副团绕它铺满，再补一圈贴岩的小瘤把底边咬住。
  // 副团必须**互相咬合**（间距 < 两者半径和），散开的团读成一堆包子，
  // 咬合的团才读成「一整头珊瑚」
  const blobs = [{ cx: 0, cy: 0.17, cz: 0, rx: 0.42, ry: 0.32, rz: 0.42, amp: 0.15, sd: rnd() * 100 }];
  const NL = 15;
  for (let i = 0; i < NL; i++) {
    const a = (i / NL) * 6.2831853 + (rnd() - 0.5) * 0.9;
    const pol = 0.45 + rnd() * 1.05;
    const d = 0.22 + rnd() * 0.16;
    const sp = Math.sin(pol), cp = Math.cos(pol);
    const r = 0.12 + rnd() * 0.15;
    blobs.push({
      cx: Math.cos(a) * sp * d,
      cy: 0.15 + cp * d * 0.80,
      cz: Math.sin(a) * sp * d,
      rx: r, ry: r * 0.86, rz: r,
      amp: 0.18 + rnd() * 0.12,
      sd: rnd() * 100,
    });
  }
  // 裙边：极角 1.4–1.8 的小瘤，压到 y≈0，让整头从岩面「长出来」而不是摆上去
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * 6.2831853 + (rnd() - 0.5) * 0.7;
    const d = 0.28 + rnd() * 0.10;
    const r = 0.11 + rnd() * 0.05;
    blobs.push({
      cx: Math.cos(a) * d, cy: 0.03 + rnd() * 0.05, cz: Math.sin(a) * d,
      rx: r, ry: r * 0.78, rz: r,
      amp: 0.14, sd: rnd() * 100,
    });
  }

  // 球面参数化：θ 绕竖轴、φ 从 -π/2 到 π/2
  const q0 = [0, 0, 0], qu = [0, 0, 0], qv = [0, 0, 0];
  const P = (bl, th, ph, out) => {
    const cp = Math.cos(ph), sp = Math.sin(ph);
    const dx = Math.cos(th) * cp, dy = sp, dz = Math.sin(th) * cp;
    const n1 = Math.sin(dx * 3.3 + bl.sd) * Math.sin(dy * 2.9 + bl.sd * 0.7) * Math.sin(dz * 3.6 - bl.sd);
    const n2 = Math.sin(dx * 7.7 - bl.sd) * Math.sin(dy * 6.3 + bl.sd * 1.3) * Math.sin(dz * 8.1);
    const k = 1 + bl.amp * n1 + bl.amp * 0.42 * n2;
    out[0] = bl.cx + dx * bl.rx * k;
    out[1] = bl.cy + dy * bl.ry * k;
    out[2] = bl.cz + dz * bl.rz * k;
  };

  const E = 0.035;
  const colorOf = (q, tone) => {
    const t = clamp((q[1] + 0.02) / 0.62, 0, 1);
    let c = mix3(pal[0], pal[1], Math.min(1, t * 1.7));
    c = mix3(c, pal[2], smoothstep(0.60, 1.0, t) * 0.65);
    // 息肉点的斑驳：逐点哈希（团块表面没有枝干分段可以挂色噪）
    const n = (0.80 + 0.36 * hash3(q[0] * 9.1, q[1] * 7.3, q[2] * 11.7)) * tone;
    return [c[0] * light * n, c[1] * light * n, c[2] * light * n];
  };
  // 咬合阴影：点在别的团内部或紧贴其表面 = 两团之间的缝，要暗。
  // 没有这一层，整头珊瑚只剩「一堆浅色包子」，团块结构读不出来。
  const cavity = (q, self) => {
    let c = 1.0;
    for (const o2 of blobs) {
      if (o2 === self) continue;
      const dx = (q[0] - o2.cx) / o2.rx, dy = (q[1] - o2.cy) / o2.ry, dz = (q[2] - o2.cz) / o2.rz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1.20) c = Math.min(c, 0.52 + 0.48 * clamp((d - 0.80) / 0.40, 0, 1));
    }
    return c;
  };
  const aoOf = (q, tone, self) => {
    // 团与团咬合处（低处、内圈）压暗；顶部受光
    const t = clamp((q[1] + 0.08) / 0.58, 0, 1);
    const inner = clamp(0.70 + 0.40 * Math.hypot(q[0], q[2]) / 0.5, 0.70, 1.0);
    return clamp((0.34 + 0.72 * smoothstep(0, 1, t)) * inner * tone * cavity(q, self), 0.10, 1.05);
  };

  for (const bl of blobs) {
    const seg = bl.rx > 0.28 ? 11 : 8;
    const rows = Math.max(4, Math.round(seg * 0.62));
    const tone = 0.92 + rnd() * 0.22;
    // 每个顶点算一次（平滑法线靠参数曲面差分）
    const at = (th, ph) => {
      P(bl, th, ph, q0);
      P(bl, th + E, ph, qu);
      P(bl, th, ph + E, qv);
      let nx = (qv[1] - q0[1]) * (qu[2] - q0[2]) - (qv[2] - q0[2]) * (qu[1] - q0[1]);
      let ny = (qv[2] - q0[2]) * (qu[0] - q0[0]) - (qv[0] - q0[0]) * (qu[2] - q0[2]);
      let nz = (qv[0] - q0[0]) * (qu[1] - q0[1]) - (qv[1] - q0[1]) * (qu[0] - q0[0]);
      let nl = Math.hypot(nx, ny, nz);
      // 极点处 θ 方向退化（qu≡q0），退回球心径向
      if (nl < 1e-7) {
        nx = q0[0] - bl.cx; ny = q0[1] - bl.cy; nz = q0[2] - bl.cz;
        nl = Math.hypot(nx, ny, nz) || 1;
      }
      nx /= nl; ny /= nl; nz /= nl;
      // 朝向以球心为准（参数曲面的叉积方向随 θ 翻转，不能只靠一个方向）
      const rx = q0[0] - bl.cx, ry = q0[1] - bl.cy, rz = q0[2] - bl.cz;
      if (nx * rx + ny * ry + nz * rz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const cav = cavity(q0, bl);
      // 缝里同时压色：只在 AO 通道压暗在有补光时会被拉回来，颜色也要跟着沉
      const cc = colorOf(q0, tone);
      const k = 0.70 + 0.30 * cav;
      return {
        p: [q0[0], q0[1], q0[2]], n: N([nx, ny, nz]),
        c: [cc[0] * k, cc[1] * k, cc[2] * k], a: aoOf(q0, tone, bl),
      };
    };
    // 先算整张顶点网格再发三角形：每个顶点被 6 个三角形共用，
    // 逐三角形重算的话 at() 要跑 6 遍（差分 P 又各 3 次），构建时间会翻几倍
    const grid = [];
    for (let i = 0; i <= rows; i++) {
      const ph = -Math.PI / 2 + (i / rows) * Math.PI;
      const row = [];
      for (let j = 0; j < seg; j++) row.push(at((j / seg) * 6.2831853, ph));
      grid.push(row);
    }
    const emit = (v) => B.vert(W(v.p), v.n, v.c, v.a);
    const g = (i, j) => grid[i][((j % seg) + seg) % seg];
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < seg; j++) {
        emit(g(i, j)); emit(g(i, j + 1)); emit(g(i + 1, j + 1));
        emit(g(i, j)); emit(g(i + 1, j + 1)); emit(g(i + 1, j));
      }
    }
  }
}

// 脑珊瑚：圆顶 + 沟纹
function addDome(B, x, z, radius, hex, rng) {
  const baseY = heightAt(x, z);
  const g = new THREE.IcosahedronGeometry(radius, 3);
  const p = g.attributes.position;
  const cMain = new THREE.Color(hex);
  const cDark = cMain.clone().multiplyScalar(0.52);
  const cLight = cMain.clone().lerp(new THREE.Color(1, 1, 1), 0.24);
  for (let i = 0; i < p.count; i += 3) {
    const pts = [];
    for (let k = 0; k < 3; k++) {
      const vx = p.getX(i + k), vy = p.getY(i + k), vz = p.getZ(i + k);
      const groove = Math.sin(vx * 24) * Math.sin(vy * 20) * Math.sin(vz * 26);
      const lump = (Math.sin(vx * 5.1 + 1.2) + Math.sin(vy * 4.3 + 2.7) + Math.sin(vz * 6.2 + 0.4)) / 3;
      const s = 1 + lump * 0.10 + groove * 0.028;
      pts.push([x + vx * s, baseY + vy * s * 0.66 + radius * 0.12, z + vz * s]);
    }
    const ux = pts[1][0] - pts[0][0], uy = pts[1][1] - pts[0][1], uz = pts[1][2] - pts[0][2];
    const vx2 = pts[2][0] - pts[0][0], vy2 = pts[2][1] - pts[0][1], vz2 = pts[2][2] - pts[0][2];
    let nx = uy * vz2 - uz * vy2, ny = uz * vx2 - ux * vz2, nz = ux * vy2 - uy * vx2;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const n = [nx / nl, ny / nl, nz / nl];
    for (const q of pts) {
      const t = clamp((q[1] - baseY) / (radius * 1.1), 0, 1);
      const c = cDark.clone().lerp(cLight, t * 0.9 + rng() * 0.1);
      B.vert(q, n, [c.r, c.g, c.b], 0.6 + t * 0.4);
    }
  }
}

// 桌形
function addTable(B, x, z, radius, hex) {
  const baseY = heightAt(x, z);
  const cMain = new THREE.Color(hex);
  const cEdge = cMain.clone().lerp(new THREE.Color(1, 1, 1), 0.24);
  const stalkTop = baseY + radius * 0.42;
  segment(B, [x, baseY - 0.05, z], [x, stalkTop, z], radius * 0.10, radius * 0.075,
    [cMain.r * 0.7, cMain.g * 0.7, cMain.b * 0.7], [cMain.r * 0.85, cMain.g * 0.85, cMain.b * 0.85], 0.55, 0.75);
  const N = 36;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * 6.2831853, a1 = ((i + 1) / N) * 6.2831853;
    const w0 = 1 + Math.sin(a0 * 7 + 1.3) * 0.08, w1 = 1 + Math.sin(a1 * 7 + 1.3) * 0.08;
    const rIn = radius * 0.26;
    const p0 = [x + Math.cos(a0) * rIn, stalkTop - 0.01, z + Math.sin(a0) * rIn];
    const p1 = [x + Math.cos(a1) * rIn, stalkTop - 0.01, z + Math.sin(a1) * rIn];
    const q0 = [x + Math.cos(a0) * radius * w0, stalkTop + Math.sin(a0 * 5) * 0.02, z + Math.sin(a0) * radius * w0];
    const q1 = [x + Math.cos(a1) * radius * w1, stalkTop + Math.sin(a1 * 5) * 0.02, z + Math.sin(a1) * radius * w1];
    const cM = [cMain.r, cMain.g, cMain.b], cE = [cEdge.r, cEdge.g, cEdge.b];
    B.vert(p0, [0, 1, 0], cM, 0.65); B.vert(p1, [0, 1, 0], cM, 0.65); B.vert(q0, [0, 1, 0], cE, 0.95);
    B.vert(p1, [0, 1, 0], cM, 0.65); B.vert(q1, [0, 1, 0], cE, 0.95); B.vert(q0, [0, 1, 0], cE, 0.95);
    const cd = [cMain.r * 0.45, cMain.g * 0.45, cMain.b * 0.45];
    B.vert(p0, [0, -1, 0], cd, 0.5); B.vert(q0, [0, -1, 0], cd, 0.6); B.vert(p1, [0, -1, 0], cd, 0.5);
    B.vert(p1, [0, -1, 0], cd, 0.5); B.vert(q0, [0, -1, 0], cd, 0.6); B.vert(q1, [0, -1, 0], cd, 0.6);
  }
}

// 调色板：基部暗 / 中段饱和 / 梢部白
// 基色压深一档：受光面 × SUNC(≈3,2.4,1.8) 后中段会顶到 1，底色浅就整丛洗白
// 参考图的珊瑚是「暗基 + 饱和中段 + 浅梢」的三段，不是一色到底
const PAL = {
  purple: [[0.17, 0.04, 0.45], [0.52, 0.17, 1.00], [0.76, 0.56, 1.00]],
  violet: [[0.24, 0.06, 0.42], [0.64, 0.20, 0.98], [0.80, 0.54, 1.00]],
  pink:   [[0.50, 0.04, 0.24], [1.00, 0.19, 0.41], [1.00, 0.52, 0.62]],
  rose:   [[0.52, 0.06, 0.12], [1.00, 0.25, 0.19], [1.00, 0.55, 0.33]],
  orange: [[0.54, 0.10, 0.02], [1.00, 0.33, 0.03], [1.00, 0.60, 0.20]],
  // 黄别调成校车黄：参考图的「金褐」是低饱和 tan，不是纯黄
  amber:  [[0.40, 0.24, 0.05], [0.78, 0.50, 0.11], [0.94, 0.74, 0.38]],
  cream:  [[0.36, 0.32, 0.19], [0.72, 0.64, 0.37], [0.90, 0.84, 0.56]],
  // 参考图近景最大的一块颜色是橄榄/仙草绿和青绿指珊瑚，纯暖色盘铺满会读成「假珊瑚」
  olive:  [[0.15, 0.21, 0.04], [0.38, 0.52, 0.09], [0.60, 0.78, 0.26]],
  tan:    [[0.28, 0.21, 0.09], [0.62, 0.47, 0.21], [0.86, 0.72, 0.42]],
  teal:   [[0.04, 0.15, 0.13], [0.12, 0.42, 0.34], [0.26, 0.68, 0.54]],
};

// 枝径对标参考图近景：acropora 枝径 3–4cm（世界尺度 = baseR × 丛 scale）。
// 旧参数（baseR 0.0128 / segLen 0.062 / levels 5）在 1.5m 处读成「紫色鹿角树」：
// 枝粗 6cm、每根只分叉两三次、节间 16cm——真实珊瑚是密网，分叉频率高一个量级；
// 但反方向的 baseR 0.0056 又细成紫草。挤在中间的 0.010–0.013 才对。
const FORM = {
  // upTropism 压到 0.14–0.15 + wobble 抬到 0.45 以上：向光性一强，
  // 每丛就会读成「从一个点放射出去的直棍束」——参考图的枝是乱网，
  // 方向各异的短节才是「丛」的观感来源
  // 参考图的枝是**粗钝的指状枝**（近景 3–4cm 粗、末端平头），不是细针：
  // baseR 乘上丛的 scale(≈3) 才是世界尺度，0.0056 给出的枝端只有 1.5cm，
  // 一到近景就碎成一丛紫草。加粗到 0.011 后枝端 3.5cm，同时缩短节间
  // （segLen 0.040→0.034）让每根「指」变短变胖。
  staghorn: { nBase: 14, baseR: 0.0110, segLen: 0.034, levels: 6, branchProb: 0.88, spread: 0.80, upTropism: 0.15, taper: 0.90, basePolar: [0.32, 1.05], wobble: 0.50 },
  bushy:    { nBase: 16, baseR: 0.0100, segLen: 0.030, levels: 6, branchProb: 0.92, spread: 0.92, upTropism: 0.13, taper: 0.905, basePolar: [0.45, 1.35], wobble: 0.44 },
  finger:   { nBase: 20, baseR: 0.0130, segLen: 0.033, levels: 5, branchProb: 0.52, spread: 0.54, upTropism: 0.55, taper: 0.92, basePolar: [0.30, 0.78], wobble: 0.18 },
};

// 距离 LOD：远处丛枝梢在画面上只有几像素，照满复杂度建几何会把构建时间吃穿
function addColony(B, x, z, scale, rotY, palKey, formKey, rng, light = 1.0, lod = null, baseY = null, tilt = 0, ox = 1, oz = 0, lowMem = false) {
  // 团块状不是枝状分化出来的形态，走独立构建器（也不吃枝状 LOD 降档：
  // 它本来就便宜，砍掉 rows 只会让瘤块变棱角）
  if (formKey === 'lumpy') {
    growLumpy(B, x, z, scale, rotY, PAL[palKey] ?? PAL.amber, { rnd: rng, light, baseY, tilt, ox, oz });
    return;
  }
  const o = { ...FORM[formKey], rnd: rng, light, baseY, tilt, ox, oz };
  if (lod === 'skirt') {
    // 裙带：主要铺在 15m 外，但只要「有体积、有色块」就够；
    // 极端降档会变成「冬天的秃树」，5 根枝的丛近距离看完全不像珊瑚
    o.nBase = 5;
    o.levels = 3;
    o.branchProb = 0.66;
    o.segLen *= 1.15;
    o.sides = 5;
  } else if (z < -20) {
    // 相机最远能走到 -26，这一档的丛最近只隔 6m：砍 levels 但保住枝数，
    // 否则近看是「沙地上插着几根秃枝」，不是珊瑚
    o.nBase = Math.max(6, Math.round(o.nBase * 0.85));
    o.levels = Math.max(2, o.levels - 2);
    o.branchProb *= 0.85;
    o.sides = 5;
  } else if (z < -5) {
    // 中景：30m 外一律降到这一档。相机可以走到 -26，所以不能砍太狠，
    // 留着「枝梢分叉」的轮廓，只减枝数与管壁边数。
    o.nBase = Math.max(4, Math.round(o.nBase * 0.62));
    o.levels = Math.max(3, o.levels - 1);
    o.branchProb *= 0.85;
    o.sides = 5;
  } else {
    // 枝径降到 1cm 量级后 5 边管壁足够：6 边只会把顶点预算从别处偷走
    o.sides = 5;
  }
  // 手机档：Safari 单标签内存上限约 1GB，默认档 4100 万顶点 ≈ 900MB 缓冲，
  // 真机上转场走完就崩/永远进不去。这里把顶点砍到约 1/8：枝更少、层更浅、
  // 管壁 4 边、侧枝减半。轮廓与配色不变，只是近看不再有密网级别的细枝。
  if (lowMem) {
    o.nBase = Math.max(5, Math.round(o.nBase * 0.50));
    o.levels = Math.max(3, o.levels - 2);
    o.branchProb *= 0.65;
    o.segLen *= 1.16;
    o.sides = 4;
    o.twigProb = 0.10;
  }
  growColony(B, x, z, scale, rotY, PAL[palKey], o);
}

export function buildReef(scene, { lowMem = false } = {}) {
  const B = makeBuilder();
  const rng = mulberry32(SEED + 99);

  // 顶点预算统计钩子：设 globalThis.__REEF_STATS = {} 后按 组:形态 记账，
  // 启动优化只认这份分布（凭感觉砍 LOD 常常砍错档）
  const stats = globalThis.__REEF_STATS;
  for (const c of colonyLayout()) {
    const n0 = stats ? B.tri : 0;
    addColony(B, c.x, c.z, c.scale, c.rotY, c.pal, c.form, rng, c.light, c.lod, c.y ?? null,
              c.tilt ?? 0, c.ox ?? 1, c.oz ?? 0, lowMem);
    if (stats) {
      const k = `${c.lod ?? 'core'}:${c.form}`;
      stats[k] = (stats[k] || 0) + (B.tri - n0);
    }
  }

  // 脑珊瑚 / 桌形
  const domes = [
    [-5.6, -6.2, 0.45, 0xb08a94], [3.1, -7.5, 0.55, 0xa8907e],
    [-1.9, -9.0, 0.70, 0x9c8490], [6.2, -10.5, 0.80, 0xa58878],
    [-8.5, -12.0, 1.0, 0x98807e], [9.5, -15.0, 1.3, 0x907c84],
    [1.5, -18.0, 1.6, 0x8a7c88], [-11.0, -19.0, 1.8, 0x887880],
  ];
  for (const [x, z, r, hex] of domes) addDome(B, x, z, r, hex, rng);
  addTable(B, -3.9, -8.2, 0.50, 0xb09070);
  addTable(B, 5.2, -11.5, 0.62, 0xb89878);

  const geo = B.build();
  // 枝细到 1cm 后，旧 detailAmp 4.0 会把法线揉成毛刺；息肉亮斑交给 uPolyps
  const mesh = new THREE.Mesh(geo, makeMaterial({
    // detailAmp 1.5 在近景把枝面压成「揉皱锡箔」：55/m 的噪声本身只有 1.8cm 周期，
    // 法线压得太狠，每个噪声格都变成一块高对比的硬边亮斑
    detailScale: 70, detailAmp: 0.70, spec: 0.10, wrap: 0.24,
    caustic: 0.75, causticScale: [0.80, 1.65], polyps: 1.0,
    // 顶点色走 Uint8 打包，量程 0-2（见 makeBuilder）
    vcol: 2.0,
  }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
