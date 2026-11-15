// 雨与雪：两套实例化粒子，各一次 draw call。
// 位置全部是 (seed, index, t) 的闭式解，CPU 不累积状态——
// ?shot&t=N 才能逐帧复现，掉帧也不会改变粒子分布。
import * as THREE from 'three';
import { RNG } from './src/lib/rng.js';

const RAIN_N = 6000;
const SNOW_N = 4000;
const BOX = new THREE.Vector3(260, 180, 260);

const WRAP = /* glsl */ `
  vec3 wrapBox(vec3 base, vec3 cam, vec3 box) {
    return mod(base - cam + box * 0.5, box) - box * 0.5 + cam;
  }
`;

export function createWeatherFX({ scene, camera }, { seed = 991 } = {}) {
  const rng = RNG(seed);
  const uTime = { value: 0 };
  const uWind = { value: 1 };
  const uCam = { value: new THREE.Vector3() };
  const uBox = { value: BOX };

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
    uniforms: { uTime, uWind, uCam, uBox, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime, uIntensity, uWind;
      uniform vec3 uCam, uBox;
      varying float vA;
      ${WRAP}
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
        vec3 wp = p + right * position.x * 0.07 + up * (position.y - 0.5) * 2.6;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        if (vA <= 0.002) discard;
        gl_FragColor = vec4(0.74, 0.82, 0.92, vA * 0.52);
      }
    `,
  });
  const rain = new THREE.Mesh(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.renderOrder = 10;
  scene.add(rain);

  // ── 雪：点精灵，慢落 + 横向漂移 ──────────────────────────────
  const snowPos = new Float32Array(SNOW_N * 3);
  const snowSeed = new Float32Array(SNOW_N);
  for (let i = 0; i < SNOW_N; i++) {
    snowPos[i * 3] = rng.range(0, BOX.x);
    snowPos[i * 3 + 1] = rng.range(0, BOX.y);
    snowPos[i * 3 + 2] = rng.range(0, BOX.z);
    snowSeed[i] = rng.range(0, 1);
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(snowPos, 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(snowSeed, 1));

  const snowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime, uWind, uCam, uBox, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime, uIntensity, uWind;
      uniform vec3 uCam, uBox;
      varying float vA;
      ${WRAP}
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
        gl_PointSize = clamp(220.0 / max(1.0, -mv.z), 1.0, 7.0);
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
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.renderOrder = 10;
  scene.add(snow);

  return {
    update(t, p) {
      uTime.value = t;
      uWind.value = p.wind;
      uCam.value.copy(camera.position);
      rainMat.uniforms.uIntensity.value = p.rain;
      snowMat.uniforms.uIntensity.value = p.snowfall;
      rain.visible = p.rain > 0.002;
      snow.visible = p.snowfall > 0.002;
    },
    dispose() {
      scene.remove(rain); scene.remove(snow);
      rainGeo.dispose(); rainMat.dispose();
      snowGeo.dispose(); snowMat.dispose();
    },
  };
}
