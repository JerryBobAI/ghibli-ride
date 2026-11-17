// 院子草坪 v5：野草地（丛簇+高差参差）+ 定向麦浪 + 人迹痕迹。
//
// 借鉴 threejs-photo-10-demos/demos/04-grass 的三样东西：
//   1) 风 = 两个不同频率的正弦 + 低频阵风包络空间扫过。不是逐叶独立摇摆，
//      而是「一阵风浪」从场上扫过——草的「动」主要靠这个读出来；
//   2) 根深尖浅的颜色梯度，吉卜力草坡的双色画法；
//   3) 逆光透光——但色阶化：视线与太阳对穿时叶尖**跳**一档亮。
// v5 的三处定向改造：
//   - 倒伏改在世界坐标的固定下风向上（小抖动仍留叶平面内的碎动感）——
//     波峰一到全场朝同一方向伏，浪才是「涌」，不是各自乱抖；
//   - 草按「撮」撒：一撮 3~6 根从一个根散开，撮间露垫面——草地质感的
//     大头在丛生结构，均匀撒点读作「插上去的」；
//   - 高度跟撮走：撮基准 32~82cm、撮内 ±25%，高差参差是「野草地」
//     与「草坪」的分界线。
// 两处「塌缩」都动高度、不动 alpha：距离超过 120m 草高收零（巡航 330m
// 高度整片草等于不存在），下雪时草被雪埋掉（uSnow）。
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
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const R_IN = 72;          // 主堡基座半对角 ≈68，再留 4m
const R_OUT = 141;        // 城墙内表面 ≈146，再留 5m
const ROAD_HALF = 8.5;    // 石路半宽 6.5 + 2m 硬边
const ROAD_FEATHER = 13;  // 路边草变稀的过渡带
const PAD_COLOR = 0x3c652c;   // 草毯垫面/草根的暗绿——压暗读作草间阴影，露出不显秃

// 避让清单：[x, z, 硬半径, 软过渡]。硬半径内一根不长（物件 footprint），
// 软过渡带里草从 0 渐密——被人踩秃又慢慢长回来的边，边缘是参差的，
// 不是程序挖的精确圆。改摆件位置时这里要跟着改。
// 起降台面（r=105 那扇空草坪）不避：台面是架空的木板，草长在板下面。
const KEEPOUTS = (() => {
  const at = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const list = [];
  list.push([...at(2.15, 116), 5.0, 3.0]);            // 井：台 r4.5，取水踩秃的外沿
  for (const [a, r] of [[4.35, 106], [4.95, 121], [3.75, 129]]) {
    list.push([...at(a, r), 6.5, 2.0]);                // 草垛（垛 r5 + 倒伏圈）
  }
  for (let i = 0; i < 9; i++) {                        // 木桶与木箱
    list.push([...at(4.05 + (i % 3) * 0.17, 112 + Math.floor(i / 3) * 7), 2.2, 1.0]);
  }
  for (const [a, r] of [[2.95, 92], [3.29, 103], [3.63, 114]]) {
    list.push([...at(a, r), 9.5, 2.5]);                // 菜圃（圃 19×11 的外接近似）
  }
  {                                                    // 晾衣绳两根杆
    const [x, z] = at(5.30, 124);
    const ox = -Math.sin(5.30), oz = Math.cos(5.30);
    for (const s of [-1, 1]) list.push([x + ox * 7.2 * s, z + oz * 7.2 * s, 1.5, 0.5]);
  }
  list.push([...at(1.48, 118), 13.0, 2.5]);            // 马厩（footprint 24×15）
  for (const r of [74, 98, 126]) {
    list.push([...at(Math.PI * 0.25 - 0.085, r), 1.2, 0.6]);   // 灯柱
  }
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

// 草毯垫面：环形暗绿面片，铺在草叶底下 3cm。草叶是加色系、不接光照，
// 地形的 meadow 底色又亮——亮底上稀疏草叶只会读成「脏点」。垫一层与
// 根色一致的暗绿，叶尖的亮才有对比，草密处暗根与垫面融为一体。
// 透明材质 + 双重淡出：
//   1) 相机距离淡出（180~320m）——巡航 330m 封面里垫面完全消失，
//      院子还是原来的亮色地形，封面构图不被草功能改动；
//   2) 内外圈边缘径向羽化——硬边读作「地毯边缘」，渐隐才是草长密了。
// 石板路面（顶 153.1）高于垫面，深度测试天然挡住垫面，不用开路洞。
// 冬季随 uSnow 淡出，露出地形的雪色顶点——草塌雪埋时垫面一起退场。
// 垫面自带同尺度的明暗斑块：草是按撮撒的，撮间会露垫面，一块恒定色
// 的「绿纸」会从草缝里读出来——斑块让它读作「土皮」。
function buildPadMesh({ uSnow, heightAt, sun }) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, R_OUT + 2, 0, TAU, false);
  const inner = new THREE.Path();
  inner.absarc(0, 0, R_IN - 2, 0, TAU, true);
  shape.holes.push(inner);
  const g = new THREE.ShapeGeometry(shape, 128);   // 外圆周长 ~900m，128 段弦弓高 <10cm，草盖得住
  g.rotateX(-Math.PI / 2);
  g.translate(0, heightAt(0, 0) - 0.03, 0);
  const mat = makeGrassMaterial({ uSnow, sun });

  const pad = new THREE.Mesh(g, mat);
  // 同草叶：shadow.map 首帧才建，渲染前抓 texture
  feedShadowMap(pad, mat, sun);
  return pad;
}

// shadow.map 首帧才由 WebGLShadowMap 创建——渲染草前抓 texture，
// 抓到即撤（后续帧 uniform 已指向同一张图，不再比较）
function feedShadowMap(mesh, mat, sun) {
  if (!sun) return;
  mesh.onBeforeRender = () => {
    const tex = sun.shadow.map && sun.shadow.map.texture;
    if (tex && mat.uniforms.uShadowMap.value !== tex) {
      mat.uniforms.uShadowMap.value = tex;
    }
  };
}

// ── 草叶材质（院子/岸带两套 mesh 共用一个实例：uniform 相同，省一次编译）──
function makeGrassMaterial({ uSnow, sun }) {
  // texel 从 shadow.mapSize 派生：main.js 改分辨率时垫面 PCF 自动跟随，
  // 不再硬编码 4096 静默失配
  const shadowTexel = sun
    ? new THREE.Vector2(1 / sun.shadow.mapSize.x, 1 / sun.shadow.mapSize.y)
    : new THREE.Vector2(1 / 4096, 1 / 4096);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uSnow,
      uColor: { value: new THREE.Color(PAD_COLOR) },
      uShadowMap: { value: null },
      uShadowMatrix: { value: sun ? sun.shadow.matrix : new THREE.Matrix4() },
      uShadowTexel: { value: shadowTexel },
      uShadowOn: { value: sun ? 1 : 0 },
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
      uniform sampler2D uShadowMap;
      uniform vec2 uShadowTexel;
      uniform float uShadowOn;
      // 垫面的接影和草叶是同一套：矩阵从 sun.shadow.matrix 引用进来，
      // 深度是 RGBA 打包的，必须解包——漏了这两个声明这段 shader 直接编译失败，
      // 整块草毯垫面不渲染（只在 console 里留一行 undeclared identifier）。
      uniform mat4 uShadowMatrix;
      float unpackDepth(vec4 rgba) {
        return dot(rgba, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
      }
      varying vec3 vW;
      float phash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float pvnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = phash(i), b = phash(i + vec2(1.0, 0.0));
        float c = phash(i + vec2(0.0, 1.0)), d = phash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      void main() {
        float r = length(vW.xz);
        float edge = smoothstep(${(R_IN - 3).toFixed(1)}, ${(R_IN + 3).toFixed(1)}, r)
                   * (1.0 - smoothstep(${(R_OUT - 4).toFixed(1)}, ${(R_OUT + 2).toFixed(1)}, r));
        float near = 1.0 - smoothstep(180.0, 320.0, distance(cameraPosition, vW));
        float a = edge * near * (1.0 - uSnow);
        if (a <= 0.003) discard;
        // 两oct值噪声的明暗斑块，波长与草的疏密噪声同为 ~20m
        float m = 0.78 + 0.44 * (pvnoise(vW.xz * 0.05) * 0.67 + pvnoise(vW.xz * 0.11 + 13.0) * 0.33);
        // 接影（同草叶）：建筑投影落在地面也要落在这层「土皮」上，
        // 否则草叶有影、垫面没影，两层皮
        vec3 shade = vec3(1.0);
        if (uShadowOn > 0.5) {
          vec4 sc4 = uShadowMatrix * vec4(vW, 1.0);
          vec3 sc = sc4.xyz / sc4.w;
          if (sc.z < 1.0 && sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0) {
            float acc = 0.0;
            for (int i = 0; i < 3; i++) {
              for (int j = 0; j < 3; j++) {
                float d = unpackDepth(texture2D(uShadowMap, sc.xy + (vec2(float(i), float(j)) - 1.0) * uShadowTexel));
                acc += step(sc.z - 0.0004, d);
              }
            }
            float s = acc / 9.0;
            shade = mix(vec3(0.58, 0.64, 0.85) * 0.78, vec3(1.0), s);
          }
        }
        gl_FragColor = vec4(uColor * m * shade, a);
      }
    `,
  });
}

export function buildYardGrass({ rng, sunDir, uTime, uSnow, heightAt, roadA, sun, uHero, uHeroTrail, clumps: clumpsOpt }) {
  // 密度按「撮」组织：一撮 4~7 根从同一个根散开（散布半径 20cm），
  // 撮与撮之间露垫面。45 万撮 × 平均 5.5 根，疏密噪声与路/墙避让
  // 淘汰后实测 ~170 万根（MAX_BLADES 2.7M 留出余量），视觉密度
  // 比 200 万根均匀撒点高一档——丛生才是草地的读法。
  // 撮数按设备给：手机 GPU 的顶点预算撑不住 170 万根草（实测单帧
  // 6.8M 三角，占整帧 16.5M 的四成），降到一半后地面种草密度仍是
  // 每平米 18 根，贴地走看不出差别。
  const CLUMPS = Math.max(1, Math.round(clumpsOpt || 450000));
  const MAX_BLADES = CLUMPS * 6;

  const geo = makeBladeGeometry();
  const offsets = new Float32Array(MAX_BLADES * 3);
  const params = new Float32Array(MAX_BLADES * 4);   // [高, 朝向, 固有倾斜, 全宽]
  const tintHue = new Float32Array(MAX_BLADES * 2);  // [亮度, 冷暖(-1冷..1暖)]

  let n = 0;
  let tries = 0;
  let clumps = 0;
  while (clumps < CLUMPS && tries < CLUMPS * 8) {
    tries++;
    // 环带上均匀采样：sqrt 插值半径平方
    const r = Math.sqrt(R_IN * R_IN + rng.next() * (R_OUT * R_OUT - R_IN * R_IN));
    const a = rng.range(0, TAU);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;

    // 外缘羽化：贴 R_OUT 的 14m 内丢弃概率渐升至 75%——草带边缘渐稀
    // 成自然草缘，不是地毯的直切边（垫面 fragment 已有对应的渐淡）
    if (rng.next() < sstep(R_OUT - 14, R_OUT, r) * 0.75) continue;

    // 撮心硬避让：物件 footprint 内一根不长
    let blocked = false;
    for (const [kx, kz, kr] of KEEPOUTS) {
      const dx = x - kx, dz = z - kz;
      if (dx * dx + dz * dz < kr * kr) { blocked = true; break; }
    }
    if (blocked) continue;

    // 石路硬避让 + feather（撮级判定即可：根散布 24cm ≪ feather 带宽）
    const perp = Math.abs(r * Math.sin(a - roadA));
    if (perp < ROAD_HALF) continue;
    const dn = fbm(x * 0.05, z * 0.05, 3);              // 0..1 疏密噪声
    const roadFade = Math.min(1, (perp - ROAD_HALF) / (ROAD_FEATHER - ROAD_HALF));

    // 贴墙/贴主堡脚的草矮而稀：风小、背阴、人扫——「剪草机线」的解法
    // 是渐变不是断掉
    const edgeFade = 0.35 + 0.65 * Math.min(sstep(R_IN, R_IN + 10, r), 1 - sstep(R_OUT - 11, R_OUT, r));
    const clumpH = (0.32 + rng.next() * 0.50) * (0.8 + 0.5 * dn) * edgeFade;   // 撮基准 32~82cm
    const clumpTint = 0.9 + 0.24 * dn;
    // 冷暖斑块（波长 ~50m）+ 贴墙偏冷：全场一个色相读作「绿漆」。
    // 幅度 2.2——俯瞰（飞行主视角）靠簇级低频色斑读出「成片」的团块感，
    // 幅度太小整带就是一层均匀的叶级高频磨砂
    const clumpHue = (fbm(x * 0.02 + 7.7, z * 0.02 + 3.1, 2) - 0.5) * 2.2 - sstep(118, R_OUT, r) * 0.45;
    const blades = 4 + Math.floor(rng.next() * 4);      // 一撮 4~7 根
    if (n + blades > MAX_BLADES) break;                 // 容量兜底：TypedArray 越界写被静默丢弃
    clumps++;

    for (let b = 0; b < blades; b++) {
      const br = Math.sqrt(rng.next()) * 0.26, ba = rng.range(0, TAU);
      const bx = x + Math.cos(ba) * br, bz = z + Math.sin(ba) * br;

      // 根级软避让：过渡带里密度从 0 渐升——洞的边缘是参差的
      let density = (0.42 + 0.58 * dn) * roadFade;
      let skip = false;
      for (const [kx, kz, kr, ks] of KEEPOUTS) {
        const dx = bx - kx, dz = bz - kz;
        const d2 = dx * dx + dz * dz;
        if (d2 < kr * kr) { skip = true; break; }
        const krOut = kr + ks;
        if (d2 < krOut * krOut) density *= (Math.sqrt(d2) - kr) / ks;
      }
      if (skip || rng.next() > density) continue;

      offsets[n * 3] = bx;
      offsets[n * 3 + 1] = heightAt(bx, bz);
      offsets[n * 3 + 2] = bz;
      params[n * 4] = clumpH * (0.75 + rng.next() * 0.5);          // 撮内 ±25% 高差
      params[n * 4 + 1] = rng.range(0, TAU);                       // 朝向 = 风相位，一鱼两吃
      params[n * 4 + 2] = rng.range(-0.8, 0.8);                    // 固有倾斜（大值=镰刀感）
      params[n * 4 + 3] = 0.04 + rng.next() * 0.05;                // 全宽 4~9cm
      tintHue[n * 2] = clumpTint + rng.range(-0.05, 0.05);
      tintHue[n * 2 + 1] = clumpHue + rng.range(-0.1, 0.1);
      n++;
    }
  }
  if (n < MAX_BLADES) {
    geo.instanceCount = n;   // 撒不满不补：instanceCount 收实际数量
  }

  // 撒不满时把数组裁到实际长度再挂属性。InstancedBufferAttribute 保存的是
  // 整块 ArrayBuffer 的视图，不裁的话没用上的那一截会跟着页面活到关闭——
  // 岸带草实测分配 134MB、实际只用 33MB，剩下 101MB 是纯占位。iOS 上
  // 页面内存是有硬上限的，这种占位就是「莫名其妙整页被杀」的来源之一。
  const used = n < MAX_BLADES;
  const aOff = used ? offsets.slice(0, n * 3) : offsets;
  const aPar = used ? params.slice(0, n * 4) : params;
  const aTin = used ? tintHue.slice(0, n * 2) : tintHue;

  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOff, 3));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(aPar, 4));
  geo.setAttribute('aTintHue', new THREE.InstancedBufferAttribute(aTin, 2));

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
      uWave: { value: new THREE.Color(0xc4e088) },   // 阵风扫过时波峰带跳的那一档
      // 阴影四件套：map 首帧才建（onBeforeRender 延迟抓），matrix 引用
      // sun.shadow.matrix 对象本身——three 每帧原地改写，uniform 自动跟随
      uShadowMap: { value: null },
      uShadowMatrix: { value: sun ? sun.shadow.matrix : new THREE.Matrix4() },
      uShadowTexel: { value: new THREE.Vector2(1 / 4096, 1 / 4096) },
      uShadowOn: { value: sun ? 1 : 0 },
      // 主角位置（引用 world.js WU.uHero，main.js 每帧 copy bird.position）
      uHero: uHero || { value: new THREE.Vector3(0, -9999, 0) },
      // 拨草拖尾：world.js WU.uHeroTrail，heroTick 每帧推进权重衰减。
      // 必须显式进 uniforms —— ShaderMaterial 不会自动从 shader 里
      // 声明的名字补 uniform，漏了就是「未绑定默认 0」静默失效
      uHeroTrail: uHeroTrail || {
        value: Array.from({ length: 12 }, () => new THREE.Vector4(0, -9999, 0, 0)),
      },
    },
    vertexShader: /* glsl */ `
      precision highp float;
      attribute vec3 aOffset;
      attribute vec4 aParams;
      attribute vec2 aTintHue;
      uniform float uTime;
      uniform float uSnow;
      uniform vec3 uSunDir;
      uniform mat4 uShadowMatrix;
      uniform vec3 uHero;
      uniform vec4 uHeroTrail[12];          // xyz=历史落点 w=权重(1新→0消)
      varying float vY;
      varying float vTint;
      varying float vHue;
      varying float vGlow;
      varying float vWave;
      varying vec4 vShadowCoord;

      void main() {
        float t = position.y;                 // 0 根 → 1 尖
        float bend = t * t;
        float h = aParams.x;
        float yaw = aParams.y;                // 叶片朝向：从正上方看下去每根
        float lean = aParams.z;               // 都有自己的方向，草坪才有碎边
        float width = aParams.w;

        // 两处塌缩先算完，再决定这根草到底长多高。
        // 塌缩带外推到 160~260：院带直径 140m，站在一头看另一头恰好
        // 落进旧的 120 起收区——画面中景出现「草越长越秃」的滑动带。
        // 160 内满高后全院读作连续草毯；巡航 330m 依旧完全塌缩
        float dist = distance(cameraPosition, aOffset);
        float collapse = (1.0 - smoothstep(160.0, 260.0, dist)) * (1.0 - uSnow);
        if (h * collapse <= 0.0001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        h *= collapse;

        // 主角脚边压矮：0.5~1.6m 渐变压到 30%——草没过脚踝而不是半身，
        // 主角站在任何草里都读得清（旷野之息的草只到林克膝盖）。根部
        // 位置判定——压的是「长在主角脚边的草」，与倒伏无关
        float heroNear = (1.0 - smoothstep(0.5, 1.6, distance(aOffset.xz, uHero.xz)))
                       * (1.0 - smoothstep(2.0, 6.0, abs(uHero.y - aOffset.y)));
        h *= mix(1.0, 0.3, heroNear);

        vec3 local = vec3(position.x * (width * 0.5), t * h, 0.0);
        local.x += lean * bend * h * 0.55;    // 固有倾斜：±0.8 的镰刀感

        // 风（借 04-grass）：双正弦波 + 阵风波空间扫过。
        // 麦浪三要素都在 gust 这一项：波长 2π/|(0.55,0.34)| ≈ 9.8m——
        // 贴地视野里能同时看到两三个波峰；波速 1.6/0.646 ≈ 2.5 m/s——
        // 慢速大位移会读成「海底涌浪、地面在起伏」；风推草伏要的是
        // 快扫过、浅倒伏：高度场不动，动的是倒伏角和亮带。
        vec2 wp = aOffset.xz;
        float w1 = sin(wp.x * 0.55 + uTime * 2.0 + yaw * 2.1);
        float w2 = sin(wp.y * 0.42 - uTime * 1.4 + yaw * 3.3);
        float wave = w1 * 0.6 + w2 * 0.4;
        float gust = 0.5 + 0.5 * sin(dot(wp, vec2(0.55, 0.34)) - uTime * 1.6);
        gust *= gust;
        // 小抖动留在叶片自身平面里：高频碎动的方向随机才自然
        local.x += wave * 0.12 * bend * h;

        // 弯曲与摆动都在叶片自身平面里做，最后统一转到朝向
        float cy = cos(yaw), sy = sin(yaw);
        vec3 world = aOffset + vec3(local.x * cy, local.y, local.x * sy);

        // 大倒伏在世界坐标的下风向上：波峰一到，全场朝同一方向伏——
        // 这是「涌」和「抖」的分界线。幅度收在 0.75：叶尖最多伏到 ~40°，
        // 草面的视觉高度场基本不塌——「躺平」才是海水感的根
        world.xz += vec2(0.851, 0.526) * (gust * 0.75 * bend * h);

        // 主角拨草：当前点保证站立时草持续分开；trail 12 点是走过留下
        // 的痕迹（权重 JS 端每帧衰减，~2s 弹回）——真实麦田的倒伏痕迹
        // 不会瞬时消失。bend 权重让根不动尖动——草被「拨开」不是「消失」。
        // y 门控 2~6m：行走贴地生效，飞过草地上空天然不激活
        vec2 pushAcc = vec2(0.0);
        float pushW = 0.0;
        {
          vec2 hd = world.xz - uHero.xz;
          float heroD = length(hd);
          float p = (1.0 - smoothstep(0.7, 2.2, heroD))
                  * (1.0 - smoothstep(2.0, 6.0, abs(uHero.y - aOffset.y)));
          if (p > 0.001) { pushAcc += (hd / max(heroD, 0.05)) * p * p; pushW += p * p; }
        }
        for (int i = 0; i < 12; i++) {
          vec4 ht = uHeroTrail[i];
          if (ht.w < 0.02) continue;
          vec2 td = world.xz - ht.xz;
          float tD = length(td);
          float p = (1.0 - smoothstep(0.7, 2.2, tD)) * ht.w
                  * (1.0 - smoothstep(2.0, 6.0, abs(ht.y - aOffset.y)));
          if (p > 0.001) { pushAcc += (td / max(tD, 0.05)) * p * p; pushW += p * p; }
        }
        if (pushW > 0.001) {
          pushW = min(pushW, 1.3);
          vec2 away = normalize(pushAcc);
          // yaw 做伪随机：每根草响应强度不同——摊掉「完美放射」的人工感
          float k = pushW * bend * h * (0.75 + 0.5 * fract(yaw * 7.13));
          world.xz += away * (k * 1.5);
          world.y -= k * 0.72;
        }

        vY = t;
        vTint = aTintHue.x;
        vHue = aTintHue.y;
        // 跳亮只留给近处：孤立的 1~2 像素草叶上，色阶的「一步」读作
        // 闪烁的亮噪点。边界放到 45~180m——收早了中景草叶只剩暗根色，
        // 会塌成一片灰绿断层（35~110 的旧边界就栽在这里）；塌缩外推
        // 到 160 后，180~260 的远处新草叶把跳亮压死防闪烁
        float near = 1.0 - smoothstep(45.0, 180.0, dist);
        // 亮带 = 波峰带：与倒伏共用同一份 gust，伏得最狠的那条草整条
        // 跳亮——麦浪的「浪」一半靠倒伏、一半靠这条移动的亮带
        vWave = gust * near;
        // 逆光透光（色阶化）：视线对穿太阳时叶尖**跳**到亮档，权重集中在上半段
        vec3 V = normalize(cameraPosition - world);
        float tr = max(dot(-V, normalize(uSunDir)), 0.0);
        vGlow = step(0.52, tr) * smoothstep(0.45, 0.9, t) * near;

        vShadowCoord = uShadowMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uRoot;
      uniform vec3 uTip;
      uniform vec3 uWave;
      uniform sampler2D uShadowMap;
      uniform vec2 uShadowTexel;
      uniform float uShadowOn;
      varying float vY;
      // three 的 shadowmap 存 RGBA 打包深度（MeshDepthMaterial+RGBADepthPacking），
      // .r 直接当深度比是错的——必须先解包
      float unpackDepth(vec4 rgba) {
        return dot(rgba, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
      }
      varying float vTint;
      varying float vHue;
      varying float vGlow;
      varying float vWave;
      varying vec4 vShadowCoord;

      void main() {
        // 根深尖浅：平方让下半段整体压暗，亮色只留给尖部
        vec3 col = mix(uRoot, uTip, vY * vY);
        col *= vTint;
        // 风浪：波峰带叶尖跳一档亮。step 是有意的——平涂管线里
        // 连续亮度会自己变成一块渐变糊
        col = mix(col, uWave, step(0.5, vWave * max(vY, 0.001)) * 0.6);
        // 逆光透光：只加色不换底，亮度收在 0.7 以内防 bloom 拉白
        col += uTip * vGlow * 0.7;
        // 冷暖空间叙事：向阳斑块偏暖（黄绿）、贴墙阴角偏冷（蓝绿），
        // ±10% 的偏移刚好读出「光照有方向」，又不破坏平涂色块
        vec3 warm = col * vec3(1.10, 1.04, 0.84);
        vec3 cool = col * vec3(0.86, 1.00, 1.12);
        col = mix(col, cool, clamp(-vHue, 0.0, 1.0) * 0.5);
        col = mix(col, warm, clamp(vHue, 0.0, 1.0) * 0.5);

        // 接影：采样 sun 的 shadowmap（4096² 盖全城 ≈ 63cm/texel）。
        // 草叶不 castShadow，比较对象只有建筑/树——无自遮挡 acne，
        // bias 只防接地边缘漏。3×3 PCF 把粗 texel 化成吉卜力风的软边。
        // 阴影色偏冷紫压暗（0.80），压在亮带之后——影子里浪也跟着暗
        float s = 1.0;
        if (uShadowOn > 0.5) {
          vec3 sc = vShadowCoord.xyz / vShadowCoord.w;
          if (sc.z < 1.0 && sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0) {
            float acc = 0.0;
            for (int i = 0; i < 3; i++) {
              for (int j = 0; j < 3; j++) {
                float d = unpackDepth(texture2D(uShadowMap, sc.xy + (vec2(float(i), float(j)) - 1.0) * uShadowTexel));
                acc += step(sc.z - 0.0004, d);
              }
            }
            s = acc / 9.0;
          }
          vec3 shade = vec3(0.58, 0.64, 0.85) * 0.78;
          // 叶尖少压暗一半：暗部保留草叶轮廓层次——否则阴影 × 垫面压暗
          // 双重叠加后糊成「暗绿平地」，草在影子里就没影了
          col *= mix(vec3(1.0), shade, (1.0 - s) * (1.0 - vY * vY * 0.5));
        }
        // 管线全程 linear HDR，sRGB encode 由末段 film pass 统一做
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;   // 环带绕城堡一整圈，包围球比视锥大，裁剪没有意义
  mesh.renderOrder = 0;
  feedShadowMap(mesh, mat, sun);
  const group = new THREE.Group();
  group.add(buildPadMesh({ uSnow, heightAt, sun }));
  group.add(mesh);
  return { group, mat };
}

// ── 岸带草：湖岸贴水草坡（河岸草已移除，见 traceShoreline 尾注）──
// 不做垫面（地形本身就是草色）；草长在岸线向外 0.5~14m 的窄带上，
// 靠水最近处让岸沙先露头。撒点不用全球 rejection（岸带只占全球面积
// 0.1%，命中率高不了）——直接沿等高线追踪：湖按湖心射线，二分找
// heightAt 上穿点，得到岸线后在切向铺撮。

// 从 (x0,z0) 沿 (dx,dz) 步进，找 heightAt 首个 ≥ SHORE_Y 的位置。
// 起点必须已在水下。粗扫 + 二分收敛，返回岸点或 null。
function marchShore(heightAt, x0, z0, dx, dz, rMax, step) {
  for (let r = step; r <= rMax; r += step) {
    if (heightAt(x0 + dx * r, z0 + dz * r) >= 0.45) {
      let lo = r - step, hi = r;
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) / 2;
        if (heightAt(x0 + dx * mid, z0 + dz * mid) < 0.45) lo = mid; else hi = mid;
      }
      const rHit = (lo + hi) / 2;
      return { x: x0 + dx * rHit, z: z0 + dz * rHit };
    }
  }
  return null;
}

function traceShoreline(heightAt, LAKE) {
  const shore = [];
  // 湖：2048 个方向从湖心向外扫。r=470 起点必在湖盆（噪声最大扭曲
  // 1.2×380=456 就全水深）；r=1400 必上岸（基础地形 ≥8m）
  const N_DIR = 2048;
  for (let i = 0; i < N_DIR; i++) {
    const a = (i / N_DIR) * TAU;
    const dx = Math.cos(a), dz = Math.sin(a);
    const hit = marchShore(heightAt, LAKE.x, LAKE.z, dx, dz, 1400, 24);
    if (!hit) continue;
    shore.push({ ...hit });
  }
  // 切向 = 相邻岸点连线，法向 = 切向旋转 90° 后朝远离湖心的一侧。
  // along = 本点到下一点的段长（撒撮时在段内铺满）
  for (let i = 0; i < shore.length; i++) {
    const p = shore[i], q = shore[(i + 1) % shore.length];
    let tx = q.x - p.x, tz = q.z - p.z;
    const L = Math.hypot(tx, tz) || 1;
    tx /= L; tz /= L;
    const nx = p.x - LAKE.x, nz = p.z - LAKE.z;
    const nl = Math.hypot(nx, nz) || 1;
    let n1 = tz, n2 = -tx;                       // 切向的两个垂直候选
    if (n1 * (nx / nl) + n2 * (nz / nl) < 0) { n1 = -n1; n2 = -n2; }
    p.tx = tx; p.tz = tz;
    p.nx = n1; p.nz = n2;
    p.along = (i === shore.length - 1)
      ? Math.hypot(shore[0].x - p.x, shore[0].z - p.z)
      : L;
  }
  // 河岸不撒草：岸坡陡、水线乱，玩家很难降落到河边——草没有落地玩法
  // 价值，纯飞行背景又读不出（14m 窄条 / 28m 加宽都试过，中距离读成
  // 碎屑）。预算省下来全给湖岸。
  return shore;
}

export function buildShoreGrass({ rng, heightAt, sun, mat, lake, density = 1 }) {
  const shore = traceShoreline(heightAt, lake);

  // 预算：湖岸 ~5.5 撮/m² × 14m 带（岸带 5.9 万 m²，gate 前 ≈ 32.5 万撮），
  // 疏密 gate 淘汰后 ~100 万根。260m 外塌缩兜底，巡航帧率与院子同构
  const CLUMPS = 620000;
  const MAX_BLADES = CLUMPS * 6;
  const BAND = 14;           // 草带宽度（岸线向外）
  const DEN = Math.max(0.05, Math.min(1, density));   // 逐点密度系数（按设备给）
  const geo = makeBladeGeometry();
  const offsets = new Float32Array(MAX_BLADES * 3);
  const params = new Float32Array(MAX_BLADES * 4);
  const tintHue = new Float32Array(MAX_BLADES * 2);

  let n = 0;
  for (const p of shore) {
    // 每岸点在自己段长 × 带宽的矩形里铺撮；sqrt 采样让撒点沿带面均匀。
    // 密度只能在**逐点撮数**上降：MAX_BLADES 是容量兜底，loop 撞上它直接
    // break，岸线会在某一处硬生生断掉——那是一条没草的岸，不是稀疏的岸。
    const perPoint = Math.max(1, Math.round(5.5 * p.along * BAND * DEN));
    for (let k = 0; k < perPoint; k++) {
      const at = rng.next() * p.along;
      const d = 0.5 + Math.sqrt(rng.next()) * (BAND - 0.5);
      const bx = p.x + p.tx * at + p.nx * d;
      const bz = p.z + p.tz * at + p.nz * d;

      // 疏密噪声 + 外缘羽化（带外缘 6→14m 密度降到 20%——草缘渐稀，
      // 不是地毯边）+ 靠水 1.2m 内让岸沙露头（草从水线外一点长起）
      const dn = fbm(bx * 0.02 + 3.3, bz * 0.02 + 9.1, 3);
      const gate = (0.42 + 0.58 * dn) * (1 - sstep(6, BAND, d) * 0.8);
      if (rng.next() > gate) continue;

      const clumpH = (0.26 + rng.next() * 0.34) * (0.8 + 0.5 * dn);  // 岸边草矮一档
      const clumpTint = 0.9 + 0.24 * dn;
      const clumpHue = (fbm(bx * 0.02 + 7.7, bz * 0.02 + 3.1, 2) - 0.5) * 2.2;
      const blades = 4 + Math.floor(rng.next() * 4);
      if (n + blades > MAX_BLADES) break;

      for (let b = 0; b < blades; b++) {
        const br = Math.sqrt(rng.next()) * 0.26, ba = rng.range(0, TAU);
        const rx = bx + Math.cos(ba) * br, rz = bz + Math.sin(ba) * br;
        offsets[n * 3] = rx;
        offsets[n * 3 + 1] = heightAt(rx, rz);
        offsets[n * 3 + 2] = rz;
        params[n * 4] = clumpH * (0.75 + rng.next() * 0.5);
        params[n * 4 + 1] = rng.range(0, TAU);
        params[n * 4 + 2] = rng.range(-0.8, 0.8);
        params[n * 4 + 3] = 0.04 + rng.next() * 0.05;
        tintHue[n * 2] = clumpTint + rng.range(-0.05, 0.05);
        tintHue[n * 2 + 1] = clumpHue + rng.range(-0.1, 0.1);
        n++;
      }
    }
  }
  if (n === 0) return new THREE.Group();

  // 同 buildYardGrass：裁到实际长度，别让没用到的那几千万字节陪着页面活。
  // 这里原来是 subarray——视图更便宜，但底层 ArrayBuffer 一分不省。
  const inst = geo;
  inst.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets.slice(0, n * 3), 3));
  inst.setAttribute('aParams', new THREE.InstancedBufferAttribute(params.slice(0, n * 4), 4));
  inst.setAttribute('aTintHue', new THREE.InstancedBufferAttribute(tintHue.slice(0, n * 2), 2));

  const mesh = new THREE.Mesh(inst, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  feedShadowMap(mesh, mat, sun);

  const group = new THREE.Group();
  group.add(mesh);
  return group;
}
