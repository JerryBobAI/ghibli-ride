// 橄榄丛：参考画里村庄与山脚之间全是这种圆滚的深绿团块，是下半个画面的主要结构。
// 做法：噪声起伏的球体 + 漩涡笔触贴图 + 实例化（一个 draw call）。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp } from './field.js';
import { heightAt, paintTexture } from './terrain.js';

function bushTexture(seed) {
  const { canvas } = paintTexture({
    w: 384, h: 384, seed,
    colorAt: (u, v, r) => {
      const n = fbm(u * 6, v * 6, 4, seed);
      const sw = 0.5 + 0.5 * Math.sin((u + v) * 26 + n * 9 + fbm(u * 15, v * 15, 2, seed) * 5);
      const t = clamp(n * 0.65 + sw * 0.35);
      // 实测参考灌木：p10 #0c131e / p50 #324557 / p90 #7b91a5——是**蓝灰绿**团块，
      // 蓝通道最大、绿居中、红最小；顶部受月光更亮，底部沉进暗蓝。
      // 参考 p10→p90 跨 #0c131e→#7b91a5，明暗差 6 倍；给不足就只有「一坨灰蓝」
      const lift = 1.35 - 0.95 * v;
      const base = [
        lerp(26, 118, t) * lift,
        lerp(38, 148, t) * lift,
        lerp(44, 176, t) * lift,
      ];
      const k = 0.88 + r.f() * 0.24;
      return base.map((c) => clamp(c * k, 0, 255));
    },
    // 环状长笔：参考画里每个团块都被几圈大弧「卷」出来，短笔只有绒毛感
    dirAt: (u, v) => {
      const dx = u - 0.5, dy = v - 0.5;
      return [-dy + 0.25, dx];
    },
    count: 1700, lenRange: [18, 46], widthRange: [2, 7], alpha: 0.88,
    fill: 'rgb(14,22,34)',
  });
  return canvas;
}

function bushGeometry(seed, detail = 2) {
  // 用球（有规整经纬 UV），顶点加噪做出团块的起伏
  const g = new THREE.SphereGeometry(1, 18 + detail * 4, 12 + detail * 3);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // 两段噪声：大团块 + 表面疙瘩。只给 0.5 的单一噪声，远看就是一个光滑的卵石
    const n = fbm(x * 1.8 + 3.1, z * 1.8 - 1.7, 3, seed) - 0.5;
    const m = fbm(x * 4.6 - 0.7, z * 4.6 + 2.3, 2, seed + 13) - 0.5;
    const k = 1 + n * 0.62 + m * 0.30;
    const yy = y * 0.88 * k - 0.12;   // 只轻压；压两次（几何+实例）会变成地上的薄饼
    pos.setXYZ(i, x * k, yy, z * k);
  }
  g.computeVertexNormals();
  return g;
}

export function buildBushes(scene, spec) {
  const rng = RNG(0xB05);
  const tex = new THREE.CanvasTexture(bushTexture(0x51DE));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;

  // 画里的橄榄丛是「颜料」不是被照亮的树叶：直接用无光照贴图，保住画的颜色
  const mat = new THREE.MeshBasicMaterial({ map: tex });

  const geos = [bushGeometry(11), bushGeometry(23), bushGeometry(37)];
  // 实例色只做轻微的冷暖/深浅差异——底色已经由贴图定死，别再往黄绿拉
  const palettes = [
    new THREE.Color(0xd8e4f2), new THREE.Color(0xc6d6e8), new THREE.Color(0xe4ecf5),
    new THREE.Color(0xb9c9dc), new THREE.Color(0xd2dcea),
  ];

  // 参考画的灌木只长在「柏树脚、村庄两侧、村后山脚」三处；前景是一片空的田。
  // 布点必须是**团簇**：均匀散布的独立球会读成河滩卵石，成簇才读成橄榄丛。
  const bands = [
    // x0, x1, z0, z1, 簇数, 每簇棵数, 簇半径, 尺寸范围
    { x: [-36, 12], z: [14, 44], clumps: 12, per: [3, 7], r: 3.2, s: [0.65, 1.5] },   // 柏树脚
    { x: [-70, 70], z: [6, 58], clumps: 16, per: [2, 4], r: 3.4, s: [0.35, 0.8] },    // 前景贴地小丛
    { x: [-140, 140], z: [-60, -30], clumps: 18, per: [3, 6], r: 4.5, s: [1.0, 2.2] },// 村后近景
    { x: [-108, -44], z: [-50, 12], clumps: 14, per: [3, 6], r: 4.0, s: [0.9, 2.2] }, // 村西
    { x: [56, 110], z: [-50, 12], clumps: 14, per: [3, 6], r: 4.0, s: [0.9, 2.2] },   // 村东
    { x: [-120, 120], z: [-95, -46], clumps: 20, per: [4, 8], r: 5.5, s: [1.2, 2.8] },// 村后 / 山脚
    { x: [-200, 200], z: [-165, -95], clumps: 14, per: [4, 8], r: 7.0, s: [1.6, 3.6] },// 远山脚下
    // 侧向缓丘：转头 ±32° 时画面大半由这两片承担，不给团簇就只剩褐色坡上撒的几颗鹅卵石。
    // 新带一律追加在末尾——插在中间会重掷后面所有布点（单条 RNG 流）。
    { x: [140, 360], z: [-175, 78], clumps: 26, per: [3, 7], r: 8.0, s: [1.5, 3.4] },  // 东侧
    { x: [-360, -140], z: [-175, 78], clumps: 26, per: [3, 7], r: 8.0, s: [1.5, 3.4] }, // 西侧
  ];

  const items = [];
  for (const b of bands) {
    for (let c = 0; c < b.clumps; c++) {
      const cx = lerp(b.x[0], b.x[1], rng.f());
      const cz = lerp(b.z[0], b.z[1], rng.f());
      const n = b.per[0] + rng.int(b.per[1] - b.per[0] + 1);
      for (let i = 0; i < n; i++) {
        const a = rng.f() * Math.PI * 2;
        const rr = Math.sqrt(rng.f()) * b.r;
        const x = cx + Math.cos(a) * rr;
        const z = cz + Math.sin(a) * rr * 0.8;
        // 柏树脚下留空
        if (Math.hypot(x - spec.layout.cypress.x, z - spec.layout.cypress.z) < 8) continue;
        items.push({
          x, z,
          s: lerp(b.s[0], b.s[1], rng.f() ** 1.5),
          rot: rng.f() * Math.PI * 2,
          gi: rng.int(geos.length),
          ci: rng.int(palettes.length),
        });
      }
    }
  }

  // 田埂灌丛：几列低矮灌木沿田块边界排开，给大片空田画出「田」的骨架。
  // 密度和尺寸都压低——它们是地平线上的分隔线，不是又一圈团块。
  // 追加在 stream 末尾（单条 RNG 流：往前插会重掷后面所有布点）。
  const rows = [
    // axis 是行进方向，at 是这条线所在的另一轴
    { axis: 'x', at: 46, from: -170, to: 170, step: 6.5, s: [0.45, 0.95] },   // 前景田
    { axis: 'x', at: 30, from: -200, to: 200, step: 6.0, s: [0.50, 1.10] },   // 前景第二道
    { axis: 'x', at: 12, from: -190, to: 190, step: 6.0, s: [0.50, 1.05] },   // 柏树前
    { axis: 'x', at: -62, from: -240, to: 240, step: 6.5, s: [0.60, 1.30] },  // 村后
    { axis: 'x', at: -96, from: -260, to: 260, step: 7.0, s: [0.70, 1.40] },  // 山脚
    { axis: 'x', at: -132, from: -280, to: 280, step: 7.5, s: [0.80, 1.60] }, // 远田
    { axis: 'z', at: -132, from: -92, to: 62, step: 8.0, s: [0.60, 1.30] },   // 西侧田界
    { axis: 'z', at: 132, from: -92, to: 62, step: 8.0, s: [0.60, 1.30] },    // 东侧田界
  ];
  for (const row of rows) {
    const n = Math.max(1, Math.round((row.to - row.from) / row.step));
    for (let i = 0; i <= n; i++) {
      // 抖动压小：行必须读成「一条线」，抖大了就退化成随机撒点
      const along = lerp(row.from, row.to, i / n) + (rng.f() - 0.5) * row.step * 0.25;
      const off = (rng.f() - 0.5) * 1.6;
      const x = row.axis === 'x' ? along : row.at + off;
      const z = row.axis === 'x' ? row.at + off : along;
      // 柏树脚下和村庄里留空（灌丛不能长在屋顶上）
      if (Math.hypot(x - spec.layout.cypress.x, z - spec.layout.cypress.z) < 9) continue;
      if (x > spec.layout.village.x[0] - 6 && x < spec.layout.village.x[1] + 6
        && z > spec.layout.village.z[0] - 4 && z < spec.layout.village.z[1] + 4) continue;
      items.push({
        x, z,
        s: lerp(row.s[0], row.s[1], rng.f() ** 1.4),
        rot: rng.f() * Math.PI * 2,
        gi: rng.int(geos.length),
        ci: rng.int(palettes.length),
      });
    }
  }

  const groups = geos.map((g) => {
    const list = items.filter((it) => it.gi === geos.indexOf(g));
    const mesh = new THREE.InstancedMesh(g, mat, Math.max(1, list.length));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    list.forEach((it, i) => {
      v.set(it.x, heightAt(it.x, it.z) + it.s * 0.42, it.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.rot);
      sc.set(it.s * (0.9 + (i % 3) * 0.12), it.s * (0.72 + ((i * 7) % 5) * 0.06), it.s * (0.9 + ((i * 3) % 4) * 0.09));
      m.compose(v, q, sc);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, palettes[it.ci]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    return mesh;
  });

  const group = new THREE.Group();
  for (const g of groups) group.add(g);
  scene.add(group);
  return group;
}
