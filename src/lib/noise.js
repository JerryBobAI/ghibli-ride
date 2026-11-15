// 程序化噪声 —— 技能「瑕疵材质 20%」的地基。全部确定性，按 seed 构造。
import { RNG } from './rng.js';

const F3 = 1 / 3;
const G3 = 1 / 6;

function buildPermutation(seed) {
  const rng = RNG(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  const permMod12 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
    permMod12[i] = perm[i] % 12;
  }
  return { perm, permMod12 };
}

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1,
  0, 1, -1, 0, -1, -1,
]);

export function createNoise(seed = 1) {
  const { perm, permMod12 } = buildPermutation(seed);

  function simplex3(xin, yin, zin) {
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const X0 = i - t;
    const Y0 = j - t;
    const Z0 = k - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;
    const z0 = zin - Z0;

    let i1;
    let j1;
    let k1;
    let i2;
    let j2;
    let k2;
    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
      } else if (x0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
      } else {
        i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
      }
    } else if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    }

    const x1 = x0 - i1 + G3;
    const y1 = y0 - j1 + G3;
    const z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3;
    const y2 = y0 - j2 + 2 * G3;
    const z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3;
    const y3 = y0 - 1 + 3 * G3;
    const z3 = z0 - 1 + 3 * G3;

    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;
    const gi0 = permMod12[ii + perm[jj + perm[kk]]] * 3;
    const gi1 = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3;
    const gi2 = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3;
    const gi3 = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3;

    let n0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    let n1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    let n2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    let n3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;

    // 衰减半径外必须归零：留着原始的负 t 会让 simplex3 掉到 -21，
    // fbm/ridged 的「归一化」就全废了（实测 20% 的采样点越界）。
    if (n0 > 0) {
      n0 *= n0;
      n0 = n0 * n0 * (GRAD3[gi0] * x0 + GRAD3[gi0 + 1] * y0 + GRAD3[gi0 + 2] * z0);
    } else { n0 = 0; }
    if (n1 > 0) {
      n1 *= n1;
      n1 = n1 * n1 * (GRAD3[gi1] * x1 + GRAD3[gi1 + 1] * y1 + GRAD3[gi1 + 2] * z1);
    } else { n1 = 0; }
    if (n2 > 0) {
      n2 *= n2;
      n2 = n2 * n2 * (GRAD3[gi2] * x2 + GRAD3[gi2 + 1] * y2 + GRAD3[gi2 + 2] * z2);
    } else { n2 = 0; }
    if (n3 > 0) {
      n3 *= n3;
      n3 = n3 * n3 * (GRAD3[gi3] * x3 + GRAD3[gi3 + 1] * y3 + GRAD3[gi3 + 2] * z3);
    } else { n3 = 0; }
    return 32 * (n0 + n1 + n2 + n3);
  }

  function simplex2(xin, yin) {
    return simplex3(xin * 0.7071, yin * 0.7071, 0.5);
  }

  function fbm(x, y, z, octaves = 4, lacunarity = 2.0, gain = 0.5) {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * simplex3(x * freq, y * freq, z * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  function ridged(x, y, z, octaves = 4, lacunarity = 2.0, gain = 0.5) {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const n = 1 - Math.abs(simplex3(x * freq, y * freq, z * freq));
      sum += amp * n * n;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  // 域扭曲：让噪声边缘「有机」而不是千篇一律的团块
  function warp(x, y, z, strength = 0.5) {
    const wx = fbm(x + 5.2, y + 1.3, z, 3);
    const wy = fbm(x + 2.7, y + 8.1, z + 4.4, 3);
    const wz = fbm(x + 9.3, y + 3.6, z + 7.7, 3);
    return simplex3(x + wx * strength, y + wy * strength, z + wz * strength);
  }

  // 脊状山脉用的连续域值，返回 [0,1]
  function mountains(x, z, scale = 1, octaves = 5) {
    return ridged(x * scale, z * scale, 0.37, octaves, 2.07, 0.48);
  }

  return { simplex2, simplex3, fbm, ridged, warp, mountains, seed };
}
