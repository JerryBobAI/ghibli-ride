// 地形与远山：地面高度查询 heightAt 是全场贴地物体的唯一接口。
// 远山用「幕布」：一条沿 x 起伏的上边缘，贴程序化画的暗蓝笔触。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp, smoothstep, PAL } from './field.js';
import { makeCanvas, paintStroke, strokePath } from './painter.js';

// 谷地：中间平缓，两侧抬升
export function heightAt(x, z) {
  const base = -0.6;
  const roll = (fbm(x * 0.018 + 11.3, z * 0.018 - 4.1, 3, 5) - 0.5) * 2.6;
  // 两侧坡：原来 0.16 的斜率在 55 m 外拔成 60 m 高的碗壁，转头看过去是一整片光秃的褐色大坡。
  // 放宽到 0.055（x=450 处约 22 m）后，侧向读成开阔的缓丘，而不是盆地的墙。
  const valley = Math.max(0, Math.abs(x) - 55) * 0.055;
  // 后场抬升要低于山幕：0.05 时 z=-380 处地面已 17 m，把 22 m 的山幕压成贴在地上的一条蓝带
  const far = Math.max(0, -z - 40) * 0.03;
  return base + roll + valley + far;
}

// —— 画一张「简单材质布」：给定底色/笔触方向/数量 ——
export function paintTexture({
  w, h, seed, colorAt, dirAt, count, lenRange, widthRange, alpha = 0.9,
  fill = 'rgb(30,40,70)',
}) {
  const canvas = makeCanvas(w, h);
  const height = makeCanvas(w / 2, h / 2);
  const ctx = canvas.getContext('2d');
  const hctx = height.getContext('2d');
  const rng = RNG(seed);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  hctx.fillStyle = '#000';
  hctx.fillRect(0, 0, w / 2, h / 2);

  const flow = (u, v) => dirAt(u, v, rng);
  const uScale = 1, vScale = 1;

  for (let i = 0; i < count; i++) {
    const px = rng.f() * w, py = rng.f() * h;
    const u = px / w, v = py / h;
    const [fx, fy] = flow(u, v);
    const ang = Math.atan2(fy, fx) + rng.gauss() * 0.2;
    const len = lerp(lenRange[0], lenRange[1], rng.f());
    const wid = lerp(widthRange[0], widthRange[1], rng.f() ** 1.3);
    const pts = [];
    let x = px, y = py, a = ang;
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const [qx, qy] = flow(clamp(x / w), clamp(y / h));
      a = lerp(a, Math.atan2(qy, qx), 0.5);
      pts.push(x, y);
      x += Math.cos(a) * (len / steps);
      y += Math.sin(a) * (len / steps);
    }
    paintStroke(ctx, hctx, pts, wid, colorAt(u, v, rng), alpha, rng);
  }
  return { canvas, height };
}

// 田块着色：哈希值噪声 → 转 20° 的格子里一块一个色，格边压暗成田埂。
// 只做 albedo 乘子（±15% 量级），不改光照——过冲会在 filmic 后变成色斑。
const PATCH_GLSL = [
  'varying vec2 vPatchXZ;',
  'float p_hash(vec2 p) {',
  '  p = fract(p * vec2(123.34, 456.21));',
  '  p += dot(p, p + 45.32);',
  '  return fract(p.x * p.y);',
  '}',
  'float p_noise(vec2 p) {',
  '  vec2 i = floor(p), f = fract(p);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(p_hash(i), p_hash(i + vec2(1.0, 0.0)), f.x),',
  '             mix(p_hash(i + vec2(0.0, 1.0)), p_hash(i + vec2(1.0, 1.0)), f.x), f.y);',
  '}',
  'float p_fbm(vec2 p) {',
  '  float s = 0.0, a = 0.5;',
  '  for (int i = 0; i < 4; i++) { s += a * p_noise(p); p *= 2.03; a *= 0.5; }',
  '  return s;',
  '}',
  'vec3 patchTint(vec2 p) {',
  '  vec2 q = mat2(0.94, -0.34, 0.34, 0.94) * p;',
  '  float n = p_fbm(p * 0.011);',
  '  vec2 cell = q / vec2(46.0, 34.0);',
  '  vec2 id = floor(cell), f = fract(cell);',
  '  float r = p_hash(id);',
  '  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));',
  '  float edge = smoothstep(0.0, 0.075, d);',
  '  vec3 warm = vec3(1.16, 1.05, 0.88);',
  '  vec3 cool = vec3(0.86, 0.97, 1.13);',
  '  vec3 tint = mix(cool, warm, r);',
  '  return mix(vec3(1.0), tint, 0.78) * mix(0.80, 1.16, n) * mix(0.70, 1.0, edge);',
  '}',
].join('\n');

// 地面
export function buildGround(scene, spec) {
  const geo = new THREE.PlaneGeometry(900, 520, 72, 48);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i) - 120;
    pos.setZ(i, z);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();

  const { canvas } = paintTexture({
    w: 1024, h: 512, seed: 91,
    colorAt: (u, v, r) => {
      const t = Math.min(1, Math.abs(fbm(u * 6, v * 6, 3, 3) - 0.5) * 2.4);
      // 参考画的田是暗蓝绿（橄榄+月光蓝），不是泥棕色。
      // 月光是暖色的，贴图必须偏冷（B > G > R）才能把结果拉回蓝绿，否则整片发棕。
      // 饱和度要给足：经过 filmic 压缩后高光会掉饱和，温柔的值到屏幕上是中性灰（实测 #434442）。
      const c = [
        lerp(14, 44, t), lerp(46, 96, t), lerp(66, 124, t),
      ];
      const k = 0.9 + r.f() * 0.25;
      return c.map((x) => clamp(x * k, 0, 255));
    },
    dirAt: (u, v, r) => [1, (r.f() - 0.5) * 0.25],
    count: 6000, lenRange: [60, 180], widthRange: [6, 20], alpha: 0.75,
    fill: 'rgb(12,24,32)',
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  // 掠射角下各向异性 1 会直接糊成一块平均色——侧向的坡地就成了一片没有笔触的褐色板
  tex.anisotropy = 8;

  const mat = new THREE.MeshStandardMaterial({
    map: tex, roughness: 0.96, metalness: 0,
    color: new THREE.Color(0x9fb8cc),
  });
  // 田块：在大片平铺笔触上再压一层低频色块 + 压暗的田埂，把「一整片空田」
  // 破成一块一块的耕地。用世界 xz 直接算（地面网格原点在原点、无旋转），
  // 不占 UV，也不受 map 的 repeat 影响。
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPatchXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPatchXZ = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PATCH_GLSL)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= patchTint(vPatchXZ);');
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = false;
  scene.add(mesh);
  return mesh;
}

// 远山：幕布 + 笔触
// 幕布脚要融进的地面色（远处地面实测均值 #2E3C5C）
const FOOT = [46, 60, 92];
function hillCurtain({ x0, x1, z, height, tone, seed, segments = 160 }) {
  const geo = new THREE.BufferGeometry();
  const verts = [], uvs = [], idx = [];
  const rng = RNG(seed);
  // 山脊 = 一串高斯圆丘叠加：这样峰是圆的、谷是开的，不像一道平墙（幕布感）
  const nPeaks = Math.max(3, Math.round((x1 - x0) / 110));
  const peaks = [];
  for (let i = 0; i < nPeaks; i++) {
    peaks.push({
      x: lerp(x0, x1, rng.f()),
      h: height * (0.45 + rng.f() * 0.75),
      w: (x1 - x0) * (0.055 + rng.f() * 0.10),
    });
  }
  const ridgeAt = (x) => {
    // 底座抬到 0.30：山脊的谷不能低于它背后的地面（原先 0.16 时，谷底被后场地面顶穿，
    // 地平线上会露出一排细长的黑色裂隙）
    let s = height * 0.30;
    for (const p of peaks) s += p.h * Math.exp(-(((x - p.x) / p.w) ** 2));
    return s;
  };
  let peakMax = 1e-6;
  for (let i = 0; i <= 200; i++) peakMax = Math.max(peakMax, ridgeAt(lerp(x0, x1, i / 200)));
  const norm = (height * 1.02) / peakMax;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = lerp(x0, x1, t);
    const ridge = ridgeAt(x) * norm;
    const top = ridge;
    // 幕布要埋进地面：只到 -6 时会在远山与地形的交线处露出一道锯齿黑缝；
    // 埋太深（-45）贴图会被纵向拉长，横向层理糊成一片平均色
    const bottom = -16;
    verts.push(x, bottom, z, x, top, z);
    uvs.push(t, 1, t, 0);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);

  // 实测参考（2026-11-18 重新采样）：远山是**纯蓝的山**，中位 #384e8b——蓝通道远高于绿。
  // 之前写成蓝绿均衡 (#485c86) 所以看着发灰绿。
  const dark = [lerp(52, 88, tone), lerp(70, 112, tone), lerp(128, 178, tone)];
  const light = [lerp(150, 200, tone), lerp(170, 212, tone), lerp(206, 232, tone)];
  // 山谷/山脚的深色：参考 p10 是 #121b35，我们的山几乎找不到这么暗的地方
  const deep = [lerp(26, 52, tone), lerp(38, 72, tone), lerp(76, 116, tone)];
  const { canvas } = paintTexture({
    w: 1024, h: 256, seed: seed + 7,
    colorAt: (u, v, r) => {
      // v=0 是山脊、v=1 是山脚：脊线一道亮边，上坡受光，谷底压暗
      const rim = Math.exp(-(((v - 0.045) / 0.05) ** 2)) * 0.85;
      const slope = Math.exp(-(((v - 0.22) / 0.22) ** 2)) * 0.45;
      const valley = smoothstep(0.45, 0.95, v) * 0.55;
      // 沿山体转折的笔触层理（横向波纹 + 低频扰动，不是死板横线）
      const band = 0.5 + 0.5 * Math.sin(v * 19 + Math.sin(u * 8.5) * 2.6 + fbm(u * 7, v * 7, 3, seed) * 5);
      const t = clamp(rim + slope + band * 0.44 - valley);
      // 山脚压暗只到 0.52：压满会把整条山幕下半段变成一块没有笔触的深蓝板
      const shade = smoothstep(0.35, 0.95, v) * 0.52;
      const base = dark.map((c, i) => lerp(lerp(c, light[i], t), deep[i], shade));
      // 幕布底边插进地面的那条交线会露出一道暗缝（幕布最底部本来就是最暗的谷色，
      // 而地面在远处是蓝灰）。把最下面 20% 融进地面的平均色（实测 #2E3C5C），交线就看不出来了。
      const foot = smoothstep(0.78, 1.0, v);
      const k = 0.92 + r.f() * 0.16;
      return base.map((c, i) => clamp(lerp(c, FOOT[i], foot * 0.85) * k, 0, 255));
    },
    dirAt: (u, v, r) => [1, Math.sin(u * 9 + v * 4) * 0.55 + (r.f() - 0.5) * 0.5],
    count: 2600, lenRange: [40, 150], widthRange: [5, 15], alpha: 0.85,
    fill: 'rgb(12,20,32)',
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // 山幕加宽（1600 m）后单张铺满会把笔触拉成横向长条；改用镜像平铺：
  // 镜像的左右缘天然对齐，不会出竖直接缝（RepeatWrapping 会），每格约 700 m。
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.repeat.set(Math.max(1, Math.round((x1 - x0) / 700)), 1);

  // 幕布是单面竖直面片，绕序让正面朝 -z；相机在 +z 一侧，所以必须双面渲染
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
}

export function buildHills(scene, spec) {
  const group = new THREE.Group();
  for (const h of spec.layout.hills) {
    group.add(hillCurtain({
      x0: h.x[0], x1: h.x[1], z: h.z, height: h.height,
      tone: h.tone, seed: Math.round(Math.abs(h.z)) + 3,
    }));
  }
  scene.add(group);
  return group;
}
