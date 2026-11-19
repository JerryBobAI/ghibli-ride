// 鱼群：参考图是典型的热带礁盘水柱——数百条橙色 anthias 组成的「橙云」打底，
// 外面穿蓝倒吊、黄高鳍刺尾鱼、蝶鱼、鹦嘴鱼、青绿光鳃鱼，颜色杂而艳。
// 两种体型（纺锤 / 侧扁深体）各一个 InstancedMesh；摆尾在顶点着色器局部空间做。
// 斑纹在片元里按体坐标生成（竖纹 / 黑带 / 背深腹浅 / 蝶鱼双横纹），
// 一套几何就能出七八种鱼，而不是一群同色的克隆。
import * as THREE from 'three';
import { mulberry32 } from './rng.js?v=20261118f';
import { shared, MEDIA } from './water.js?v=20261118e';

const SEED = 90211;

// deep=false：纺锤形（anthias / 光鳃鱼 / 隆头鱼）
// deep=true ：侧扁深体（倒吊 / 蝶鱼 / 鹦嘴鱼）
function makeFishGeometry(deep) {
  const pos = [], nrm = [], col = [];
  const push = (p, n, c) => { pos.push(p[0], p[1], p[2]); nrm.push(n[0], n[1], n[2]); col.push(c[0], c[1], c[2]); };

  const N = deep ? 11 : 9, M = deep ? 9 : 7;
  const yAsp = deep ? 2.05 : 1.5;
  const rBase = deep ? 0.108 : 0.11;
  const bodyR = (t) => {
    const u = (t + 1) / 2;
    const s = Math.pow(Math.sin(Math.pow(u, deep ? 0.55 : 0.72) * Math.PI), deep ? 0.82 : 1.0);
    return rBase * s * (1 - (deep ? 0.12 : 0.22) * Math.max(0, t));
  };
  const yOff = (t) => 0.03 * Math.sin((t + 1) / 2 * Math.PI);

  // 体：z ∈ [-0.5(尾), 0.5(头)]，椭圆截面
  for (let i = 0; i < N; i++) {
    const t0 = -1 + (i / N) * 2, t1 = -1 + ((i + 1) / N) * 2;
    const z0 = t0 * 0.5, z1 = t1 * 0.5;
    const r0 = bodyR(t0), r1 = bodyR(t1);
    for (let j = 0; j < M; j++) {
      const a0 = (j / M) * 6.2831853, a1 = ((j + 1) / M) * 6.2831853;
      const d0 = [Math.cos(a0), Math.sin(a0) * yAsp], d1 = [Math.cos(a1), Math.sin(a1) * yAsp];
      const p00 = [d0[0] * r0, d0[1] * r0 + yOff(t0), z0], p01 = [d1[0] * r0, d1[1] * r0 + yOff(t0), z0];
      const p10 = [d0[0] * r1, d0[1] * r1 + yOff(t1), z1], p11 = [d1[0] * r1, d1[1] * r1 + yOff(t1), z1];
      const n0 = [d0[0], d0[1], 0.1], n1 = [d1[0], d1[1], 0.1];
      // 背深腹亮（水下顶光：背侧背阴、腹侧反光）——体色之外的第二层明暗
      const shade = (p) => (p[1] > 0.01 ? 0.72 : 1.06);
      const cOf = (p) => { const s = shade(p); return [s, s, s * 1.04]; };
      push(p00, n0, cOf(p00)); push(p01, n1, cOf(p01)); push(p10, n0, cOf(p10));
      push(p01, n1, cOf(p01)); push(p11, n1, cOf(p11)); push(p10, n0, cOf(p10));
    }
  }

  // 尾鳍（V 形两片，双面）。深体鱼的尾更宽——倒吊/蝶鱼的标志
  const tw = deep ? 1.35 : 1.0, tl = deep ? 1.18 : 1.0;
  const tail = [
    [[0, 0.02, -0.5], [0.02, 0.16 * tw, -0.70 * tl], [0.02, -0.10 * tw, -0.68 * tl]],
    [[0, 0.02, -0.5], [-0.02, 0.16 * tw, -0.70 * tl], [-0.02, -0.10 * tw, -0.68 * tl]],
  ];
  for (const tri of tail) {
    for (const p of tri) push(p, [0, 0, -1], [0.85, 0.85, 0.9]);
    for (const p of [...tri].reverse()) push(p, [0, 0, 1], [0.8, 0.8, 0.85]);
  }

  // 背鳍：纺锤鱼是三角形，深体鱼沿背线拉长成一片（扇形三角组）
  const dorsal = deep
    ? [[0, 0.16, 0.24], [0, 0.34, 0.10], [0, 0.30, -0.10], [0, 0.14, -0.28]]
    : [[0, 0.14, 0.18], [0, 0.30, -0.06], [0, 0.12, -0.26]];
  for (let i = 0; i < dorsal.length - 2; i++) {
    const fan = [dorsal[0], dorsal[i + 1], dorsal[i + 2]];
    for (const p of fan) push(p, [1, 0, 0], [0.82, 0.82, 0.88]);
    for (const p of [...fan].reverse()) push(p, [-1, 0, 0], [0.78, 0.78, 0.84]);
  }
  // 臀鳍（深体鱼的腹后缘）
  if (deep) {
    const anal = [[0, -0.13, -0.02], [0, -0.30, -0.14], [0, -0.10, -0.28]];
    for (const p of anal) push(p, [1, 0, 0], [0.80, 0.80, 0.86]);
    for (const p of [...anal].reverse()) push(p, [-1, 0, 0], [0.76, 0.76, 0.82]);
  }
  // 胸鳍：体侧小三角，游动时左右轻扇（不单独动画，靠摆尾带出的形变暗示）
  for (const sx of [1, -1]) {
    const pec = [[sx * 0.075, 0.01, 0.16], [sx * 0.16, 0.06, 0.03], [sx * 0.09, -0.02, 0.02]];
    for (const p of pec) push(p, [sx, 0, 0], [0.9, 0.9, 0.94]);
    for (const p of [...pec].reverse()) push(p, [-sx, 0, 0], [0.85, 0.85, 0.9]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

// 物种表：geo 0 纺锤 / 1 深体；pat 决定片元里的斑纹；
// n 是条数——参考图里橙云是压倒性的多数，其他都是点缀
const SPECIES = [
  { k: 'anthias',    geo: 0, n: 380, col: [1.00, 0.24, 0.03], size: [0.125, 0.185], pat: 0 },
  { k: 'chromis',    geo: 0, n: 110, col: [0.14, 0.70, 0.62], size: [0.075, 0.110], pat: 2 },
  { k: 'wrasse',     geo: 0, n: 18,  col: [0.26, 0.82, 0.86], size: [0.130, 0.180], pat: 2 },
  { k: 'yellowtang', geo: 1, n: 26,  col: [1.00, 0.76, 0.07], size: [0.170, 0.240], pat: 1 },
  { k: 'bluetang',   geo: 1, n: 20,  col: [0.06, 0.28, 0.95], size: [0.200, 0.280], pat: 3 },
  { k: 'butterfly',  geo: 1, n: 14,  col: [1.00, 0.86, 0.26], size: [0.160, 0.220], pat: 4 },
  { k: 'parrot',     geo: 1, n: 9,   col: [0.30, 0.72, 0.52], size: [0.300, 0.420], pat: 0 },
  { k: 'dark',       geo: 1, n: 7,   col: [0.09, 0.10, 0.13], size: [0.300, 0.380], pat: 0 },
];

// 每种鱼的水层、群大小、游速都不同：全用一个轨道参数会读成「一群贴图鱼」
function orbitFor(k, R) {
  switch (k) {
    case 'anthias': { // 橙云：参考图里不是均匀撒满，而是一条从左下往右上走的斜带
      const u = R();
      return { cx: -6.2 + u * 7.4, cy: 2.30 + Math.pow(u, 1.2) * 2.15 + (R() - 0.5) * 0.50,
               cz: -2.4 - R() * 6.4, r: 0.30 + R() * 1.25, om: 0.22 + R() * 0.55, ph: R() * 6.283,
               ya: 0.12 + R() * 0.38, drift: R() * 6.283 };
    }
    case 'chromis':   // 第二群：右前方青绿小鱼，逆光里最显色
      return { cx: 2.2 + (R() - 0.5) * 4.6, cy: 2.90 + R() * 1.40, cz: -4.6 - R() * 4.4,
               r: 0.50 + R() * 1.50, om: 0.28 + R() * 0.50, ph: R() * 6.283,
               ya: 0.10 + R() * 0.30, drift: R() * 6.283 };
    case 'yellowtang': // 黄高鳍刺尾：中景编队巡游
      return { cx: 0.6 + (R() - 0.5) * 9.0, cy: 1.90 + R() * 1.50, cz: -4.5 - R() * 6.0,
               r: 1.10 + R() * 2.40, om: 0.10 + R() * 0.20, ph: R() * 6.283,
               ya: 0.20 + R() * 0.50, drift: R() * 6.283 };
    case 'bluetang':  // 蓝倒吊：单条走得远、绕得大
      return { cx: (R() - 0.5) * 12.0, cy: 1.60 + R() * 2.20, cz: -4.0 - R() * 9.0,
               r: 1.50 + R() * 3.00, om: 0.08 + R() * 0.16, ph: R() * 6.283,
               ya: 0.30 + R() * 0.60, drift: R() * 6.283 };
    case 'butterfly': // 蝶鱼：贴礁盘慢速
      return { cx: (R() - 0.5) * 10.0, cy: 0.90 + R() * 1.10, cz: -3.0 - R() * 8.0,
               r: 0.70 + R() * 1.60, om: 0.12 + R() * 0.20, ph: R() * 6.283,
               ya: 0.15 + R() * 0.35, drift: R() * 6.283 };
    case 'wrasse':    // 隆头鱼：快、急转
      return { cx: (R() - 0.5) * 8.0, cy: 0.80 + R() * 1.20, cz: -2.5 - R() * 6.0,
               r: 0.40 + R() * 1.00, om: 0.55 + R() * 0.80, ph: R() * 6.283,
               ya: 0.12 + R() * 0.30, drift: R() * 6.283 };
    case 'parrot':    // 鹦嘴鱼：大、慢、贴礁脊横切画面
      return { cx: (R() - 0.5) * 14.0, cy: 1.50 + R() * 1.80, cz: -6.0 - R() * 10.0,
               r: 2.50 + R() * 4.00, om: 0.05 + R() * 0.08, ph: R() * 6.283,
               ya: 0.40 + R() * 0.70, drift: R() * 6.283 };
    default:          // 深色大鱼
      return { cx: (R() - 0.5) * 14.0, cy: 1.80 + R() * 2.00, cz: -7.0 - R() * 9.0,
               r: 1.20 + R() * 2.60, om: 0.07 + R() * 0.12, ph: R() * 6.283,
               ya: 0.30 + R() * 0.60, drift: R() * 6.283 };
  }
}

function makeFishMaterial(eye, eyeR) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uEye: { value: eye }, uEyeR: { value: eyeR } },
    vertexShader: /* glsl */`
      attribute vec3 color;
      attribute vec3 instanceColor;
      attribute float aPhase;
      attribute float aFreq;
      attribute float aPat;
      uniform float uTime;
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying vec3 vLocal;
      varying float vPat;
      void main() {
        vec3 p = position;
        // 摆尾：越靠尾振幅越大
        p.x += sin(uTime * aFreq + aPhase) * 0.13 * smoothstep(0.2, -0.72, p.z);
        vLocal = p;
        vPat = aPat;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vCol = instanceColor * color;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform vec3 uEye;
      uniform float uEyeR;
      ${MEDIA}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying vec3 vLocal;
      varying float vPat;
      float clamp01(float x) { return clamp(x, 0.0, 1.0); }
      vec3 sunLight(float y) {
        float path = max(SURF_Y - y, 0.0) / max(uSunDir.y, 0.25);
        return SUNC * exp(-KD * path);
      }
      vec3 waterInscatter(vec3 ro, vec3 rd, float d) {
        vec3 absorb = 1.0 - exp(-SIGT * d);
        float depth = max(SURF_Y - (ro.y + rd.y * d * 0.5), 0.0);
        float light = exp(-0.14 * depth);
        light *= 1.0 + 0.55 * pow(max(dot(rd, uSunDir), 0.0), 3.0);
        light *= 1.0 + 0.40 * clamp01(rd.y);
        return WCOL * absorb * light;
      }
      void main() {
        vec3 n = normalize(vN);
        vec3 V = normalize(uCamPos - vWp);
        vec3 L = uSunDir;
        vec3 H = normalize(V + L);
        vec3 E = sunLight(vWp.y);

        // ---- 斑纹：按体坐标生成，一套几何出多种鱼 ----
        vec3 c = vCol;
        float m1 = max(0.0, 1.0 - abs(vPat - 1.0));
        float m2 = max(0.0, 1.0 - abs(vPat - 2.0));
        float m3 = max(0.0, 1.0 - abs(vPat - 3.0));
        float m4 = max(0.0, 1.0 - abs(vPat - 4.0));
        // 黄倒吊：体侧细竖纹
        float bars = smoothstep(0.30, 0.62, abs(sin(vLocal.z * 30.0 + 1.1)));
        c = mix(c, vec3(0.05, 0.05, 0.06), m1 * bars * 0.42);
        // 光鳃鱼 / 隆头鱼：背深腹浅
        float up = smoothstep(-0.10, 0.10, vLocal.y);
        c = mix(c, c * 0.50 + vec3(0.02, 0.07, 0.06), m2 * (1.0 - up) * 0.60);
        // 蓝倒吊：体侧「调色板」黑带
        float band = exp(-pow((vLocal.y - 0.004 - vLocal.z * 0.12) * 13.0, 2.0));
        c = mix(c, vec3(0.02, 0.02, 0.10), m3 * band * 0.85);
        // 蝶鱼：头后与体侧两条黑横纹（用 1-smoothstep，不写反向 smoothstep）
        float fb = (1.0 - smoothstep(0.0, 0.045, abs(vLocal.z - 0.30)))
                 + (1.0 - smoothstep(0.0, 0.055, abs(vLocal.z - 0.02)));
        c = mix(c, vec3(0.04, 0.04, 0.05), m4 * clamp01(fb) * 0.75);
        // 眼：黑瞳 + 角膜亮环（照片里鱼眼是最抓眼的点）
        float eD = length(vLocal - uEye);
        float eye = 1.0 - smoothstep(uEyeR * 0.72, uEyeR, eD);
        float ring = 1.0 - smoothstep(uEyeR, uEyeR * 1.5, eD);
        c = mix(c, vec3(0.015, 0.015, 0.02), eye);
        c += vec3(0.10, 0.12, 0.14) * ring * (1.0 - eye) * 0.5;

        // ---- 光照：金属鳞高光 + 水体环境 ----
        vec3 amb = vec3(0.30, 0.58, 0.78) * exp(-KD * max(SURF_Y - vWp.y, 0.0) * 1.05) * 0.95;
        // wrap diffuse：鱼是薄体、鳞片半透，纯 Lambert 让侧向的橙鱼只剩 30% 亮度，
        // 屏幕上一律读成褐金色小点。但 wrap 增益不能给满：E 本身就 >1，
        // 0.40+1.05·N·L 会把 R、G 一起顶到裁切，橙云整片变柠檬黄
        vec3 lit = c * (E * (0.28 + 0.74 * max(dot(n, L), 0.0)) + amb);
        lit += E * pow(clamp01(dot(n, H)), 48.0) * 0.8;
        lit += E * pow(clamp01(dot(n, H)), 10.0) * 0.14;
        // 鱼群雾衰减放软（否则 6m 外橙云变棕，参考图全程鲜艳）：
        // 按 0.6 倍消光算，8m 外红通道只剩 11%，橙云直接消失
        vec3 v = vWp - uCamPos;
        float d = length(v);
        vec3 rd = v / max(d, 1e-4);
        lit = lit * exp(-SIGT * d * 0.36) + waterInscatter(uCamPos, rd, d) * 0.50;
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

export function buildFish(scene) {
  const rng = mulberry32(SEED);

  // 按体型分桶：每个桶一个 InstancedMesh
  const buckets = [[], []];
  for (const sp of SPECIES) {
    for (let i = 0; i < sp.n; i++) {
      buckets[sp.geo].push({
        sp,
        orbit: orbitFor(sp.k, rng),
        phase: rng() * 6.283,
        freq: 6 + rng() * 5,
        size: sp.size[0] + rng() * (sp.size[1] - sp.size[0]),
        tone: 0.84 + rng() * 0.34,
      });
    }
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const dir = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);
  const sc = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const meshes = [];
  let total = 0;

  buckets.forEach((list, gi) => {
    const COUNT = list.length;
    if (!COUNT) return;
    total += COUNT;
    const geo = makeFishGeometry(gi === 1);
    const phases = new Float32Array(COUNT);
    const freqs = new Float32Array(COUNT);
    const pats = new Float32Array(COUNT);
    const colors = new Float32Array(COUNT * 3);
    const scl = new Float32Array(COUNT);
    list.forEach((f, i) => {
      phases[i] = f.phase;
      freqs[i] = f.freq;
      pats[i] = f.sp.pat;
      colors[i * 3] = f.sp.col[0] * f.tone;
      colors[i * 3 + 1] = f.sp.col[1] * f.tone;
      colors[i * 3 + 2] = f.sp.col[2] * f.tone;
      scl[i] = f.size;
    });
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    geo.setAttribute('aFreq', new THREE.InstancedBufferAttribute(freqs, 1));
    geo.setAttribute('aPat', new THREE.InstancedBufferAttribute(pats, 1));
    geo.setAttribute('instanceColor', new THREE.InstancedBufferAttribute(colors, 3));

    const mat = makeFishMaterial(
      gi === 1 ? new THREE.Vector3(0, 0.075, 0.30) : new THREE.Vector3(0, 0.045, 0.31),
      gi === 1 ? 0.034 : 0.028,
    );
    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.frustumCulled = false;
    scene.add(mesh);

    const prev = new Float32Array(COUNT * 3);
    const cur = new Float32Array(COUNT * 3);

    meshes.push({
      mesh, list, prev, cur,
      update(t) {
        for (let i = 0; i < COUNT; i++) {
          const o = list[i].orbit;
          // 群整体缓慢漂移（确定性：全由 t 决定）
          const gx = o.cx + Math.sin(t * 0.05 + o.drift) * 1.3;
          const gz = o.cz + Math.cos(t * 0.037 + o.drift) * 1.1;
          const a = t * o.om + o.ph;
          const x = gx + Math.cos(a) * o.r;
          const z = gz + Math.sin(a) * o.r * 0.8;
          const y = o.cy + Math.sin(a * 2.1 + o.drift) * o.ya;
          prev[i * 3] = cur[i * 3]; prev[i * 3 + 1] = cur[i * 3 + 1]; prev[i * 3 + 2] = cur[i * 3 + 2];
          cur[i * 3] = x; cur[i * 3 + 1] = y; cur[i * 3 + 2] = z;
          dir.set(x - prev[i * 3], y - prev[i * 3 + 1], z - prev[i * 3 + 2]);
          if (dir.lengthSq() < 1e-10) dir.set(Math.cos(a), 0, Math.sin(a));
          dir.normalize();
          q.setFromUnitVectors(Z, dir);
          sc.setScalar(scl[i]);
          m4.compose(pos.set(x, y, z), q, sc);
          mesh.setMatrixAt(i, m4);
        }
        mesh.instanceMatrix.needsUpdate = true;
      },
    });
  });

  return {
    meshes: meshes.map((m) => m.mesh),
    count: total,
    update(t) { for (const m of meshes) m.update(t); },
  };
}
