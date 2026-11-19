// 植物皮肤：把参考画的橄榄丛/树冠直接当「一张画」来生成。
//
// 2026-11-19 对着参考画放大对读（`/tmp/ref-bush-b.png`）的结论：
// 这些团块上**没有一个地方是一整片中等灰**。暗底是近黑的钴蓝，所有「亮」
// 都是一条条细长的弧形笔触走在暗底上，亮笔两侧还压着更暗的沟。
//
// 老版把深、浅两种颜色按噪声渐变混出来，深浅是连续的——表面于是像被抛光过，
// 怎么加噪声都是一块石头。这里改成两层堆叠：底层「暗弧」铺满，
// 顶层「细亮弧」只走线不铺面。中间调消失，剩下的是笔触本身。

import { RNG } from './rng.js';
import { fbm, clamp, lerp } from './field.js';
import { makeCanvas, paintStroke, strokePoly } from './painter.js';

export function swirlTexture({
  seed, size = 512,
  fill = [13, 19, 23],
  darkBody = [20, 28, 40], litBody = [72, 88, 114],
  darkEdge = [120, 146, 170], litEdge = [196, 212, 232],
  bodyCount = 340, bodyLen = [90, 210], bodyWid = [22, 58],
  edgeCount = 80, edgeLen = [70, 180], edgeWid = [3, 8],
  // 树冠侧要「少而大、明暗劈开」的一层，灌木侧要「多而密」——同一套生成器，
  // 下面三个开关决定它是铺满还是留缝
  bodyAlpha = 0.92, bodyDarkEdge = 0.55, bristle = true, bodyTone = null,
  edgeAlpha = [0.35, 0.65],
  flowCenters = 1,
  taper = 0,
  // 镂空：画完之后用 destination-out 挖掉一批「笔缝」。树冠是**一团笔**不是一块实体，
  // 剪影上要有能透过天空的缝；不挖的话，再怎么调色都是一颗被打磨过的卵石
  holes = 0, holeLen = [12, 44], holeWid = [2, 9], holeTone = null,
  // 分道画：先铺暗弧、再压亮弧。同一道里随机混着画，亮笔会被后画的中暗笔一遍遍盖掉，
  // 平均成一片「浅灰团」——分道之后亮弧才是一条条浮在暗底上的笔画
  bodyPasses = 1,
}) {
  const S = size;
  const canvas = makeCanvas(S, S);
  const ctx = canvas.getContext('2d');
  const rng = RNG(seed);
  ctx.fillStyle = `rgb(${fill[0]},${fill[1]},${fill[2]})`;
  ctx.fillRect(0, 0, S, S);

  // 分段打散的同心场：整张图只有一个同心场，球面上一卷就是一路螺线，
  // 一团灌木/树冠读成一颗脑珊瑚。低频噪声把画面切成几片走向不同的弧
  //
  // 单个中心还不够：一整张图绕同一个点心卷，贴到球上就是**一整圈同向的带**，
  // 树冠立刻变成一层层的「大理石条纹」。多个中心按 1/d² 加权合成，
  // 方向才会在图上分片——这是「一块一块的笔」和「条纹石头」的分界
  const centers = [];
  for (let i = 0; i < flowCenters; i++) {
    centers.push([0.5 + (rng.f() - 0.5) * 0.9, 0.5 + (rng.f() - 0.5) * 0.9, rng.f() < 0.5 ? -1 : 1]);
  }
  const flow = (u, v) => {
    let ax = 0, ay = 0;
    for (const [cx, cy, sg] of centers) {
      const dx = u - cx, dy = v - cy;
      const w = 1 / (dx * dx + dy * dy + 0.035);
      ax += -dy * w * sg;
      ay += dx * w * sg;
    }
    const a = Math.atan2(ay, ax) + (fbm(u * 3.2 + 1.7, v * 3.2 - 0.6, 2, 91) - 0.5) * 3.0;
    return [Math.cos(a), Math.sin(a)];
  };

  // 一笔沿流场积分 + 平铺：同一笔在 ±S 的 9 个偏移各画一次，越界部分自然接上
  const stroke = (px, py, ang, len, wid, col, alpha) => {
    let x = px, y = py, a = ang;
    const steps = 5;
    const pts = [];
    for (let s = 0; s <= steps; s++) {
      const [qx, qy] = flow(clamp(x / S, 0, 1), clamp(y / S, 0, 1));
      a = lerp(a, Math.atan2(qy, qx), 0.5);
      pts.push(x, y);
      x += Math.cos(a) * (len / steps);
      y += Math.sin(a) * (len / steps);
    }
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const sx = ox * S, sy = oy * S;
        paintStroke(ctx, null, pts.map((p, i) => p + (i % 2 === 0 ? sx : sy)),
          wid, col, alpha, rng, bristle, bodyDarkEdge, taper);
      }
    }
  };

  // ① 暗弧：铺满。色相锁在「深钴蓝」，但红不许塌——红一塌整团就是冷石头
  for (let pass = 0; pass < bodyPasses; pass++) {
    for (let i = 0; i < bodyCount; i++) {
      const px = rng.f() * S, py = rng.f() * S;
      const u = px / S, v = py / S;
      const [fx, fy] = flow(u, v);
      const ang = Math.atan2(fy, fx) + rng.gauss() * 0.18;
      // 明暗**必须劈成两簇**：连续取中值的几百笔叠在一起，平均值就是唯一的可见色，
      // 表面于是回到「一整片中等灰」= 抛光石头。留一簇近黑、一簇近亮，中间不要
      const t = clamp(bodyTone
        ? bodyTone(u, v, rng, fbm(u * 4.5, v * 4.5, 3, seed), pass)
        : fbm(u * 4.5, v * 4.5, 3, seed) * 0.85 + rng.f() * 0.40);
      const col = [
        lerp(darkBody[0], litBody[0], t),
        lerp(darkBody[1], litBody[1], t),
        lerp(darkBody[2], litBody[2], t),
      ];
      stroke(px, py, ang, lerp(bodyLen[0], bodyLen[1], rng.f() ** 0.8),
        lerp(bodyWid[0], bodyWid[1], rng.f() ** 1.2), col, bodyAlpha);
    }
  }
  // ② 细亮弧：只走线、不铺面。画成整块浅色就立刻变成石头上的反光
  for (let i = 0; i < edgeCount; i++) {
    const px = rng.f() * S, py = rng.f() * S;
    const u = px / S, v = py / S;
    const [fx, fy] = flow(u, v);
    const ang = Math.atan2(fy, fx) + rng.gauss() * 0.15;
    const t = rng.f();
    const col = [
      lerp(darkEdge[0], litEdge[0], t),
      lerp(darkEdge[1], litEdge[1], t),
      lerp(darkEdge[2], litEdge[2], t),
    ];
    stroke(px, py, ang, lerp(edgeLen[0], edgeLen[1], rng.f()),
      lerp(edgeWid[0], edgeWid[1], rng.f()), col,
      lerp(edgeAlpha[0], edgeAlpha[1], rng.f()));
  }
  for (let i = 0; i < holes; i++) {
    const px = rng.f() * S, py = rng.f() * S;
    const [fx, fy] = flow(px / S, py / S);
    const ang = Math.atan2(fy, fx) + rng.gauss() * 0.25;
    const len = lerp(holeLen[0], holeLen[1], rng.f());
    const wid = lerp(holeWid[0], holeWid[1], rng.f() ** 1.3);
    let x = px, y = py, a = ang;
    const pts = [];
    for (let k = 0; k <= 5; k++) {
      const [qx, qy] = flow(clamp(x / S, 0, 1), clamp(y / S, 0, 1));
      a = lerp(a, Math.atan2(qy, qx), 0.5);
      pts.push(x, y);
      x += Math.cos(a) * (len / 5);
      y += Math.sin(a) * (len / 5);
    }
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    strokePoly(ctx, pts, wid, 0.9);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.globalAlpha = 1;
  return canvas;
}
