// 海床：沙地高度场 + 焦散网 + 中景礁岩。
// heightAt(x,z) 是贴地物体的唯一接口（珊瑚/礁岩/鱼群深度都用它）。
import * as THREE from 'three';
import { mulberry32, fbm, smoothstep } from './rng.js?v=20261118f';
import { makeMaterial } from './water.js?v=20261118e';

const SEED = 31811;

// 礁坪：平缓起伏 + 沙丘细纹 + 右下沙道略平。远处（z<-13）缓缓抬升成礁坡轮廓。
export function heightAt(x, z) {
  let h = 0;
  h += (fbm(x * 0.045, z * 0.045, SEED, 3) - 0.5) * 0.55;
  // 第二档压到 0.36（首波 2.8m，最细 ~0.7m）：更密的纹路在 0.4m 网格上会走样成
  // 斜向灯芯绒条纹，从高处看是一整片「瓦楞沙」
  h += (fbm(x * 0.36, z * 0.36, SEED + 7, 3) - 0.5) * 0.10;
  // 第三档只有 0.5m 波长，网格采样（格距 0.6m）根本表达不了，留着只会让
  // heightAt 与三角面插值差出 4cm——细碎杂物要么埋死要么悬空。振幅压到 6mm。
  h += (fbm(x * 1.9, z * 1.9, SEED + 13, 2) - 0.5) * 0.006;
  // 右下沙道（x 1.6..4.6, z -0.5..-6.5）：压平 + 略下凹，让焦散网清晰可见
  const lane = smoothstep(4.9, 3.9, Math.abs(x - 3.1)) * smoothstep(-0.2, -1.4, z) * smoothstep(-7.4, -6.0, z);
  h *= 1.0 - 0.62 * lane;
  h -= 0.10 * lane;
  // 远景礁坡：必须带 x 方向起伏，否则坡顶是一条完美水平线（照片里是锯齿状礁脊）
  const ridge = 0.55 + 0.9 * fbm(x * 0.075, z * 0.075, SEED + 31, 3);
  h += smoothstep(-13, -24, z) * 1.6 * ridge;
  h += smoothstep(-24, -34, z) * 1.2 * (0.5 + ridge);
  // 四周礁脊：浅海潟湖外围是抬起的礁坪外脊，没有这圈，走动到海床边界会看见世界尽头
  const rad = Math.hypot(x, z);
  h += smoothstep(52, 78, rad) * 5.5 * (0.55 + 0.9 * fbm(x * 0.05, z * 0.05, SEED + 41, 3));
  return h;
}

export function buildSeabed(scene, layout = [], bommies = []) {
  const group = new THREE.Group();

  // 珊瑚丛的地面接触阴影：丛底下压暗、朝背阳侧偏移（太阳高 46°，影长≈丛高）。
  // 没有这一层，丛像浮在沙面上的贴片——照片感最先崩在这。
  const SUNX = 0.30, SUNZ = -0.85;
  const shadows = layout.map((c) => ({
    x: c.x - SUNX * c.r * 1.5,
    z: c.z - SUNZ * c.r * 1.5,
    r: c.r * 1.45,
    // 丛越大遮得越深，但必须封顶：裙带丛 scale 到 3.6，0.44×3.6=1.6 会让
    // 1-k·t² 变成负数 → 沙地顶点色乘出纯黑（沙面上出现尖角黑洞）
    k: Math.min(0.80, c.scale * 0.44),
  }));
  // 礁石群脚下的接触阴影：石丘是整片地形级别的遮挡，比珊瑚丛更重
  for (const b of bommies) {
    shadows.push({
      x: b.x - SUNX * b.r * 0.8,
      z: b.z - SUNZ * b.r * 0.8,
      r: b.r * 1.18,
      k: 0.78,
    });
  }
  // 海床从 42m 扩到 78m 后顶点数涨了一倍多，逐顶点遍历全部阴影会拖慢构建：
  // 每丛只登记进自己 bbox 覆盖到的格子，顶点只查 3×3 邻格。
  const CELL = 2.0;
  const shadowGrid = new Map();
  const gkey = (i, j) => i * 100003 + j;
  for (const s of shadows) {
    const i0 = Math.floor((s.x - s.r) / CELL), i1 = Math.floor((s.x + s.r) / CELL);
    const j0 = Math.floor((s.z - s.r) / CELL), j1 = Math.floor((s.z + s.r) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = gkey(i, j);
      let b = shadowGrid.get(k);
      if (!b) shadowGrid.set(k, (b = []));
      b.push(s);
    }
  }
  const groundAO = (x, z) => {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let a = 1.0;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const b = shadowGrid.get(gkey(i, j));
      if (!b) continue;
      for (const s of b) {
        const dx = x - s.x, dz = z - s.z;
        const d2 = dx * dx + dz * dz;
        const rr = s.r;
        if (d2 > rr * rr) continue;
        const t = 1 - Math.sqrt(d2) / rr;
        const v = 1 - s.k * t * t;
        if (v < a) a = v;
      }
    }
    // 环境光总能钻到丛底一点，没理由压到全黑
    return Math.max(a, 0.16);
  };

  // ---- 沙地 ----
  const R = 78, SEG = 380;
  const geo = new THREE.PlaneGeometry(R * 2, R * 2, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const ao = new Float32Array(pos.count);
  // 参考图的沙是近白色（受焦散的亮格接近纯白），不是米灰：
  // 旧色在青蓝水体里被吸收成脏黄，是「沙面像干河床」的主因
  // 规格「细颗粒白沙，高反光」：底色要压到接近中性白（只留一点点暖），
  // 剩下那点暖由太阳色和焦散去给。底色自己带黄，叠上介质的青光就是脏绿。
  const cLight = new THREE.Color(0xf4f1e8);
  const cDark = new THREE.Color(0xd9d3c6);
  const rng = mulberry32(SEED + 1);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    // 沙色斑驳：顶点间距 ~0.5m，任何 <1m 的波都会走样成宽条带（细纹交给片元细节）
    const mott = fbm(x * 1.1, z * 1.1, SEED + 21, 3);
    const ripple = fbm(x * 0.55, z * 0.55, SEED + 5, 3);
    const t = Math.max(0, mott * 0.55 - 0.06) * (0.45 + 0.55 * ripple);
    const c = cLight.clone().lerp(cDark, Math.min(1, t));
    // 远处沙地压暗是旧世界（走进不去 20m）时的假景深；现在相机能走到 -26 米，
    // 站在那儿看同一片沙会被涂成干沙漠的褐色。水色交给 MEDIA 的逐通道吸收去做（按视距算，机位无关）。
    const rim = smoothstep(58.0, 78.0, Math.hypot(x, z));   // 只留最外圈礁坪压一点，避免地平线发亮
    c.multiplyScalar(1.0 - 0.18 * rim);
    const grain = (rng() - 0.5) * 0.035;
    col[i * 3] = c.r + grain; col[i * 3 + 1] = c.g + grain; col[i * 3 + 2] = c.b + grain * 0.8;
    ao[i] = groundAO(x, z);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  const sand = new THREE.Mesh(geo, makeMaterial({ detailScale: 7.0, detailAmp: 0.13, spec: 0.06, caustic: 1.0, tint: 0xefeee8, causticScale: [0.82, 1.70] }));
  group.add(sand);

  // ---- 中景礁岩（暗蓝灰，给珊瑚丛之间压暗部）----
  const rockMat = makeMaterial({ detailScale: 3.0, detailAmp: 0.42, spec: 0.07, tint: 0x77706a });
  // 裸露礁岩只在远景，且远小于珊瑚丛（近中景是珊瑚地毯，不能有大黑块）
  const rocks = [
    [-9.5, -17, 0.8], [11.0, -20, 1.1], [-14.5, -25, 1.5],
  ];
  for (const [bx, bz, br] of rocks) {
    const by = heightAt(bx, bz);
    const rg = new THREE.IcosahedronGeometry(br, 3);
    const rp = rg.attributes.position;
    for (let i = 0; i < rp.count; i++) {
      const vx = rp.getX(i), vy = rp.getY(i), vz = rp.getZ(i);
      const n = fbm(vx * 0.8 + bx, vz * 0.8 + bz, SEED + 31, 4) + fbm(vy * 1.2 + bx, vx * 1.0 + bz, SEED + 37, 3) * 0.5;
      const s = 1 + n * 0.4;
      rp.setXYZ(i, vx * s, vy * s * 0.55, vz * s);
    }
    rg.computeVertexNormals();
    const cnt = rp.count;
    const rc = new Float32Array(cnt * 3);
    const ra = new Float32Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const vy = rp.getY(i);
      const t = Math.max(0, Math.min(1, (vy / (br * 0.7)) * 0.5 + 0.5));
      // 岩表被珊瑚藻染成暗红褐，顶部略亮
      const g = 0.22 + t * 0.16;
      rc[i * 3] = g * 1.18; rc[i * 3 + 1] = g * 0.98; rc[i * 3 + 2] = g * 0.92;
      ra[i] = 0.7 + t * 0.35;
    }
    rg.setAttribute('color', new THREE.BufferAttribute(rc, 3));
    rg.setAttribute('aAO', new THREE.BufferAttribute(ra, 1));
    const m = new THREE.Mesh(rg, rockMat);
    m.position.set(bx, by + br * 0.15, bz);
    group.add(m);
  }

  scene.add(group);
  return group;
}
