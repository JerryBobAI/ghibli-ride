// 雨与雪：三套粒子（雨 / 雪 / 近镜头雪），每套一次 draw call。
// 位置全部是 (seed, index, t) 的闭式解，CPU 不累积状态——
// ?shot&t=N 才能逐帧复现，掉帧也不会改变粒子分布。
//
// 镜头虚化：粒子不写深度，景深 pass 只能按「背景深度」糊它们——近镜头雪片
// 会跟着远景一起糊，方向是反的。这里让粒子自己算虚化：共用景深的
// aperture/maxCoc/resolution uniform（f 值滑杆、长焦收光圈一并生效），
// 按屏幕像素的弥散圆放大精灵 / 加宽雨丝，再按面积守恒压亮度。
import * as THREE from 'three';
import { RNG } from './src/lib/rng.js';

const RAIN_N = 6000;
const SNOW_N = 4000;
const BOX = new THREE.Vector3(260, 180, 260);
// 标定档光圈（f/2.8 的 3.6e-6）。粒子虚化按当前 aperture / 这个值缩放，
// 收光圈（长焦观察档）时近镜头粒子跟着变清楚。
const AP_REF = 3.6e-6;

const WRAP = /* glsl */ `
  vec3 wrapBox(vec3 base, vec3 cam, vec3 box) {
    return mod(base - cam + box * 0.5, box) - box * 0.5 + cam;
  }
`;

export function createWeatherFX({ scene, camera }, { seed = 991, lens = null } = {}) {
  const rng = RNG(seed);
  const uTime = { value: 0 };
  const uWind = { value: 1 };
  const uCam = { value: new THREE.Vector3() };
  const uBox = { value: BOX };
  // 景深 uniform 的直接引用（不是拷贝）：滑杆 / 变焦 / resize 都是下一帧生效。
  // 手机没有景深 pass，传 null 时全零，粒子保持原来的清晰样子。
  const uAperture = lens?.uAperture ?? { value: 0 };
  const uMaxCoc = lens?.uMaxCoc ?? { value: 0 };
  const uRes = lens?.uRes ?? { value: new THREE.Vector2(1, 1) };
  const LENS = /* glsl */ `
    uniform float uAperture;
    uniform float uMaxCoc;
    uniform vec2 uRes;
    // 近镜头弥散圆（设备像素）。景深用的是线性距离差，焦点 43m 时近侧
    // 最多只有 0.15px——做不出「雪糊在镜头前」；粒子单独补这一项。
    float nearCocPx(float z) {
      float nearK = 1.0 - smoothstep(2.0, 12.0, z);
      float lensK = clamp(uAperture / ${AP_REF}, 0.0, 2.0);
      return uMaxCoc * uRes.y * lensK * nearK;
    }
  `;

  // ── 雨：实例化四边形，沿下落方向拉长 ──────────────────────────
  const rainSeed = new Float32Array(RAIN_N * 3);
  for (let i = 0; i < rainSeed.length; i++) rainSeed[i] = rng.range(0, 1);
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
  ], 3));
  rainGeo.setIndex([0, 1, 2, 0, 2, 3]);
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(rainSeed, 3));
  rainGeo.instanceCount = RAIN_N;

  const rainMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime, uWind, uCam, uBox, uIntensity: { value: 0 }, uAperture, uMaxCoc, uRes },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime, uIntensity, uWind;
      uniform vec3 uCam, uBox;
      varying float vA;
      varying float vX;
      varying float vSoft;
      ${WRAP}
      ${LENS}
      void main() {
        float speed = 55.0 + aSeed.z * 25.0;
        vec3 base = aSeed * uBox;
        base.y -= uTime * speed;
        base.x += uTime * 12.0 * uWind;
        vec3 p = wrapBox(base, uCam, uBox);
        float d = length(p - uCam);
        // 密度阈值必须与位置种子解耦：共用 aSeed.x 会让过渡期只亮起
        // 一条 260*I 宽的带子，雨只下在盒子一侧。
        float on = step(fract(aSeed.x * 7.31 + aSeed.z * 3.17), uIntensity);
        vA = on * uIntensity * (1.0 - smoothstep(70.0, 150.0, d));
        vec3 up = normalize(vec3(-uWind * 0.18, 1.0, 0.0));
        vec3 toCam = normalize(uCam - p);
        vec3 cr = cross(up, toCam);
        // 雨滴恰在相机 up 轴上时 cross 为零向量，normalize(0) 未定义
        vec3 right = cr * inversesqrt(max(dot(cr, cr), 1e-6));
        // 近镜头失焦：把雨丝加宽到弥散圆直径，亮度按宽度反比压下去。
        // 世界宽度和像素的换算用 projection[1][1]（= 1/tan(fov/2)）。
        float z = max(0.05, -(viewMatrix * vec4(p, 1.0)).z);
        float wpPerPx = 2.0 * z / (projectionMatrix[1][1] * max(1.0, uRes.y));
        float widen = 2.0 * nearCocPx(z) * wpPerPx;
        float halfW = 0.035 + widen * 0.5;
        vX = position.x;
        vSoft = widen / (widen + 0.07);
        vA *= 0.07 / (widen + 0.07);
        vec3 wp = p + right * position.x * halfW * 2.0 + up * (position.y - 0.5) * 2.6;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      varying float vX;
      varying float vSoft;
      void main() {
        if (vA <= 0.002) discard;
        // 近镜头雨丝：横向边缘从硬切变成渐变，读作虚化而不是变粗
        float edge = 1.0 - smoothstep(mix(0.36, 0.04, vSoft), 0.5, abs(vX));
        gl_FragColor = vec4(0.74, 0.82, 0.92, vA * edge * 0.52);
      }
    `,
  });
  const rain = new THREE.Mesh(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.renderOrder = 10;
  scene.add(rain);

  // ── 雪：点精灵，慢落 + 横向漂移 ──────────────────────────────
  // 两层同材质：大盒子铺满视野，小盒子（14m）只负责从镜头前飘过的近景。
  // 260m 盒子里 4000 片，落在 12m 内的只有两三片，近镜头虚化看不出来——
  // 近景必须单独一层，密度才够让虚化可读。
  const uSnow = { value: 0 };
  const SNOW_NEAR_N = 140;
  const SNOW_NEAR_BOX = new THREE.Vector3(14, 10, 14);

  function makeSnowLayer(n, box, boxU) {
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rng.range(0, box.x);
      pos[i * 3 + 1] = rng.range(0, box.y);
      pos[i * 3 + 2] = rng.range(0, box.z);
      seed[i] = rng.range(0, 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime, uWind, uCam, uBox: boxU, uIntensity: uSnow, uAperture, uMaxCoc, uRes },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uIntensity, uWind;
        uniform vec3 uCam, uBox;
        varying float vA;
        ${WRAP}
        ${LENS}
        void main() {
          float speed = 4.0 + aSeed * 3.0;
          vec3 base = position;
          base.y -= uTime * speed;
          base.x += sin(uTime * 0.7 + aSeed * 20.0) * 1.5 + uTime * 2.0 * uWind;
          vec3 p = wrapBox(base, uCam, uBox);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = length(p - uCam);
          float on = step(aSeed, uIntensity);
          vA = on * uIntensity * (1.0 - smoothstep(80.0, 150.0, d));
          // 近镜头虚化：基础尺寸按距离收，贴近镜头的一档直接放大到弥散圆，
          // 亮度按面积压下去，读作「糊在镜头前的雪片」而不是「大雪片」。
          // 220/z 在 30m 内已经撞到 7px 上限，靠它分不出前后，只能叠加 CoC。
          float z = max(1.0, -mv.z);
          float basePx = clamp(220.0 / z, 1.0, 7.0);
          float targetPx = clamp(basePx + 3.0 * nearCocPx(z), 1.0, 48.0);
          float energy = basePx / targetPx;
          vA *= pow(energy, 1.2);
          gl_PointSize = targetPx;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          if (vA <= 0.002) discard;
          vec2 c = gl_PointCoord - 0.5;
          float a = 1.0 - smoothstep(0.30, 0.5, length(c));
          if (a <= 0.01) discard;
          gl_FragColor = vec4(0.97, 0.98, 1.0, vA * a * 0.9);
        }
      `,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 10;
    scene.add(pts);
    return { pts, geo, mat };
  }

  const snow = makeSnowLayer(SNOW_N, BOX, uBox);
  const snowNear = makeSnowLayer(SNOW_NEAR_N, SNOW_NEAR_BOX, { value: SNOW_NEAR_BOX });

  return {
    update(t, p) {
      uTime.value = t;
      uWind.value = p.wind;
      uCam.value.copy(camera.position);
      rainMat.uniforms.uIntensity.value = p.rain;
      uSnow.value = p.snowfall;
      rain.visible = p.rain > 0.002;
      const snowy = p.snowfall > 0.002;
      snow.pts.visible = snowy;
      snowNear.pts.visible = snowy;
    },
    dispose() {
      scene.remove(rain); scene.remove(snow.pts); scene.remove(snowNear.pts);
      rainGeo.dispose(); rainMat.dispose();
      for (const layer of [snow, snowNear]) {
        layer.geo.dispose();
        layer.mat.dispose();
      }
    },
  };
}
