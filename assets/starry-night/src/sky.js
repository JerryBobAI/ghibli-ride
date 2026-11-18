// 天穹：把参考画「画」出来（Canvas2D 真笔触 + 厚涂高度→法线），再贴到球壳上。
// 映射：plate 空间 = 参考画的取景框；球壳按方位角/仰角采样，默认机位正好还原构图。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import {
  clamp, lerp, smoothstep, skyColor, flowAt, bandY, bandWeight, PAL, mix3,
} from './field.js';
import { makeCanvas, strokePath, paintStroke, heightToNormal, rgba } from './painter.js';

// 画布要盖住「相机转到底 + 半个视场」：转头 ±32°、hFov 76°（半场 38°）= ±70°，留 8° 余量。
// 盖不住的部分会被 ClampToEdge 采成边缘一列竖条，转过去就露馅。
const CANVAS_AZ = [-78, 78];    // 画布覆盖的方位角范围（度）
const CANVAS_EL = [-30, 64];    // 画布覆盖的仰角范围（度）
// 取景框：让「参考画的天空部分」正好铺到肉眼可见的那片天空上——
// 画的横宽 2021/1600 与 66°×52° 的比例一致；画的 y=0.62 地平线落在 el=0。
const PLATE_AZ = [-38, 38];     // 参考画取景框的方位角（铺满默认画面宽度，避免两侧露出「画外」）
const PLATE_EL = [-26, 34];     // 参考画取景框的仰角

const D2R = Math.PI / 180;

function plateFromCanvas(px, py, W, H) {
  const az = CANVAS_AZ[0] + (px / W) * (CANVAS_AZ[1] - CANVAS_AZ[0]);
  const el = CANVAS_EL[1] - (py / H) * (CANVAS_EL[1] - CANVAS_EL[0]);
  return [
    (az - PLATE_AZ[0]) / (PLATE_AZ[1] - PLATE_AZ[0]),
    (PLATE_EL[1] - el) / (PLATE_EL[1] - PLATE_EL[0]),
  ];
}

function canvasFromPlate(u, v, W, H) {
  const az = PLATE_AZ[0] + u * (PLATE_AZ[1] - PLATE_AZ[0]);
  const el = PLATE_EL[1] - v * (PLATE_EL[1] - PLATE_EL[0]);
  return [
    ((az - CANVAS_AZ[0]) / (CANVAS_AZ[1] - CANVAS_AZ[0])) * W,
    ((CANVAS_EL[1] - el) / (CANVAS_EL[1] - CANVAS_EL[0])) * H,
  ];
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// 颜色微扰：让每一笔都略有差别（梵高每笔都有色相漂移）
function jitter(rgb, rng, amt = 10) {
  const dv = (rng.f() - 0.5) * amt;
  return [
    clamp(rgb[0] + dv + (rng.f() - 0.5) * amt * 0.5, 0, 255),
    clamp(rgb[1] + dv * 0.9 + (rng.f() - 0.5) * amt * 0.4, 0, 255),
    clamp(rgb[2] + dv * 0.7 + (rng.f() - 0.5) * amt * 0.4, 0, 255),
  ];
}

// —— 星星：亮核 + 几圈柔和的淡黄绿光环（参考画里的星是发光的「灯」，不是靶心）——
const STAR_HALO = mix3(PAL.cream, PAL.yellow, 0.38); // 淡黄绿：星晕的主色

function paintStar(ctx, hctx, cx, cy, R, rng) {
  // 外晕：一大团很淡的黄绿气，把星从蓝底里「顶」出来
  const g0 = ctx.createRadialGradient(cx, cy, R * 0.25, cx, cy, R * 2.3);
  g0.addColorStop(0, rgba(STAR_HALO, 0.34));
  g0.addColorStop(0.5, rgba(STAR_HALO, 0.13));
  g0.addColorStop(1, rgba(STAR_HALO, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g0;
  ctx.beginPath(); ctx.arc(cx, cy, R * 2.3, 0, Math.PI * 2); ctx.fill();

  // 环：三圈弧笔。半径扰动整条弧统一（逐点乱跳会画成锯齿轮）
  const rings = [
    [1.42, PAL.cream, 0.11, 0.30, 0.50],
    [1.05, STAR_HALO, 0.13, 0.46, 0.62],
    [0.74, PAL.cream, 0.16, 0.62, 0.78],
  ];
  for (const [rr, col, wf, dens, alpha] of rings) {
    const radius = R * rr;
    const n = Math.max(10, Math.round((2 * Math.PI * radius) / (R * 0.42)));
    for (let i = 0; i < n; i++) {
      if (rng.f() > dens) continue;
      const a0 = (i / n) * Math.PI * 2 + rng.f() * 0.5;
      const span = 0.22 + rng.f() * 0.5;          // 弧度占比
      const wob = 1 + (rng.f() - 0.5) * 0.08;      // 整条弧统一缩放
      const width = R * wf * (0.7 + rng.f() * 0.6);
      const pts = [];
      for (let s = 0; s <= 5; s++) {
        const a = a0 + span * (s / 5);
        const rad = radius * wob;
        pts.push(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      }
      paintStroke(ctx, hctx, pts, width, jitter(col, rng, 16), alpha, rng, true, 0);
    }
  }

  // 核心：亮黄白
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.52);
  g.addColorStop(0, rgba(PAL.white, 1));
  g.addColorStop(0.4, rgba(PAL.cream, 0.96));
  g.addColorStop(0.75, rgba(STAR_HALO, 0.55));
  g.addColorStop(1, rgba(STAR_HALO, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.52, 0, Math.PI * 2); ctx.fill();
  if (hctx) {
    hctx.globalAlpha = 0.4; hctx.fillStyle = '#fff';
    hctx.beginPath(); hctx.arc(cx, cy, R * 0.4, 0, Math.PI * 2); hctx.fill();
    hctx.globalAlpha = 1;
  }
}

// —— 月亮：金黄月牙 + 大团淡黄绿光晕（参考画里月亮被一圈旋流整个包住）——
function paintMoon(ctx, hctx, cx, cy, R, rng) {
  const glow = mix3(PAL.cream, PAL.yellow, 0.42);    // 光晕的淡黄绿
  const gold = mix3(PAL.yellow, PAL.cream, 0.22);    // 月面金黄
  const shade = mix3(PAL.yellow, PAL.olive, 0.46);   // 背光面的橄榄金

  // 1) 大光晕：一整团黄绿气，半径 2.9R
  const g1 = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 2.9);
  g1.addColorStop(0, rgba(glow, 0.52));
  g1.addColorStop(0.42, rgba(glow, 0.22));
  g1.addColorStop(1, rgba(glow, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g1;
  ctx.beginPath(); ctx.arc(cx, cy, R * 2.9, 0, Math.PI * 2); ctx.fill();

  // 2) 光晕笔触：几圈长弧，越外越淡、越往外越接近天空色
  const haloRings = [
    [1.28, 0.62, mix3(PAL.cream, PAL.yellow, 0.5)],
    [1.58, 0.50, glow],
    [1.98, 0.36, mix3(glow, PAL.pale, 0.35)],
    [2.42, 0.24, mix3(glow, PAL.light, 0.45)],
  ];
  for (const [rr, alpha, col] of haloRings) {
    const radius = R * rr;
    const n = Math.max(14, Math.round((2 * Math.PI * radius) / (R * 0.34)));
    for (let i = 0; i < n; i++) {
      if (rng.f() > 0.70) continue;
      const a0 = (i / n) * Math.PI * 2 + rng.f() * 0.5;
      const span = 0.26 + rng.f() * 0.55;
      const wob = 1 + (rng.f() - 0.5) * 0.10;
      const width = R * (0.042 + rng.f() * 0.05);
      const pts = [];
      for (let s = 0; s <= 5; s++) {
        const a = a0 + span * (s / 5);
        pts.push(cx + Math.cos(a) * radius * wob, cy + Math.sin(a) * radius * wob);
      }
      paintStroke(ctx, hctx, pts, width, jitter(col, rng, 14), alpha, rng, true, 0);
    }
  }

  // 3) 月盘：金黄底
  const g = ctx.createRadialGradient(cx - R * 0.10, cy - R * 0.08, R * 0.08, cx, cy, R);
  g.addColorStop(0, rgba(PAL.cream, 1));
  g.addColorStop(0.55, rgba(gold, 1));
  g.addColorStop(1, rgba(PAL.yellow, 1));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  if (hctx) {
    hctx.globalAlpha = 0.55; hctx.fillStyle = 'rgba(255,255,255,1)';
    hctx.beginPath(); hctx.arc(cx, cy, R, 0, Math.PI * 2); hctx.fill();
    hctx.globalAlpha = 1;
  }

  // 4) 背光面：偏右上的橄榄金圆，压出月牙（不是天空蓝的「缺口」）
  const sx = cx + R * 0.34, sy = cy - R * 0.28, sr = R * 0.88;
  ctx.fillStyle = rgba(shade, 0.92);
  ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
  // 背光面内部：短弧笔刷出颜料感
  for (let i = 0; i < 110; i++) {
    const a = rng.f() * Math.PI * 2;
    const rad = sr * 0.96 * Math.sqrt(rng.f());
    const px = sx + Math.cos(a) * rad, py = sy + Math.sin(a) * rad;
    const col = rng.f() < 0.35 ? mix3(shade, PAL.olive, 0.35) : mix3(shade, gold, 0.45);
    const pts = [];
    const a0 = rng.f() * Math.PI * 2, span = 0.5 + rng.f() * 0.8;
    const rr2 = R * (0.03 + rng.f() * 0.05);   // 短弧（先前用了整盘半径，会在月面划出长弦）
    for (let s = 0; s <= 4; s++) {
      const aa = a0 + span * (s / 4);
      pts.push(px + Math.cos(aa) * rr2, py + Math.sin(aa) * rr2);
    }
    paintStroke(ctx, hctx, pts, R * (0.035 + rng.f() * 0.05), jitter(col, rng, 16), 0.55, rng, true, 0);
  }

  // 5) 亮部回补：靠左下的半透明奶油色，让月牙「发光」而不是一块平涂
  const g2 = ctx.createRadialGradient(cx - R * 0.30, cy + R * 0.24, 0, cx - R * 0.30, cy + R * 0.24, R * 0.95);
  g2.addColorStop(0, rgba(PAL.cream, 0.72));
  g2.addColorStop(0.6, rgba(PAL.cream, 0.30));
  g2.addColorStop(1, rgba(PAL.cream, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

  // 6) 月缘弧笔：沿轮廓补几道金色短弧，把月牙边缘描实
  for (let i = 0; i < 46; i++) {
    const a0 = rng.f() * Math.PI * 2;
    const span = 0.12 + rng.f() * 0.28;
    const radius = R * (0.94 + rng.f() * 0.06);
    const pts = [];
    for (let s = 0; s <= 3; s++) {
      const a = a0 + span * (s / 3);
      pts.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    }
    paintStroke(ctx, hctx, pts, R * (0.03 + rng.f() * 0.035), jitter(gold, rng, 14), 0.5, rng, true, 0);
  }
}

// 主绘制：分块 async，可在加载界面报进度
export async function paintSkyPlate(spec, onProgress = () => {}) {
  // 方位 156°×仰角 94°：保持 26 px/°（画布放大到 4096×2304，笔触密度不变）
  const W = 4096, H = 2304;
  const colorCanvas = makeCanvas(W, H);
  const heightCanvas = makeCanvas(W / 2, H / 2);
  const ctx = colorCanvas.getContext('2d');
  const hctx = heightCanvas.getContext('2d');
  ctx.fillStyle = '#2b3f6b'; ctx.fillRect(0, 0, W, H);
  hctx.fillStyle = '#000'; hctx.fillRect(0, 0, W / 2, H / 2);

  const vortices = spec.sky.vortices;
  const rng = RNG(0x5A17);
  const flow = (u, v) => flowAt(u, v, vortices);
  const colorAt = (u, v, r) => jitter(skyColor(u, v, vortices), r || rng, 17);

  // 像素坐标 → plate 空间的流场方向（strokePath 需要像素空间的方向场）
  const flowPix = (px, py) => flow(...plateFromCanvas(px, py, W, H));

  const uniPos = (r) => [r.f() * W, r.f() * H];

  const totalChunks = 39;
  let done = 0;
  const tick = async () => {
    done++;
    onProgress(Math.min(1, done / totalChunks));
    await nextFrame();
  };

  // 1) 底色铺陈：大笔横扫，把颜色场铺开（避免笔触缝隙露出底色）
  for (let c = 0; c < 6; c++) {
    for (let i = 0; i < 780; i++) {
      const [px, py] = uniPos(rng);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.2;
      const pts = strokePath(px, py, ang, lerp(260, 560, rng.f()), flowPix, rng, 7);
      const col = colorAt(u, v, rng);
      paintStroke(ctx, hctx, pts, lerp(70, 140, rng.f()), col, 0.9, rng, false);
    }
    await tick();
  }

  // 2) 主笔触：中长笔，覆盖整张画布
  for (let c = 0; c < 14; c++) {
    for (let i = 0; i < 2250; i++) {
      const [px, py] = uniPos(rng);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.18;
      const pts = strokePath(px, py, ang, lerp(120, 380, rng.f() ** 1.2), flowPix, rng, 7 + ((rng.f() * 3) | 0));
      const col = colorAt(u, v, rng);
      paintStroke(ctx, hctx, pts, lerp(10, 26, rng.f() ** 1.2), col, 0.95, rng);
    }
    await tick();
  }

  // 3) 亮部细笔：沿云带与漩涡边缘加短促高光笔触
  for (let c = 0; c < 7; c++) {
    for (let i = 0; i < 1350; i++) {
      let px, py, u, v, tries = 0;
      do {
        px = rng.f() * W; py = rng.f() * H;
        [u, v] = plateFromCanvas(px, py, W, H);
        tries++;
      } while (tries < 6 && rng.f() > bandWeight(u, v) * 1.25 + 0.08);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.12;
      const pts = strokePath(px, py, ang, lerp(50, 150, rng.f()), flowPix, rng, 5);
      const base = skyColor(u, v, vortices);
      const bright = mix3(base, PAL.pale, 0.20 + rng.f() * 0.30);
      paintStroke(ctx, hctx, pts, lerp(8, 18, rng.f()), jitter(bright, rng, 14), 0.82, rng);
    }
    await tick();
  }

  // 3b) 高光笔：只在颜色场本来就亮的地方（云带核心、涡旋亮环）提亮到近白
  for (let c = 0; c < 5; c++) {
    for (let i = 0; i < 780; i++) {
      let px, py, u, v, base, tries = 0;
      do {
        px = rng.f() * W; py = rng.f() * H;
        [u, v] = plateFromCanvas(px, py, W, H);
        base = skyColor(u, v, vortices);
        tries++;
      } while (tries < 8 && (base[0] + base[1] + base[2]) / 3 < 118);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.1;
      const pts = strokePath(px, py, ang, lerp(60, 170, rng.f()), flowPix, rng, 5);
      const hi = rng.f() < 0.7 ? PAL.pale : mix3(PAL.pale, PAL.white, 0.22);
      paintStroke(ctx, hctx, pts, lerp(6, 14, rng.f()), jitter(hi, rng, 12), 0.72, rng, true, 0.18);
    }
    await tick();
  }

  // 4) 漩涡长笔：绕旋涡中心拉长弧线（梵高式「一口气刷过去」）
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < 1350; i++) {
      const vo = vortices[rng.int(vortices.length)];
      const ang = rng.f() * Math.PI * 2;
      const rad = (0.06 + rng.f() * 0.85) * vo.r * 2.3;
      let px = 0, py = 0;
      [px, py] = canvasFromPlate(vo.u + Math.cos(ang) * rad, vo.v + Math.sin(ang) * rad, W, H);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const aa = Math.atan2(fy, fx) + (rng.f() - 0.5) * 0.25;
      const pts = strokePath(px, py, aa, lerp(220, 460, rng.f()), flowPix, rng, 9);
      const col = colorAt(u, v, rng);
      paintStroke(ctx, hctx, pts, lerp(9, 20, rng.f()), col, 0.9, rng);
    }
    await tick();
  }

  // 5) 星星
  for (const st of spec.sky.stars) {
    const [cx, cy] = canvasFromPlate(st.u, st.v, W, H);
    paintStar(ctx, hctx, cx, cy, st.size * W * 0.62, rng);
    await tick();
  }

  // 6) 月亮
  {
    const m = spec.sky.moon;
    const [cx, cy] = canvasFromPlate(m.u, m.v, W, H);
    paintMoon(ctx, hctx, cx, cy, m.size * W * 0.66, rng);
    await tick();
  }

  // 7) 整体压一层极淡的暗角与画布肌理（避免四角过亮）
  {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.32, W * 0.5, H * 0.45, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(8,12,32,0.30)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    await tick();
  }

  onProgress(1);

  const normalCanvas = heightToNormal(heightCanvas, 1.5);
  return { colorCanvas, heightCanvas, normalCanvas, W, H };
}

// —— 天穹球壳 ——
export function buildDome(plate) {
  const geo = new THREE.SphereGeometry(1200, 96, 64);
  const paintTex = new THREE.CanvasTexture(plate.colorCanvas);
  paintTex.colorSpace = THREE.NoColorSpace;   // 我们在着色器里手动转线性
  paintTex.anisotropy = 8;
  paintTex.wrapS = paintTex.wrapT = THREE.ClampToEdgeWrapping;
  paintTex.minFilter = THREE.LinearMipmapLinearFilter;
  const normTex = new THREE.CanvasTexture(plate.normalCanvas);
  normTex.wrapS = normTex.wrapT = THREE.ClampToEdgeWrapping;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tPaint: { value: paintTex },
      tNormal: { value: normTex },
      uTime: { value: 0 },
      uAz: { value: new THREE.Vector2(CANVAS_AZ[0] * D2R, CANVAS_AZ[1] * D2R) },
      uEl: { value: new THREE.Vector2(CANVAS_EL[0] * D2R, CANVAS_EL[1] * D2R) },
      uRelief: { value: 0.55 },
      uGlow: { value: 0.55 },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tPaint;
      uniform sampler2D tNormal;
      uniform float uTime, uRelief, uGlow;
      uniform vec2 uAz, uEl;
      varying vec3 vWorld;

      // sRGB → 线性
      vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }

      void main() {
        vec3 d = normalize(vWorld);
        float az = atan(d.x, -d.z);
        float el = asin(clamp(d.y, -1.0, 1.0));
        vec2 uv;
        uv.x = (az - uAz.x) / (uAz.y - uAz.x);
        uv.y = (uEl.y - el) / (uEl.y - uEl.x);

        // 极慢的「颜料呼吸」：沿 x 方向 ±1.5 像素的漂移，肉眼几乎不可察
        uv.x += sin(uTime * 0.05 + uv.y * 6.0) * 0.0004;

        vec3 c = toLin(texture2D(tPaint, uv).rgb);
        vec3 n = texture2D(tNormal, uv).xyz * 2.0 - 1.0;

        // 厚涂起伏：按笔触法线做掠射明暗（只调制亮度，不改色相）
        float relief = dot(normalize(vec3(n.xy * 0.85, 1.0)), normalize(vec3(0.45, 0.72, 0.53)));
        c *= 1.0 + (relief - 0.78) * uRelief;

        // 亮颜料自发光（星与月）：让 bloom 有源
        float lum = max(c.r, max(c.g, c.b));
        c += c * smoothstep(0.55, 0.9, lum) * uGlow;

        gl_FragColor = vec4(max(c, 0.0), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return { mesh, mat };
}
