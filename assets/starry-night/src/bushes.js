// 橄榄丛：参考画里村庄与山脚之间全是这种圆滚的深绿团块，是下半个画面的主要结构。
// 做法：噪声起伏的球体 + 漩涡笔触贴图 + 实例化（一个 draw call）。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp } from './field.js';
import { heightAt } from './terrain.js';
import { swirlTexture } from './swirl.js';

// 灌木的笔触皮肤：暗底 + 弧形长笔 + 细亮弧（见 swirl.js 的来历）
function bushTexture(seed) {
  // 2026-11-19：和树冠同一套配方（详见 grove.js 的 foliageTexture 注释）。
  // 灌木原来是一整片灰蓝的中调 + 细白线，贴脸看就是一块抛光鹅卵石；
  // 现在换成「近黑底 + 锥形大笔 + 少量亮弧」——笔缝露黑，亮弧才像颜料
  return swirlTexture({
    seed, size: 512,
    // 色相对齐参考：实测参考画左下那丛橄榄丛 p50 是 (38,44,38)——**绿微高于蓝**，
    // 而我们是 (43,68,91) 的蓝。画里近景橄榄丛是暗橄榄绿，蓝只留给天空和远山
    fill: [10, 14, 11],
    darkBody: [16, 22, 17], litBody: [58, 70, 52],
    darkEdge: [82, 96, 72], litEdge: [196, 210, 178],
    // 少而大：贴脸看的时候，512 的图被放大，细笔会糊成一团团毛毡——
    // 笔要比冠部更粗，一丛上能读出十几道弧才像「一刷一刷」
    bodyCount: 110, bodyLen: [80, 200], bodyWid: [34, 70],
    edgeCount: 140, edgeLen: [80, 190], edgeWid: [18, 44],
    edgeAlpha: [0.45, 0.72],
    flowCenters: 5, bodyPasses: 2,
    bodyAlpha: 1.0,
    bodyDarkEdge: 0.85,
    bristle: false,
    taper: 0.9,
    bodyTone: (u, v, rng, low, pass) => {
      const lift = low * 0.55;
      return pass === 0
        ? lift * 0.25 + rng.f() * 0.18
        : 0.22 + rng.f() * 0.45 + lift * 0.20;
    },
  });
}

export function lobeSphere(seed, ox, oy, oz, rad, seg) {
  const g = new THREE.BoxGeometry(2, 2, 2, seg, seg, seg);
  const pos = g.attributes.position, uv = g.attributes.uv;
  const v = new THREE.Vector3();
  const out = { pos: [], uv: [], idx: [] };
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    // 位移只由方向决定，整颗球光滑连续，不会在几个顶点处折出硬棱（折棱=碎石的观感）
    const n = fbm(v.x * 1.9 + 3.1, v.z * 1.9 - 1.7, 3, seed) - 0.5;
    const m = fbm(v.x * 4.8 - 0.7, v.z * 4.8 + 2.3, 2, seed + 13) - 0.5;
    const k = (1 + n * 0.44 + m * 0.20) * rad;
    out.pos.push(v.x * k + ox, v.y * k + oy, v.z * k + oz);
    out.uv.push(uv.getX(i), uv.getY(i));
  }
  for (let i = 0; i < g.index.count; i++) out.idx.push(g.index.getX(i));
  g.dispose();
  return out;
}

function bushGeometry(seed, detail = 1) {
  // 一棵灌木 = **芯体 + 叶簇**。
  // 芯体是 1 颗主团 + 4 颗偏团，作用只是「挡光」——它让叶缝后面是暗的，
  // 而不是透出后面的田野；真正被看见的是外面那一层叶片。
  // 只用芯体（旧版）时，六个光滑瓣叠出来的剪影就是一堆鹅卵石，
  // 加多少噪声都救不回来：噪声只让石头不那么圆，不会让它变成叶子。
  const rngL = RNG(seed);
  const seg = 2 + detail;
  const lobes = [{ x: 0, y: 0.06, z: 0, r: 0.72 }];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rngL.f() * 0.9;
    const d = 0.34 + rngL.f() * 0.26;
    lobes.push({
      x: Math.cos(a) * d,
      y: (rngL.f() - 0.35) * 0.44,
      z: Math.sin(a) * d,
      r: 0.40 + rngL.f() * 0.24,
    });
  }

  const posArr = [], uvArr = [], idxArr = [], colArr = [];
  for (const L of lobes) {
    // 芯体缩到 0.86：叶片撒在 0.94-1.06 之间，芯体退进去，
    // 叶缝后面才是一条有厚度的暗影，而不是一层贴着叶子的灰皮
    const part = lobeSphere(seed * 7 + Math.round(L.x * 100), L.x, L.y, L.z, L.r * 0.78, seg);
    const base = posArr.length / 3;
    for (const v of part.pos) posArr.push(v);
    for (const v of part.uv) uvArr.push(v);
    for (const i of part.idx) idxArr.push(i + base);
  }
  const coreVerts = posArr.length / 3;
  const coreIdx = idxArr.length;

  // 顶点色 = 「顶面受月光、底部沉进暗部」。
  // 这个 0.45 是当年给「芯体外还有一层叶片」定的——叶片撤掉之后，
  // 芯体就是被看见的物体本身，再压 0.45 整丛只剩一团近黑的暗块，
  // 贴图里画好的亮弧全被乘没了（2026-11-19 贴脸实拍）
  const R = 1.34;                                        // 近似外接半径
  for (let i = 0; i < coreVerts; i++) {
    const y0 = posArr[i * 3 + 1] / R;
    const nz = fbm(posArr[i * 3] * 2.9 + 5.3, posArr[i * 3 + 2] * 2.9 - 2.1, 2, seed + 31);
    const m = clamp((0.30 + 0.70 * Math.pow(clamp((y0 + 1) * 0.5), 1.5)) * (0.78 + nz * 0.46));
    // 暗部只轻压 R/B：0.72/0.92/0.66 那一版把红压掉 22%，整丛滑成鼠尾草绿
    colArr.push(
      lerp(0.84, 1.04, m) * 0.94,
      lerp(0.94, 1.02, m) * 0.94,
      lerp(0.80, 1.00, m) * 0.94,
    );
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  g.setIndex(idxArr);
  g.addGroup(0, coreIdx, 0);
  return g;
}

export function buildBushes(scene, spec) {
  const rng = RNG(0xB05);
  const tex = new THREE.CanvasTexture(bushTexture(0x51DE));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;

  // 画里的橄榄丛是「颜料」不是被照亮的树叶：直接用无光照贴图，保住画的颜色
  // 逐通道增益：实测团块 p50 (34,50,61)，参考 (47,60,70)——红缺得最多（绿偏），
  // 所以拉红而不是整体提亮，否则只是一丛更亮的鼠尾草绿。
  // 增益在**线性域**，屏幕上是开 2.2 次方：1.42 只等于显示 ×1.17，别按字面读
  const mat = new THREE.MeshBasicMaterial({
    map: tex, vertexColors: true, color: new THREE.Color(1.55, 1.22, 1.02),
  });

  const geos = [bushGeometry(11), bushGeometry(23), bushGeometry(37)];
  // 实例色只做深浅差异——底色已经由贴图定死，别再往黄绿拉。
  // 那档 0xd8cdb4 的暖褐要换掉：它乘上去就是一粒一粒砂岩石，
  // 换成去饱和的暖灰，才只是「这一团颜色偏了一点」
  const palettes = [
    new THREE.Color(0xbcd4ea), new THREE.Color(0xa2c0dc), new THREE.Color(0xd0e2f2),
    new THREE.Color(0x8faecb), new THREE.Color(0x7895b2), new THREE.Color(0x9db9cf),
  ];

  // 参考画的灌木只长在「柏树脚、村庄两侧、村后山脚」三处；前景是一片空的田。
  // 布点必须是**团簇**：均匀散布的独立球会读成河滩卵石，成簇才读成橄榄丛。
  const bands = [
    // x0, x1, z0, z1, 簇数, 每簇棵数, 簇半径, 尺寸范围
    // 尺寸按「40-80 m 外读成 2-3 m 高的灌木」标：参考画的可见丛高约 60 px / 2021 px 宽，
    // 折算就是七八十米外两米出头。再大就成了一地石头，撑不起「丛」的密度
    { x: [-36, 12], z: [14, 44], clumps: 12, per: [3, 7], r: 4.2, s: [0.8, 1.7] },   // 柏树脚
    { x: [-70, 70], z: [6, 58], clumps: 16, per: [2, 4], r: 4.6, s: [0.5, 1.2] },    // 前景贴地小丛
    { x: [-140, 140], z: [-60, -30], clumps: 18, per: [3, 6], r: 5.6, s: [1.1, 2.4] },// 村后近景
    { x: [-108, -44], z: [-50, 12], clumps: 14, per: [3, 6], r: 5.2, s: [1.0, 2.3] }, // 村西
    { x: [56, 110], z: [-50, 12], clumps: 14, per: [3, 6], r: 5.2, s: [1.0, 2.3] },   // 村东
    { x: [-120, 120], z: [-95, -46], clumps: 20, per: [4, 8], r: 6.8, s: [1.3, 2.8] },// 村后 / 山脚
    { x: [-200, 200], z: [-165, -95], clumps: 14, per: [4, 8], r: 8.4, s: [1.6, 3.4] },// 远山脚下
    // 侧向缓丘：转头 ±32° 时画面大半由这两片承担，不给团簇就只剩褐色坡上撒的几颗鹅卵石。
    // 新带一律追加在末尾——插在中间会重掷后面所有布点（单条 RNG 流）。
    { x: [140, 360], z: [-175, 78], clumps: 26, per: [3, 7], r: 9.5, s: [1.5, 3.2] },  // 东侧
    { x: [-360, -140], z: [-175, 78], clumps: 26, per: [3, 7], r: 9.5, s: [1.5, 3.2] }, // 西侧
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
    // 外野（追加在末尾：单条 RNG 流，插在中间会重掷上面所有田埂）
    { axis: 'x', at: 150, from: -700, to: 700, step: 9.0, s: [0.70, 1.50] },
    { axis: 'x', at: 245, from: -760, to: 760, step: 10.0, s: [0.80, 1.70] },
    { axis: 'x', at: 360, from: -800, to: 800, step: 11.0, s: [0.90, 1.80] },
    { axis: 'z', at: -430, from: -140, to: 440, step: 10.0, s: [0.70, 1.50] },
    { axis: 'z', at: 430, from: -140, to: 440, step: 10.0, s: [0.70, 1.50] },
    // 外野田界：站在 150 m 外的田中央，原来只有两三条稀疏的线，整片地读成一块蓝板。
    // 加密到约 55 m 一道，田的骨架才立得住。追加在末尾（单条 RNG 流）
    { axis: 'x', at: 90, from: -740, to: 740, step: 6.0, s: [0.70, 1.60] },
    { axis: 'x', at: 200, from: -760, to: 760, step: 6.5, s: [0.70, 1.70] },
    { axis: 'x', at: 300, from: -760, to: 760, step: 7.0, s: [0.80, 1.80] },
    { axis: 'x', at: 415, from: -780, to: 780, step: 7.5, s: [0.80, 1.80] },
    { axis: 'z', at: -300, from: -50, to: 430, step: 7.0, s: [0.70, 1.60] },
    { axis: 'z', at: 300, from: -50, to: 430, step: 7.0, s: [0.70, 1.60] },
    { axis: 'z', at: 600, from: -50, to: 430, step: 8.0, s: [0.80, 1.70] },
    { axis: 'z', at: -600, from: -50, to: 430, step: 8.0, s: [0.80, 1.70] },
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

  // 外野：漫游放开到 ±760 m 后，出界的空地上不能什么都没有。
  // 单独一段循环放在 rows 之后——往 bands 里加会被单条 RNG 流重掷所有田埂
  const outer = [
    { x: [380, 820], z: [-175, 460], clumps: 34, per: [3, 7], r: 9.0, s: [1.4, 3.2] },
    { x: [-820, -380], z: [-175, 460], clumps: 34, per: [3, 7], r: 9.0, s: [1.4, 3.2] },
    { x: [-380, 380], z: [180, 460], clumps: 48, per: [2, 5], r: 8.0, s: [0.8, 2.2] },
    // 中景（z 60-180）在村外是一条空带：田埂只有两三条线，中间是一整片裸地。
    // 同样追加在末尾，不动前面的布点
    { x: [-380, 380], z: [62, 178], clumps: 44, per: [2, 5], r: 7.0, s: [0.7, 1.9] },
    { x: [430, 800], z: [-58, 210], clumps: 30, per: [3, 6], r: 8.5, s: [1.2, 2.6] },
    { x: [-800, -430], z: [-58, 210], clumps: 30, per: [3, 6], r: 8.5, s: [1.2, 2.6] },
  ];
  for (const b of outer) {
    for (let c = 0; c < b.clumps; c++) {
      const cx = lerp(b.x[0], b.x[1], rng.f());
      const cz = lerp(b.z[0], b.z[1], rng.f());
      const n = b.per[0] + rng.int(b.per[1] - b.per[0] + 1);
      for (let i = 0; i < n; i++) {
        const a = rng.f() * Math.PI * 2;
        const rr = Math.sqrt(rng.f()) * b.r;
        items.push({
          x: cx + Math.cos(a) * rr,
          z: cz + Math.sin(a) * rr * 0.8,
          s: lerp(b.s[0], b.s[1], rng.f() ** 1.5),
          rot: rng.f() * Math.PI * 2,
          gi: rng.int(geos.length),
          ci: rng.int(palettes.length),
        });
      }
    }
  }

  // 近景空田：默认机位在 (0,16,70) 俯看 -z，脚下到村庄之间还有 60 多米的裸地，
  // 画面上就是一大片带白条纹的蓝地板。参考画的下三分之一是**连续的橄榄丛**，
  // 所以这一段补的是密度不是尺寸——团簇半径给到 11-15 m，彼此重叠成林带。
  // 追加在 stream 最末（单条 RNG 流：往前插会重掷上面所有布点与田埂）
  const nearField = [
    { x: [-320, 320], z: [2, 54], clumps: 190, per: [2, 5], r: 10.0, s: [0.45, 0.95] },
    { x: [-280, 280], z: [54, 118], clumps: 110, per: [2, 5], r: 12.0, s: [0.55, 1.20] },
    { x: [-170, 170], z: [-6, 6], clumps: 40, per: [3, 6], r: 7.0, s: [0.55, 1.3] },
  ];
  for (const b of nearField) {
    for (let c = 0; c < b.clumps; c++) {
      const cx = lerp(b.x[0], b.x[1], rng.f());
      const cz = lerp(b.z[0], b.z[1], rng.f());
      const n = b.per[0] + rng.int(b.per[1] - b.per[0] + 1);
      for (let i = 0; i < n; i++) {
        const a = rng.f() * Math.PI * 2;
        const rr = Math.sqrt(rng.f()) * b.r;
        const x = cx + Math.cos(a) * rr;
        const z = cz + Math.sin(a) * rr * 0.85;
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

  // 南野：漫游框放到 z ≤ 690 之后，z > 460 是一片完全空的田——那里的 olive 簇刚补上，
  // 地面上仍然只有光板。同样追加在 stream 最末，不动前面任何布点
  const southField = [
    { x: [-750, 750], z: [455, 670], clumps: 120, per: [2, 4], r: 10.0, s: [0.9, 2.4] },
    { x: [-560, 560], z: [300, 455], clumps: 70, per: [2, 4], r: 9.0, s: [0.8, 2.0] },
  ];
  for (const b of southField) {
    for (let c = 0; c < b.clumps; c++) {
      const cx = lerp(b.x[0], b.x[1], rng.f());
      const cz = lerp(b.z[0], b.z[1], rng.f());
      const n = b.per[0] + rng.int(b.per[1] - b.per[0] + 1);
      for (let i = 0; i < n; i++) {
        const a = rng.f() * Math.PI * 2;
        const rr = Math.sqrt(rng.f()) * b.r;
        items.push({
          x: cx + Math.cos(a) * rr,
          z: cz + Math.sin(a) * rr * 0.85,
          s: lerp(b.s[0], b.s[1], rng.f() ** 1.5),
          rot: rng.f() * Math.PI * 2,
          gi: rng.int(geos.length),
          ci: rng.int(palettes.length),
        });
      }
    }
  }

  const groups = geos.map((g) => {
    const list = items.filter((it) => it.gi === geos.indexOf(g));
    // 材质数组：芯体一份、叶片一份。一个 InstancedMesh 仍然只有一套实例矩阵，
    // 只是多一次 draw call（几何 group 决定谁走哪个材质）
    const mesh = new THREE.InstancedMesh(g, mat, Math.max(1, list.length));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    const ax = new THREE.Vector3();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    list.forEach((it, i) => {
      v.set(it.x, heightAt(it.x, it.z) + it.s * 0.42, it.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.rot);
      // 侧倾 15-32°：不是给 UV 用的（球化立方体没有极区），是为了把六块立方体
      // 面的接缝和「顶面受光」的方向打散——所有团块都端着同一副脸，成排看就是复制品
      const tilt = 0.26 + 0.30 * ((i * 5) % 7) / 7;
      ax.set(Math.cos(it.rot * 3.7), 0, Math.sin(it.rot * 3.7)).normalize();
      q2.setFromAxisAngle(ax, tilt);
      q.multiply(q2);
      sc.set(it.s * (0.9 + (i % 3) * 0.12), it.s * (0.86 + ((i * 7) % 5) * 0.06), it.s * (0.9 + ((i * 3) % 4) * 0.09));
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
