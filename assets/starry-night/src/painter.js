// 笔触引擎：把「流场 + 颜色场」画成一张真的有笔触的油画布。
// 关键点：每一笔沿方向场（flow）弯曲，而不是直着刷——梵高的笔触是贴着涡旋走的。
// 同时维护一张高度图（颜料厚涂），事后转法线贴图，让厚涂在斜光下起伏。

import { clamp, lerp } from './field.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// 生成一笔的折线：沿流场积分，每步把方向往流场方向拉一点。
// flowPix(px, py) 必须是「像素坐标 → 像素空间方向」的函数（调用方负责映射）。
export function strokePath(x, y, angle, len, flowPix, rng, steps = 6) {
  const pts = [x, y];
  let px = x, py = y, a = angle;
  const seg = len / steps;
  for (let i = 0; i < steps; i++) {
    const [fx, fy] = flowPix(px, py);
    const target = Math.atan2(fy, fx);
    let da = target - a;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    a += da * 0.68 + (rng.f() - 0.5) * 0.05;
    px += Math.cos(a) * seg;
    py += Math.sin(a) * seg;
    pts.push(px, py);
  }
  return pts;
}

function tracePts(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
}

export function rgba(c, a) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

// 锥形笔：把折线按「两端收、中间鼓」的宽度铺成一个多边形再填。
// 等宽圆头笔画拼在一起是**血管 / 大理石纹**——每条粗细一致、没有起收笔，
// 眼睛读成表面的纹理而不是颜料；梵高的每一笔都是两头尖的逗号。
export function strokePoly(ctx, pts, width, profile = 1) {
  const n = pts.length / 2;
  if (n < 2) return;
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = pts[2 * i], y = pts[2 * i + 1];
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    let nx = -(pts[2 * i1 + 1] - pts[2 * i0 + 1]);
    let ny = pts[2 * i1] - pts[2 * i0];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    const k = 1 - profile * 0.82 * Math.pow(Math.abs(2 * t - 1), 1.5);
    const w = width * 0.5 * k;
    L.push(x + nx * w, y + ny * w);
    R.push(x - nx * w, y - ny * w);
  }
  ctx.beginPath();
  ctx.moveTo(L[0], L[1]);
  for (let i = 2; i < L.length; i += 2) ctx.lineTo(L[i], L[i + 1]);
  for (let i = R.length - 2; i >= 0; i -= 2) ctx.lineTo(R[i], R[i + 1]);
  ctx.closePath();
  ctx.fill();
}

// 一笔：暗边 → 主色 → 鬃毛高光。暗边模拟厚涂笔触的边缘阴影（参考画的关键观感）
export function paintStroke(ctx, hctx, pts, width, color, alpha, rng, bristle = true, darkEdge = 0.55, taper = 0) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 暗边：比本体更宽、更暗、半透明——两条相邻笔触之间就有了「沟」。
  // 发光体（星、月）传 darkEdge=0，否则短笔的暗边会拼成一圈锯齿。
  if (darkEdge > 0) {
    ctx.globalAlpha = alpha * darkEdge;
    ctx.fillStyle = ctx.strokeStyle = rgba(color.map((c) => clamp(c * 0.62, 0, 255)), 1);
    ctx.lineWidth = width * 1.30;
    if (taper > 0) strokePoly(ctx, pts, width * 1.30, taper);
    else { tracePts(ctx, pts); ctx.stroke(); }
  }

  // 主体
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ctx.strokeStyle = rgba(color, 1);
  ctx.lineWidth = width;
  if (taper > 0) strokePoly(ctx, pts, width, taper);
  else { tracePts(ctx, pts); ctx.stroke(); }

  if (bristle) {
    const n = pts.length / 2;
    const ax = pts[0], ay = pts[1], bx = pts[2 * n - 2], by = pts[2 * n - 1];
    let nx = -(by - ay), ny = bx - ax;
    const nl = Math.hypot(nx, ny) + 1e-6;
    nx /= nl; ny /= nl;
    const off = width * 0.34;
    for (const s of [-1, 1]) {
      const k = 1 + (rng.f() - 0.5) * 0.35;
      const light = s > 0 ? 1.13 : 0.86;
      ctx.strokeStyle = rgba(color.map((c) => clamp(c * light, 0, 255)), 1);
      ctx.lineWidth = width * 0.32 * k;
      ctx.globalAlpha = alpha * 0.62;
      tracePts(ctx, pts.map((p, i) => (i % 2 === 0 ? p + nx * off * s : p + ny * off * s)));
      ctx.stroke();
    }
  }

  // 高度：颜料厚度 ∝ 笔宽
  if (hctx) {
    hctx.globalAlpha = alpha * 0.9;
    hctx.strokeStyle = `rgba(255,255,255,1)`;
    hctx.lineWidth = width * 0.8;
    hctx.lineCap = 'round';
    hctx.lineJoin = 'round';
    tracePts(hctx, pts);
    hctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// 高度图 → 切空间法线图（Sobel）
export function heightToNormal(hCanvas, strength = 2.2) {
  const w = hCanvas.width, h = hCanvas.height;
  const src = hCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const H = (x, y) => {
    x = clamp(x, 0, w - 1) | 0; y = clamp(y, 0, h - 1) | 0;
    return src[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1))
        - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
      const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1))
        - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
      let nx = -dx * strength * 2.0, ny = -dy * strength * 2.0, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

// 通用「画一层笔触」：positions 由调用者给（布点策略各层不同）
export function brushLayer(ctx, hctx, rng, opts) {
  const {
    count, uScale, vScale, positions, colorAt, flow,
    lenRange = [18, 70], widthRange = [3, 11], alpha = 0.92,
  } = opts;
  for (let i = 0; i < count; i++) {
    const [px, py] = positions(rng, i);
    const [fx, fy] = flow(px / uScale, py / vScale);
    const ang = Math.atan2(fy, fx) + rng.gauss() * 0.16;
    const len = lerp(lenRange[0], lenRange[1], rng.f() ** 1.4);
    const wid = lerp(widthRange[0], widthRange[1], rng.f() ** 1.2);
    const color = colorAt(px / uScale, py / vScale, rng);
    const pts = strokePath(px, py, ang, len, flow, uScale, vScale, rng, 5 + (rng.f() * 3 | 0));
    paintStroke(ctx, hctx, pts, wid, color, alpha * (0.75 + rng.f() * 0.25), rng);
  }
}
