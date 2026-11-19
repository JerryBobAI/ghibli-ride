// 场：噪声 / 笔触方向场 / 颜色场。
// 坐标约定：plate 空间 (u,v) ∈ [0,1]²，u 向右，v 向下（与 canvas 一致）。
// 颜色场按参考画的构图分区手写——这是「有界证据提取」，不是随机乱涂。

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// 值噪声（quintic 插值），输出 0..1
export function vnoise(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm(x, y, oct = 4, seed = 0, lac = 2.03, gain = 0.5) {
  let s = 0, amp = 1, norm = 0, fx = x, fy = y;
  for (let i = 0; i < oct; i++) {
    s += vnoise(fx, fy, seed + i * 17) * amp;
    norm += amp; amp *= gain; fx *= lac; fy *= lac;
  }
  return s / norm;
}

// 旋度噪声：标量场取旋度 → 无散度向量场（笔触汇聚/发散自然）
export function curlNoise(x, y, seed = 0, e = 0.08) {
  const n1 = fbm(x, y + e, 3, seed), n2 = fbm(x, y - e, 3, seed);
  const n3 = fbm(x + e, y, 3, seed), n4 = fbm(x - e, y, 3, seed);
  return [(n1 - n2) / (2 * e), -(n3 - n4) / (2 * e)];
}

// —— 调色板：按参考图分区采样实测（python 取中位/p10/p90，2026-11-18）——
// 全图中位 #4a658b、p25 #263447、p75 #7996ae、p95 #c5cfd1：整体是偏灰的钴蓝，不是深蓝。
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
export const PAL = {
  deep: hex(0x16224a),      // p10 级暗部（涡旋缝隙、地平线）
  dark: hex(0x273a68),
  mid: hex(0x445c93),       // 天空主色（实测中位）
  light: hex(0x6f92c8),     // 亮部（涡旋亮环）——比实测 p75 更饱和，给笔触留本色
  pale: hex(0xd5dfe9),      // p95 级最亮笔触（云带核心）
  cream: hex(0xdfe3d8),     // 月晕内侧的奶白
  yellow: hex(0xe6cf4e),    // 星光/月盘
  white: hex(0xf2e793),
  // 云带里的土黄/橄榄笔触：参考画那条「奶白气流」其实一半是奶油、一半是卡其
  khaki: hex(0xa89a66),
  olive: hex(0x3d4424),
  oliveDark: hex(0x151b16), // 前景灌木实测 #151b16
  cypress: hex(0x191f1b),   // 柏树暗部实测
  cypressWarm: hex(0x557ba1), // 柏树「亮边」其实是冷蓝灰（天光），不是暖棕
  roof: hex(0x293039),      // 屋顶实测
  roofLight: hex(0x455365),
  wall: hex(0x2b3340),      // 房子墙其实很暗（剪影）
  wallWarm: hex(0x4a5364),
};

const mix3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// 云带中心线：从左中向右上抬升（参考画里那条奶白色的「气流带」）
export function bandY(u) {
  return 0.605 - 0.335 * u + 0.055 * Math.sin(u * 6.5 + 0.9);
}

// 大尺度明暗池：从参考画分区实测反推（右侧中段最亮、左上下方压暗）
const POOLS = [
  { u: 0.72, v: 0.40, r: 0.24, col: 'pale', k: 0.42 },   // 右中亮区（实测 #a5bbb8）
  { u: 0.43, v: 0.35, r: 0.19, col: 'light', k: 0.40 },  // 大漩涡中心（实测 #6887ae）
  { u: 0.10, v: 0.50, r: 0.17, col: 'light', k: 0.30 },  // 左侧云带
  { u: 0.18, v: 0.10, r: 0.26, col: 'deep', k: 0.42 },   // 左上压暗
  { u: 0.90, v: 0.05, r: 0.22, col: 'deep', k: 0.30 },   // 右上角暗
  { u: 0.56, v: 0.70, r: 0.22, col: 'deep', k: 0.38 },   // 中下暗（地平线上方）
  { u: 0.30, v: 0.60, r: 0.14, col: 'light', k: 0.26 },  // 左下亮带
];

// 颜色场：u,v ∈ plate 空间
export function skyColor(u, v, vortices) {
  const n1 = fbm(u * 2.6, v * 2.6, 4, 11);             // 大尺度：决定明暗大区
  const n2 = fbm(u * 6.5 + 3.1, v * 6.5 - 1.7, 3, 23); // 中尺度：笔触级色差
  const n3 = fbm(u * 13.5 + 7.7, v * 13.5 - 2.3, 2, 41);

  // 基底：噪声拉伸对比后，在暗蓝↔中蓝之间铺
  const n1c = smoothstep(0.30, 0.70, n1);
  let c = mix3(PAL.dark, PAL.mid, 0.22 + 0.62 * n1c);
  c = mix3(c, PAL.light, smoothstep(0.50, 1.0, n1c) * 0.30);

  // 云带：横贯中部的淡蓝白气流
  const bd = v - bandY(u);
  const bw = 0.045 + 0.030 * n2;
  const b = Math.exp(-((bd / bw) ** 2));
  c = mix3(c, PAL.pale, b * 0.58);
  c = mix3(c, PAL.light, Math.exp(-((bd / (bw * 2.4)) ** 2)) * 0.30);

  // 大尺度明暗池
  for (const p of POOLS) {
    const d = Math.hypot(u - p.u, v - p.v);
    c = mix3(c, PAL[p.col], p.k * Math.exp(-((d / p.r) ** 2)));
  }

  // 漩涡：亮暗同心环（画面结构的灵魂） + 亮心
  for (const vo of vortices) {
    const dx = u - vo.u, dy = v - vo.v;
    const r = Math.hypot(dx, dy) + 1e-5;
    const th = Math.atan2(dy, dx);
    const ring = 0.5 + 0.5 * Math.sin((r / vo.ring) * 19.0 - th * 1.35 + n2 * 2.4);
    const w = Math.exp(-((r / (vo.r * 1.95)) ** 2)) * Math.abs(vo.spin);
    const amp = 0.35 + 1.30 * Math.abs(ring - 0.5);
    c = mix3(c, ring > 0.55 ? PAL.light : PAL.deep, w * amp * 0.95);
    c = mix3(c, PAL.pale, Math.exp(-((r / (vo.r * 0.30)) ** 2)) * 0.55);
  }

  // 地平线压暗：原来的 0.62-0.95 起点在地平线**以下**（v=0.66 才是 el=0），
  // 于是地平线以上那 10° 几乎没被压过——画面上就是一条横贯的奶白薄雾带。
  // 参考画的地平线一带是深钴蓝，云带在它上方十几度
  c = mix3(c, PAL.deep, smoothstep(0.48, 0.68, v) * 0.62);

  // 提饱和：实测参考的天空更「钴」（同明度下蓝端更高），灰度感是笔触叠色造成的
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  c = [lum + (c[0] - lum) * 1.16, lum + (c[1] - lum) * 1.16, lum + (c[2] - lum) * 1.16];

  // 颜料不均 + 整体曝光：实测参考天空 p50 #6483a8，此前的 #48618d 整体暗约 30%
  return scale3(c, (0.95 + 0.10 * n3) * 1.16);
}

// 笔触方向场：全局风向 + 漩涡切向 + 旋度噪声
export function flowAt(u, v, vortices) {
  // 全局：沿着云带方向（左下 → 右上）
  const windA = -0.62 + 0.30 * Math.sin(u * 5.2 + 1.1);
  let fx = Math.cos(windA) * 0.60;
  let fy = Math.sin(windA) * 0.60;

  for (const vo of vortices) {
    const dx = u - vo.u, dy = v - vo.v;
    const r = Math.hypot(dx, dy) + 1e-5;
    const w = Math.exp(-((r / (vo.r * 1.55)) ** 2)) * vo.spin * 2.1;
    fx += (-dy / r) * w;
    fy += (dx / r) * w;
  }

  const cn = curlNoise(u * 4.2, v * 4.2, 7);
  fx += (cn[0] - 0.5) * 0.55;
  fy += (cn[1] - 0.5) * 0.55;

  // 近地平线：整体压成水平带状（参考画下方是一道道横着的蓝笔触）
  const hz = smoothstep(0.60, 0.96, v) * 0.62;
  fx = lerp(fx, 1, hz);
  fy = lerp(fy, 0, hz);
  // 顶部：压成横向气流。天顶附近球面把横向压缩 cos(el)，竖笔会被拉成放射状长条，
  // 所以这里必须把 fy 收到接近 0，不能再给「上扬」
  const tp = smoothstep(0.40, 0.08, v) * 0.80;
  fx = lerp(fx, 1.0, tp);
  fy = lerp(fy, 0.02, tp);

  const len = Math.hypot(fx, fy) + 1e-6;
  return [fx / len, fy / len];
}

// 云带附近笔触更「亮」，用于给笔触选色时判断是否落在高光带
export function bandWeight(u, v) {
  const bd = v - bandY(u);
  return Math.exp(-((bd / 0.06) ** 2));
}

export { mix3, scale3 };
