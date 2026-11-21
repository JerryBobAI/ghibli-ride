// 植被：意大利柏（草坪边一排）、伞松、锈红阔叶、坡地灌丛、东侧密林
// 全部实例化 + 单条种子流。
// 树冠两套工艺（threejs-photoreal/trees-foliage.md）：
//   针叶（柏/林杉）= 轮生解析：小锥簇按轮廓半径逐层错位排布 → 轮廓有碎边
//   阔叶（秋树/伞松/林中阔叶）= 叶卡片 + alphaTest + dome normal 烘顶点
//   （卡片自身朝向对光照零贡献，法线一律取「冠心向外 + 上偏置」，
//    否则交叉卡片一张亮一张暗——crosshatch bug）
import * as THREE from 'three';
import { mulberry32, vnoise, fbm } from './rng.js';
import { heightAt, terrainNormal } from './terrain.js';
import { GARDEN, LEVEL, POOL } from './layout.js';

const SEED = 880417;
const UP = new THREE.Vector3(0, 1, 0);

// ---------- 小工具 ----------
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// 手拼合并（无 BufferGeometryUtils）：全部转非索引再拼 position/normal/color/uv
function mergeParts(parts) {
  let total = 0;
  for (const g of parts) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let off3 = 0, off2 = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off3);
    nor.set(g.attributes.normal.array, off3);
    col.set(g.attributes.color.array, off3);
    uv.set(g.attributes.uv.array, off2);
    off3 += n * 3; off2 += n * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// 给整块几何烘恒定灰（实例色乘上去才显色；灰 1.0 = 不改变实例色）
function bakeGray(g, v) {
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------- 针叶：轮生解析（pine-forest 配方）----------
// profileR：纺锤/圆锥轮廓半径（单位树高 t∈[0,1]），1/3 处最粗、两端收
function profileRadius(t) {
  return 0.30 * Math.pow(Math.sin(clamp01(t * 0.92 + 0.08) * Math.PI), 0.62) + 0.02;
}

// 逐层布 4-6 个小锥簇，层与层旋转错位、簇尖微垂 → 远看轮廓是碎的，不是光滑车削面
// tint='own'：顶点色直接烘柏树暗绿调（instanceColor 只做微调）
// tint='instance'：顶点色只烘灰度 AO，色相全交给 instanceColor（林坡树）
function coniferWhorlGeometry(seed, { levels, tufts, droop, dark, tint }) {
  const rng = mulberry32(seed);
  const parts = [];
  const c = new THREE.Color();
  const q = new THREE.Quaternion();
  const dir = new THREE.Vector3();
  for (let i = 0; i < levels; i++) {
    const t = (i + 0.5) / levels;                    // 层高（单位）
    const r = profileRadius(t);
    const k = tufts + (rng() < 0.4 ? 1 : 0);
    for (let j = 0; j < k; j++) {
      const a = (j / k) * Math.PI * 2 + i * 2.4 + rng() * 0.5;
      // 簇基在轮廓内侧 55%，锥轴向外 + 微垂
      const base = new THREE.Vector3(Math.cos(a) * r * 0.55, t, Math.sin(a) * r * 0.55);
      dir.set(Math.cos(a), -droop * (0.6 + rng() * 0.6), Math.sin(a)).normalize();
      q.setFromUnitVectors(UP, dir);
      const cone = new THREE.ConeGeometry(1, 1, 5, 1, true).toNonIndexed();
      const sc = r * (0.55 + rng() * 0.30);          // 簇宽≈层半径六成：外翻过宽会读成荆棘
      const len = 0.09 + rng() * 0.05;
      cone.applyMatrix4(new THREE.Matrix4().compose(base, q, new THREE.Vector3(sc, len, sc)));
      // 顶点色：簇基暗、簇尖亮 + 每簇明度抖动（远看是鳞状纹理）
      const p = cone.attributes.position;
      const cols = new Float32Array(p.count * 3);
      const h0 = dark * (0.86 + rng() * 0.28);       // 簇整体明度
      for (let v = 0; v < p.count; v++) {
        const t01 = clamp01(p.getY(v) / len + 0.5);  // 锥轴参数：0 基 1 尖
        if (tint === 'own') {
          const vv = h0 * (0.82 + t01 * 0.42) + (1 - t) * 0.015;
          c.setRGB(vv * 0.66, vv * 0.92, vv * 0.56, THREE.SRGBColorSpace);
        } else {
          const ao = 0.82 + t01 * 0.30 + (rng() - 0.5) * 0.10;
          c.setRGB(ao, ao, ao, THREE.SRGBColorSpace);
        }
        cols[v * 3] = c.r; cols[v * 3 + 1] = c.g; cols[v * 3 + 2] = c.b;
      }
      cone.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      cone.computeVertexNormals();
      parts.push(cone);
    }
  }
  // 内芯：窄纺锤，保证任何角度树都读成实体
  parts.push(coreSpindle(tint === 'own' ? dark * 0.72 : 0.24, tint));
  return mergeParts(parts);
}

// 窄纺锤内芯（暗色顶点色，保证任何角度都读成实体不透天）
function coreSpindle(v0, tint) {
  const profile = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    profile.push(new THREE.Vector2(profileRadius(t) * 0.42, t));
  }
  const g = new THREE.LatheGeometry(profile, 10).toNonIndexed();
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  const c = new THREE.Color();
  const p = g.attributes.position;
  for (let i = 0; i < n; i++) {
    const y = p.getY(i);
    if (tint === 'own') {
      c.setRGB(v0 * 0.66, v0 * 0.92, v0 * 0.56, THREE.SRGBColorSpace);
      const k = 0.85 + y * 0.3;
      cols[i * 3] = c.r * k; cols[i * 3 + 1] = c.g * k; cols[i * 3 + 2] = c.b * k;
    } else {
      const k = (0.85 + y * 0.3) * 0.24;
      cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = k;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

// 意大利柏：轮生簇 + 竖条纹理参数。这是画面里最暗的东西，明度锚定参考图 0.115–0.26
function cypressGeometry() {
  return coniferWhorlGeometry(SEED + 1, {
    levels: 16, tufts: 5, droop: 0.16, dark: 0.155, tint: 'own',
  });
}

// 针叶远景树（林坡/北岸）：圆锥轮廓，簇更大更少（几百米外只要碎轮廓）
function coniferGeometry() {
  return coniferWhorlGeometry(SEED + 55, {
    levels: 9, tufts: 4, droop: 0.30, dark: 0.30, tint: 'instance',
  });
}

// ---------- 阔叶：叶卡片 + dome normal ----------
// 叶簇贴图：中性灰绿的碎叶团（明度差当纹理，色相全部交给 instanceColor）
// 每团用径向渐变画软边：硬边椭圆被 alphaTest 剪出星形尖角，是「折纸鹤」的根源
function leafClusterTex() {
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const rng = mulberry32(SEED + 301);
  g.clearRect(0, 0, size, size);
  const dab = (x, y, rad, lum, soft) => {
    const gr = g.createRadialGradient(x, y, rad * 0.2, x, y, rad);
    gr.addColorStop(0, `rgba(${lum | 0},${(lum * 1.04) | 0},${(lum * 0.86) | 0},1)`);
    gr.addColorStop(soft ? 1 : 0.75, `rgba(${lum | 0},${(lum * 1.04) | 0},${(lum * 0.86) | 0},${soft ? 0 : 1})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, 6.3);
    g.fill();
  };
  // 底盘：保证卡心不透
  dab(size / 2, size / 2, size * 0.34, 168, false);
  // 110 个小团：中心密、边缘碎
  for (let i = 0; i < 110; i++) {
    const a = rng() * Math.PI * 2;
    const rr = Math.pow(rng(), 0.55) * 0.50;
    const x = size / 2 + Math.cos(a) * rr * size;
    const y = size / 2 + Math.sin(a) * rr * size;
    const rad = size * (0.045 + rng() * 0.075) * (1 - rr * 0.7);
    dab(x, y, rad, 140 + rng() * 85, rr > 0.34);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 球壳叶簇：cards 张卡片随机贴在单位球壳上
// dome normal 烘进顶点：法线 = 壳心向外 + (0,0.45,0)，卡片朝向零贡献
// 顶点色 = 明度 AO（壳顶亮、壳底暗）× 每卡抖动 —— instanceColor 相乘后显色
// opts.flat：卡片贴合壳面（法线=径向 + 随机滚转）而不是全随机欧拉——
// 随机朝向一半卡片侧对视线，投影面积减半，大冠单层壳会露大面积空隙
function canopyShellGeometry(seed, cards, scMin = 0.34, scMax = 0.64, opts = {}) {
  const { upBias = 0.15, aoFloor = 0.62, aoRange = 0.40, flat = false } = opts;
  const rng = mulberry32(seed);
  const base = new THREE.PlaneGeometry(1, 1).toNonIndexed();
  const bp = base.attributes.position;
  const buv = base.attributes.uv;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const _tmpT = new THREE.Vector3();
  const _tx = new THREE.Vector3();
  const _ty = new THREE.Vector3();
  const _m = new THREE.Matrix4();
  const _qs = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  const pos = new Float32Array(cards * 18);
  const nor = new Float32Array(cards * 18);
  const col = new Float32Array(cards * 18);
  const uv = new Float32Array(cards * 12);
  for (let i = 0; i < cards; i++) {
    const a = rng() * Math.PI * 2;
    const up = upBias + rng() * (1 - upBias);        // 上半球偏置：叶卡不朝下
    const rr = 0.55 + rng() * 0.45;
    const s = Math.sqrt(Math.max(0, 1 - up * up));
    v.set(Math.cos(a) * s, up, Math.sin(a) * s).multiplyScalar(rr);
    const sc = scMin + rng() * (scMax - scMin);      // 卡片小而密：大卡片恒定明度会读成平板剪纸
    // dome normal：冠心向外 + 上偏置；卡片朝向零贡献
    n.copy(v).normalize().add(new THREE.Vector3(0, 0.45, 0)).normalize();
    const ao = aoFloor + aoRange * up + (rng() - 0.5) * 0.12;
    if (flat) {
      // 贴壳：卡片平面垂直于径向法线，绕法线随机滚转（叶面平铺在冠面上）
      const t1 = Math.abs(n.y) > 0.95 ? _tmpT.set(1, 0, 0) : _tmpT.set(0, 1, 0);
      _tx.crossVectors(t1, n).normalize();
      _ty.crossVectors(n, _tx);
      _m.makeBasis(_tx, _ty, n);
      q.setFromRotationMatrix(_m);
      _qs.setFromAxisAngle(n, rng() * 6.28);
      q.premultiply(_qs);
    } else {
      e.set(rng() * 6.28, rng() * 6.28, rng() * 6.28);
      q.setFromEuler(e);
    }
    // 每卡色相微抖（rgb 非均匀缩放）：整树一色 + 每卡同值 = 折纸平板感的另一半根源
    const tr = 0.92 + (rng() - 0.5) * 0.30;
    const tg = 0.96 + (rng() - 0.5) * 0.16;
    const tb = 0.92 + (rng() - 0.5) * 0.30;
    for (let k = 0; k < 6; k++) {
      const o = i * 18 + k * 3;
      const u = i * 12 + k * 2;
      p.set(bp.getX(k), bp.getY(k), bp.getZ(k)).multiplyScalar(sc).applyQuaternion(q).add(v);
      // 每顶点 AO 渐变（卡内上亮下暗）+ 法线微抖动：消掉「一卡一色」的平板感
      const g0 = ao * (0.86 + bp.getY(k) * 0.5);
      const jx = (rng() - 0.5) * 0.22, jy = (rng() - 0.5) * 0.22, jz = (rng() - 0.5) * 0.22;
      const il = 1 / Math.hypot(n.x + jx, n.y + jy, n.z + jz);
      pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
      nor[o] = (n.x + jx) * il; nor[o + 1] = (n.y + jy) * il; nor[o + 2] = (n.z + jz) * il;
      col[o] = g0 * tr; col[o + 1] = g0 * tg; col[o + 2] = g0 * tb;
      uv[u] = buv.getX(k); uv[u + 1] = buv.getY(k);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// 阔叶树（单位树）：干 + 两团叶簇壳。总高 ~1.0、冠半径 ~0.6
function broadleafGeometry(seed) {
  const trunk = new THREE.CylinderGeometry(0.020, 0.036, 0.62, 6, 1, true).toNonIndexed();
  trunk.translate(0, 0.31, 0);
  bakeGray(trunk, 0.42);                             // 实例色乘上去 ≈ 暗树干
  // 卡片 ≤ 冠半径 1/5：0.30-0.52 相对冠 0.6 是 50-87%，近景秋树一张卡
  // 就是一块橙色方纸片（伞松修好后的头号破功点）。缩小 40%、数量翻倍，
  // 覆盖等效、单卡投影变小，纸片感才消
  const c1 = canopyShellGeometry(seed + 1, 90, 0.18, 0.30);
  c1.applyMatrix4(new THREE.Matrix4().makeScale(0.66, 0.54, 0.66).setPosition(0, 0.70, 0));
  const c2 = canopyShellGeometry(seed + 2, 50, 0.15, 0.26);
  c2.applyMatrix4(new THREE.Matrix4().makeScale(0.46, 0.40, 0.46).setPosition(0.16, 0.50, 0.10));
  // 第三层内壳：填外层卡片之间的空隙，任何视线都至少穿过两层叶（单层卡=纸片）
  const c3 = canopyShellGeometry(seed + 3, 36, 0.13, 0.22);
  c3.applyMatrix4(new THREE.Matrix4().makeScale(0.40, 0.34, 0.40).setPosition(-0.10, 0.58, -0.08));
  return mergeParts([trunk, c1, c2, c3]);
}

// ---------- 阔叶 / 灌丛团：一个抖动球（只留给近地小灌丛）----------
function blobGeometry(seed, wobble = 0.16) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const rng = mulberry32(seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + (vnoise(x * 2.2 + 5, z * 2.2 + y, seed) * 0.5 + rng() * 0.5 - 0.5) * wobble * 2;
    p.setXYZ(i, x * n, y * n, z * n);
  }
  g.computeVertexNormals();
  bakeGray(g, 1.0);                                  // matInst 开了 vertexColors，缺属性会读成黑
  return g;
}

// ---------- 布点工具 ----------
function slopeAt(x, z) {
  const n = terrainNormal(x, z);
  return 1 - n.y;
}

export function buildVegetation(scene) {
  const rng = mulberry32(SEED);
  const c = new THREE.Color();
  const out = { group: new THREE.Group(), update() {} };
  scene.add(out.group);

  // 叶卡片材质 + 卡片专用 depth 材质（阴影里也走 alphaTest，否则影子是整块方片）
  const leafTex = leafClusterTex();
  const cardMat = new THREE.MeshStandardMaterial({
    map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide,
    vertexColors: true, roughness: 0.92, metalness: 0.0,
  });
  const cardDepth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.45,
  });

  // 柏树几何自带顶点色；其余实例靠 instanceColor 上色，两者不能共用材质
  const matFoliage = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0.0,
  });
  const matInst = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0.0,
  });

  // ---------- 柏树（草坪西南一排 + 主屋前两株）----------
  const cypGeo = cypressGeometry();
  const cypPositions = [
    // 参考图：草坪左侧/后方一排，从前到后
    [-17.6, 1.2], [-16.0, -2.6], [-14.4, -6.4], [-12.6, -10.2],
    [-6.2, 1.0], [-4.4, -3.2], [-2.6, -7.4],
    [8.8, -0.6], [10.4, -4.8],
  ];
  const cyp = new THREE.InstancedMesh(cypGeo, matFoliage, cypPositions.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v3 = new THREE.Vector3();
  const s3 = new THREE.Vector3();
  const tint = new THREE.Color();
  cypPositions.forEach(([x, z], i) => {
    const h = 12.5 + rng() * 5.5;
    // 参考图的柏树是细长纺锤（高宽比 ~8:1），0.26 给出来的是胖圆锥
    const w = h * (0.185 + rng() * 0.045);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2);
    m4.compose(
      v3.set(x, LEVEL.garden - 0.15, z),
      q,
      s3.set(w, h, w),
    );
    cyp.setMatrixAt(i, m4);
    const g = 0.86 + rng() * 0.28;
    cyp.setColorAt(i, tint.setRGB(1, g, 0.92, THREE.SRGBColorSpace));
  });
  cyp.castShadow = true; cyp.receiveShadow = true;
  cyp.instanceMatrix.needsUpdate = true;
  out.group.add(cyp);

  // ---------- 伞松（草坪北端，参考图中上部那棵大冠松）----------
  {
    const stone = new THREE.MeshStandardMaterial({ color: 0x4a413a, roughness: 0.95 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.62, 11.5, 8), stone);
    trunk.position.set(-3.0, LEVEL.garden + 5.5, -11.6);
    trunk.rotation.z = 0.06;
    trunk.castShadow = true;
    out.group.add(trunk);
    // 分枝
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.20, 4.2, 6), stone);
      br.position.set(-3.0 + Math.cos(a) * 1.4, LEVEL.garden + 9.6 + i * 0.25, -11.6 + Math.sin(a) * 1.4);
      br.rotation.set(Math.sin(a) * 0.75, 0, -Math.cos(a) * 0.75);
      out.group.add(br);
    }
    // 伞冠：两层叶卡片壳（主壳平展 + 芯部一团圆）。黑伞架的根源是
    // 「随机朝向卡片铺不满大冠」：一半卡片侧对视线 + alphaTest 空隙，
    // 从南面看穿到壳内的黑枝干。治法 = 贴壳朝向 + 密度翻倍 + 底叶填充
    const pineCardMat = cardMat.clone();
    pineCardMat.color.set('#5f7a4e');                // 贴图亮灰绿×松绿≈中调松绿，压太深会黑板
    const shell = new THREE.Mesh(
      canopyShellGeometry(SEED + 21, 300, 0.24, 0.42,
        { upBias: 0.02, aoFloor: 0.78, aoRange: 0.30, flat: true }),
      pineCardMat,
    );
    shell.scale.set(7.8, 2.8, 7.8);
    shell.position.set(-3.0, LEVEL.garden + 11.0, -11.6);
    shell.castShadow = true;
    shell.customDepthMaterial = cardDepth;
    out.group.add(shell);
    const core = new THREE.Mesh(
      canopyShellGeometry(SEED + 22, 140, 0.22, 0.38,
        { upBias: 0.05, aoFloor: 0.74, aoRange: 0.32, flat: true }),
      pineCardMat,
    );
    core.scale.set(4.4, 2.3, 4.4);
    core.position.set(-3.0, LEVEL.garden + 10.2, -11.6);
    core.castShadow = true;
    core.customDepthMaterial = cardDepth;
    out.group.add(core);
  }

  // ---------- 锈红阔叶（草坪南缘 + 坡下，参考图那几丛秋色）----------
  {
    const autumnSpots = [
      [-19.0, -8.0, 5.2], [-21.4, -13.0, 4.4], [5.4, -4.0, 4.6],
      [-24.0, 2.0, 3.8], [-27.0, 26.0, 4.2], [-22.0, 34.0, 3.6],
      [13.4, -16.0, 4.0], [-30.0, 12.0, 3.4],
      // 草坪与池台之间那段台地原本是整片空草皮（画面中段最假的一块），
      // 参考图这里挤着水墙边那棵大红树和几丛秋色。
      // 池北只留两丛：参考图红叶是点缀（一丛在水墙边），四丛挤一起成红墙
      [8.2, 15.0, 4.8], [17.5, 9.0, 3.6],
    ];
    const treeGeo = broadleafGeometry(SEED + 311);
    const trees = [];
    for (let i = 0; i < autumnSpots.length; i++) {
      const [x, z, r] = autumnSpots[i];
      const base = heightAt(x, z);
      if (base < 7.0) continue; // 岸坡外没有地，别让树飘在水面上
      // 草坪是抬到 17.05 的人工台地，台地外的树必须落在 11 m 的岩面上；
      // 一律 max(GARDEN.y) 会让台地上的树悬空 6 m（实锤）
      const inGarden = x > GARDEN.x0 - 0.5 && x < GARDEN.x1 + 0.5
                    && z > GARDEN.z0 - 0.5 && z < GARDEN.z1 + 0.5;
      const yBase = inGarden ? GARDEN.y : base;
      // 每点两株（错位双棵比单棵满）：总高 ≈ r×1.4，冠半径 ≈ 0.6×总高 ≈ r×0.85
      const H1 = r * (1.3 + rng() * 0.3);
      const H2 = r * (1.0 + rng() * 0.25);
      trees.push({ x: x - r * 0.22, z: z + r * 0.18, y: yBase, h: H1, hue: rng() });
      trees.push({ x: x + r * 0.24, z: z - r * 0.15, y: yBase, h: H2, hue: rng() });
    }
    const inst = new THREE.InstancedMesh(treeGeo, matInst, trees.length);
    trees.forEach((t, i) => {
      q.setFromAxisAngle(UP, rng() * 6.28);
      m4.compose(v3.set(t.x, t.y - 0.1, t.z), q, s3.set(t.h * 1.05, t.h, t.h * 1.05));
      inst.setMatrixAt(i, m4);
      // 铜红 / 锈橙 / 暗黄三色带（贴图亮度 ~0.7 会乘进来；参考暖秋中位 169,117,85，
      // 首版渲出 149,118,79——红通道整体再抬一档）
      const u = t.hue;
      if (u < 0.55) c.setRGB(0.39 + u * 0.19, 0.15 + u * 0.11, 0.09, THREE.SRGBColorSpace);
      else if (u < 0.85) c.setRGB(0.47, 0.26 + (u - 0.55) * 0.30, 0.09, THREE.SRGBColorSpace);
      else c.setRGB(0.30, 0.27, 0.10, THREE.SRGBColorSpace);
      inst.setColorAt(i, c);
    });
    inst.castShadow = true; inst.receiveShadow = true;
    inst.customDepthMaterial = cardDepth;
    inst.instanceMatrix.needsUpdate = true;
    out.group.add(inst);
  }

  // ---------- 岩坡灌丛（前景礁石间的低矮植被）----------
  {
    const spots = [];
    // 参考图半岛上几乎没有裸露的草皮，每个坡脚/岩缝都长着灌丛——密度是
    // 「照片」和「沙盘」最直接的分界
    for (let i = 0; i < 20000 && spots.length < 620; i++) {
      const x = -70 + rng() * 130;
      const z = 20 + rng() * 110;
      const h = heightAt(x, z);
      if (h < 2.0 || h > 26) continue;
      const sl = slopeAt(x, z);
      if (sl > 0.62) continue;              // 太陡立不住
      if (Math.abs(h - LEVEL.plateau) < 0.6 && x > -22 && x < 14 && z < 4) continue; // 不侵占草坪
      // 不侵占泳池平台（池台是人工铺面，长出灌木就是穿模）
      if (x > POOL.deck.x0 - 1.5 && x < POOL.deck.x1 + 1.5
          && z > POOL.deck.z0 - 1.5 && z < POOL.deck.z1 + 1.5) continue;
      spots.push([x, h, z, 0.26 + rng() * 0.58]);
    }
    const inst = new THREE.InstancedMesh(blobGeometry(SEED + 77, 0.30), matInst, spots.length);
    spots.forEach(([x, y, z, s], i) => {
      q.setFromEuler(new THREE.Euler(0, rng() * 6.28, 0));
      m4.compose(v3.set(x, y + s * 0.38, z), q, s3.set(s, s * 0.62, s));
      inst.setMatrixAt(i, m4);
      const t = rng();
      // 干黄绿 / 橄榄 / 深绿
      c.setRGB(0.16 + t * 0.22, 0.22 + t * 0.20, 0.10 + t * 0.06, THREE.SRGBColorSpace);
      inst.setColorAt(i, c);
    });
    inst.castShadow = true; inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    out.group.add(inst);
  }

  // ---------- 东侧密林（画面右三分之一的林坡）----------
  {
    const conGeo = coniferGeometry();
    const spots = [];
    // 先专供「画面里真的看得见的那条带」：x 36–130、z −140–140，
    // 否则 2600 棵撒在 300×400 m 上，可见段只有零星几棵
    for (let i = 0; i < 18000 && spots.length < 2400; i++) {
      const x = 30 + rng() * 100;
      const z = -140 + rng() * 280;
      const h = heightAt(x, z);
      if (h < 8) continue;
      if (slopeAt(x, z) > 0.90) continue;
      spots.push([x, h, z]);
    }
    for (let i = 0; i < 40000 && spots.length < 3600; i++) {
      const x = 24 + rng() * 300;
      const z = -180 + rng() * 400;
      const h = heightAt(x, z);
      if (h < 9) continue;
      if (slopeAt(x, z) > 0.88) continue;   // 陡坡也得长树，否则山坡是一条光脊
      // 越往东越密
      const p = 0.42 + 0.58 * Math.min(1, (x - 24) / 120);
      if (rng() > p) continue;
      spots.push([x, h, z]);
    }
    const inst = new THREE.InstancedMesh(conGeo, matInst, spots.length);
    const broad = [];   // 混进去的秋色阔叶
    spots.forEach(([x, y, z], i) => {
      const t = rng();
      const isBroad = rng() < 0.38 && x > 40;
      if (isBroad) {
        broad.push([x, y, z, 2.4 + rng() * 3.0, t]);
        // 占位：缩到极小，避免针叶桶里出现空洞
      }
      const hh = isBroad ? 0.01 : 4 + rng() * 8;
      const w = hh * (0.28 + rng() * 0.16);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
      m4.compose(v3.set(x, y - 0.6, z), q, s3.set(w, hh, w));
      inst.setMatrixAt(i, m4);
      // 冷绿→深墨绿，高处偏灰（承接大气）
      c.setRGB(0.16 + t * 0.14, 0.22 + t * 0.14, 0.12 + t * 0.07, THREE.SRGBColorSpace);
      inst.setColorAt(i, c);
    });
    inst.castShadow = false; inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    out.group.add(inst);

    // 秋色阔叶卡片树：填进针叶林，画面右坡才有参考图那种锈红/铜黄斑块
    const broadTree = broadleafGeometry(SEED + 321);
    const bi = new THREE.InstancedMesh(broadTree, matInst, broad.length);
    broad.forEach(([x, y, z, r, t], i) => {
      const H = r * 0.95;
      q.setFromAxisAngle(UP, rng() * 6.28);
      m4.compose(v3.set(x, y - 0.4, z), q, s3.set(H * 1.05, H, H * 1.05));
      bi.setMatrixAt(i, m4);
      // 锈红压暗压灰：参考图山坡的秋色是「混在林里」的暗铜红，不是鲜红球
      if (t < 0.45) c.setRGB(0.27 + t * 0.15, 0.16 + t * 0.08, 0.085, THREE.SRGBColorSpace);
      else c.setRGB(0.25, 0.20 + (t - 0.45) * 0.20, 0.09, THREE.SRGBColorSpace);
      bi.setColorAt(i, c);
    });
    bi.castShadow = false; bi.receiveShadow = true;
    bi.instanceMatrix.needsUpdate = true;
    out.group.add(bi);

    // 崖脚林带（独立 seed 流，不动上面的布点）：第一带的 h≥8 门把 x 30-40
    // 崖脚全丢了（那里地形只有 2-9 m），参考图崖脚是浓林一直爬到水边
    const footRng = mulberry32(SEED + 505);
    const foot = [];
    for (let i = 0; i < 9000 && foot.length < 520; i++) {
      const x = 28 + footRng() * 22;
      const z = -30 + footRng() * 92;
      const h = heightAt(x, z);
      if (h < 3) continue;
      if (slopeAt(x, z) > 0.85) continue;
      foot.push([x, h, z]);
    }
    const footInst = new THREE.InstancedMesh(conGeo, matInst, foot.length);
    foot.forEach(([x, y, z], i) => {
      const t = footRng();
      const hh = 3 + footRng() * 4.5;                 // 崖脚树比主林矮
      const w = hh * (0.30 + footRng() * 0.16);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), footRng() * 6.28);
      m4.compose(v3.set(x, y - 0.5, z), q, s3.set(w, hh, w));
      footInst.setMatrixAt(i, m4);
      c.setRGB(0.15 + t * 0.14, 0.21 + t * 0.14, 0.11 + t * 0.07, THREE.SRGBColorSpace);
      footInst.setColorAt(i, c);
    });
    footInst.castShadow = false; footInst.receiveShadow = true;
    footInst.instanceMatrix.needsUpdate = true;
    out.group.add(footInst);
  }

  // ---------- 北侧与西岸的零星树（填背景空洞）----------
  {
    const inst = new THREE.InstancedMesh(coniferGeometry(), matInst, 700);
    let n = 0;
    for (let i = 0; i < 12000 && n < 700; i++) {
      const x = -320 + rng() * 320;
      const z = -260 + rng() * 300;
      const h = heightAt(x, z);
      if (h < 14) continue;
      if (slopeAt(x, z) > 0.8) continue;
      const hh = 5 + rng() * 9;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
      m4.compose(v3.set(x, h - 0.5, z), q, s3.set(hh * 0.34, hh, hh * 0.34));
      inst.setMatrixAt(n, m4);
      const t = rng();
      c.setRGB(0.09 + t * 0.09, 0.15 + t * 0.10, 0.09 + t * 0.05, THREE.SRGBColorSpace);
      inst.setColorAt(n, c);
      n++;
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    out.group.add(inst);
  }

  return out;
}
