// 程序化纹理工具 —— 技能「瑕疵材质 20%」：噪声打底 + 风化掩码 + 法线/粗糙度派生。
import * as THREE from 'three';
import { createNoise } from './noise.js';

export function makeTexture(size, writePixel, opts = {}) {
  const {
    colorSpace = THREE.NoColorSpace,
    wrap = THREE.RepeatWrapping,
    anisotropy = 8,
    generateMipmaps = true,
  } = opts;
  const data = new Uint8Array(size * size * 4);
  const px = [0, 0, 0, 255];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      px[0] = 0;
      px[1] = 0;
      px[2] = 0;
      px[3] = 255;
      writePixel(x, y, size, px);
      const i = (y * size + x) * 4;
      data[i] = px[0];
      data[i + 1] = px[1];
      data[i + 2] = px[2];
      data[i + 3] = px[3];
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.generateMipmaps = generateMipmaps;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// 高度场 → 法线贴图（Sobel 3x3）
export function heightToNormalTexture(height, size, strength = 2.0) {
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  return makeTexture(size, (x, y, s, px) => {
    const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)
      - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
    const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)
      - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
    let nx = -dx * strength;
    let ny = -dy * strength;
    const nz = 1.0;
    const len = Math.hypot(nx, ny, nz) || 1;
    px[0] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
    px[1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
    px[2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
  });
}

// 通用灰度细节噪声（可平铺）
export function detailHeight(size, seed = 1, { scale = 8, octaves = 5, ridged = false } = {}) {
  const n = createNoise(seed);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 用环形采样保证四边接缝连续
      const a = (x / size) * Math.PI * 2;
      const b = (y / size) * Math.PI * 2;
      const cx = Math.cos(a) * scale;
      const cz = Math.sin(a) * scale;
      const cy = Math.cos(b) * scale;
      const dw = Math.sin(b) * scale;
      const v = ridged
        ? n.ridged(cx, cy, cz + dw, octaves)
        : n.fbm(cx, cy, cz + dw, octaves);
      h[y * size + x] = v;
    }
  }
  return h;
}

export function detailNormalTexture(size, seed, opts = {}) {
  const { strength = 1.6, ...rest } = opts;
  return heightToNormalTexture(detailHeight(size, seed, rest), size, strength);
}

// 灰度噪声贴图（用作粗糙度 / 湿度 / 污渍）
export function detailGrayTexture(size, seed, opts = {}) {
  const { lo = 0.25, hi = 0.95, ...rest } = opts;
  const h = detailHeight(size, seed, rest);
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < mn) mn = h[i];
    if (h[i] > mx) mx = h[i];
  }
  const span = mx - mn || 1;
  return makeTexture(size, (x, y, s, px) => {
    const v = (h[y * s + x] - mn) / span;
    const c = Math.round((lo + (hi - lo) * v) * 255);
    px[0] = c;
    px[1] = c;
    px[2] = c;
  });
}

// 多通道风化：R=水渍 G=锈迹 B=地衣/污垢 A=边缘磨损
export function weatherMasks(size, seed = 3, { scale = 5 } = {}) {
  const a = createNoise(seed);
  const b = createNoise(seed + 101);
  const c = createNoise(seed + 211);
  const h = new Float32Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 6.283;
      const v = (y / size) * 6.283;
      const wx = Math.cos(u) * scale;
      const wy = Math.sin(v) * scale;
      const p1 = a.warp(wx, wy, 0.5, 0.9) * 0.5 + 0.5;
      const p2 = b.warp(wx + 3.1, wy + 5.7, 1.5, 0.7) * 0.5 + 0.5;
      const p3 = c.warp(wx + 8.3, wy + 2.2, 2.5, 0.8) * 0.5 + 0.5;
      const i = (y * size + x) * 4;
      h[i] = Math.pow(p1, 3.0); // 水渍：稀疏、块状
      h[i + 1] = Math.pow(p2, 4.5); // 锈迹：更稀疏
      h[i + 2] = Math.pow(p3, 1.6); // 污垢：大面积低频
      h[i + 3] = Math.min(1, Math.pow(Math.abs(p1 * p2 - 0.25) * 4.0, 2.0)); // 磨损
    }
  }
  return makeTexture(size, (x, y, s, px) => {
    const i = (y * s + x) * 4;
    px[0] = Math.round(h[i] * 255);
    px[1] = Math.round(h[i + 1] * 255);
    px[2] = Math.round(h[i + 2] * 255);
    px[3] = Math.round(h[i + 3] * 255);
  });
}

// Canvas 2D 绘制（贴花 / 标识 / 手绘质感），返回 CanvasTexture
export function canvasTexture(size, draw, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  draw(g, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.colorSpace ?? THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = opts.wrap ?? THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// 木纹：年轮 + 纤维 + 色差
export function woodTexture(size = 512, seed = 9, opts = {}) {
  const { light = [0.62, 0.45, 0.28], dark = [0.36, 0.22, 0.12] } = opts;
  const n = createNoise(seed);
  const fiber = createNoise(seed + 7);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const ring = Math.abs(Math.sin((u * 26 + n.fbm(u * 3, v * 2, 0.5, 4) * 1.8) * Math.PI));
      const grain = fiber.fbm(u * 180, v * 12, 1.0, 3) * 0.18;
      h[y * size + x] = THREE.MathUtils.clamp(ring * 0.8 + grain, 0, 1);
    }
  }
  const color = makeTexture(size, (x, y, s, px) => {
    const t = h[y * s + x];
    px[0] = Math.round((dark[0] + (light[0] - dark[0]) * t) * 255);
    px[1] = Math.round((dark[1] + (light[1] - dark[1]) * t) * 255);
    px[2] = Math.round((dark[2] + (light[2] - dark[2]) * t) * 255);
  }, { colorSpace: THREE.SRGBColorSpace });
  return { color, height: h, normal: heightToNormalTexture(h, size, 1.2) };
}
