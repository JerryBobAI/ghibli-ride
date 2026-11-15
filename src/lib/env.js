// 程序化天空与 IBL —— 不依赖任何外部 HDR 资源，PMREM 从天空球现场生成。
import * as THREE from 'three';

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform float uSunIntensity;
  uniform float uHaze;
  uniform float uStars;
  uniform vec3 uHorizonGlow;
  uniform float uGlowHeight;
  uniform float uCloud;
  uniform vec3 uCloudColor;
  uniform float uStarAllSky;

  // 三维整数格 hash：星星不能用 uv/球坐标分格，否则天顶扎堆、经线出现缝
  float hash31(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(0.3183099, 0.3678794) + vec2(0.71, 0.113));
    p *= 17.0;
    return fract(p.x * p.y * (p.x + p.y));
  }

  // 值噪声 + 四层 fbm：云的形态必须是低频连续场，纯 hash 会给出一片电视雪花
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm2(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.07; a *= 0.5; }
    return s;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;
    float t = clamp(h, 0.0, 1.0);
    // 天空渐变：地平线偏白、天顶偏蓝，用 pow 控制过渡
    vec3 col = mix(uHorizon, uZenith, pow(t, 0.42));
    // 地平线雾霾带
    col = mix(col, uHorizon * 1.04, exp(-abs(h) * (8.0 + uHaze * 12.0)) * 0.55);
    // 地面半球（smoothstep 的 edge0 必须小于 edge1，反向要取补）
    col = mix(col, uGround, 1.0 - smoothstep(-0.12, 0.0, h));

    // 城市光污染：贴着地平线的暖色辉光，向上指数衰减
    if (uGlowHeight > 0.0) {
      col += uHorizonGlow * exp(-max(h, 0.0) * uGlowHeight);
    }

    // 云层：把方向投影到一块「无限远的水平云板」上（uv = dir.xz / dir.y），
    // 这是唯一能让云有正确透视的投影——按球坐标铺会在地平线附近挤成一条。
    if (uCloud > 0.0) {
      // 分母加常数而不是夹 dir.y：夹会在地平线处出折角，加常数则平滑地
      // 把云压向地平线（远景云的透视），且全程不会爆炸
      float n = fbm2(dir.xz / (0.45 + t) * 5.5 + vec2(4.1, 2.7));
      float cover = smoothstep(0.44, 0.78, n);
      float fade = smoothstep(0.0, 0.05, h);
      float shade = 0.55 + 0.60 * smoothstep(0.42, 0.95, n);
      // 朝阳一侧的云边被染暖：云的体积感全靠这一圈逆光
      float sc2 = max(dot(dir, normalize(uSunDir)), 0.0);
      vec3 cc = uCloudColor * shade + uSunColor * pow(sc2, 10.0) * 0.30;
      col = mix(col, cc, cover * fade * uCloud);
    }

    // 星空：每个三维格子里最多一颗星，按格 hash 决定有无、亮度、冷暖
    if (uStars > 0.0) {
      vec3 q = dir * 130.0;
      vec3 id = floor(q);
      vec3 f = fract(q) - 0.5;
      vec3 c = vec3(hash31(id + 1.7), hash31(id + 3.1), hash31(id + 5.3)) - 0.5;
      float dens = hash31(id + 9.1);
      float core = smoothstep(0.15, 0.0, length(f - c * 0.55));
      float mag = step(0.94, dens);
      float bright = 0.22 + 0.78 * pow(hash31(id + 2.3), 3.0);
      // 只在地平线附近淡出即可：深空场景的相机常常整体朝下（俯视星系盘），
      // 卡 0.02~0.10 会把整个画面判进地平线以下，一颗星都看不到
      float above = mix(smoothstep(-0.05, 0.02, h), 1.0, uStarAllSky);
      float warm = step(0.93, hash31(id + 7.7));
      vec3 tint = mix(vec3(0.92, 0.95, 1.0), vec3(1.0, 0.80, 0.60), warm);
      col += tint * core * mag * bright * above * uStars;
    }

    // 注意：禁用 pow(sd, 大指数)。背光面 sd=0 时部分后端会出 NaN，
    // 经 bloom 扩散成整片黑色。exp2(-(1-sd)*k) 等价且全程有限。
    float sd = clamp(dot(dir, normalize(uSunDir)), 0.0, 1.0);
    float disk = smoothstep(0.99955, 0.99992, sd);
    float glow = exp2(-(1.0 - sd) * 90.0);
    float halo = exp2(-(1.0 - sd) * 10.0);
    col += uSunColor * disk * uSunIntensity;
    col += uSunColor * glow * uSunIntensity * 0.22;
    col += uSunColor * halo * uSunIntensity * 0.03;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSky(renderer, opts = {}) {
  const {
    sunDir = [0.35, 0.28, -0.9],
    sunColor = [1.0, 0.86, 0.68],
    sunIntensity = 6.0,
    zenith = [0.11, 0.24, 0.45],
    horizon = [0.55, 0.66, 0.78],
    ground = [0.16, 0.15, 0.14],
    haze = 0.45,
    sigma = 0.03,
    // 夜景可选：星星强度 0~1、地平线光污染色、辉光衰减高度（0 关闭）
    stars = 0,
    horizonGlow = [0, 0, 0],
    glowHeight = 0,
    // 云量 0~1 与云底色；默认 0，其他场景的天空保持不变
    cloud = 0,
    cloudColor = [0.62, 0.62, 0.66],
    // 深空场景没有地面：相机常常整体俯视，按地平线裁星会一颗不剩
    starsAllSky = false,
  } = opts;

  const uniforms = {
    uSunDir: { value: new THREE.Vector3(...sunDir).normalize() },
    uSunColor: { value: new THREE.Vector3(...sunColor) },
    uZenith: { value: new THREE.Vector3(...zenith) },
    uHorizon: { value: new THREE.Vector3(...horizon) },
    uGround: { value: new THREE.Vector3(...ground) },
    uSunIntensity: { value: sunIntensity },
    uHaze: { value: haze },
    uStars: { value: stars },
    uHorizonGlow: { value: new THREE.Vector3(...horizonGlow) },
    uGlowHeight: { value: glowHeight },
    uCloud: { value: cloud },
    uCloudColor: { value: new THREE.Vector3(...cloudColor) },
    uStarAllSky: { value: starsAllSky ? 1 : 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const skyScene = new THREE.Scene();
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  skyScene.add(skyMesh);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(skyScene, sigma, 0.1, 100);
  pmrem.dispose();

  // 放进正式场景时放大成背景球
  const bgMesh = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), material);
  bgMesh.frustumCulled = false;
  bgMesh.renderOrder = -1000;
  bgMesh.userData.isSky = true; // boot 会把它缩到远裁剪面以内，见 boot.js

  return {
    material,
    uniforms,
    envMap: rt.texture,
    backgroundMesh: bgMesh,
    sunDir: uniforms.uSunDir.value.clone(),
    dispose() {
      rt.dispose();
      material.dispose();
    },
  };
}

// 把天空同时接到 scene 的 environment 与背景
export function applySky(scene, sky) {
  scene.environment = sky.envMap;
  scene.background = sky.envMap;
  return sky;
}

// 室内环境：暖色窗口 + 冷色天光，给玻璃/金属提供有方向的反射层次。
// strips 是关键——玻璃反射里必须有「离散亮块」（窗、灯条、反光板），
// 只有平滑渐变的话，玻璃会读成一颗塑料球。
export function createInteriorEnv(renderer, opts = {}) {
  const {
    key = [1.35, 1.1, 0.82],
    fill = [0.32, 0.42, 0.58],
    floor = [0.12, 0.11, 0.1],
    keyDir = [0.55, 0.5, -0.66],
    strips = [],
  } = opts;

  const MAX_STRIPS = 4;
  const stripDir = [];
  const stripColor = [];
  const stripSize = [];
  for (let i = 0; i < MAX_STRIPS; i++) {
    const s = strips[i];
    stripDir.push(new THREE.Vector3(...(s?.dir ?? [0, 1, 0])).normalize());
    stripColor.push(new THREE.Vector3(...(s?.color ?? [0, 0, 0])));
    // (半宽角, 半高角, 强度)
    stripSize.push(new THREE.Vector3(...(s?.size ?? [0.2, 0.5, 0])));
  }

  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uKey: { value: new THREE.Vector3(...key) },
      uFill: { value: new THREE.Vector3(...fill) },
      uFloor: { value: new THREE.Vector3(...floor) },
      uKeyDir: { value: new THREE.Vector3(...keyDir).normalize() },
      uStripCount: { value: Math.min(strips.length, MAX_STRIPS) },
      uStripDir: { value: stripDir },
      uStripColor: { value: stripColor },
      uStripSize: { value: stripSize },
    },
    vertexShader: SKY_VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vDir;
      uniform vec3 uKey, uFill, uFloor, uKeyDir;
      uniform int uStripCount;
      uniform vec3 uStripDir[${MAX_STRIPS}];
      uniform vec3 uStripColor[${MAX_STRIPS}];
      uniform vec3 uStripSize[${MAX_STRIPS}];

      void main() {
        vec3 d = normalize(vDir);
        float up = smoothstep(-0.2, 0.9, d.y);
        vec3 col = mix(uFloor, uFill, up);
        // 主光方向上的大面柔光（模拟窗户）
        float k = max(dot(d, normalize(uKeyDir)), 0.0);
        col += uKey * pow(k, 3.5) * 1.2;
        col += uKey * pow(k, 42.0) * 0.8;

        // 矩形面光条：转到以条心为 z 轴的局部系，用角度范围做软边
        for (int i = 0; i < ${MAX_STRIPS}; i++) {
          if (i >= uStripCount) break;
          vec3 z = normalize(uStripDir[i]);
          vec3 h = abs(z.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 x = normalize(cross(h, z));
          vec3 y = cross(z, x);
          vec3 l = vec3(dot(d, x), dot(d, y), dot(d, z));
          if (l.z > 0.0) {
            vec2 uv = l.xy / max(l.z, 0.02);
            vec2 half2 = uStripSize[i].xy;
            float m = (1.0 - smoothstep(half2.x * 0.72, half2.x, abs(uv.x)))
                    * (1.0 - smoothstep(half2.y * 0.72, half2.y, abs(uv.y)));
            float falloff = smoothstep(0.0, 0.06, l.z);
            col += uStripColor[i] * uStripSize[i].z * m * falloff;
          }
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: false,
  });
  scene.add(new THREE.Mesh(geo, mat));

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02, 0.1, 100);
  pmrem.dispose();
  mat.dispose();

  return { envMap: rt.texture, dispose: () => rt.dispose() };
}
