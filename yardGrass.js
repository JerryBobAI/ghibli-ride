// 院子草坪：贴着 toon 管线的短草叶，铺在城墙内 72~141 的环带上。
//
// 借鉴 threejs-photo-10-demos/demos/04-grass 的三样东西：
//   1) 风 = 两个不同频率的正弦 + 低频阵风包络空间扫过。不是逐叶独立摇摆，
//      而是「一阵风浪」从场上扫过——草的「动」主要靠这个读出来；
//   2) 根深尖浅的颜色梯度，吉卜力草坡的双色画法；
//   3) 逆光透光——但色阶化：视线与太阳对穿时叶尖**跳**一档亮，
//      不做照片感的连续泛白（管线是平涂色阶，连续亮度会把色块打碎）。
// 不借的：真实感光照栈、全场铺草。院子环带两端顶在主堡与城墙上，
// 没有「草到哪里为止」的接缝问题，也就不需要近密远疏。
//
// 两处「塌缩」都动高度、不动 alpha：距离超过 120m 草高收零（巡航 330m
// 高度整片草等于不存在，一个像素都不该有），下雪时草被雪埋掉（uSnow）。
// 不透明材质免去排序，缩成零高度的三角形不产生片元。
import * as THREE from 'three';

const TAU = Math.PI * 2;

// ── 自包含的值噪声：铺草时的疏密/高矮只由它决定，与地形噪声无关 ──
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct = 3) {
  let s = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x * f, y * f) * amp;
    f *= 2.03; amp *= 0.5;
  }
  return s / (1 - Math.pow(0.5, oct));   // 振幅和归一到 0..1
}

// 避让清单（世界坐标 [x, z, 半径]）。坐标镜像 world.js §7 的院中摆件——
// 井 123°、草垛 232~250°、木桶群、菜圃 169~208°、晾衣绳两根杆、马厩 85°、
// 路边灯柱三根。改摆件位置时这里要跟着改。
// 起降台面（r=105 那扇空草坪）不避：台面是架空的木板，草长在板下面。
const KEEPOUTS = (() => {
  const at = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const list = [];
  list.push([...at(2.15, 116), 8.5]);                    // 井（yardBlock 6.5 + 余量）
  for (const [a, r] of [[4.35, 106], [4.95, 121], [3.75, 129]]) list.push([...at(a, r), 9]);
  for (let i = 0; i < 9; i++) {                          // 木桶与木箱
    list.push([...at(4.05 + (i % 3) * 0.17, 112 + Math.floor(i / 3) * 7), 3.2]);
  }
  for (const [a, r] of [[2.95, 92], [3.29, 103], [3.63, 114]]) list.push([...at(a, r), 12.5]);  // 菜圃
  {                                                      // 晾衣绳两根杆
    const [x, z] = at(5.30, 124);
    const ox = -Math.sin(5.30), oz = Math.cos(5.30);
    for (const s of [-1, 1]) list.push([x + ox * 7.2 * s, z + oz * 7.2 * s, 2]);
  }
  list.push([...at(1.48, 118), 17.5]);                   // 马厩（yardBlock 16.2 + 余量）
  for (const r of [74, 98, 126]) list.push([...at(Math.PI * 0.25 - 0.085, r), 2]);  // 灯柱
  return list;
})();

// ── 叶片几何：2 段条带，单位高度、根宽尖窄，着色器再按实例缩放 ──
function makeBladeGeometry() {
  const SEGS = 2;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= SEGS; i++) {
    const t = i / SEGS;
    const w = 1 - t * t * 0.92;   // 根 1.0 → 尖 0.08
    pos.push(-w, t, 0, w, t, 0);
  }
  for (let i = 0; i < SEGS; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const R_IN = 72;          // 主堡基座半对角 ≈68，再留 4m
const R_OUT = 141;        // 城墙内表面 ≈146，再留 5m
const ROAD_HALF = 8.5;    // 石路半宽 6.5 + 2m 硬边
const ROAD_FEATHER = 13;  // 路边草变稀的过渡带
const PAD_COLOR = 0x4e7d38;   // 草毯垫面/草根的暗绿

// 草毯垫面：环形暗绿面片，铺在草叶底下 3cm。草叶是加色系、不接光照，
// 地形的 meadow 底色又亮——亮底上稀疏草叶只会读成「脏点」。垫一层与
// 根色一致的暗绿，叶尖的亮才有对比，草密处暗根与垫面融为一体。
// 透明材质 + 双重淡出：
//   1) 相机距离淡出（180~320m）——巡航 330m 封面里垫面完全消失，
//      院子还是原来的亮色地形，封面构图不被草功能改动；
//   2) 内外圈边缘径向羽化——硬边读作「地毯边缘」，渐隐才是草长密了。
// 石板路面（顶 153.1）高于垫面，深度测试天然挡住垫面，不用开路洞。
// 冬季随 uSnow 淡出，露出地形的雪色顶点——草塌雪埋时垫面一起退场。
function buildPadMesh({ uSnow, heightAt }) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, R_OUT + 2, 0, TAU, false);
  const inner = new THREE.Path();
  inner.absarc(0, 0, R_IN - 2, 0, TAU, true);
  shape.holes.push(inner);
  const g = new THREE.ShapeGeometry(shape, 128);   // 外圆周长 ~900m，128 段弦弓高 <10cm，草盖得住
  g.rotateX(-Math.PI / 2);
  g.translate(0, heightAt(0, 0) - 0.03, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uSnow,
      uColor: { value: new THREE.Color(PAD_COLOR) },
    },
    vertexShader: /* glsl */ `
      precision highp float;
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uSnow;
      uniform vec3 uColor;
      varying vec3 vW;
      void main() {
        float r = length(vW.xz);
        float edge = smoothstep(${(R_IN - 3).toFixed(1)}, ${(R_IN + 3).toFixed(1)}, r)
                   * (1.0 - smoothstep(${(R_OUT - 4).toFixed(1)}, ${(R_OUT + 2).toFixed(1)}, r));
        float near = 1.0 - smoothstep(180.0, 320.0, distance(cameraPosition, vW));
        float a = edge * near * (1.0 - uSnow);
        if (a <= 0.003) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  return new THREE.Mesh(g, mat);
}

export function buildYardGrass({ rng, sunDir, uTime, uSnow, heightAt, roadA }) {
  // 密度是「草读作草」的第一决定因素：04-grass 是 112 根/m²（间距 ~9.5cm），
  // 叶尖互相搭接连成草的表面；环带 46000 m²，200 万根 ≈43 根/m²（间距 ~15cm），
  // 配合垫面暗底到「草毯」的门槛之上。再往上就是纯数量×渲染成本的线性交换。
  const COUNT = 2000000;

  const geo = makeBladeGeometry();
  const offsets = new Float32Array(COUNT * 3);
  const params = new Float32Array(COUNT * 3);   // [高度, 朝向兼风相位, 固有倾斜]
  const tints = new Float32Array(COUNT);

  let n = 0;
  let tries = 0;
  while (n < COUNT && tries < COUNT * 6) {
    tries++;
    // 环带上均匀采样：sqrt 插值半径平方
    const r = Math.sqrt(R_IN * R_IN + rng.next() * (R_OUT * R_OUT - R_IN * R_IN));
    const a = rng.range(0, TAU);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;

    let blocked = false;
    for (const [kx, kz, kr] of KEEPOUTS) {
      const dx = x - kx, dz = z - kz;
      if (dx * dx + dz * dz < kr * kr) { blocked = true; break; }
    }
    if (blocked) continue;

    // 石路：先硬避让，边上再按距离把密度衰减到 0——草贴着路缘石
    // 一刀切齐就是「地毯边缘」，渐稀的过渡带才是「草长到路边渐渐让路」。
    const perp = Math.abs(r * Math.sin(a - roadA));
    if (perp < ROAD_HALF) continue;
    const dn = fbm(x * 0.05, z * 0.05, 3);              // 0..1 疏密噪声
    const roadFade = Math.min(1, (perp - ROAD_HALF) / (ROAD_FEATHER - ROAD_HALF));
    const density = (0.42 + 0.58 * dn) * roadFade;
    if (rng.next() > density) continue;

    offsets[n * 3] = x;
    offsets[n * 3 + 1] = heightAt(x, z);                // 院内即 KEEP_Y，保持通用
    offsets[n * 3 + 2] = z;
    params[n * 3] = (0.26 + rng.next() * 0.20) * (0.8 + 0.5 * dn);   // 21~62cm，密处高
    params[n * 3 + 1] = rng.range(0, TAU);              // 朝向 = 风相位，一鱼两吃
    params[n * 3 + 2] = rng.range(-0.45, 0.45);
    // 斑块亮度：跟随疏密噪声，草坡才有「一块深一块浅」
    tints[n] = 0.9 + 0.24 * dn + rng.range(-0.05, 0.05);
    n++;
  }
  if (n < COUNT) {
    // 避让+疏密筛掉的部分不再补——instanceCount 收到实际数量即可
    geo.instanceCount = n;
  }

  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 3));
  geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1));

  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // uTime / uSnow / uSunDir 直接引用 world.js 的 uniform 对象：
    // main.js 每帧推进 uTime，applyClimate 改太阳方向，这里零接线。
    uniforms: {
      uTime,
      uSnow,
      uSunDir: { value: sunDir },
      uRoot: { value: new THREE.Color(PAD_COLOR) },  // 根部绿 = 垫面同色：密草的暗根沉进草毯底
      uTip: { value: new THREE.Color(0xaed377) },    // 尖部亮绿（比 meadowA 略亮）
      uWave: { value: new THREE.Color(0xc4e088) },   // 阵风扫过时叶尖跳的那一档
    },
    vertexShader: /* glsl */ `
      precision highp float;
      attribute vec3 aOffset;
      attribute vec3 aParams;
      attribute float aTint;
      uniform float uTime;
      uniform float uSnow;
      uniform vec3 uSunDir;
      varying float vY;
      varying float vTint;
      varying float vGlow;
      varying float vWave;

      void main() {
        float t = position.y;                 // 0 根 → 1 尖
        float bend = t * t;

        // 两处塌缩先算完，再决定这根草到底长多高
        float dist = distance(cameraPosition, aOffset);
        float collapse = (1.0 - smoothstep(120.0, 200.0, dist)) * (1.0 - uSnow);
        float h = aParams.x * collapse;
        // 退化片元丢到裁剪空间外（w=1，x=2 在裁剪体之外），不能写 w=0——
        // 透视除以零是未定义行为
        if (h <= 0.0001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

        float yaw = aParams.y;                // 叶片朝向：从正上方看下去每根
        float lean = aParams.z;               // 都有自己的方向，草坪才有碎边

        vec3 local = vec3(position.x * 0.03, t * h, 0.0);   // 全宽 6cm
        local.x += lean * bend * h * 0.55;

        // 风（借 04-grass）：双正弦小抖动 + 阵风波空间扫过。
        // 麦浪三要素都在 gust 这一项：波长 2π/|(0.55,0.34)| ≈ 9.8m——
        // 贴地视野里能同时看到两三个波峰；波速 0.9/0.64 ≈ 1.4 m/s——
        // 风推着浪走；gust² 让波峰比波谷宽不出一半，浪形才立得住。
        vec2 wp = aOffset.xz;
        float w1 = sin(wp.x * 0.55 + uTime * 1.35 + yaw * 2.1);
        float w2 = sin(wp.y * 0.42 - uTime * 0.95 + yaw * 3.3);
        float wave = w1 * 0.6 + w2 * 0.4;
        float gust = 0.5 + 0.5 * sin(dot(wp, vec2(0.55, 0.34)) - uTime * 0.9);
        gust *= gust;
        // 倒伏：波峰处叶尖横移过半身高，草「伏」下去而不是「晃」一下
        float sway = wave * (0.18 + gust * 1.6);
        local.x += sway * bend * h * 0.85;

        // 弯曲与摆动都在叶片自身平面里做，最后统一转到朝向
        float cy = cos(yaw), sy = sin(yaw);
        vec3 world = aOffset + vec3(local.x * cy - local.z * sy, local.y, local.x * sy + local.z * cy);

        vY = t;
        vTint = aTint;
        // 跳亮只留给近处：孤立的 1~2 像素草叶上，色阶的「一步」读作
        // 闪烁的亮噪点。边界放到 45~150m——收早了中景草叶只剩暗根色，
        // 会塌成一片灰绿断层（35~110 的旧边界就栽在这里）
        float near = 1.0 - smoothstep(45.0, 150.0, dist);
        // 亮带 = 波峰带：与倒伏共用同一份 gust，伏得最狠的那条草整条
        // 跳亮——麦浪的「浪」一半靠倒伏、一半靠这条移动的亮带
        vWave = gust * near;
        // 逆光透光（色阶化）：视线对穿太阳时叶尖**跳**到亮档，权重集中在上半段
        vec3 V = normalize(cameraPosition - world);
        float tr = max(dot(-V, normalize(uSunDir)), 0.0);
        vGlow = step(0.52, tr) * smoothstep(0.45, 0.9, t) * near;

        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uRoot;
      uniform vec3 uTip;
      uniform vec3 uWave;
      varying float vY;
      varying float vTint;
      varying float vGlow;
      varying float vWave;

      void main() {
        // 根深尖浅：平方让下半段整体压暗，亮色只留给尖部
        vec3 col = mix(uRoot, uTip, vY * vY);
        col *= vTint;
        // 风浪：波峰带叶尖跳一档亮。step 是有意的——平涂管线里
        // 连续亮度会自己变成一块渐变糊
        col = mix(col, uWave, step(0.5, vWave * max(vY, 0.001)) * 0.6);
        // 逆光透光：只加色不换底，亮度收在 0.7 以内防 bloom 拉白
        col += uTip * vGlow * 0.7;
        // 管线全程 linear HDR，sRGB encode 由末段 film pass 统一做
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;   // 环带绕城堡一整圈，包围球比视锥大，裁剪没有意义
  mesh.renderOrder = 0;
  const group = new THREE.Group();
  group.add(buildPadMesh({ uSnow, heightAt }));
  group.add(mesh);
  return group;
}
