// 确定性随机：所有几何/布点/动画都必须过这里（纪律 1），禁 Math.random。
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash21(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash21(xi + seed, yi);
  const b = hash21(xi + 1 + seed, yi);
  const c = hash21(xi + seed, yi + 1);
  const d = hash21(xi + 1 + seed, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// 分形噪声，octaves 层、每层半幅
export function fbm(x, y, seed, octaves = 4) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    s += vnoise(x * f, y * f, seed + i * 131) * amp;
    norm += amp;
    amp *= 0.5; f *= 2.03;
  }
  return s / norm;
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// 反向 smoothstep：a>b 时得到 1→0
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
