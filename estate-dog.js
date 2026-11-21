// 狗舍角门口的奶油泰迪贵宾犬：整只搬自外部 artifact「阳光花园里的奶油贵宾犬」
// （多层 Shell Fur GLSL + 约 2300 片定向羽化毛片）。几何与材质独立成模块——
// estate.js 的顶点色批次吃不下它：毛色靠顶点色 + 自定义光照 shader，毛片靠
// InstancedMesh + alphaTest，两套语言都不通批次。
// 随机只走本模块固定 seed 的 poodleRng，不碰 erng/vrng。
//
// 行为是一台小状态机（点狗 = 把戏 + 汪汪 + 心心；点碗 / 闹钟到点 = 走去吃喝）：
//   idle（门口看门：呼吸/摇尾/耳拂/歪头）
//    ├─ click() → 随机把戏（三连跳 / 作揖 / 侧翻滚 / 追尾转圈）+ bark + 心心
//    ├─ idleClock 超过随机闹钟（40~75s）→ 自动走去狗粮盆或水盆
//    └─ feedAt('food'|'water') → 立刻走去那只碗
//   walk（小碎步：对角腿摆 + 身体起伏 + 转向平滑）→ eat / water（低头啄食
//   /舔水，循环播对应音效）→ 走回门口 → idle。点击随时打断——玩到一半被叫
//   也是狗的一部分。
import * as THREE from 'three';

// 固定 seed 伪随机（同 estate.js 的 doghouseRng，一份小函数两处用，不值得
// 为它加导出）
function poodleRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poodleTex(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ── 三张程序化毛发透明纹理（毛片用）─────────────────────────────

// 细密微卷绒毛簇：中心绒毛底晕 + 115 根卷曲毛丝笔触
function createCurlyWoolTuftTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const rand = poodleRng(8111);
  const coreGrad = ctx.createRadialGradient(size * 0.5, size * 0.56, 4, size * 0.5, size * 0.54, size * 0.34);
  coreGrad.addColorStop(0, 'rgba(248, 246, 242, 0.92)');
  coreGrad.addColorStop(0.65, 'rgba(244, 240, 234, 0.55)');
  coreGrad.addColorStop(1, 'rgba(240, 236, 228, 0.0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.54, size * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = 'round';
  for (let i = 0; i < 115; i++) {
    const ang = rand() * Math.PI * 2;
    const rStart = rand() * size * 0.22;
    const sx = size * 0.5 + Math.cos(ang) * rStart;
    const sy = size * 0.54 + Math.sin(ang) * rStart;
    const len = size * (0.14 + rand() * 0.24);
    const curl = (rand() - 0.5) * 1.4;
    const midAng = ang + curl * 0.55;
    const endAng = ang + curl;
    const cx1 = sx + Math.cos(midAng) * len * 0.55;
    const cy1 = sy + Math.sin(midAng) * len * 0.55;
    const ex = sx + Math.cos(endAng) * len;
    const ey = sy + Math.sin(endAng) * len;
    const shade = Math.round(212 + rand() * 43);
    ctx.strokeStyle = `rgba(${shade}, ${shade - 2}, ${shade - 5}, ${(0.42 + rand() * 0.5).toFixed(2)})`;
    ctx.lineWidth = 1.4 + rand() * 3.0;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cx1, cy1, ex, ey);
    ctx.stroke();
  }
  return poodleTex(canvas);
}

// 长波浪微卷香槟色耳朵毛束：140 根 S 形波浪垂坠发丝
function createWavyEarLockTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const rand = poodleRng(9204);
  ctx.lineCap = 'round';
  for (let i = 0; i < 140; i++) {
    const u = (rand() - 0.5) * 2;
    const rootX = size * 0.5 + u * size * 0.24;
    const rootY = size * (0.06 + Math.abs(u) * 0.08 + rand() * 0.06);
    const length = size * (0.58 + (1.0 - Math.abs(u) * 0.45) * 0.32 + rand() * 0.08);
    const freq = 2.2 + rand() * 1.8;
    const amp = size * (0.032 + rand() * 0.042);
    const phase = rand() * Math.PI * 2;
    const flare = u * size * (0.14 + rand() * 0.14);
    const shade = Math.round(205 + rand() * 50);
    const alpha = 0.32 + (1.0 - Math.abs(u) * 0.55) * 0.55;
    ctx.strokeStyle = `rgba(${shade}, ${shade - 3}, ${shade - 8}, ${alpha.toFixed(2)})`;
    ctx.lineWidth = 1.3 + rand() * 2.5;
    ctx.beginPath();
    const steps = 14;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = rootX + flare * t + Math.sin(t * Math.PI * freq + phase) * amp * (0.3 + t * 0.9);
      const y = rootY + length * t;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return poodleTex(canvas);
}

// 羽化扇形尾毛与腿部喇叭毛靴：120 根放射状羽化毛丝
function createPlumeTailLockTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const rand = poodleRng(7731);
  ctx.lineCap = 'round';
  for (let i = 0; i < 120; i++) {
    const spread = (rand() - 0.5) * 1.5;
    const sx = size * 0.5 + (rand() - 0.5) * size * 0.14;
    const sy = size * 0.88 - rand() * size * 0.12;
    const len = size * (0.48 + rand() * 0.36);
    const ex = sx + Math.sin(spread) * len;
    const ey = sy - Math.cos(spread * 0.72) * len;
    const cx = (sx + ex) * 0.5 + (rand() - 0.5) * size * 0.18;
    const cy = (sy + ey) * 0.5 - rand() * size * 0.08;
    const shade = Math.round(215 + rand() * 40);
    ctx.strokeStyle = `rgba(${shade}, ${shade - 2}, ${shade - 5}, ${(0.35 + rand() * 0.55).toFixed(2)})`;
    ctx.lineWidth = 1.4 + rand() * 2.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }
  return poodleTex(canvas);
}

// 柔和径向渐变（狗脚下接地阴影）
function createSoftRadialTexture(innerRgba, outerRgba, size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.55, innerRgba.replace(/[\d.]+\)$/, '0.35)'));
  g.addColorStop(1, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return poodleTex(canvas);
}

// 点击时头顶冒的小心心贴图
function createHeartTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff6b8a';
  ctx.beginPath();
  ctx.moveTo(32, 56);
  ctx.bezierCurveTo(6, 36, 8, 14, 22, 12);
  ctx.bezierCurveTo(28, 11, 32, 16, 32, 20);
  ctx.bezierCurveTo(32, 16, 36, 11, 42, 12);
  ctx.bezierCurveTo(56, 14, 58, 36, 32, 56);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.beginPath();
  ctx.arc(20, 24, 4, 0, Math.PI * 2);
  ctx.fill();
  return poodleTex(canvas);
}

// ── Shell Fur 材质系统 ──────────────────────────────────────────

// 毛发共享 uniforms。光照参数沿用 artifact 调好的暖金组合——狗毛的 AO、
// 边缘光都是按这套光调的，改成项目太阳方向反而会脏。
const furU = {
  uTime: { value: 0 },
  uWind: { value: 1.0 },
  uSunDir: { value: new THREE.Vector3(-0.62, 0.65, -0.44).normalize() },
  uSunColor: { value: new THREE.Color('#fff1cc') },
  uRimColor: { value: new THREE.Color('#ffecc0') },
  uAmbientColor: { value: new THREE.Color('#d8d2cb') },
};

// 单层 Shell Fur：几何沿法线偏移 disp 形成毛层，外层按卷毛噪声镂空成毛尖
function createShellFurMaterial(layerNorm, maxThickness, woolFreq = 18.0) {
  return new THREE.ShaderMaterial({
    transparent: false,
    side: THREE.FrontSide,
    uniforms: {
      uLayer: { value: layerNorm },
      uThickness: { value: maxThickness },
      uWoolFreq: { value: woolFreq },
      uTime: furU.uTime,
      uWind: furU.uWind,
      uSunDir: furU.uSunDir,
      uSunColor: furU.uSunColor,
      uRimColor: furU.uRimColor,
      uAmbientColor: furU.uAmbientColor,
    },
    vertexShader: `
      attribute vec3 color;
      uniform float uLayer;
      uniform float uThickness;
      uniform float uTime;
      uniform float uWind;

      varying vec3 vColor;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vColor = color;
        vLocalPos = position;
        vec3 n = normalize(normal);
        float disp = uLayer * uThickness;
        vec3 pos = position + n * disp;
        float breeze = sin(uTime * 2.4 + position.x * 5.0 + position.y * 4.0) * 0.008 * uWind * uLayer;
        pos.x += breeze;
        pos.y -= 0.012 * uLayer * uLayer;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uLayer;
      uniform float uWoolFreq;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uRimColor;
      uniform vec3 uAmbientColor;

      varying vec3 vColor;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(1,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 p = vLocalPos * uWoolFreq;
        vec3 warp = vec3(
          noise3(p * 0.55 + vec3(1.2, 3.4, 2.1)),
          noise3(p * 0.55 + vec3(5.3, 1.7, 4.2)),
          noise3(p * 0.55 + vec3(2.8, 6.1, 0.9))
        ) * 1.45;
        float wool1 = noise3(p + warp);
        float wool2 = noise3(p * 2.1 - warp * 0.6);
        float strand = wool1 * 0.66 + wool2 * 0.34;
        if (uLayer > 0.02) {
          float cutoff = uLayer * 0.78;
          if (strand < cutoff) discard;
        }
        float ao = mix(0.68, 1.07, uLayer);
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float wrapDiff = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
        vec3 diffuse = vColor * (uAmbientColor * 0.58 + uSunColor * wrapDiff * 0.74) * ao;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
        float sunBack = 0.55 + 0.45 * clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        vec3 rim = uRimColor * fresnel * sunBack * (0.34 + 0.28 * uLayer);
        float microShade = 0.92 + 0.14 * wool2;
        vec3 finalCol = diffuse * microShade + rim;
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });
}

// 解剖基础几何体包 7 层同心壳（第 0 层投影子，其余层只加蓬松度）
function addShellFurredMesh(parent, geometry, maxThickness = 0.085, woolFreq = 18.0, castShadow = true) {
  const shells = 7;
  for (let i = 0; i < shells; i++) {
    const layerNorm = i / (shells - 1);
    const mat = createShellFurMaterial(layerNorm, maxThickness, woolFreq);
    const mesh = new THREE.Mesh(geometry, mat);
    if (i === 0 && castShadow) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    parent.add(mesh);
  }
}

// 按回调烘焙毛色分区顶点色
function applyVertexColorFunc(geo, colorFn) {
  const pos = geo.attributes.position;
  const colArr = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    colArr[i * 3] = c.r;
    colArr[i * 3 + 1] = c.g;
    colArr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return geo;
}

// 羽化毛片材质：InstancedMesh + alphaTest，vertex shader 里毛尖随风摆
function createFurCardMaterial(alphaTex, windAmp = 0.025) {
  const mat = new THREE.MeshStandardMaterial({
    map: alphaTex,
    alphaTest: 0.24,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = furU.uTime;
    shader.uniforms.uWind = furU.uWind;
    shader.uniforms.uSunDir = furU.uSunDir;
    shader.uniforms.uRimColor = furU.uRimColor;
    shader.uniforms.uWindAmp = { value: windAmp };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uWind;
         uniform float uWindAmp;
         varying vec3 vCardWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 instW = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float tipWeight = (1.0 - uv.y);
         float wave = sin(uTime * 3.1 + instW.x * 4.5 + instW.y * 3.5 + instW.z * 4.0) * uWindAmp * uWind;
         transformed.x += wave * tipWeight;
         transformed.z += wave * 0.65 * tipWeight;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vCardWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uSunDir;
         uniform vec3 uRimColor;
         varying vec3 vCardWorldPos;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 viewDirW = normalize(cameraPosition - vCardWorldPos);
         float backGlow = pow(clamp(dot(viewDirW, -normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0), 2.2);
         gl_FragColor.rgb += uRimColor * backGlow * 0.18;
         // 暖环境光补偿：毛片吃庄园场景的冷环境光，shell 壳却是自带暖
         // ambient 的自定义光照——不补的话狗上身暖白、下身蓝灰割裂
         gl_FragColor.rgb = gl_FragColor.rgb * 1.1 + vec3(0.048, 0.040, 0.028);
         #include <dithering_fragment>`,
      );
  };
  return mat;
}

// 站姿爪底相对 rig.root 的深度：hip y(-0.18~-0.20) − 腿长(0.94~0.96) −
// 主垫(-0.145)。wrapper 把 rig 抬起正好这个数，狗爪落地。
const PAW_DROP = 1.30;

// 把戏时长表（秒）
const TRICK_DUR = { jump: 1.6, beg: 1.7, roll: 1.9, spin: 1.8 };
// 吃/喝时长区间（秒）与行进速度（rig 单位/秒；wrapper 缩放后即视觉速度）
const FEED_DUR = { eat: [5, 7], water: [4.5, 6.5] };
const WALK_SPEED = 1.45;
const IDLE_FEED_DELAY = [40, 75];

// 页面里的三个 <audio>（index.html）。短促 SFX 用元素播够用，不进主音频
// 图——它们是音效不是配乐。无用户手势时浏览器拒播，catch 掉静默即可。
const sfxEls = {};
function playSfx(name, loop = false) {
  try {
    const el = sfxEls[name]
      || (sfxEls[name] = document.getElementById(`sfx-poodle-${name}`));
    if (!el) return;
    el.loop = loop;
    el.currentTime = 0;
    el.play().catch(() => {});
  } catch { /* 同上 */ }
}
function stopSfx(name) {
  const el = sfxEls[name];
  if (el) {
    el.pause();
    el.loop = false;
  }
}

export function buildPoodle({ facing = 0, home = { x: 0, z: 0 }, bowls = null } = {}) {
  const rand = poodleRng(20261120);

  const rig = {
    root: new THREE.Group(),
    body: new THREE.Group(),
    head: new THREE.Group(),
    earL: new THREE.Group(),
    earR: new THREE.Group(),
    tail: new THREE.Group(),
    legFL: new THREE.Group(),
    legFR: new THREE.Group(),
    legBL: new THREE.Group(),
    legBR: new THREE.Group(),
  };

  const curlyTuftTex = createCurlyWoolTuftTexture(256);
  const wavyEarTex = createWavyEarLockTexture(256);
  const plumeLockTex = createPlumeTailLockTexture(256);
  const tuftCardMat = createFurCardMaterial(curlyTuftTex, 0.018);
  const earCardMat = createFurCardMaterial(wavyEarTex, 0.042);
  const plumeCardMat = createFurCardMaterial(plumeLockTex, 0.036);

  // 真实照片毛色精确色板
  const C_IVORY = new THREE.Color('#fffaf0');
  const C_CREAM = new THREE.Color('#f8ebd2');
  const C_CHAMPAGNE = new THREE.Color('#ebd0a2');
  const C_EAR_DEEP = new THREE.Color('#dfbc88');
  const C_BLUSH = new THREE.Color('#e0a690');
  const C_COCOA = new THREE.Color('#66412d');
  const C_COCOA_MID = new THREE.Color('#8c5e42');

  // A. 解剖连续躯干 + 丰满胸口 + 柔和脖颈
  const torsoGeo = new THREE.SphereGeometry(0.62, 32, 24);
  torsoGeo.scale(1.38, 0.88, 0.84);
  const tPos = torsoGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    let x = tPos.getX(i);
    let y = tPos.getY(i);
    let z = tPos.getZ(i);
    if (x > 0) y += x * 0.14;
    if (x < -0.25 && y < 0) y += 0.08 * (-x - 0.25);
    tPos.setXYZ(i, x, y, z);
  }
  torsoGeo.computeVertexNormals();
  applyVertexColorFunc(torsoGeo, (x, y, z, c) => {
    c.copy(C_CREAM);
    if (x > 0.25 && y > -0.1) c.lerp(C_IVORY, 0.55);
    if (y < -0.28) c.lerp(C_CHAMPAGNE, 0.28);
  });
  addShellFurredMesh(rig.body, torsoGeo, 0.095, 19.0, true);

  const neckGeo = new THREE.CylinderGeometry(0.32, 0.44, 0.58, 22, 8);
  neckGeo.rotateZ(-0.42);
  neckGeo.translate(0.66, 0.32, 0);
  applyVertexColorFunc(neckGeo, (x, y, z, c) => {
    c.copy(C_IVORY).lerp(C_CREAM, 0.35);
  });
  addShellFurredMesh(rig.body, neckGeo, 0.085, 21.0, false);

  // B. 头部：高蓬云朵头顶 + 眼窝 + 腮红 + 深可可口鼻
  rig.head.position.set(0.84, 0.62, 0);
  rig.body.add(rig.head);

  const headGeo = new THREE.SphereGeometry(0.45, 36, 28);
  const hPos = headGeo.attributes.position;
  for (let i = 0; i < hPos.count; i++) {
    let x = hPos.getX(i);
    let y = hPos.getY(i);
    let z = hPos.getZ(i);
    if (y > 0.04) {
      const topFactor = (y - 0.04) / 0.42;
      y += topFactor * 0.16;
      x *= 1.0 + topFactor * 0.06;
      z *= 1.0 + topFactor * 0.12;
    }
    const dEyeL = Math.hypot(x - 0.35, y - 0.06, z - 0.165);
    const dEyeR = Math.hypot(x - 0.35, y - 0.06, z + 0.165);
    const eyeSocket = Math.exp(-dEyeL * dEyeL * 55) + Math.exp(-dEyeR * dEyeR * 55);
    x -= eyeSocket * 0.085;
    const dCheekL = Math.hypot(x - 0.28, y + 0.08, z - 0.22);
    const dCheekR = Math.hypot(x - 0.28, y + 0.08, z + 0.22);
    const cheekPuff = Math.exp(-dCheekL * dCheekL * 26) + Math.exp(-dCheekR * dCheekR * 26);
    z += Math.sign(z) * cheekPuff * 0.055;
    hPos.setXYZ(i, x, y, z);
  }
  headGeo.computeVertexNormals();
  applyVertexColorFunc(headGeo, (x, y, z, c) => {
    c.copy(C_IVORY);
    if (y < 0.06) c.lerp(C_CREAM, 0.45);
    const dBlushL = Math.hypot(x - 0.32, y + 0.075, z - 0.19);
    const dBlushR = Math.hypot(x - 0.32, y + 0.075, z + 0.19);
    const blush = Math.min(1, Math.exp(-dBlushL * dBlushL * 26) + Math.exp(-dBlushR * dBlushR * 26));
    c.lerp(C_BLUSH, blush * 0.78);
    const dEyeL = Math.hypot(x - 0.34, y - 0.05, z - 0.165);
    const dEyeR = Math.hypot(x - 0.34, y - 0.05, z + 0.165);
    const eyeShade = Math.min(1, Math.exp(-dEyeL * dEyeL * 70) + Math.exp(-dEyeR * dEyeR * 70));
    c.lerp(C_COCOA_MID, eyeShade * 0.35);
  });
  addShellFurredMesh(rig.head, headGeo, 0.082, 24.0, true);

  const muzzleGeo = new THREE.SphereGeometry(0.24, 28, 22);
  muzzleGeo.scale(1.12, 0.88, 1.04);
  muzzleGeo.translate(0.41, -0.075, 0);
  applyVertexColorFunc(muzzleGeo, (x, y, z, c) => {
    c.copy(C_CREAM).lerp(C_BLUSH, 0.38);
    const mouthDist = Math.hypot((x - 0.56) * 1.15, (y + 0.125) * 1.25, z * 1.1);
    const cocoaMask = Math.exp(-mouthDist * mouthDist * 19.5);
    c.lerp(C_COCOA_MID, Math.min(1, cocoaMask * 0.95));
    const deepMouth = Math.exp(-Math.hypot(x - 0.58, y + 0.14, z * 1.25) * 8.5);
    c.lerp(C_COCOA, Math.min(1, deepMouth * 0.92));
  });
  addShellFurredMesh(rig.head, muzzleGeo, 0.048, 28.0, false);

  // 眼睛（深咖啡棕 + 双高光）、鼻头、微笑小嘴与粉舌
  const eyeBallMat = new THREE.MeshStandardMaterial({ color: '#1b0f0a', roughness: 0.06, metalness: 0.18 });
  const eyelidMat = new THREE.MeshStandardMaterial({ color: '#3b2419', roughness: 0.75 });
  const catchMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  for (const side of [1, -1]) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(0.365, 0.055, side * 0.168);
    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(0.068, 18, 16), eyeBallMat);
    eyeGroup.add(eyeball);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.011, 8, 20), eyelidMat);
    rim.rotation.y = Math.PI * 0.5 - side * 0.25;
    rim.position.x = 0.012;
    eyeGroup.add(rim);
    const dot1 = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), catchMat);
    dot1.position.set(0.052, 0.024, side * 0.022);
    const dot2 = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), catchMat);
    dot2.position.set(0.058, -0.016, -side * 0.014);
    eyeGroup.add(dot1, dot2);
    rig.head.add(eyeGroup);
  }

  const noseGroup = new THREE.Group();
  noseGroup.position.set(0.655, -0.025, 0);
  const noseMat = new THREE.MeshStandardMaterial({ color: '#291c16', roughness: 0.18, metalness: 0.14 });
  const noseMain = new THREE.Mesh(new THREE.SphereGeometry(0.072, 18, 14), noseMat);
  noseMain.scale.set(0.76, 0.68, 1.12);
  noseGroup.add(noseMain);
  const nostrilMat = new THREE.MeshBasicMaterial({ color: '#0d0705' });
  for (const s of [1, -1]) {
    const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), nostrilMat);
    nostril.scale.set(0.7, 0.9, 1.2);
    nostril.position.set(0.044, -0.008, s * 0.032);
    noseGroup.add(nostril);
  }
  rig.head.add(noseGroup);

  const mouthVoid = new THREE.Mesh(
    new THREE.SphereGeometry(0.088, 14, 12),
    new THREE.MeshStandardMaterial({ color: '#421c18', roughness: 0.85 }),
  );
  mouthVoid.scale.set(0.9, 0.55, 0.92);
  mouthVoid.position.set(0.545, -0.155, 0);
  rig.head.add(mouthVoid);

  const tongue = new THREE.Mesh(
    new THREE.SphereGeometry(0.068, 14, 10),
    new THREE.MeshStandardMaterial({ color: '#f2909c', roughness: 0.38 }),
  );
  tongue.scale.set(1.25, 0.38, 0.82);
  tongue.position.set(0.595, -0.185, 0);
  tongue.rotation.z = -0.34;
  rig.head.add(tongue);

  // C. 四只小腿 + 喇叭毛靴 + 脚底肉垫
  const padMat = new THREE.MeshStandardMaterial({ color: '#452e22', roughness: 0.72 });

  function buildSculptedLeg(legGroup, hipPos, length, isFront) {
    legGroup.position.copy(hipPos);
    rig.body.add(legGroup);
    const legGeo = new THREE.CylinderGeometry(0.145, 0.185, length, 18, 10);
    legGeo.translate(0, -length * 0.5, 0);
    applyVertexColorFunc(legGeo, (x, y, z, c) => {
      const t = THREE.MathUtils.clamp(-y / length, 0, 1);
      c.copy(C_CREAM).lerp(C_CHAMPAGNE, t * 0.42);
    });
    addShellFurredMesh(legGroup, legGeo, 0.062, 22.0, true);
    const pawGeo = new THREE.SphereGeometry(0.185, 18, 14);
    pawGeo.scale(1.12, 0.82, 1.0);
    pawGeo.translate(0.03, -length, 0);
    applyVertexColorFunc(pawGeo, (x, y, z, c) => {
      c.copy(C_CREAM).lerp(C_CHAMPAGNE, 0.36);
    });
    addShellFurredMesh(legGroup, pawGeo, 0.042, 25.0, false);
    const padGroup = new THREE.Group();
    padGroup.position.set(0.05, -length - 0.145, 0);
    const mainPad = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), padMat);
    mainPad.scale.set(1.0, 0.42, 0.96);
    padGroup.add(mainPad);
    const toes = [
      [0.082, 0.01, -0.068],
      [0.105, 0.01, 0.0],
      [0.082, 0.01, 0.068],
    ];
    for (const to of toes) {
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), padMat);
      toe.scale.set(1.0, 0.48, 0.9);
      toe.position.set(to[0], to[1], to[2]);
      padGroup.add(toe);
    }
    if (isFront) padGroup.rotation.z = 0.24;
    legGroup.add(padGroup);
  }

  buildSculptedLeg(rig.legFL, new THREE.Vector3(0.56, -0.20, 0.27), 0.96, true);
  buildSculptedLeg(rig.legFR, new THREE.Vector3(0.60, -0.18, -0.25), 0.96, true);
  buildSculptedLeg(rig.legBL, new THREE.Vector3(-0.62, -0.18, 0.27), 0.94, false);
  buildSculptedLeg(rig.legBR, new THREE.Vector3(-0.58, -0.20, -0.25), 0.94, false);

  // D. 波浪长耳与高翘尾的骨架
  rig.earL.position.set(0.02, 0.16, 0.39);
  rig.earR.position.set(0.02, 0.16, -0.39);
  rig.head.add(rig.earL, rig.earR);
  for (const [earGroup, side] of [[rig.earL, 1], [rig.earR, -1]]) {
    const earCoreGeo = new THREE.SphereGeometry(0.22, 18, 16);
    earCoreGeo.scale(1.18, 1.95, 0.62);
    earCoreGeo.translate(-0.08, -0.34, side * 0.12);
    applyVertexColorFunc(earCoreGeo, (x, y, z, c) => {
      const t = THREE.MathUtils.clamp((-y) / 0.72, 0, 1);
      c.copy(C_CREAM).lerp(C_CHAMPAGNE, 0.45 + t * 0.55);
    });
    addShellFurredMesh(earGroup, earCoreGeo, 0.055, 22.0, true);
  }

  rig.tail.position.set(-0.84, 0.34, 0);
  rig.body.add(rig.tail);
  const tailCoreGeo = new THREE.SphereGeometry(0.24, 16, 14);
  tailCoreGeo.scale(1.05, 1.55, 0.95);
  tailCoreGeo.translate(-0.18, 0.28, 0);
  applyVertexColorFunc(tailCoreGeo, (x, y, z, c) => {
    c.copy(C_IVORY).lerp(C_CREAM, 0.45);
  });
  addShellFurredMesh(rig.tail, tailCoreGeo, 0.065, 20.0, true);

  // E. 约 2300 片定向羽化毛片。frustumCulled 必须关掉：InstancedMesh 的
  // 包围球按单位平面几何算（贴在骨骼原点的一个小面片），实例实际撒满
  // 全身——不关的话相机稍偏狗就从画面上消失半个身子。
  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const normalVec = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  function spawnOrientedCards(parent, geo, mat, count, generatorFn) {
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      generatorFn(i, dummy, tmpCol);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, tmpCol);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.instanceColor.needsUpdate = true;
    parent.add(inst);
    return inst;
  }

  const tuftPlane = new THREE.PlaneGeometry(0.24, 0.24);
  const earLockPlane = new THREE.PlaneGeometry(0.32, 0.58);
  earLockPlane.translate(0, -0.25, 0);
  const plumePlane = new THREE.PlaneGeometry(0.28, 0.42);
  plumePlane.translate(0, 0.16, 0);

  // E1. 头顶云朵轮廓 + 腮红毛 + 口周须毛（370 片）
  spawnOrientedCards(rig.head, tuftPlane, tuftCardMat, 370, (i, d, c) => {
    if (i < 150) {
      const u = 0.08 + rand() * 0.92;
      const th = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const px = s * Math.cos(th) * 0.46;
      const py = 0.08 + u * 0.56;
      const pz = s * Math.sin(th) * 0.48;
      d.position.set(px, py, pz);
      // 法线几乎压平：头顶毛片贴着 shell 云朵表面横躺，只做表面细绒——
      // 立起来的毛片平视是一圈竖刺（莫霍克），躺平才读成云朵蓬松
      normalVec.set(px, (py - 0.1) * 0.18, pz).normalize();
      d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normalVec);
      d.rotateZ(rand() * Math.PI * 2);
      const sc = 0.55 + rand() * 0.42;
      d.scale.set(sc, sc, 1);
      c.copy(C_IVORY).offsetHSL(0, 0, (rand() - 0.5) * 0.04);
    } else if (i < 260) {
      const side = i % 2 === 0 ? 1 : -1;
      const px = 0.18 + rand() * 0.26;
      const py = -0.18 + rand() * 0.18;
      const pz = side * (0.16 + rand() * 0.22);
      d.position.set(px, py, pz);
      normalVec.set(px, py, pz).normalize();
      d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normalVec);
      d.rotateZ(rand() * Math.PI * 2);
      const sc = 0.65 + rand() * 0.45;
      d.scale.set(sc, sc, 1);
      c.copy(C_BLUSH).lerp(C_CREAM, rand() * 0.45);
    } else {
      const ang = (rand() - 0.5) * Math.PI * 1.4;
      const rad = 0.14 + rand() * 0.12;
      const px = 0.42 + Math.cos(ang * 0.5) * 0.16 + (rand() - 0.5) * 0.06;
      const py = -0.18 + Math.sin(ang) * 0.09;
      const pz = Math.sin(ang) * rad;
      d.position.set(px, py, pz);
      normalVec.set(0.8, -0.3, pz).normalize();
      d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normalVec);
      d.rotateZ(rand() * Math.PI * 2);
      const sc = 0.42 + rand() * 0.36;
      d.scale.set(sc, sc, 1);
      c.copy(C_COCOA).lerp(C_COCOA_MID, rand() * 0.65);
    }
  });

  // E2. 左右波浪长耳毛束（每耳 260 片）
  for (const [earGroup, side] of [[rig.earL, 1], [rig.earR, -1]]) {
    spawnOrientedCards(earGroup, earLockPlane, earCardMat, 260, (i, d, c) => {
      const row = rand();
      const spreadX = (rand() - 0.5) * 0.46 * (0.65 + row * 0.55);
      const spreadZ = side * (0.04 + row * 0.24 + (rand() - 0.5) * 0.18);
      const py = 0.06 - row * 0.52;
      d.position.set(-0.06 + spreadX, py, spreadZ);
      d.rotation.set(
        side * (0.28 + row * 0.38 + (rand() - 0.5) * 0.28),
        (rand() - 0.5) * 1.4,
        -0.22 - row * 0.25 + (rand() - 0.5) * 0.35,
      );
      const scW = 0.85 + rand() * 0.65;
      const scH = 0.78 + rand() * 0.65;
      d.scale.set(scW, scH, 1);
      c.copy(C_CHAMPAGNE).lerp(C_EAR_DEEP, row * 0.55 + rand() * 0.25);
      if (row < 0.25) c.lerp(C_CREAM, 0.45);
    });
  }

  // E3. 躯干卷胸毛（640 片）
  spawnOrientedCards(rig.body, tuftPlane, tuftCardMat, 640, (i, d, c) => {
    const u = rand() * 2 - 1;
    const th = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const px = s * Math.cos(th) * 0.88;
    const py = u * 0.58 + (px > 0 ? px * 0.14 : 0);
    const pz = s * Math.sin(th) * 0.56;
    d.position.set(px, py, pz);
    normalVec.set(px * 0.7, py, pz).normalize();
    d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normalVec);
    d.rotateZ(rand() * Math.PI * 2);
    const sc = 0.95 + rand() * 0.85;
    d.scale.set(sc, sc, 1);
    c.copy(C_CREAM).lerp(C_IVORY, px > 0.2 ? 0.55 : rand() * 0.35);
    if (py < -0.25) c.lerp(C_CHAMPAGNE, 0.32);
  });

  // E4. 四腿喇叭毛靴（每腿 130 片）
  for (const legGroup of [rig.legFL, rig.legFR, rig.legBL, rig.legBR]) {
    spawnOrientedCards(legGroup, plumePlane, plumeCardMat, 130, (i, d, c) => {
      const t = rand();
      const ang = rand() * Math.PI * 2;
      const r = 0.15 + t * 0.085;
      const px = Math.cos(ang) * r;
      const py = -0.08 - t * 0.86;
      const pz = Math.sin(ang) * r;
      d.position.set(px, py, pz);
      d.rotation.set(
        Math.PI + (rand() - 0.5) * 0.55,
        ang + (rand() - 0.5) * 0.8,
        (rand() - 0.5) * 0.55,
      );
      const sc = 0.72 + t * 0.45 + rand() * 0.32;
      d.scale.set(sc, sc * 0.92, 1);
      // 提亮一档：腿毛在裙边阴影里只剩冷环境光，会读成蓝灰毛靴
      c.copy(C_CREAM).lerp(C_CHAMPAGNE, t * 0.45 + rand() * 0.18).offsetHSL(0, -0.02, 0.07);
    });
  }

  // E5. 羽扇尾巴（260 片）
  spawnOrientedCards(rig.tail, plumePlane, plumeCardMat, 260, (i, d, c) => {
    const t = rand();
    const ang = rand() * Math.PI * 2;
    const rad = 0.14 + Math.sin(t * Math.PI) * 0.22;
    const px = -0.18 + Math.cos(ang) * rad;
    const py = 0.08 + t * 0.58;
    const pz = Math.sin(ang) * rad;
    d.position.set(px, py, pz);
    normalVec.set(px - 0.05, py + 0.3, pz).normalize();
    d.quaternion.setFromUnitVectors(upVec, normalVec);
    d.rotateY(rand() * Math.PI * 2);
    const sc = 0.85 + rand() * 0.68;
    d.scale.set(sc, sc * 1.15, 1);
    c.copy(C_IVORY).lerp(C_CREAM, rand() * 0.55);
  });

  // ── 狗粮盆 + 水盆：几何在本模块建，挂返回对象的 bowls 上──────────
  // 陶瓷矮碗（口 0.42 / 底 0.26 / 高 0.16m，对 1.4m 的狗合适）：粮堆是
  // 几颗低模粒凑成的小山，水面一片微反光圆片。碗身打 userData.bowl 供
  // 点击 raycast 认领。
  const bowlsGroup = new THREE.Group();
  const bowlBodyGeo = new THREE.CylinderGeometry(0.21, 0.13, 0.16, 18);
  const bowlFootGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.03, 18);
  function buildBowl(x, z, glazeColor, inner) {
    const bowl = new THREE.Group();
    // 粗糙釉面：0.35 的高光在正午直射下会冲破 bloom 阈值（1.28），碗
    // 周围晕出一圈光斑——平涂画面里碗也不需要陶瓷高光
    const glaze = new THREE.MeshStandardMaterial({ color: glazeColor, roughness: 0.85 });
    const body = new THREE.Mesh(bowlBodyGeo, glaze);
    body.position.y = 0.11;
    // 不投影：小物体进阴影贴图会在裙边草地上产生亮斑伪影（实测全景机位
    // 两只碗各带一圈光晕，隐藏碗即消失）
    body.receiveShadow = true;
    const foot = new THREE.Mesh(bowlFootGeo, glaze);
    foot.position.y = 0.015;
    bowl.add(body, foot, inner);
    bowl.position.set(x, 0, z);
    bowl.rotation.y = rand() * Math.PI * 2;
    bowl.traverse((o) => { o.userData.bowl = inner.userData.bowl; });
    bowlsGroup.add(bowl);
    return bowl;
  }
  // 粮堆：5 颗棕色低模粒堆成小山
  {
    const kibbleMat = new THREE.MeshStandardMaterial({ color: '#8a5a34', roughness: 0.85 });
    const kibble = new THREE.Group();
    kibble.userData.bowl = 'food';
    const kGeo = new THREE.IcosahedronGeometry(0.05, 0);
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(kGeo, kibbleMat);
      const a = (i / 5) * Math.PI * 2;
      // 粮堆探出碗口（碗顶 0.19）：实心圆柱的顶面会把口内的东西盖住
      m.position.set(Math.cos(a) * 0.06 * (i % 2), 0.22 - (i === 0 ? 0.02 : 0) + rand() * 0.02, Math.sin(a) * 0.06 * (i % 2));
      m.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      m.scale.setScalar(0.9 + rand() * 0.5);
      kibble.add(m);
    }
    buildBowl(bowls?.food?.x ?? 1.35, bowls?.food?.z ?? 3.3, '#c96f4a', kibble);
  }
  // 水面：微反光圆片，略凸出碗口（碗顶 0.19）——低于口就被实心顶面盖住
  {
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(0.175, 20),
      new THREE.MeshStandardMaterial({
        color: '#7db4d8', roughness: 0.12, metalness: 0.1,
        emissive: new THREE.Color('#2a4a66'), emissiveIntensity: 0.35,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.205;
    water.userData.bowl = 'water';
    buildBowl(bowls?.water?.x ?? 2.15, bowls?.water?.z ?? 3.75, '#e8e4dc', water);
  }

  // ── 状态机 ──────────────────────────────────────────────────────
  // wrapper（estate.js 摆位/缩放）内部：rig.root 负责朝向与行走位移。
  // 碗的容器局部坐标要转成 wrapper 局部（wrapper 相对容器转了 facing、
  // 平移了 home）：wrapper 局部点 p_w 经 R_y(facing) 平移后到容器系，
  // 所以 p_w = R_y(−facing)·(p_c − home)，即 (x·c + z·s, −x·s + z·c)。
  const bowlLocal = {};
  {
    const c = Math.cos(-facing);
    const s = Math.sin(-facing);
    const conv = (p) => {
      const dx = p.x - home.x;
      const dz = p.z - home.z;
      return { x: c * dx + s * dz, z: -s * dx + c * dz };
    };
    bowlLocal.food = conv(bowls?.food ?? { x: 1.35, z: 3.3 });
    bowlLocal.water = conv(bowls?.water ?? { x: 2.15, z: 3.75 });
  }

  let state = 'idle';     // idle | walk | eat | water | trick
  let stateT = 0;         // 当前状态已进行秒数（截图路径 dt=0 不推进）
  let trickName = null;
  let walkPlan = null;    // { fx, fz, tx, tz, dur, kind: 'food'|'water'|'home' }
  let feedKind = null;    // 'food' | 'water'（eat/water 状态共用）
  let feedDur = 6;
  let idleClock = 0;
  let nextFeedAt = IDLE_FEED_DELAY[0] + rand() * (IDLE_FEED_DELAY[1] - IDLE_FEED_DELAY[0]);

  const wrapAngle = (a) => {
    let x = (a + Math.PI) % (Math.PI * 2);
    if (x < 0) x += Math.PI * 2;
    return x - Math.PI;
  };

  // 吃/喝的循环音效随状态统一收尾：凡是从 eat/water 离开都停声
  function setState(s) {
    if ((state === 'eat' || state === 'water') && s !== state) {
      stopSfx(feedKind === 'food' ? 'eat' : 'drink');
    }
    state = s;
    stateT = 0;
  }

  function beginWalk(tx, tz, kind) {
    const fx = rig.root.position.x;
    const fz = rig.root.position.z;
    const dist = Math.hypot(tx - fx, tz - fz);
    walkPlan = { fx, fz, tx, tz, dur: Math.max(dist / WALK_SPEED, 0.01), kind };
    setState('walk');
  }

  // 去碗边：站位取碗「靠家一侧」0.42 处，狗面朝碗低头正好够到碗口
  function goToBowl(kind) {
    feedKind = kind;
    const b = bowlLocal[kind];
    const len = Math.hypot(b.x, b.z) || 1;
    beginWalk(b.x - (b.x / len) * 0.42, b.z - (b.z / len) * 0.42, kind);
  }

  function goHome() {
    beginWalk(0, 0, 'home');
  }

  function startFeed() {
    setState(feedKind === 'food' ? 'eat' : 'water');
    const [lo, hi] = FEED_DUR[feedKind === 'food' ? 'eat' : 'water'];
    feedDur = lo + rand() * (hi - lo);
    playSfx(feedKind === 'food' ? 'eat' : 'drink', true);
  }

  function toIdle() {
    feedKind = null;
    trickName = null;
    walkPlan = null;
    idleClock = 0;
    nextFeedAt = IDLE_FEED_DELAY[0] + rand() * (IDLE_FEED_DELAY[1] - IDLE_FEED_DELAY[0]);
    setState('idle');
  }

  // 点击狗：打断一切，随机来一个把戏 + 汪汪 + 心心
  function click() {
    stopSfx('eat');
    stopSfx('drink');
    playSfx('bark');
    const names = Object.keys(TRICK_DUR);
    trickName = names[Math.floor(rand() * names.length)];
    walkPlan = null;
    setState('trick');
    spawnHearts();
  }

  // 点击碗：走去吃/喝（已经在去那只碗的路上就不重复起程）
  function feedAt(kind) {
    if (state === 'walk' && walkPlan?.kind === kind) return;
    goToBowl(kind === 'food' ? 'food' : 'water');
  }

  // ── 心心粒子池（点击反馈，头顶上浮渐隐）─────────────────────────
  const heartTex = createHeartTexture();
  const heartPool = [];
  for (let i = 0; i < 6; i++) {
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: heartTex, transparent: true, depthWrite: false, opacity: 0,
    }));
    spr.visible = false;
    spr.scale.setScalar(0.2);
    rig.root.add(spr);
    heartPool.push({ spr, life: 0 });
  }
  function spawnHearts() {
    let n = 3;
    for (const h of heartPool) {
      if (h.life > 0) continue;
      h.life = 0.9;
      h.spr.visible = true;
      h.spr.position.set(0.3 + rand() * 0.6, 2.0 + rand() * 0.4, (rand() - 0.5) * 0.7);
      if (--n <= 0) break;
    }
  }
  function heartsTick(dt) {
    for (const h of heartPool) {
      if (h.life <= 0) continue;
      h.life -= dt;
      if (h.life <= 0) {
        h.spr.visible = false;
        h.spr.material.opacity = 0;
        continue;
      }
      const p = h.life / 0.9;
      h.spr.position.y += dt * 0.4;
      h.spr.scale.setScalar(0.06 + p * 0.16);
      h.spr.material.opacity = Math.min(1, p * 1.6);
    }
  }

  // ── 姿态合成：每帧从站姿基线出发，按状态覆盖（复位式，不叠加）────
  function computePose(t) {
    // 基线（站姿定妆）
    rig.body.position.set(0, 0, 0);
    rig.body.rotation.set(0, 0, 0.05);
    rig.head.rotation.set(0, 0, -0.03);
    rig.head.position.set(0.84, 0.62, 0);
    rig.earL.rotation.set(0.2, 0, -0.44);
    rig.earR.rotation.set(-0.2, 0, -0.44);
    rig.tail.rotation.set(0, 0, 0.22);
    for (const lg of [rig.legFL, rig.legFR, rig.legBL, rig.legBR]) lg.rotation.set(0, 0, 0);
    rig.root.position.y = PAW_DROP;

    if (state === 'idle') {
      rig.body.position.y = Math.sin(t * 2.1) * 0.018;
      rig.body.rotation.z = 0.05 + Math.sin(t * 2.1 + 0.9) * 0.012;
      rig.tail.rotation.z = 0.22 + Math.sin(t * 5.4) * 0.19;
      rig.earL.rotation.z = -0.44 + Math.sin(t * 1.9) * 0.055;
      rig.earR.rotation.z = -0.44 + Math.cos(t * 1.6) * 0.055;
      rig.head.rotation.z = -0.03 + Math.sin(t * 0.85) * 0.035;
    } else if (state === 'walk') {
      const phase = stateT * 9;
      rig.legFL.rotation.z = Math.sin(phase) * 0.55;
      rig.legBR.rotation.z = Math.sin(phase) * 0.55;
      rig.legFR.rotation.z = Math.sin(phase + Math.PI) * 0.55;
      rig.legBL.rotation.z = Math.sin(phase + Math.PI) * 0.55;
      rig.body.position.y = Math.abs(Math.sin(phase)) * 0.025;
      rig.body.rotation.z = 0.05;
      rig.tail.rotation.z = 0.22 + Math.sin(t * 8) * 0.26;
      rig.earL.rotation.z = -0.44 + Math.sin(t * 7) * 0.09;
      rig.earR.rotation.z = -0.44 + Math.cos(t * 7) * 0.09;
    } else if (state === 'eat' || state === 'water') {
      // 前倾趴低：body 绕 Z 转把胸口压向碗口，前腿前伸撑地，头再自己低
      // 一截够到碗口（不贴地），啄食/舔水是不同频率的小点动
      const peck = state === 'water' ? 11 : 8.5;
      rig.body.rotation.z = -0.38;
      rig.body.position.y = -0.42;
      rig.head.rotation.z = -0.35 + Math.sin(stateT * peck) * 0.1;
      rig.legFL.rotation.z = -0.3;
      rig.legFR.rotation.z = -0.3;
      rig.legBL.rotation.z = 0.1;
      rig.legBR.rotation.z = 0.1;
      rig.tail.rotation.z = 0.22 + Math.sin(t * 4) * 0.15;
      rig.earL.rotation.z = -0.3;
      rig.earR.rotation.z = -0.3;
    } else if (state === 'trick') {
      const p = Math.min(stateT / TRICK_DUR[trickName], 1);
      const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      if (trickName === 'jump') {
        // 三连跳：正弦三峰，越跳越轻
        const h = Math.max(0, Math.sin(p * Math.PI * 3)) * (1 - p * 0.35);
        rig.root.position.y = PAW_DROP + h * 0.5;
        rig.earL.rotation.x = 0.2 + h * 0.5;
        rig.earR.rotation.x = -0.2 - h * 0.5;
        rig.tail.rotation.z = 0.22 + Math.sin(t * 14) * 0.35;
        const legTuck = h * 0.3;
        rig.legFL.rotation.z = legTuck;
        rig.legFR.rotation.z = legTuck;
        rig.legBL.rotation.z = -legTuck;
        rig.legBR.rotation.z = -legTuck;
        rig.body.rotation.x = h * 0.12;
      } else if (trickName === 'beg') {
        // 作揖：后腿坐地、双前爪举起抱拳
        const rise = ease;
        rig.body.rotation.z = 0.05 + rise * 0.42;
        rig.body.position.x = -rise * 0.18;
        rig.body.position.y = rise * 0.12 + Math.sin(t * 6) * 0.015 * rise;
        rig.legFL.rotation.z = rise * 1.25;
        rig.legFR.rotation.z = rise * 1.25;
        rig.tail.rotation.z = 0.22 + Math.sin(t * 10) * 0.3 * rise;
        rig.head.rotation.z = -0.03 - rise * 0.12;
      } else if (trickName === 'roll') {
        // 侧翻滚：绕体轴整一圈，四肢在半程张开
        rig.body.rotation.x = ease * Math.PI * 2;
        rig.body.position.y = Math.abs(Math.sin(p * Math.PI * 2)) * 0.07;
        rig.legFL.rotation.z = -0.9 * (1 - p);
        rig.legFR.rotation.z = -0.9 * (1 - p);
        rig.legBL.rotation.z = 0.9 * (1 - p);
        rig.legBR.rotation.z = 0.9 * (1 - p);
        rig.tail.rotation.z = 0.05;
      } else { // spin
        // 追尾转圈：原地自转两周，尾巴甩向外侧
        rig.body.rotation.y = ease * Math.PI * 2;
        rig.tail.rotation.set(0, -0.6, 0.22);
        rig.earL.rotation.z = -0.44 - 0.25;
        rig.earR.rotation.z = -0.44 - 0.25;
        rig.body.position.y = Math.sin(p * Math.PI) * 0.05;
      }
    }
  }

  // 调试锚点：CDP 探针按名字读骨骼动画读数
  rig.body.name = 'poodleBody';
  rig.tail.name = 'poodleTail';

  // 朝向与行走都归 rig.root 管（estate.js 只摆 wrapper 的位置和缩放）
  rig.root.rotation.y = facing;
  rig.root.position.y = PAW_DROP;
  rig.root.add(rig.body);

  // wrapper：爪底即 y=0，挂点直接放地面。脚下补一片柔和接地暗斑
  // （毛团底部的环境遮蔽感，与狗屋踏石同一语言）。
  const wrapper = new THREE.Group();
  wrapper.add(rig.root);
  const shadowMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 2.1),
    new THREE.MeshBasicMaterial({
      map: createSoftRadialTexture('rgba(46, 72, 22, 0.52)', 'rgba(46, 72, 22, 0.0)', 128),
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    }),
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.04;
  wrapper.add(shadowMesh);

  function tick(t, dt) {
    furU.uTime.value = t;
    if (dt > 0) stateT += dt;

    if (state === 'idle') {
      // 看门闹钟：到点自己去吃/喝（截图路径 dt=0，永远不触发）
      if (dt > 0) {
        idleClock += dt;
        if (idleClock > nextFeedAt) goToBowl(rand() < 0.5 ? 'food' : 'water');
        // 吃完回家的狗慢慢转回去接着望门口，不背对来客站着
        const dYaw = wrapAngle(facing - rig.root.rotation.y);
        rig.root.rotation.y += dYaw * Math.min(1, dt * 1.2);
      }
    } else if (state === 'walk') {
      const p = Math.min(stateT / walkPlan.dur, 1);
      rig.root.position.x = walkPlan.fx + (walkPlan.tx - walkPlan.fx) * p;
      rig.root.position.z = walkPlan.fz + (walkPlan.tz - walkPlan.fz) * p;
      // 朝向平滑转向前进方向；到位时对准终点朝向
      const dirYaw = Math.atan2(-(walkPlan.tz - walkPlan.fz), walkPlan.tx - walkPlan.fx);
      const dYaw = wrapAngle(dirYaw - rig.root.rotation.y);
      rig.root.rotation.y += dYaw * Math.min(1, dt * 6);
      if (p >= 1) {
        rig.root.rotation.y = dirYaw;
        if (walkPlan.kind === 'home') toIdle();
        else startFeed();
      }
    } else if (state === 'eat' || state === 'water') {
      if (dt > 0 && stateT >= feedDur) goHome();
    } else if (state === 'trick') {
      if (dt > 0 && stateT >= TRICK_DUR[trickName]) toIdle();
    }

    computePose(t);
    heartsTick(dt);
  }

  tick(0, 0);

  return {
    root: wrapper,
    bowls: bowlsGroup,
    tick,
    click,
    feedAt,
    getState: () => state,
  };
}
