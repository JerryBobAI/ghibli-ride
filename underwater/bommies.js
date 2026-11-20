// 礁石群（bommie）：浅海礁盘的结构骨架。
// 参考图里珊瑚不是铺在平沙上，底下是成片的「带呼吸孔的石头」——块状石珊瑚死后
// 留下的孔洞岩体，隆起成丘，顶面和被缘再长满活珊瑚。没有这一层，珊瑚丛读起来
// 像插在白沙上的花束。
//
// 几何：经纬网格球（列首尾共享、极点单顶点，天然没有接缝裂缝）+ 径向位移
//   ① 大尺度分瓣（2 个八度）——丘不是标准球，是有瘤块和腰身的
//   ② 两级 Worley 圆孔——「呼吸孔」，大孔真实入几何，小孔只做浅凹
// 法线交给 computeVertexNormals 做面积加权平均：凹陷会自然带进法线，
// 不需要再算解析梯度（省掉逐顶点 4 次 Worley）。
import * as THREE from 'three';
import { mulberry32, clamp, smoothstep } from './rng.js?v=20261118f';
import { bommieLayout } from './reefLayout.js?v=20261118f';
import { makeMaterial } from './water.js?v=20261118e';

const SEED = 60517;

// 岩面配色：活的石珊瑚是暖褐/灰紫/橄榄，孔洞边被珊瑚藻（粉紫/金黄）染过
// 参考图里没有「灰色鹅卵石」：礁岩表层全被珊瑚藻盖住，是暖褐/粉紫/蜜黄的斑驳。
// 底色太浅 + 藻斑太淡时，远看就读成沙地上的一堆石块。
// 规格：礁岩基底是「粗糙钙化礁石，灰白—浅褐」。旧色板按「被藻盖住的活岩」配的，
// 在单丘布局里会读成一坨暗紫灰的石头——整座丘只剩珊瑚是亮的，轮廓就碎了。
const PAL = [
  { base: [0.62, 0.57, 0.49], algae: [0.68, 0.38, 0.44] },   // 灰白钙化 + 粉珊瑚藻
  { base: [0.56, 0.52, 0.46], algae: [0.57, 0.42, 0.61] },   // 浅灰 + 紫藻
  { base: [0.64, 0.58, 0.45], algae: [0.69, 0.56, 0.29] },   // 浅褐 + 金黄藻
  { base: [0.67, 0.61, 0.51], algae: [0.73, 0.44, 0.45] },   // 米白 + 粉
];

function hash3(x, y, z) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

// 3D 值噪声（三线性 + smoothstep 插值），返回 0..1
function vnoise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const n = (a, b, c) => hash3(xi + a + seed, yi + b - seed, zi + c + (seed * 3)) / 4294967296;
  const c00 = n(0, 0, 0) * (1 - u) + n(1, 0, 0) * u;
  const c10 = n(0, 1, 0) * (1 - u) + n(1, 1, 0) * u;
  const c01 = n(0, 0, 1) * (1 - u) + n(1, 0, 1) * u;
  const c11 = n(0, 1, 1) * (1 - u) + n(1, 1, 1) * u;
  const c0 = c00 * (1 - v) + c10 * v;
  const c1 = c01 * (1 - v) + c11 * v;
  return c0 * (1 - w) + c1 * w;
}

// 最近特征点距离（Worley F1）：圆孔分布的来源。
// 特征点在格内抖 ±0.4，保证最近点仍在 3×3×3 邻格内。
function worleyF1(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let best = 1e9;
  for (let dz = -1; dz <= 1; dz++) {
    const cz = iz + dz;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = iy + dy;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        let h = hash3(cx, cy, cz) ^ seed;
        h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
        const ox = ((h & 1023) / 1023 - 0.5) * 0.8;
        const oy = (((h >>> 10) & 1023) / 1023 - 0.5) * 0.8;
        const oz = (((h >>> 20) & 1023) / 1023 - 0.5) * 0.8;
        const ddx = x - (cx + ox), ddy = y - (cy + oy), ddz = z - (cz + oz);
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d2 < best) best = d2;
      }
    }
  }
  return Math.sqrt(best);
}

// 孔：格心为孔底（1），孔缘到 0
function pitMask(x, y, z, freq, seed) {
  return 1 - smoothstep(0.12, 0.58, worleyF1(x * freq, y * freq, z * freq, seed));
}

// 经纬网格球：列首尾共享、极点单顶点（无接缝、无极点扇形重叠）
function latLongSphere(seg, rows) {
  const pos = [];
  const idx = [];
  const ringStart = [];
  pos.push(0, -1, 0);                       // 南极
  for (let i = 1; i < rows; i++) {
    const phi = -Math.PI / 2 + (i / rows) * Math.PI;
    const cy = Math.sin(phi), cr = Math.cos(phi);
    ringStart.push(pos.length / 3);
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      pos.push(Math.cos(th) * cr, cy, Math.sin(th) * cr);
    }
  }
  const north = pos.length / 3;
  pos.push(0, 1, 0);
  const R = rows - 1;                        // 环数
  const at = (i, j) => ringStart[i] + (((j % seg) + seg) % seg);
  for (let j = 0; j < seg; j++) idx.push(0, at(0, j), at(0, j + 1));
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  for (let j = 0; j < seg; j++) idx.push(north, at(R - 1, j + 1), at(R - 1, j));
  return { pos, idx };
}

// 近景按半径给分辨率，保持顶点间距 ≈5–6cm（孔才解得出来）；远景降到最低档
function moundRes(b, lowMem = false) {
  // 远景也要够分辨率：完全不带孔的大光球在 20m 处一眼假，只做一级大孔即可
  if (b.lod === 'far') return { seg: 44, rows: 26 };
  // 手机档：礁丘是 87MB 的大头之一，分辨率按 0.62 线性降（面积约 0.38）；
  // 孔洞还在，只是边缘不再那么细。
  const k = lowMem ? 0.62 : 1;
  const seg = clamp(Math.round(b.r * 112 * k), 36, 208);
  return { seg, rows: Math.round(seg * 0.64) };
}

export function buildBommies(scene, layout = bommieLayout(), { lowMem = false } = {}) {
  const rng = mulberry32(SEED);
  let total = 0;
  const res = layout.map((b) => {
    const r = moundRes(b, lowMem);
    total += r.seg * (r.rows - 1) + 2;
    return r;
  });

  const P = new Float32Array(total * 3);
  const C = new Float32Array(total * 3);
  const A = new Float32Array(total);
  const IDX = [];
  let vOff = 0;

  layout.forEach((b, bi) => {
    const { seg, rows } = res[bi];
    const near = b.lod !== 'far';
    const sp = latLongSphere(seg, rows);
    const pal = PAL[b.pal];
    const sA = Math.floor(rng() * 1e6);
    const sB = Math.floor(rng() * 1e6);
    const sC = Math.floor(rng() * 1e6);
    const sD = Math.floor(rng() * 1e6);
    const cosR = Math.cos(b.rotY), sinR = Math.sin(b.rotY);
    const cy = b.y0 + b.h * 0.02;
    const ry = b.h * 0.88;                 // 球心略高 + 竖半径压一点：顶 ≈ y0 + h
    const nv = sp.pos.length / 3;

    for (let k = 0; k < nv; k++) {
      const dx0 = sp.pos[k * 3], dy = sp.pos[k * 3 + 1], dz0 = sp.pos[k * 3 + 2];
      // 噪声域：先按本丘朝向旋转 + 位置偏移，避免几十座丘共用同一张花纹
      const dx = dx0 * cosR + dz0 * sinR;
      const dz = -dx0 * sinR + dz0 * cosR;
      const nx = dx + b.x * 0.07, nz = dz + b.z * 0.07;

      // ① 大尺度分瓣：丘不能是标准椭球，要有瘤块、腰身和底座外扩
      let R = 0.90
            + 0.20 * (vnoise3(nx * 1.10, dy * 1.10, nz * 1.10, sA) * 2 - 1)
            + 0.10 * (vnoise3(nx * 2.30 + 3.7, dy * 2.30, nz * 2.30 - 1.9, sA ^ 0x3c6e) * 2 - 1)
            + 0.045 * (vnoise3(nx * 3.1, dy * 3.1, nz * 3.1, sC) * 2 - 1);
      R *= 1 + 0.16 * clamp(-dy, 0, 1);          // 底座外扩：从沙里长出来的丘是上收下阔
      let pBig = 0, pMid = 0, pSmall = 0;
      // ② 呼吸孔：大孔进几何（带噪声调制的疏密深浅），小孔只做浅凹和暗色。
      // 两级大孔叠加（12 + 20）打散单一尺度孔阵的规则感——只用一个频率
      // 会读成高尔夫球表面的均匀凹坑。远景只留一级大孔。
      const pitMod = 0.40 + 1.10 * vnoise3(nx * 2.1 + 11.3, dy * 2.1, nz * 2.1 - 7.1, sD ^ 0x51a7);
      // 孔深：规格要求 10–40cm 的孔真正「贯穿侧壁」。0.032 归一化位移在 3.15m
      // 半径上只有 10cm 深，渲染出来是一层浅麻点。加深到 16cm，孔径一格的
      // 明暗落差才够读出「巨型海绵」的洞
      // 大丘（hero）的孔再加深一档：珊瑚裹满之后，露出来的岩面只剩丛与丛的缝隙，
      // 浅麻点在那几条缝里完全读不出来，参考图上那些黑洞是整座丘的辨识特征
      const pitK = b.hero ? 1.40 : 1.0;
      pBig = pitMask(nx, dy, nz, 12, sB);
      R -= 0.050 * pitK * pBig * pitMod;
      if (near) {
        pMid = pitMask(nx, dy, nz, 20, sA ^ 0x7777);
        pSmall = pitMask(nx, dy, nz, 34, sD);
        R -= 0.024 * pMid + 0.014 * pSmall;
      }

      const px = b.x + dx0 * R * b.r;
      const py = cy + dy * R * ry;
      const pz = b.z + dz0 * R * b.r;
      // 全局缓冲要带本丘的顶点偏移（不加 vOff 会把每座丘都写回缓冲区开头）
      const o3 = (vOff + k) * 3;
      P[o3] = px; P[o3 + 1] = py; P[o3 + 2] = pz;

      // ---- 顶点色：上用受光、下暗；珊瑚藻覆盖斑；孔内压暗 ----
      const up = dy;
      const shade = 0.70 + 0.34 * clamp(up * 0.5 + 0.5, 0, 1);
      const mot = 0.76 + 0.40 * vnoise3(nx * 5.4, dy * 5.4, nz * 5.4, sC ^ 0x5bd1);
      // 珊瑚藻：低频大斑 + 高频细斑（真实礁岩被粉紫/金黄的壳状藻盖得斑斑驳驳）
      // 覆盖阈放宽到 0.36–0.72：原来只有三成岩面被珊瑚藻染到，剩下的读成灰绿石头；
      // 参考图的礁岩几乎整面是粉紫/金黄壳状藻
      // 覆盖度要收：阈值放到 0.36 时整面岩都被染成紫/粉，读成「一块紫灰石头」。
      // 规格是「粗糙钙化礁石，灰白—浅褐」——藻是斑，不是底
      const algaeL = smoothstep(0.50, 0.80, vnoise3(nx * 2.2 - 3.1, dy * 2.2, nz * 2.2 + 5.7, sD ^ 0x27d4));
      const algaeF = smoothstep(0.62, 0.86, vnoise3(nx * 7.5, dy * 7.5, nz * 7.5, sB ^ 0x6f2c));
      const mixA = Math.min(0.52, algaeL * 0.56 + algaeF * 0.26);
      // 孔底越深越暗（孔里没有直射光）
      const pitDark = 1 - (b.hero ? 0.84 : 0.68) * pBig - 0.34 * pMid - 0.28 * pSmall;
      const rr = (pal.base[0] + (pal.algae[0] - pal.base[0]) * mixA) * shade * mot * pitDark;
      const gg = (pal.base[1] + (pal.algae[1] - pal.base[1]) * mixA) * shade * mot * pitDark;
      const bb = (pal.base[2] + (pal.algae[2] - pal.base[2]) * mixA) * shade * mot * pitDark;
      C[o3] = rr; C[o3 + 1] = gg; C[o3 + 2] = bb;

      // ---- AO：朝上亮、孔内暗、贴地处暗（接触阴影） ----
      const hAbove = py - b.y0;
      let ao = 0.42 + 0.62 * clamp(up * 0.5 + 0.5, 0, 1);
      ao *= 1 - (b.hero ? 0.66 : 0.50) * pBig - 0.26 * pMid - 0.18 * pSmall;
      // 底部接触阴影不能压太黑：0.52 的下限把丘脚整圈压成黑礁石，
      // 白沙滩上读作「埋在沙里的黑色大石头」。规格要的是灰白—浅褐钙化岩
      ao *= 0.68 + 0.32 * smoothstep(0.0, 0.55 * b.h, hAbove);
      A[vOff + k] = clamp(ao, 0.10, 1.05);
    }

    for (let i = 0; i < sp.idx.length; i++) IDX.push(sp.idx[i] + vOff);
    vOff += nv;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.setAttribute('aAO', new THREE.BufferAttribute(A, 1));
  geo.setIndex(IDX);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, makeMaterial({
    // wrap 提到 0.38：顶光下侧壁 ndl≈0，只靠半球环境光会整圈压成深灰，
    // 白沙滩上一座「黑石头」。0.38 相当于那层被上坡挡住、只在礁体内反复散射的光
    detailScale: 26, detailAmp: 2.4, spec: 0.07, wrap: 0.38, caustic: 0.85,
    causticScale: [0.78, 1.62],
  }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
