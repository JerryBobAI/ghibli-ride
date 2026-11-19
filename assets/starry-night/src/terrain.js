// 地形与远山：地面高度查询 heightAt 是全场贴地物体的唯一接口。
// 远山用「幕布」：一条沿 x 起伏的上边缘，贴程序化画的暗蓝笔触。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp, smoothstep, PAL } from './field.js';
import { makeCanvas, paintStroke, strokePath } from './painter.js';

// 谷地：中间平缓，两侧抬升
export function heightAt(x, z) {
  const base = -0.6;
  // 大尺度缓丘：波长 ~290 m、振幅 ±5.4 m。原来的地形只有一层 55 m 波长的 ±1.3 m 滚浪，
  // 一眼望去 1000 m 见方的田就是一块平板——走到外野「什么也没有」，一半是这个原因。
  // 基频压到 0.0035（0.018 那种频率在 16 m 一格的地面网格上会被采成棱面）
  const swell = (fbm(x * 0.0035 + 3.7, z * 0.0035 - 8.2, 3, 17) - 0.5) * 2 * 5.4;
  const roll = (fbm(x * 0.018 + 11.3, z * 0.018 - 4.1, 3, 5) - 0.5) * 2.6;
  // 两侧坡：原来 0.16 的斜率在 55 m 外拔成 60 m 高的碗壁，转头看过去是一整片光秃的褐色大坡。
  // 放宽到 0.055（x=450 处约 22 m）后，侧向读成开阔的缓丘，而不是盆地的墙。
  const valley = Math.max(0, Math.abs(x) - 55) * 0.055;
  // 后场抬升要低于山幕：0.05 时 z=-380 处地面已 17 m，把 22 m 的山幕压成贴在地上的一条蓝带
  const far = Math.max(0, -z - 40) * 0.03;
  return base + swell + roll + valley + far;
}

// —— 画一张「简单材质布」：给定底色/笔触方向/数量 ——
export function paintTexture({
  w, h, seed, colorAt, dirAt, count, lenRange, widthRange, alpha = 0.9,
  fill = 'rgb(30,40,70)', tile = false, tileX = false,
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
    const col = colorAt(u, v, rng);
    if (!tile && !tileX) {
      paintStroke(ctx, hctx, pts, wid, col, alpha, rng);
      continue;
    }
    // 可平铺：同一笔在 ±w（tileX）或 ±w 与 ±h（tile）的偏移上各画一次，越过边界的部分自然接上。
    // 只给需要「贴满一个面」的贴图用，常规贴图开了就是 3/9 倍开销。
    // 山幕只要横向无缝——它的 v 是「脊线 → 山脚」，纵向平铺会把山脊的颜色抹到山脚
    const oy0 = tile ? -1 : 0, oy1 = tile ? 1 : 0;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = oy0; oy <= oy1; oy++) {
        const sx = ox * w, sy = oy * h;
        paintStroke(ctx, hctx, pts.map((p, i) => p + (i % 2 === 0 ? sx : sy)), wid, col, alpha, rng);
      }
    }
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
  'vec3 patchTint(vec2 p, float dist) {',
  '  vec2 q = mat2(0.94, -0.34, 0.34, 0.94) * p;',
  '  float n = p_fbm(p * 0.011);',
  '  vec2 cell = q / vec2(46.0, 34.0);',
  '  vec2 id = floor(cell), f = fract(cell);',
  '  float r = p_hash(id);',
  '  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));',
  // 田界带收窄压淡：0.075 / 0.70 是给默认机位（离地 16 m 俯看）定的，
  // 但相机能落到地面上之后，46×34 m 的旋转格网在掠射角下变成一道道深色 V 形折线，
  // 整片田读成一块有折痕的蓝布。收窄到 0.035、压到 0.82，远看只是田块边界
  '  float edge = smoothstep(0.0, 0.035, d);',
  // 冷暖差收窄：1.26 的红乘子把蓝底翻成砖红——近景那条横贯的「泥带」就是它。
  // 参考画的田是 B>G>R 的蓝绿，暖块只该是微暖的橄榄，不是土红
  '  vec3 warm = vec3(1.13, 1.02, 0.91);',
  '  vec3 cool = vec3(0.84, 0.99, 1.19);',
  '  vec3 tint = mix(cool, warm, r);',
  // 远场偏冷：暖月光 + 中性环境光会把 500 m 外的田洗成一块中性灰，
  // 夹在饱和钴蓝的天空下方就读成「土黄坡」。参考画的远田一路都是蓝的
  '  tint = mix(tint, vec3(0.80, 0.96, 1.28), smoothstep(120.0, 700.0, dist) * 0.85);',
  // 犁沟：每块地一个自己的垄向。近处是看得见的沟，远处必须收掉——
  // 3 m 的条纹在 200 m 外只有亚像素宽，不收就是一片摩尔纹
  '  float ang = p_hash(id + 31.7) * 3.14159;',
  '  float fur = dot(f * vec2(46.0, 34.0), vec2(cos(ang), sin(ang)));',
  '  float stripe = 0.5 + 0.5 * sin(fur * 2.4 + n * 5.0);',
  '  float near = 1.0 - smoothstep(30.0, 110.0, dist);',
  '  float furrow = mix(1.0, 0.80 + 0.38 * stripe, near * 0.9);',
  // 中远景的大垄：2.6 m 的犁沟在 110 m 外收掉之后，整片地会退回一板平滑蓝。
  // 每块田再给一道 ~30 m 周期、边缘较硬的垄——远处看就是「一道亮一道暗」的田，
  // 这正是参考画村外那片坡地的骨架。1600 m 以外收掉，免得亚像素起摩尔纹
  '  float s2 = 0.5 + 0.5 * sin(fur * 0.21 + n * 4.0);',
  '  float stripe2 = smoothstep(0.40, 0.60, s2);',
  '  float mid = smoothstep(40.0, 130.0, dist) * (1.0 - smoothstep(1600.0, 3000.0, dist));',
  '  float furrow2 = mix(1.0, 0.84 + 0.32 * stripe2, mid * 0.75);',
  // 细垄只留给真正贴脸的漫游机位（默认机位最底边离地也有 60 m，
  // 试过拉到 200 m：fract 边界+噪声会把田切成一块块迷彩，不是垄）
  '  float fine = p_noise(q * 1.7);',
  '  float s3 = 0.5 + 0.5 * sin(fur * 5.1 + fine * 3.0);',
  '  float nearD = 1.0 - smoothstep(14.0, 44.0, dist);',
  '  float detail = mix(1.0, 0.86 + 0.28 * smoothstep(0.34, 0.66, s3), nearD * 0.9);',
  // 低频明暗差放大到 0.62-1.30：田与田之间必须有「这块亮、那块暗」的分块，
  // ±18% 在无光照画面里只够做一层很淡的斑，整片地读成一块连续的青色水面
  '  return mix(vec3(1.0), tint, 1.0) * mix(0.62, 1.32, n) * mix(0.82, 1.0, edge) * furrow * furrow2 * detail;',
  '}',
].join('\n');

// 地面
export function buildGround(scene, spec) {
  // 2.2×1.4 km：漫游能走到 x=±760 / z=440，原来 900×520 的地面在 400 m 外就断成悬崖
  // 分段 150×110（24 m 一格）撑不住新加的 290 m 缓丘——起伏被采成一块块斜平面，
  // 远看是一层低多边形的棱面。加密到 240×200（15 m 一格），4.8 万顶点仍是一个 draw call
  const geo = new THREE.PlaneGeometry(3600, 3000, 240, 200);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i) - 200;
    pos.setZ(i, z);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();

  // 地形起伏的明暗烘进顶点色：地面改无光照材质（见下），原本由方向光给的
  // 坡面受光/背光必须自己补上，否则整片地是一张平贴图，山丘的形体全没了。
  // 25 m 一个顶点刚好是这个尺度的低频形体，不会和笔触抢频率
  {
    const nrm = geo.attributes.normal;
    const moon = new THREE.Vector3(0.38, 0.46, -0.8).normalize();
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const ndl = Math.max(0, nrm.getX(i) * moon.x + nrm.getY(i) * moon.y + nrm.getZ(i) * moon.z);
      // 0.70 是平地基准（法线朝上时 ndl = 0.46），受光坡稍亮、背光坡压到 0.7
      const s = clamp(0.62 + ndl * 0.75, 0.55, 1.22);
      col[i * 3] = s; col[i * 3 + 1] = s; col[i * 3 + 2] = s;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }

  // 1024×512 → 2048×1024：默认机位离地 16 m、看 30-60 m 外的地面时贴图是被放大的，
  // 一张 0.15 m/px 的图在这个距离上糊成一团团软斑。图放大一倍、笔触像素尺寸同比放大，
  // 世界尺度与覆盖率不变，只是近景多了一档清晰度
  const { canvas } = paintTexture({
    w: 2048, h: 1024, seed: 91,
    colorAt: (u, v, r) => {
      // 2.4 → 3.4：噪声幅值本身只有 ±0.15 左右，×2.4 之后 t 全都挤在 0.35 以下，
      // 整片田只剩暗端。放大斜率后亮笔才占得上位置（实测下半幅 p90 0.29，参考 0.55）
      const t0 = Math.min(1, Math.abs(fbm(u * 6, v * 6, 3, 3) - 0.5) * 3.4);
      // 一笔尺度的明暗差：t 只随低频噪声平滑变化，相邻两笔几乎同色，整片田就是一张
      // 带纹理的渐变纸。实测下半幅局部梯度只有参考的 1/3，缺的就是「笔与笔之间」的落差
      const nA = fbm(u * 34 + 3.3, v * 28 - 1.1, 3, 61);
      const t = clamp(t0 + (nA - 0.5) * 0.85);
      // 参考画的田是暗蓝绿（橄榄+月光蓝），不是泥棕色。
      // 月光是暖色的，贴图必须偏冷（B > G > R）才能把结果拉回蓝绿，否则整片发棕。
      // 饱和度要给足：经过 filmic 压缩后高光会掉饱和，温柔的值到屏幕上是中性灰（实测 #434442）。
      // 亮端必须到淡蓝绿：实测参考田地下 1/3 的 p50/p90 是 54/129，
      // 原来封顶在 (44,96,124) 只有 63/…，整片田读成一块没有亮笔的暗板
      // 亮端再抬一档：实测下半幅 p90 只有 52-74，参考是 100-131。filmic 的 toe
      // 会把暗部统一压平，所以贴图必须比目标值高一大截才能留下亮笔。
      // 但 R/G/B 不能拉平：月光是暖的，中性贴图会被打成一整片土黄坡；
      // 参考田是 B>G>R 的蓝绿，所以亮端必须越亮越偏蓝
      // 暗端抬起来：原来的 10/30/54 在 filmic toe 之后接近黑，配上亮笔就是
      // 「深褐色泥地 + 一道道奶白刷痕」，视觉上读成泥而不是田（实测暗 5% ≈ (21,26,38)）
      // 无光照之后贴图原色直接出画，亮端必须按**成品**定：
      // (126,184,212) 在屏幕上是偏青的近白，整片田读成结了冰的水面。
      // 参考田的亮笔到不了这么亮，而且越亮越偏蓝灰而不是青
      // 色值按**成品**反推：地面早已改成无光照材质（见下），贴图原色直出，
      // 所以这里必须直接对齐参考的分带实测——参考田 p10/p50/p90 = 12/45/120，
      // 而我们下半幅实测只有 5/21/42，整片田在 filmic 之后被压成一块深蓝板。
      // 蓝偏也要收：原来 B/R ≈ 2.4 是为了抵消暖月光，现在没有月光了，
      // 那份蓝偏直接出画，田读成结冰的水面。参考田 p50 是近乎中性的 (38,47,59)
      const c = [
        lerp(34, 100, t), lerp(46, 126, t), lerp(58, 156, t),
      ];
      // 逐笔明暗差：±22% 的连续抖动落在平滑色场上，相邻两笔还是几乎同色——
      // 实测下半幅局部梯度只有参考的一半，缺的就是「亮笔/暗笔」的硬落差。
      // 两档改成 0.58/1.62：在暗部，0.74↔1.24 换算到显示空间只差十几级，
      // 一刷一刷的边界根本出不来；要拉到近 2 倍才有参考画那种硬落差
      const k = (r.f() < 0.58 ? 0.56 : 1.34) * (0.94 + r.f() * 0.12);
      return c.map((x) => clamp(x * k, 0, 255));
    },
    // 田垄方向要有变化：全横向的短笔叠起来就是一层横向拉丝，读不出「田」。
    // 按低频噪声铺出几片不同走向的耕地（参考画村外就是几个方向的田块拼在一起）
    dirAt: (u, v, r) => {
      const a = (fbm(u * 2.4, v * 2.4, 2, 29) - 0.5) * 1.5;
      return [Math.cos(a), Math.sin(a) * 1.6 + (r.f() - 0.5) * 0.55];
    },
    // 笔要按**观看距离**定粗细。2-5 m 的大笔在 100 m 外才勉强还能算「笔」，
    // 但默认机位画面底边离地只有 28 m——那里的 2-5 m 笔宽是 50-120 px，
    // 占了画面宽度的一成，读出来是一片片宽带子，不是油画笔触（参考的田笔只有 0.5-1.5 m）。
    // 折中到 1.1-2.6 m × 7-21 m，笔数翻倍补覆盖率；远处靠 mip 融成色块，本来也不指望看清
    count: 11000, lenRange: [90, 280], widthRange: [14, 34], alpha: 0.92,
    fill: 'rgb(30,41,51)',
    // 真·无缝平铺（每笔在 ±w/±h 的 9 个偏移上各画一遍）。
    // 之前用镜像平铺绕接缝，代价是每道镜像轴两侧的笔触左右对称：相机落到地面高度后，
    // 那些斜笔在接缝处拼成一个个 V 形折线，整片田读成有折痕的蓝布。9 倍笔量只加约 1.5 s
    tile: true,
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // 铺地比例保持不变（每格约 150 m），否则笔触被拉成面条
  tex.repeat.set(23, 19);
  // 掠射角下各向异性 1 会直接糊成一块平均色——侧向的坡地就成了一片没有笔触的褐色板。
  // 8 在默认机位（离地 16 m、看 30-60 m 外的地面）仍被 mip 磨掉一档，用满
  tex.anisotropy = 16;

  // 地面不用受光材质：场景里天穹、远山、灌木、橄榄林全是「画」，
  // 只有地面吃实时灯光，结果是笔触的色差被暖月光和 Lambert 的柔和漫反射抹平
  // ——实测下半幅局部梯度只有参考的一半。改无光照后笔触本身的原色直接出画，
  // 山的形体由上面烘进顶点色的坡度明暗承担。
  // （Standard 还有一层更硬的问题：F0=0.04 在掠射角按 Fresnel 涨到 1，
  //  暖月光在 300 m 外的田上铺出一条土黄高光带）
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    vertexColors: true,
    // 这个色是乘在贴图上的：0x9fb8cc 在线性域只有 (0.35,0.48,0.61)，
    // 等于把整片田压掉一半亮度（实测下半幅 p50 43，参考 54）
    color: new THREE.Color(0xb2c4d2),
  });
  // 田块：在大片平铺笔触上再压一层低频色块 + 压暗的田埂，把「一整片空田」
  // 破成一块一块的耕地。用世界 xz 直接算（地面网格原点在原点、无旋转），
  // 不占 UV，也不受 map 的 repeat 影响。
  mat.onBeforeCompile = (sh) => {
    // basic 的片元里没有 vViewPosition，距离得自己传一个 varying
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPatchXZ;\nvarying float vViewDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPatchXZ = position.xz;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvViewDist = -mvPosition.z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vViewDist;\n' + PATCH_GLSL)
      .replace('#include <map_fragment>', [
        '#include <map_fragment>',
        // 二级细节：同一张贴图以 6 倍频率再采一次，只取明暗做乘子。
        // 默认机位最近的地面也有 60 m 远，主贴图（156 m/格）在这一档被 mip 磨成
        // 一团团软斑；26 m/格的这一遍把中频结构补回来，远近都不塌成平均色
        'vec3 d2 = texture2D(map, vMapUv * 6.0).rgb;',
        'float dl = clamp(pow(max(dot(d2, vec3(0.30, 0.50, 0.20)), 1e-4) / 0.10, 0.55), 0.40, 1.90);',
        'diffuseColor.rgb *= mix(vec3(1.0), vec3(dl), 0.55);',
        'diffuseColor.rgb *= patchTint(vPatchXZ, vViewDist);',
      ].join('\n'));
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
  // 峰不能这么密：2000 m 的幕布上排 18 个宽 110-310 m 的高斯，彼此大面积重叠，
  // 叠加后是一条几乎恒高的直线——远处那道「山」就成了一条平边桌布。
  // 改成少量窄峰，脊线才有真正的起伏和山谷
  const nPeaks = Math.max(3, Math.round((x1 - x0) / 340));
  const peaks = [];
  for (let i = 0; i < nPeaks; i++) {
    peaks.push({
      x: lerp(x0, x1, rng.f()),
      h: height * (0.45 + rng.f() * 0.75),
      w: (x1 - x0) * (0.022 + rng.f() * 0.055),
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
  // 实测把渲染和参考的左侧山体对上（参考 p50 #5c79a2 / p90 #9db3d0，我们只有一半）：
  // 原来的暗端太暗、受光端也不够，整条山幕缩成一道黑蓝平带
  // 山带的**整体亮度必须低于天空**，否则没有剪影：实测渲染里山带 p50 (111,132,181)
  // 比它上方的天空 (72,96,157) 还亮，整条山幕糊成一条浅色雾带，看不出是山。
  // 深色端压到天空以下，亮端留给脊线的零星受光
  const dark = [lerp(40, 78, tone), lerp(58, 96, tone), lerp(104, 148, tone)];
  const light = [lerp(132, 176, tone), lerp(152, 192, tone), lerp(198, 222, tone)];
  // 山谷/山脚的深色（参考 p10 是 #1e2c37，不能压到近乎全黑）
  const deep = [lerp(26, 50, tone), lerp(40, 64, tone), lerp(80, 112, tone)];
  const { canvas } = paintTexture({
    w: 1536, h: 384, seed: seed + 7,
    colorAt: (u, v, r) => {
      // v=0 是山脊、v=1 是山脚：脊线一道亮边，上坡受光，谷底压暗
      // 山脊亮边要给足：远山在原画里是一条**有脊有谷的亮蓝山带**（采样 p90 134），
      // 现在渲染出来是一块平涂深蓝（p90 67）。脊线亮、上坡受光、谷底才压暗
      const rim = Math.exp(-(((v - 0.045) / 0.062) ** 2)) * 1.00;
      // 受光不要做成一大片高斯：整条山幕的上半段会变成一条均匀的浅色雾带。
      // 结构只能来自层理（band），坡度只做一点点整体提亮
      const slope = Math.exp(-(((v - 0.34) / 0.20) ** 2)) * 0.34;
      const valley = smoothstep(0.50, 0.96, v) * 0.44;
      // 沿山体转折的笔触层理（横向波纹 + 低频扰动，不是死板横线）。
      // 层理再压一道硬边：平滑正弦在 200 m 外被 mip 抹成一团软雾，山幕就退化成沙丘；
      // 参考画的山是「一道亮笔一道暗笔」的硬边界
      const bandS = 0.5 + 0.5 * Math.sin(v * 19 + Math.sin(u * 8.5) * 2.6 + fbm(u * 7, v * 7, 3, seed) * 5);
      const band = smoothstep(0.30, 0.70, bandS);
      const t = clamp(rim + slope + band * 0.62 - valley);
      // 山脚压暗只到 0.52：压满会把整条山幕下半段变成一块没有笔触的深蓝板
      const shade = smoothstep(0.40, 0.98, v) * 0.40;
      const base = dark.map((c, i) => lerp(lerp(c, light[i], t), deep[i], shade));
      // 幕布底边插进地面的那条交线会露出一道暗缝（幕布最底部本来就是最暗的谷色，
      // 而地面在远处是蓝灰）。把最下面 20% 融进地面的平均色（实测 #2E3C5C），交线就看不出来了。
      const foot = smoothstep(0.78, 1.0, v);
      const k = 0.92 + r.f() * 0.16;
      return base.map((c, i) => clamp(lerp(c, FOOT[i], foot * 0.85) * k, 0, 255));
    },
    // 笔触方向：横笔一多，整条山幕就读成一片海。山体的笔要顺坡走——
    // 脊线附近接近水平、往下逐渐立起来，再加随机扰动
    dirAt: (u, v, r) => [1, smoothstep(0.15, 0.95, v) * 1.7 + Math.sin(u * 7 + v * 3) * 0.45
      + (r.f() - 0.5) * 0.55],
    count: 6000, lenRange: [40, 150], widthRange: [5, 15], alpha: 0.85,
    fill: 'rgb(12,20,32)',
    // 横向真无缝。原来是镜像平铺绕接缝，斜笔在镜像轴两边左右对称，
    // 相机落到地面高度后，山幕上每隔一格就出现一个深色 V 形折角
    tileX: true,
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  // 每格 700 m → 420 m：700 m 时一笔就是 60-100 m 的世界长度，200 m 外被 mip 抹成
  // 一条条横向软雾，山幕读成沙丘。420 m 下笔触 11-41 m，和参考画的山体笔触同档
  tex.repeat.set(Math.max(1, Math.round((x1 - x0) / 420)), 1);

  // 幕布是单面竖直面片，绕序让正面朝 -z；相机在 +z 一侧，所以必须双面渲染
  // 山幕本身就是「画」，不参与场景雾（它在 1000 m 外，会被雾整片压成一色）
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, fog: false }));
}

export function buildHills(scene, spec) {
  const group = new THREE.Group();
  spec.layout.hills.forEach((h, i) => {
    const m = hillCurtain({
      x0: h.x[0], x1: h.x[1], z: h.z, height: h.height,
      tone: h.tone, seed: Math.round(Math.abs(h.z)) + 3 + i * 17,
    });
    // 侧向山幕：幕布几何永远建在 z = 常数的平面上，绕 Y 转 90° 就是东西两侧的山。
    // 漫游放到 ±760 m 后，只给前后两道幕时侧面的地平线是一条笔直的硬线
    if (h.ring) {
      // 环绕山幕：绕 Y 转到方位 az（0 = +z），再推到 radius 处。
      // 漫游放到 x/z ±700 之后，只给前后两道幕时侧面地平线是一条笔直的硬线，
      // 空地一直铺到地面片的边缘——远处必须有一圈山把视线兜住
      m.rotation.y = h.az;
      m.position.set(Math.sin(h.az) * h.radius, 0, Math.cos(h.az) * h.radius);
    }
    group.add(m);
  });
  scene.add(group);
  return group;
}
