// 天穹：把参考画「画」出来（Canvas2D 真笔触 + 厚涂高度→法线），再贴到球壳上。
// 映射：plate 空间 = 参考画的取景框；球壳按方位角/仰角采样，默认机位正好还原构图。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import {
  clamp, lerp, smoothstep, fbm, skyColor, flowAt, bandY, bandWeight, PAL, mix3,
} from './field.js';
import { makeCanvas, strokePath, paintStroke, heightToNormal, rgba } from './painter.js';

// 画布盖满整圈 360°：早期只画 156°（转头 ±32° + 半场 38°），出了这个范围就是
// ClampToEdge 拉出来的一列竖条；镜像补边又会把月亮复制一份到侧后方。
// 现在按 360° 铺满，左右两端（az=±180）用渐隐带融合，转到哪个方向都是笔触。
// 画布比显示范围（-180..180）左右各多 22°：这两条「画外」余量用来做
// 互补融合，让 az=±180 接缝两端完全相等（详见 paintSkyPlate 的第 8 步）
const CANVAS_AZ = [-202, 202];   // 画布覆盖的方位角范围（度）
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
  // 背光面原来是橄榄金（实测月盘亮度 154，参考是 199）——压得太狠，整轮月亮读成
  // 一块暗暗的橄榄绿盘子。改成暖琥珀，只比亮面低一档
  const shade = mix3([245, 176, 86], PAL.yellow, 0.34);
  const rim = mix3(gold, [232, 128, 52], 0.42);      // 外缘的橙金

  // 1) 大光晕：一整团黄绿气，半径 2.9R
  const g1 = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 2.9);
  g1.addColorStop(0, rgba(glow, 0.52));
  g1.addColorStop(0.42, rgba(glow, 0.22));
  g1.addColorStop(1, rgba(glow, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g1;
  ctx.beginPath(); ctx.arc(cx, cy, R * 2.9, 0, Math.PI * 2); ctx.fill();

  // 2) 光晕笔触：几圈长弧，越外越淡、越往外越接近天空色
  // 光晕三圈就够。原来四圈 + 半径几乎恒定，缩到参考尺寸后读成一圈圈
  // 「靶心」同心圆——参考画是断断续续的短弧，半径自己会漂
  const haloRings = [
    [1.30, 0.60, mix3(PAL.cream, PAL.yellow, 0.5)],
    [1.78, 0.42, glow],
    [2.30, 0.26, mix3(glow, PAL.light, 0.45)],
  ];
  for (const [rr, alpha, col] of haloRings) {
    const radius = R * rr;
    const n = Math.max(10, Math.round((2 * Math.PI * radius) / (R * 0.52)));
    for (let i = 0; i < n; i++) {
      if (rng.f() > 0.62) continue;
      const a0 = (i / n) * Math.PI * 2 + rng.f() * 0.7;
      const span = 0.20 + rng.f() * 0.62;
      const wob0 = 1 + (rng.f() - 0.5) * 0.10;   // 整段弧的半径漂移
      const wob1 = (rng.f() - 0.5) * 0.05;       // 弧内部的额外摆动
      const width = R * (0.045 + rng.f() * 0.055);
      const pts = [];
      for (let s = 0; s <= 5; s++) {
        const a = a0 + span * (s / 5);
        const w = wob0 + wob1 * Math.sin(s * 1.3 + a0);
        pts.push(cx + Math.cos(a) * radius * w, cy + Math.sin(a) * radius * w);
      }
      paintStroke(ctx, hctx, pts, width, jitter(col, rng, 16), alpha, rng, true, 0);
    }
  }

  // 3) 月盘：金黄底
  // 月盘颜色就是 gold 本身（实测参考月盘均值 #d4cd6a，gold = #e5d36c 几乎重合）；
  // 之前核心是纯 cream，加上第 5 步又压了一层奶油色，整轮冲到 #f9e390 发白
  const g = ctx.createRadialGradient(cx - R * 0.10, cy - R * 0.08, R * 0.08, cx, cy, R);
  g.addColorStop(0, rgba(gold, 1));
  g.addColorStop(0.62, rgba(mix3(gold, PAL.yellow, 0.5), 1));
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
  ctx.fillStyle = rgba(shade, 0.70);
  ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
  // 背光面内部：短弧笔刷出颜料感
  for (let i = 0; i < 110; i++) {
    const a = rng.f() * Math.PI * 2;
    const rad = sr * 0.96 * Math.sqrt(rng.f());
    const px = sx + Math.cos(a) * rad, py = sy + Math.sin(a) * rad;
    const col = rng.f() < 0.35 ? mix3(shade, rim, 0.40) : mix3(shade, gold, 0.45);
    const pts = [];
    const a0 = rng.f() * Math.PI * 2, span = 0.5 + rng.f() * 0.8;
    const rr2 = R * (0.03 + rng.f() * 0.05);   // 短弧（先前用了整盘半径，会在月面划出长弦）
    for (let s = 0; s <= 4; s++) {
      const aa = a0 + span * (s / 4);
      pts.push(px + Math.cos(aa) * rr2, py + Math.sin(aa) * rr2);
    }
    paintStroke(ctx, hctx, pts, R * (0.035 + rng.f() * 0.05), jitter(col, rng, 16), 0.55, rng, true, 0);
  }

  // 4b) 亮环：参考的月轮是「一圈明黄环包着一块更暖的芯」，只画亮盘+暗面
  // 会读成一个平涂的太阳；这一圈把月亮的重量拉回轮廓上
  const ring = ctx.createRadialGradient(cx, cy, R * 0.60, cx, cy, R);
  ring.addColorStop(0, rgba(mix3(gold, PAL.cream, 0.55), 0));
  ring.addColorStop(0.74, rgba(mix3(gold, PAL.cream, 0.55), 0.62));
  ring.addColorStop(1, rgba(rim, 0.80));
  ctx.globalAlpha = 1;
  ctx.fillStyle = ring;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

  // 5) 亮部回补：靠左下的半透明奶油色，让月牙「发光」而不是一块平涂
  const g2 = ctx.createRadialGradient(cx - R * 0.30, cy + R * 0.24, 0, cx - R * 0.30, cy + R * 0.24, R * 0.95);
  g2.addColorStop(0, rgba(PAL.cream, 0.52));
  g2.addColorStop(0.6, rgba(PAL.cream, 0.22));
  g2.addColorStop(1, rgba(PAL.cream, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = g2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

  // 5.5) 橙金外缘：参考画的月轮最外一圈是明显的暖橙。用自己的 RNG——
  // 这里共用的是整张天幕的单条流，插进去几笔会把后面所有星星重掷
  const rrng = RNG(0xA17E);
  for (let i = 0; i < 30; i++) {
    const a0 = rrng.f() * Math.PI * 2;
    const span = 0.18 + rrng.f() * 0.30;
    const radius = R * (1.005 + rrng.f() * 0.055);
    const pts = [];
    for (let s2 = 0; s2 <= 3; s2++) {
      const a = a0 + span * (s2 / 3);
      pts.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    }
    paintStroke(ctx, hctx, pts, R * (0.045 + rrng.f() * 0.03), jitter(rim, rrng, 16), 0.62, rrng, true, 0);
  }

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
    paintStroke(ctx, hctx, pts, R * (0.03 + rng.f() * 0.035), jitter(rim, rng, 14), 0.5, rng, true, 0);
  }
}

// 主绘制：分块 async，可在加载界面报进度
export async function paintSkyPlate(spec, onProgress = () => {}) {
  // 404°×94°。8192 宽 = 20.3 px/°（原来是 26.2），笔触尺寸按 0.78 缩、
  // 数量按面积翻倍，落到屏幕上的观感与之前一致
  const W = 8192, H = 2304;
  const SZ = 0.78;                       // 笔触长短/粗细的角尺寸补偿
  const PU = (CANVAS_AZ[1] - CANVAS_AZ[0]) / (PLATE_AZ[1] - PLATE_AZ[0]);  // 画布横跨几个「画幅单位」
  const colorCanvas = makeCanvas(W, H);
  const heightCanvas = makeCanvas(W / 2, H / 2);
  const ctx = colorCanvas.getContext('2d');
  const hctx = heightCanvas.getContext('2d');
  ctx.fillStyle = '#2b3f6b'; ctx.fillRect(0, 0, W, H);
  hctx.fillStyle = '#000'; hctx.fillRect(0, 0, W / 2, H / 2);

  const vortices = spec.sky.vortices;
  const rng = RNG(0x5A17);
  const flow = (u, v) => flowAt(u, v, vortices);
  // 笔触级色差：skyColor 是低频颜色场，相邻两笔采到的几乎同一个色（只差 ±7% 抖动），
  // 整张天空于是读成一块平滑渐变——实测局部梯度 4.6，参考画是 11.8。
  // 梵高的相邻两笔常差 30-60 的明度，所以这里叠两层笔触尺度的噪声：
  // 一层决定「这一笔偏暗还是偏亮」，一层做钴蓝↔偏青的色相漂移
  const colorAt = (u, v, r) => {
    const rr = r || rng;
    let c = skyColor(u, v, vortices);
    const nA = fbm(u * 26 + 5.3, v * 21 - 2.1, 3, 77);   // 约一笔大小（30-60 px）
    const nB = fbm(u * 63 - 1.7, v * 52 + 6.1, 2, 91);   // 更细的色相漂移
    const dv = nA - 0.5;
    c = dv < 0 ? mix3(c, PAL.deep, -dv * 0.85) : mix3(c, PAL.light, dv * 0.75);
    c = [c[0] * (0.94 + 0.12 * nB), c[1] * (0.96 + 0.10 * nB), c[2] * (0.99 + 0.03 * nB)];
    // 云带里混土黄：参考画的「奶白气流带」不是纯白蓝，中间夹着一道道卡其/橄榄的长笔，
    // 这条暖色是整幅画最像梵高的地方之一——只留蓝白就永远是「冷色渐变」
    // 只做很淡的一层：底色偏暖一分，暖笔交给专门那一层去画
    const bw = bandWeight(u, v) * (0.35 + 0.55 * nB);
    c = mix3(c, PAL.khaki, bw * 0.16);
    return jitter(c, rr, 14);
  };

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
    for (let i = 0; i < 1560; i++) {
      const [px, py] = uniPos(rng);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.2;
      const pts = strokePath(px, py, ang, lerp(200, 420, rng.f()) * SZ, flowPix, rng, 7);
      const col = colorAt(u, v, rng);
      paintStroke(ctx, hctx, pts, lerp(54, 110, rng.f()) * SZ, col, 0.9, rng, false);
    }
    await tick();
  }

  // 2) 主笔触：中长笔，覆盖整张画布
  for (let c = 0; c < 14; c++) {
    for (let i = 0; i < 6000; i++) {
      const [px, py] = uniPos(rng);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.18;
      const pts = strokePath(px, py, ang, lerp(80, 220, rng.f() ** 1.2) * SZ, flowPix, rng, 7 + ((rng.f() * 3) | 0));
      const col = colorAt(u, v, rng);
      // alpha 拉到 1：半透明叠色会把相邻笔触的明暗差磨平，笔与笔之间就没了界线
      paintStroke(ctx, hctx, pts, lerp(7, 17, rng.f() ** 1.2) * SZ, col, 1.0, rng, true, 0.62);
    }
    await tick();
  }

  // 3) 亮部细笔：沿云带与漩涡边缘加短促高光笔触
  for (let c = 0; c < 7; c++) {
    for (let i = 0; i < 3400; i++) {
      let px, py, u, v, tries = 0;
      do {
        px = rng.f() * W; py = rng.f() * H;
        [u, v] = plateFromCanvas(px, py, W, H);
        tries++;
      } while (tries < 6 && rng.f() > bandWeight(u, v) * 1.25 + 0.08);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.12;
      const pts = strokePath(px, py, ang, lerp(38, 105, rng.f()) * SZ, flowPix, rng, 5);
      const base = skyColor(u, v, vortices);
      // 参考画那条奶白色气流带是**压上去的纯亮笔**，不是把底色提亮 20%
      // 但气流带里约一半的笔是卡其/橄榄的——这里的暖笔是整幅画「不是冷色渐变」的根。
      // roll 恒定消耗一次：换色不能改 RNG 流的走向（单条流，改一处整幅画重掷）
      const roll = rng.f();
      const nB = fbm(u * 63 - 1.7, v * 52 + 6.1, 2, 91);
      const warm = bandWeight(u, v) > 0.34 && nB > 0.60;
      const bright = warm
        ? mix3(base, PAL.khaki, 0.34 + roll * 0.28)
        : mix3(base, PAL.pale, 0.35 + roll * 0.50);
      paintStroke(ctx, hctx, pts, lerp(6, 13, rng.f()) * SZ, jitter(bright, rng, 14), 0.9, rng);
    }
    await tick();
  }

  // 3b) 高光笔：只在颜色场本来就亮的地方（云带核心、涡旋亮环）提亮到近白
  for (let c = 0; c < 5; c++) {
    for (let i = 0; i < 1900; i++) {
      let px, py, u, v, base, tries = 0;
      do {
        px = rng.f() * W; py = rng.f() * H;
        [u, v] = plateFromCanvas(px, py, W, H);
        base = skyColor(u, v, vortices);
        tries++;
      } while (tries < 8 && (base[0] + base[1] + base[2]) / 3 < 118);
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.1;
      const pts = strokePath(px, py, ang, lerp(60, 170, rng.f()) * SZ, flowPix, rng, 5);
      const hi = rng.f() < 0.7 ? PAL.pale : mix3(PAL.pale, PAL.white, 0.22);
      paintStroke(ctx, hctx, pts, lerp(5, 11, rng.f()) * SZ, jitter(hi, rng, 12), 0.84, rng, true, 0.18);
    }
    await tick();
  }

  // 4) 漩涡长笔：绕旋涡中心拉长弧线（梵高式「一口气刷过去」）
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < 2700; i++) {
      const vo = vortices[rng.int(vortices.length)];
      const ang = rng.f() * Math.PI * 2;
      const rad = (0.06 + rng.f() * 0.85) * vo.r * 2.3;
      let px = 0, py = 0;
      [px, py] = canvasFromPlate(vo.u + Math.cos(ang) * rad, vo.v + Math.sin(ang) * rad, W, H);
      const [u, v] = plateFromCanvas(px, py, W, H);
      const [fx, fy] = flow(u, v);
      const aa = Math.atan2(fy, fx) + (rng.f() - 0.5) * 0.25;
      const pts = strokePath(px, py, aa, lerp(150, 330, rng.f()) * SZ, flowPix, rng, 9);
      const col = colorAt(u, v, rng);
      paintStroke(ctx, hctx, pts, lerp(6, 13, rng.f()) * SZ, col, 0.9, rng);
    }
    await tick();
  }

  // 5) 星星
  for (const st of spec.sky.stars) {
    const [cx, cy] = canvasFromPlate(st.u, st.v, W, H);
    paintStar(ctx, hctx, cx, cy, st.size * (W / PU) * 1.27, rng);
    await tick();
  }

  // 6) 月亮
  {
    const m = spec.sky.moon;
    const [cx, cy] = canvasFromPlate(m.u, m.v, W, H);
    // 1.35 → 0.84：月亮直径原占画面 22%，参考画只有 12.5%
    paintMoon(ctx, hctx, cx, cy, m.size * (W / PU) * 0.84, rng);
    await tick();
  }

  // 6b) 暗缝笔：参考画的暗部不是一块平涂的钴蓝，而是一根根更深的短笔压在亮笔之间，
  // 笔与笔之间因此有硬边。追加在星月之后——这条 RNG 流往前插会重掷星月的随机细节
  // 星月是「发光体」，暗笔落上去就是月盘上的一道道黑划痕，必须避开它们的范围
  const glowZones = [];
  for (const st of spec.sky.stars) {
    const [sx, sy] = canvasFromPlate(st.u, st.v, W, H);
    glowZones.push([sx, sy, st.size * (W / PU) * 1.27 * 2.6]);
  }
  {
    const [mx, my] = canvasFromPlate(spec.sky.moon.u, spec.sky.moon.v, W, H);
    glowZones.push([mx, my, spec.sky.moon.size * (W / PU) * 0.84 * 3.1]);
  }
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 2400; i++) {
      const px = rng.f() * W, py = rng.f() * H;
      const [u, v] = plateFromCanvas(px, py, W, H);
      const base = skyColor(u, v, vortices);
      // 亮带里少下暗笔（否则云带会被啃出一片麻点）
      if ((base[0] + base[1] + base[2]) / 3 > 132 && rng.f() < 0.82) continue;
      let nearGlow = false;
      for (const z of glowZones) {
        if (Math.hypot(px - z[0], py - z[1]) < z[2]) { nearGlow = true; break; }
      }
      if (nearGlow) continue;
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.14;
      const pts = strokePath(px, py, ang, lerp(45, 140, rng.f()) * SZ, flowPix, rng, 5);
      const dark = mix3(PAL.deep, PAL.dark, rng.f() * 0.7);
      paintStroke(ctx, hctx, pts, lerp(8, 17, rng.f()) * SZ, jitter(dark, rng, 12), 0.5, rng, false, 0);
    }
    await tick();
  }

  // 6c) 云带的暖笔：参考画那条奶白气流带里，每隔一段就压一道卡其/橄榄的长笔——
  // 这条暖色是「梵高」和「冷色渐变」的分界。半透明细笔只染色，不盖掉底下的明暗结构。
  // 追加在 6b 之后（单条 RNG 流：往前插会重掷星月与暗缝），并按前面记录的发光区避开星月
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 800; i++) {
      let px = 0, py = 0, u = 0, v = 0, bw = 0, tries = 0;
      // 采到带外就**丢掉**，不是重试满后照单全收——
      // 前一版的写法在主带之外仍留下约 1/6 的暖笔，整片天空都是金渣，像一锅粥
      do {
        px = rng.f() * W; py = rng.f() * H;
        [u, v] = plateFromCanvas(px, py, W, H);
        bw = bandWeight(u, v);
        tries++;
      } while (tries < 8 && bw < 0.30);
      if (bw < 0.30) continue;
      let nearGlow = false;
      for (const z of glowZones) {
        if (Math.hypot(px - z[0], py - z[1]) < z[2]) { nearGlow = true; break; }
      }
      if (nearGlow) continue;
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.08;
      const pts = strokePath(px, py, ang, lerp(90, 230, rng.f()) * SZ, flowPix, rng, 6);
      const col = rng.f() < 0.62 ? PAL.khaki : mix3(PAL.khaki, PAL.olive, 0.45);
      paintStroke(ctx, hctx, pts, lerp(5, 10, rng.f()) * SZ, jitter(col, rng, 16), 0.36, rng);
    }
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

  // 8) 环绕接缝：显示范围是 az -180..180，画布两端各有 22° 余量。
  // 在显示的两端把「对面绕回来」的那段颜料按 0.5 混进去——
  // 于是 az=-180 和 az=+180 变成同一个混合值，接缝消失。
  // 用 ImageData 逐像素算，不用 canvas 渐变蒙版：蒙版的 alpha 端点不由我们控制，
  // 接缝列会落在 0.25 而不是 0.5，仍留一道亮线（实测 62,83,131 vs 49,72,125）
  {
    const band = Math.round(W * 22 / 404);        // 22°，两端对称
    const seamFuse = (c2, Hc) => {
      const cw = c2.canvas.width;
      const sc = cw / W;
      const b = Math.max(4, Math.round(band * sc));
      const xL = Math.round(W * 22 / 404 * sc);
      const xR = Math.round(W * 382 / 404 * sc);
      const dstL = c2.getImageData(xL, 0, b, Hc);
      const srcR = c2.getImageData(xR, 0, b, Hc);
      // 左端：dst(xL+k) = mix(orig(xL+k), orig(xR+k), 0.5→0)
      for (let k = 0; k < b; k++) {
        const a = 0.5 * (1 - k / (b - 1));
        for (let y = 0; y < Hc; y++) {
          const o = (y * b + k) * 4;
          for (let ch = 0; ch < 3; ch++) {
            dstL.data[o + ch] = dstL.data[o + ch] * (1 - a) + srcR.data[o + ch] * a;
          }
        }
      }
      c2.putImageData(dstL, xL, 0);
      // 右端：dst(xR-b+1+k) = mix(orig, orig(xL-b+1+k), 0→0.5)
      const dstR = c2.getImageData(xR - b + 1, 0, b, Hc);
      const srcL = c2.getImageData(xL - b + 1, 0, b, Hc);
      for (let k = 0; k < b; k++) {
        const a = 0.5 * (k / (b - 1));
        for (let y = 0; y < Hc; y++) {
          const o = (y * b + k) * 4;
          for (let ch = 0; ch < 3; ch++) {
            dstR.data[o + ch] = dstR.data[o + ch] * (1 - a) + srcL.data[o + ch] * a;
          }
        }
      }
      c2.putImageData(dstR, xR - b + 1, 0);
    };
    seamFuse(ctx, H);
    seamFuse(hctx, H >> 1);
    await tick();
  }

  onProgress(1);

  const normalCanvas = heightToNormal(heightCanvas, 2.3);
  return { colorCanvas, heightCanvas, normalCanvas, W, H };
}

// —— 天穹球壳 ——
export function buildDome(plate, spec) {
  const geo = new THREE.SphereGeometry(1200, 96, 64);
  const paintTex = new THREE.CanvasTexture(plate.colorCanvas);
  paintTex.colorSpace = THREE.NoColorSpace;   // 我们在着色器里手动转线性
  // 各向异性 = 1：az 在接缝处从 +180° 跳到 -180°，uv.x 的导数在那一列是巨大的，
  // aniso 滤波器会沿导数方向拉一排 tap（整行平均），接缝列于是变成一条灰白竖线
  paintTex.anisotropy = 1;
  paintTex.wrapS = paintTex.wrapT = THREE.ClampToEdgeWrapping;
  // 关掉 mipmap：着色器里 az 从 +180° 跳到 -180°，uv.x 的导数在接缝那一列是巨大的，
  // GPU 会把那一列采到最粗的 mip → 一条平滑的竖直亮线。画布与屏幕几乎 1:1（20.3 vs 21 px/°），
  // 本来也用不到 mip
  paintTex.generateMipmaps = false;
  paintTex.minFilter = THREE.LinearFilter;
  const normTex = new THREE.CanvasTexture(plate.normalCanvas);
  normTex.wrapS = normTex.wrapT = THREE.ClampToEdgeWrapping;
  normTex.generateMipmaps = false;
  normTex.minFilter = THREE.LinearFilter;

  // 涡旋中心从 plate uv 换算到「方位/仰角弧度」，供着色器做差速旋转。
  // 必须换算到角度空间：uv 是有接缝的二维坐标，任何 uv 偏移都会在 az=±180 处断裂
  const AZ_SPAN = (CANVAS_AZ[1] - CANVAS_AZ[0]) * D2R;
  const vortexUniform = spec.sky.vortices.slice(0, 4).map((vo) => new THREE.Vector4(
    (PLATE_AZ[0] + vo.u * (PLATE_AZ[1] - PLATE_AZ[0])) * D2R,
    (PLATE_EL[1] - vo.v * (PLATE_EL[1] - PLATE_EL[0])) * D2R,
    vo.r * (PLATE_AZ[1] - PLATE_AZ[0]) * D2R,
    vo.spin,
  ));
  while (vortexUniform.length < 4) vortexUniform.push(new THREE.Vector4(0, 0, 1e-4, 0));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tPaint: { value: paintTex },
      tNormal: { value: normTex },
      uTime: { value: 0 },
      uAz: { value: new THREE.Vector2(CANVAS_AZ[0] * D2R, CANVAS_AZ[1] * D2R) },
      uEl: { value: new THREE.Vector2(CANVAS_EL[0] * D2R, CANVAS_EL[1] * D2R) },
      uRelief: { value: 0.68 },
      uGlow: { value: 0.55 },
      uVortex: { value: vortexUniform },
    },
    vertexShader: /* glsl */`
      // 用**局部**坐标当方向，不用世界坐标：天穹每帧跟着相机平移（main.js），
      // 世界坐标一移动，整片天空就会随相机在球壳里横滑——画好的月亮和涡旋会飘走。
      // 局部坐标的归一化就是方位/仰角，跟机位在哪无关。
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tPaint;
      uniform sampler2D tNormal;
      uniform float uTime, uRelief, uGlow;
      uniform vec2 uAz, uEl;
      uniform vec4 uVortex[4];    // xy = 中心(az,el 弧度)，z = 半径(弧度)，w = 旋向
      varying vec3 vDir;

      // sRGB → 线性
      vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }

      vec2 rot2(vec2 p, float a) {
        float c = cos(a), s = sin(a);
        return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
      }

      // 天空的流动：绕每个涡旋中心做差速旋转（内圈快、外圈慢），
      // 再叠一层极小幅的细流。**全部在 az/el 弧度空间里算**——
      // 在 uv 上直接加偏移会在 az=±180 的接缝列断裂，那正是之前那条灰白竖线的来源。
      // 方位差要先折进 (-π, π]，涡旋半径外的权重早已归零，所以折返处不会跳变
      vec2 flowWarp(float az, float el, float t) {
        vec2 w = vec2(0.0);
        for (int i = 0; i < 4; i++) {
          vec4 v = uVortex[i];
          float daz = mod(az - v.x + 3.14159265, 6.2831853) - 3.14159265;
          vec2 p = vec2(daz, (el - v.y) * 1.7);      // 1.7：把仰角拉成和方位同尺度
          float fall = exp(-dot(p, p) / (v.z * v.z * 1.7));
          // 差速旋转：内圈比外圈转得多。原来 0.068/0.132 那组在画面上的位移
          // 不到 0.7°、周期 48 s——看上去就是一张静帧。现在峰值位移约 1.7°，
          // 角速度最高约 5°/s，涡旋能看出在「卷」
          // 速率整体提到 1.9 倍：原来一圈涡旋要走 23 s，盯着看像一张静帧
          float ang = v.w * fall * (
            0.200 * sin(t * 0.52 + float(i) * 2.1) +
            0.070 * sin(t * 1.20 + float(i) * 0.7));
          vec2 q = rot2(p, ang);
          w += vec2(q.x - p.x, (q.y - p.y) / 1.7);
        }
        // 细流：整片天幕的低频起伏 + 一层高频笔触呼吸。
        // 只给 0.2° 的慢波时，涡旋之外的天区完全不动，转头看过去还是死画
        // 相位里带 az/el 的是**行波**（空间相位 + 时间），读成颜料被推着走；
        // 只有 sin(t) 的是「呼吸」，整片天同涨同缩，看着更像静帧
        w.x += 0.021 * sin(t * 0.62 + el * 5.0 + az * 1.3);
        w.y += 0.013 * sin(t * 0.48 + az * 3.0 - el * 2.0);
        w.x += 0.0068 * sin(t * 1.70 + el * 13.0 + az * 3.1);
        w.y += 0.0046 * sin(t * 1.45 + az * 8.0);
        // 接缝两侧把流动收掉：ClampToEdge 下任何非零偏移都会被钳在边缘
        w *= 1.0 - smoothstep(2.38, 3.02, abs(az));
        return w;
      }

      void main() {
        vec3 d = normalize(vDir);
        float az0 = atan(d.x, -d.z);
        float el0 = asin(clamp(d.y, -1.0, 1.0));
        // 流动：方位/仰角先被涡旋差速旋转推一下，再换算成画布 uv。
        // 位移量只有零点几度，但足以让整片涡旋「转起来」
        vec2 w = flowWarp(az0, el0, uTime);
        float az = az0 + w.x;
        float el = el0 + w.y;
        vec2 uv;
        uv.x = (az - uAz.x) / (uAz.y - uAz.x);
        uv.y = (uEl.y - el) / (uEl.y - uEl.x);
        // 天顶淡出用**未扰动**的仰角，否则整片天顶会跟着流动闪
        float uvY0 = (uEl.y - el0) / (uEl.y - uEl.x);

        vec3 c = toLin(texture2D(tPaint, uv).rgb);
        vec3 n = texture2D(tNormal, uv).xyz * 2.0 - 1.0;

        // 厚涂起伏：按笔触法线做掠射明暗（只调制亮度，不改色相）。
        // 枢轴从 0.78 降到 0.66：0.78 高于平面法线的 0.53，整片厚涂只是单向压暗，
        // 一半的笔触脊线没被提亮，局部梯度起不来
        float relief = dot(normalize(vec3(n.xy * 0.85, 1.0)), normalize(vec3(0.45, 0.72, 0.53)));
        c *= 1.0 + (relief - 0.66) * uRelief;

        // 天顶淡出：仰角超过 64° 就没有画了（uv.y 被钳在 0 会拉出竖条）。
        // 最后 3° 融进夜空的深蓝，抬头是渐变而不是一道糊边
        float zen = 1.0 - smoothstep(-0.02, 0.06, uvY0);
        c = mix(c, toLin(vec3(0.075, 0.105, 0.24)), zen);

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
