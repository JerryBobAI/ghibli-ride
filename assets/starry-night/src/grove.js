// 橄榄林 / 白杨行 / 风车：漫游放开到 x±760、z −58..440 之后，出村就是一大片只有
// 灌木团的空地。参考画的村外全是橄榄林——这里补上真正的树：树冠 + 树干两份实例化
// 网格（各一个 draw call），加一座风车当远处的路标。
// 单条 RNG 流，只在本模块内部；不碰村庄/灌木的布点。

import * as THREE from '../vendor/three.module.js';
import { RNG } from './rng.js';
import { fbm, clamp, lerp } from './field.js';
import { heightAt, paintTexture } from './terrain.js';
import { swirlTexture } from './swirl.js';
import { lobeSphere } from './bushes.js';

// 树冠皮肤：和灌木同一套「暗底 + 弧形长笔 + 细亮弧」，只换调色板。
// 参考画村外那片树带实测 p50 是 (70,97,140)，比灌木亮一档、更蓝——
// 几百棵排成一条带时，这个亮度差正好在暗青的灌木后面拉开层次
function foliageTexture(seed) {
  // 2026-11-19 第三次读参考冠部（`/tmp/ref-tree-1.png` 放大 2 倍）：冠上亮暗比接近 8:1，
  // 亮弧不是「细线」而是**有宽度的逗号**，两侧各自压一道近黑的沟。
  // 前几版的失败点：色域窄（全在灰蓝里）、亮笔太细（读成岩石上的白裂纹）、
  // alpha<1 让几百笔互相平均回一片均匀的板岩灰。
  return swirlTexture({
    seed, size: 1024,
    fill: [10, 14, 22],
    darkBody: [15, 21, 33], litBody: [46, 60, 84],
    darkEdge: [78, 104, 142], litEdge: [214, 228, 244],
    // 第一道：近黑铺底，把「板岩灰」的均匀底子彻底换成黑
    bodyCount: 600, bodyLen: [140, 340], bodyWid: [44, 92],
    // 第二道（bodyPasses=2 后的 pass 1）：中亮块面
    edgeCount: 260, edgeLen: [140, 340], edgeWid: [24, 60],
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

// 树冠：球体加噪的**芯体** + 外面一层叶簇。squash 只压几何本身，白杨的细长由实例矩阵再拉
function canopyGeometry(seed, amp = 0.62) {
  // 2026-11-19：原来是**一颗位移 UV 球**。贴脸看怎么调贴图都是石头——
  // 闭合的光滑凸形本身就是石头的形状语言，纹理只是它表面的花纹。
  // 改成一簇小团（和灌木同一套 lobeSphere）：剪影先碎成 7 个相接的鼓包，
  // 有了凹凸进出和互相遮挡的缺口，才轮到贴图去说「这是颜料」。
  // 顺带修掉球面 UV 的极点挤压：盒面 UV 每面一张图，近看不糊。
  const rngL = RNG(seed);
  const seg = 3;
  const lobes = [{ x: 0, y: 0.04, z: 0, r: 0.66 }];
  const N = 6;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + rngL.f() * 0.85;
    const el = (rngL.f() - 0.34) * 1.15;
    const d = 0.40 + rngL.f() * 0.24;
    lobes.push({
      x: Math.cos(a) * d * Math.cos(el),
      y: Math.sin(el) * 0.60 + 0.10,
      z: Math.sin(a) * d * Math.cos(el),
      r: 0.34 + rngL.f() * 0.24,
    });
  }

  const posArr = [], uvArr = [], idxArr = [], colArr = [];
  for (const L of lobes) {
    // amp 决定每个小团自己的起伏：0.62 时是一个个有棱面的鼓包，
    // 1.0 时边缘碎成小丘——instance 的三档几何靠它拉开形态差异
    const rr = L.r * (0.88 + (amp - 0.62) * 0.45);
    const part = lobeSphere(seed * 7 + Math.round(L.x * 100 + L.z * 37), L.x, L.y, L.z, rr, seg);
    const base = posArr.length / 3;
    for (const v of part.pos) posArr.push(v);
    for (const v of part.uv) uvArr.push(v);
    for (const i of part.idx) idxArr.push(i + base);
  }
  // 白杨是细高的：只压几何，实例矩阵再拉，和旧版一致
  for (let i = 1; i < posArr.length; i += 3) posArr[i] *= 0.80;

  const coreVerts = posArr.length / 3;
  const coreIdx = idxArr.length;

  // 冠内明暗：顶面受月光、底下沉进暗部。只做低频的「上亮下暗」——
  // 顶点上一旦有高频变化，插值出来的就是一块块平板，贴脸看是低模石头
  const R = 1.14;
  for (let i = 0; i < coreVerts; i++) {
    const y0 = clamp(posArr[i * 3 + 1] / 0.80 / R, -1, 1);
    const nz = fbm(posArr[i * 3] * 1.25 + 5.3, posArr[i * 3 + 2] * 1.25 - 2.1, 2, seed + 31);
    const s = (0.34 + 0.66 * Math.pow(clamp((y0 + 1) * 0.5), 1.5)) * (0.94 + nz * 0.12);
    colArr.push(s, s, s);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  g.setIndex(idxArr);
  g.addGroup(0, coreIdx, 0);
  return g;
}

export function buildGrove(scene, spec) {
  const rng = RNG(0x6A0E);
  const cyp = spec.layout.cypress;
  const church = spec.layout.church;
  const vill = spec.layout.village;
  const hamlets = spec.layout.hamlets || [];
  const MILL = { x: 470, z: 285 };

  // 禁放区：柏树脚下、村庄、农舍、以及默认机位的前景（参考画的近景是一片空田）
  function blocked(x, z, margin = 0) {
    if (Math.hypot(x - cyp.x, z - cyp.z) < 13 + margin) return true;
    if (Math.hypot(x - church.x, z - church.z) < 22 + margin) return true;
    if (x > vill.x[0] - 10 - margin && x < vill.x[1] + 10 + margin
      && z > vill.z[0] - 8 - margin && z < vill.z[1] + 8 + margin) return true;
    for (const hm of hamlets) {
      if (Math.hypot(x - hm.x, (z - hm.z) / 0.8) < hm.radius + 6 + margin) return true;
    }
    if (Math.hypot(x - MILL.x, z - MILL.z) < 16 + margin) return true;
    if (z > 34 && Math.abs(x) < 46) return true;
    return false;
  }

  // 三种树冠轮廓：只用一个球加噪，几百棵排成一片就是「一垄一模一样的棒棒糖」。
  // 噪声种子不同、起伏幅度不同，远看才像自然长出来的树
  const canopyGeos = [canopyGeometry(11, 0.78), canopyGeometry(29, 1.02), canopyGeometry(47, 0.88)];
  const trunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 1, 6);
  trunkGeo.translate(0, 0.5, 0);

  const foliage = new THREE.CanvasTexture(foliageTexture(0x71C3));
  foliage.colorSpace = THREE.SRGBColorSpace;
  foliage.wrapS = foliage.wrapT = THREE.RepeatWrapping;
  // 画里的树是「颜料」不是被照亮的树叶：无光照贴图保住画的颜色
  // 整体增益：暗缝/亮弧的**对比度**已经和参考对上（我们 2.2×，参考 2.4×），
  // 但整条树带实测 p50 (34,56,89)，参考是 (67,95,150)——差的就是一个总亮度。
  // 贴图亮端已经贴到 196，再乘会裁顶，所以增益放在材质色上（线性空间 >1 合法）
  const canopyMat = new THREE.MeshBasicMaterial({
    map: foliage,
    vertexColors: true,
    color: new THREE.Color(1.02, 1.02, 1.02),
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x2a3330), roughness: 0.98, metalness: 0,
  });

  // 六档而不是四档，而且把暗端拉到 0x6f849e：原来四档全是 0.7 以上的浅蓝，
  // 四千棵树挨在一起就是一床同亮度的被子。参考画的树带里有整片压到暗蓝的冠，
  // 深一档的树在远处自然拉出层次，不用再靠减小树量来「透气」
  const tints = [
    new THREE.Color(0xd6e2ee), new THREE.Color(0xc2d2e2), new THREE.Color(0xe0e8f0),
    new THREE.Color(0xb4c6d8), new THREE.Color(0x8fa4bb), new THREE.Color(0x6f849e),
  ];

  const canopies = [];
  const trunks = [];
  const push = (x, z, crownR, trunkH, stretchXZ, stretchY) => {
    const y = heightAt(x, z);
    canopies.push({
      x, y: y + trunkH + crownR * stretchY * 0.72, z,
      sx: crownR * stretchXZ, sy: crownR * stretchY, sz: crownR * stretchXZ,
      rot: rng.f() * Math.PI * 2, ci: rng.int(tints.length),
      gi: rng.int(canopyGeos.length),
    });
    trunks.push({ x, y, z, sx: trunkH * 0.10, sy: trunkH, sz: trunkH * 0.10 });
  };

  // —— 橄榄林：成簇，簇内 3-8 棵 ——
  // 漫游框落到 z ∈ [-68, 690] 之后，原来的 z 上界 436 之外是一大片只有草团的空场：
  // 站在那片田中间往任何方向看都只有地平线。散点铺到 660，簇数同步提到 175
  const clusters = [];
  for (let i = 0; i < 175 * 9 && clusters.length < 175; i++) {
    const x = lerp(-750, 750, rng.f());
    const z = lerp(-60, 660, rng.f());
    if (blocked(x, z, 7)) continue;
    let ok = true;
    for (const c of clusters) if (Math.hypot(c.x - x, c.z - z) < 30) { ok = false; break; }
    if (!ok) continue;
    clusters.push({ x, z });
  }
  for (const c of clusters) {
    const n = 3 + rng.int(7);
    const R = 7 + rng.f() * 7;
    for (let i = 0; i < n; i++) {
      const a = rng.f() * Math.PI * 2;
      const rr = Math.sqrt(rng.f()) * R;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr * 0.85;
      if (blocked(x, z, 0)) continue;
      const crownR = 1.7 + rng.f() * 1.9;
      const trunkH = 1.4 + rng.f() * 1.7;
      push(x, z, crownR, trunkH, 0.95 + rng.f() * 0.25, 0.85 + rng.f() * 0.35);
    }
  }

  // —— 白杨行：沿田界站成一列。极细长（10-15 m），是画面里唯一的竖向节奏 ——
  const rows = [
    { axis: 'x', at: 150, from: -700, to: 700, step: 27 },
    { axis: 'x', at: 245, from: -520, to: 520, step: 33 },
    { axis: 'x', at: 360, from: -800, to: 800, step: 30 },
    { axis: 'z', at: -430, from: -120, to: 420, step: 29 },
    { axis: 'z', at: 430, from: -120, to: 420, step: 29 },
    // 外野再补几行：站在田中央往一个方向看，只有两三行白杨时整片空地仍然读成「湖面」
    { axis: 'z', at: -300, from: -50, to: 430, step: 31 },
    { axis: 'z', at: 300, from: -50, to: 430, step: 31 },
    { axis: 'z', at: 600, from: -50, to: 430, step: 34 },
    { axis: 'z', at: -600, from: -50, to: 430, step: 34 },
    { axis: 'x', at: 95, from: -740, to: 740, step: 36 },
    // z > 460 的南野：漫游能走到 690，再往南看过去原来只有一道平的地平线
    { axis: 'x', at: 505, from: -730, to: 730, step: 33 },
    { axis: 'x', at: 628, from: -730, to: 730, step: 35 },
    { axis: 'z', at: 640, from: -50, to: 640, step: 36 },
    { axis: 'z', at: -640, from: -50, to: 640, step: 36 },
  ];
  for (const row of rows) {
    const n = Math.max(1, Math.round((row.to - row.from) / row.step));
    for (let i = 0; i <= n; i++) {
      const along = lerp(row.from, row.to, i / n) + (rng.f() - 0.5) * row.step * 0.3;
      const off = (rng.f() - 0.5) * 2.2;
      const x = row.axis === 'x' ? along : row.at + off;
      const z = row.axis === 'x' ? row.at + off : along;
      if (blocked(x, z, 0)) continue;
      const H = 9 + rng.f() * 5.5;                 // 总高
      const crownR = H * (0.10 + rng.f() * 0.045); // 冠半径 ≈ 1.0-2.1 m
      const trunkH = H * 0.28;
      // 白杨靠实例矩阵拉长：同一个球体拉到竖长，加上卷起来的贴图就有树身的竖笔
      push(x, z, crownR, trunkH, 0.62, (H - trunkH) / (crownR * 1.56));
    }
  }

  // —— 默认机位两侧的近景橄榄林 ——
  // 相机在 (0,16,70) 俯看村庄，画面左右三分之一正好是村庄两侧的空坡：
  // 「场景还是空」最刺眼的就是这两块。追加在末尾（单条 RNG 流，往前插会重掷白杨行）
  const nearClusters = [];
  for (let i = 0; i < 1200 && nearClusters.length < 44; i++) {
    const side = rng.f() < 0.5 ? -1 : 1;
    const x = side * lerp(68, 340, rng.f());
    const z = lerp(-58, 30, rng.f());
    if (blocked(x, z, 5)) continue;
    let ok = true;
    for (const c of nearClusters) if (Math.hypot(c.x - x, c.z - z) < 20) { ok = false; break; }
    if (!ok) continue;
    nearClusters.push({ x, z });
  }
  for (const c of nearClusters) {
    const n = 3 + rng.int(6);
    const R = 6 + rng.f() * 6;
    for (let i = 0; i < n; i++) {
      const a = rng.f() * Math.PI * 2;
      const rr = Math.sqrt(rng.f()) * R;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr * 0.85;
      if (blocked(x, z, 0)) continue;
      const crownR = 1.9 + rng.f() * 2.0;
      const trunkH = 1.5 + rng.f() * 1.8;
      push(x, z, crownR, trunkH, 0.95 + rng.f() * 0.25, 0.85 + rng.f() * 0.35);
    }
  }

  // —— 外野加密：站在村外往任何方向看，原来 30 m 一个簇的密度铺在 1.5×0.5 km 上
  // 就是「一大片蓝板 + 零散几棵树」。参考画的村外是连成片的橄榄林，
  // 地平线前几乎没有裸露的空地。这里按参考再铺一层中距离林带——
  // 追加在末尾（单条 RNG 流，插在前面会重掷上面所有布点）
  const midClusters = [];
  for (let i = 0; i < 5200 && midClusters.length < 520; i++) {
    const x = lerp(-760, 760, rng.f());
    const z = lerp(-92, 436, rng.f());
    if (blocked(x, z, 4)) continue;
    let ok = true;
    for (const c of clusters) if (Math.hypot(c.x - x, c.z - z) < 17) { ok = false; break; }
    if (ok) for (const c of midClusters) if (Math.hypot(c.x - x, c.z - z) < 26) { ok = false; break; }
    if (!ok) continue;
    midClusters.push({ x, z });
  }
  for (const c of midClusters) {
    const n = 3 + rng.int(6);
    const R = 6 + rng.f() * 8;
    for (let i = 0; i < n; i++) {
      const a = rng.f() * Math.PI * 2;
      const rr = Math.sqrt(rng.f()) * R;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr * 0.85;
      if (blocked(x, z, 0)) continue;
      const crownR = 1.8 + rng.f() * 2.1;
      const trunkH = 1.4 + rng.f() * 1.8;
      push(x, z, crownR, trunkH, 0.95 + rng.f() * 0.25, 0.85 + rng.f() * 0.35);
    }
  }

  // —— 村后密林：村庄与第一道山幕之间（z -92..-44）是默认机位正对的那条窄带，
  // 参考画里这一段全是密密压在一起的橄榄冠，几乎没有露出地面 ——
  const backClusters = [];
  for (let i = 0; i < 3000 && backClusters.length < 210; i++) {
    const x = lerp(-330, 330, rng.f());
    const z = lerp(-92, -44, rng.f());
    if (blocked(x, z, 2)) continue;
    let ok = true;
    for (const c of backClusters) if (Math.hypot(c.x - x, c.z - z) < 13) { ok = false; break; }
    if (!ok) continue;
    backClusters.push({ x, z });
  }
  for (const c of backClusters) {
    const n = 4 + rng.int(5);
    const R = 5 + rng.f() * 5;
    for (let i = 0; i < n; i++) {
      const a = rng.f() * Math.PI * 2;
      const rr = Math.sqrt(rng.f()) * R;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr * 0.7;
      if (blocked(x, z, 0)) continue;
      const crownR = 2.2 + rng.f() * 2.0;
      const trunkH = 1.8 + rng.f() * 1.6;
      push(x, z, crownR, trunkH, 1.0 + rng.f() * 0.3, 0.9 + rng.f() * 0.3);
    }
  }

  // —— 实例化 ——
  const canopyMeshes = canopyGeos.map((g, gi) => {
    const list = canopies.filter((it) => it.gi === gi);
    const mesh = new THREE.InstancedMesh(g, canopyMat, Math.max(1, list.length));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const v = new THREE.Vector3(), sc = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    list.forEach((it, i) => {
      v.set(it.x, it.y, it.z);
      q.setFromAxisAngle(up, it.rot);
      sc.set(it.sx, it.sy, it.sz);
      m.compose(v, q, sc);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tints[it.ci]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    return mesh;
  });
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trunks.length));
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const v = new THREE.Vector3(), sc = new THREE.Vector3();
    trunks.forEach((it, i) => {
      v.set(it.x, it.y, it.z);
      q.identity();
      sc.set(it.sx, it.sy, it.sz);
      m.compose(v, q, sc);
      trunkMesh.setMatrixAt(i, m);
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
  }

  const group = new THREE.Group();
  group.add(...canopyMeshes, trunkMesh);

  // —— 风车：远处唯一会动的地标。四片叶轮慢慢转，给空旷的外野一个「那边」——
  {
    const wx = MILL.x, wz = MILL.z;
    const y0 = heightAt(wx, wz);
    const stone = new THREE.CanvasTexture(paintTexture({
      w: 256, h: 256, seed: 0x2F1,
      colorAt: (u, v, r) => {
        const n = fbm(u * 7, v * 7, 3, 0x2F1);
        const base = [lerp(46, 82, n), lerp(56, 96, n), lerp(74, 118, n)];
        const k = 0.94 + r.f() * 0.12;
        return base.map((c) => clamp(c * k, 0, 255));
      },
      dirAt: (u, v, r) => [0, 1 + (r.f() - 0.5) * 0.5],
      count: 420, lenRange: [26, 70], widthRange: [5, 12], alpha: 0.6,
      fill: 'rgb(30,40,58)',
    }).canvas);
    stone.colorSpace = THREE.SRGBColorSpace;
    stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stone, roughness: 0.95, metalness: 0,
      emissiveMap: stone, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.18,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x1a2230), roughness: 0.95, metalness: 0,
    });

    const mill = new THREE.Group();
    mill.position.set(wx, y0, wz);

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3.6, 12, 9), stoneMat);
    tower.position.y = 6;
    mill.add(tower);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.2, 3.4, 9), darkMat);
    cap.position.y = 13.4;
    mill.add(cap);

    // 叶轮：四片细长方叶，挂在塔顶正面（朝 +z，从默认机位能看见）
    const sails = new THREE.Group();
    sails.position.set(0, 13.0, 2.6);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Group();
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 9.4, 0.22), darkMat);
      spar.position.y = 4.7;
      blade.add(spar);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 7.4, 0.12), darkMat);
      panel.position.set(0.85, 5.2, 0);
      blade.add(panel);
      blade.rotation.z = (i / 4) * Math.PI * 2;
      sails.add(blade);
    }
    mill.add(sails);

    group.add(mill);
    group.userData.update = (t) => { sails.rotation.z = t * 0.22; };
  }

  scene.add(group);
  return group;
}
