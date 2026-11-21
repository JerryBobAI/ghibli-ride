// 确定性随机与噪声（CPU 侧：地形高度场/布点/纹理绘制共用）
// 纪律1：禁 Math.random，一切过种子 hash

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 2D 整数 hash → [0,1)
export function hash2(ix, iz, seed) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t) { return t * t * (3 - 2 * t); }

// 2D value noise，输出 [-1,1]
export function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = fade(x - ix), fz = fade(z - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  const u = a + (b - a) * fx, v = c + (d - c) * fx;
  return (u + (v - u) * fz) * 2 - 1;
}

// 分形叠加，输出约 [-1,1]
export function fbm(x, z, seed, oct = 4, lac = 2.0, gain = 0.5) {
  let sum = 0, amp = 1, norm = 0, fx = x, fz = z;
  for (let i = 0; i < oct; i++) {
    sum += vnoise(fx, fz, seed + i * 101) * amp;
    norm += amp; amp *= gain; fx *= lac; fz *= lac;
  }
  return sum / norm;
}

// 圆润山脊噪声：ridge(v) = (1 - sqrt(v^2 + .012))^2（Day15 配方）
export function ridge(x, z, seed, oct = 4) {
  let sum = 0, amp = 1, norm = 0, fx = x, fz = z;
  for (let i = 0; i < oct; i++) {
    const v = vnoise(fx, fz, seed + i * 131);
    const r = Math.pow(1 - Math.sqrt(v * v + 0.012), 2);
    sum += r * amp; norm += amp; amp *= 0.55; fx *= 2.1; fz *= 2.1;
  }
  return sum / norm;
}
