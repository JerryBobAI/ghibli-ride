// 统一渲染管线 —— 技能「照片感五件套」的 4/5 件在这里：
// HDR(half-float) → 物理光照 → HDR bloom → Uchimura filmic → 镜头缺陷 → sRGB
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { DofPass } from './dof.js?v=20261169a';

// Uchimura (Gran Turismo) filmic 曲线：高光滚降比 ACES 更「胶片」，
// toe 段保留暗部层次，是这批项目共同的观感来源。
const FILM_SHADER = {
  name: 'PhotoFilmShader',
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uExposure: { value: 1.0 },
    uContrast: { value: 1.0 },
    uSaturation: { value: 1.0 },
    uTemperature: { value: 0.0 },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.028 },
    uChroma: { value: 0.0016 },
    uFade: { value: 0.0 },
    // 分离调色：暗部染一色、亮部染另一色。uSplitK=0 时整段是恒等。
    uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
    uHighTint: { value: new THREE.Vector3(1, 1, 1) },
    uSplitK: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uTemperature;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uChroma;
    uniform float uFade;
    uniform vec3 uShadowTint;
    uniform vec3 uHighTint;
    uniform float uSplitK;
    varying vec2 vUv;

    // Uchimura 2017 曲线，P=1, a=1, m=0.22, l=0.4, c=1.33, b=0
    vec3 uchimura(vec3 x) {
      const float P = 1.0, a = 1.0, m = 0.22, l = 0.4, c = 1.33, b = 0.0;
      float l0 = ((P - m) * l) / a;
      float S0 = m + l0;
      float S1 = m + a * l0;
      float C2 = (a * P) / (P - S1);
      float CP = -C2 / P;
      vec3 w0 = vec3(1.0 - smoothstep(0.0, m, x.r), 1.0 - smoothstep(0.0, m, x.g), 1.0 - smoothstep(0.0, m, x.b));
      vec3 w2 = vec3(step(m + l0, x.r), step(m + l0, x.g), step(m + l0, x.b));
      vec3 w1 = vec3(1.0) - w0 - w2;
      vec3 T = m * pow(max(x, vec3(0.0)) / m, vec3(c)) + b;
      vec3 L = m + a * (x - m);
      // CP 本身为负（= -C2/P）；S 段必须 exp(CP * ...) 才会收敛到 P。
      // 写成 exp(-CP * ...) 会让高光段发散成负值，clamp 后整片死黑。
      vec3 S = P - (P - S1) * exp(CP * (x - S0));
      return T * w0 + L * w1 + S * w2;
    }

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    vec3 linearToSRGB(vec3 c) {
      c = max(c, vec3(0.0));
      return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
    }

    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);

      // 横向色散：边缘处 R/B 分离，模拟低价镜头
      vec2 ca = d * uChroma * (0.35 + r2 * 2.0);
      vec3 color;
      color.r = texture2D(tDiffuse, uv - ca).r;
      color.g = texture2D(tDiffuse, uv).g;
      color.b = texture2D(tDiffuse, uv + ca).b;

      color *= uExposure;
      color = uchimura(color);

      // 白平衡：正=偏暖，负=偏冷
      color.r *= 1.0 + uTemperature * 0.10;
      color.b *= 1.0 - uTemperature * 0.10;

      // 对比 & 饱和（围绕 0.5 中灰）
      color = (color - 0.5) * uContrast + 0.5;
      float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(lum), color, uSaturation);

      // 分离调色（split toning）：暗部往一个方向偏、亮部往另一个方向偏。
      // 切分点按**感知明度**算，不能直接用线性 luma——线性空间里中灰只有
      // 0.21，同一套阈值会把整片草地都判成「暗部」。
      float lw = pow(clamp(lum, 0.0, 1.0), 0.4545);
      float wSplit = smoothstep(0.18, 0.80, lw);
      color *= mix(vec3(1.0), mix(uShadowTint, uHighTint, wSplit), uSplitK);

      // 提亮暗部（胶片 fade / lifted black）
      color = mix(color, color * 0.82 + 0.045, uFade * 0.35);

      // 暗角（edge0 < edge1，边缘越远越暗）
      float vig = 1.0 - smoothstep(0.18, 0.95, r2 * 1.9);
      color *= mix(1.0, vig, uVignette);

      // 胶片颗粒：按亮度加权，暗部更明显
      float grain = hash21(uv * uResolution + fract(uTime) * 731.7) - 0.5;
      color += grain * uGrain * (1.25 - lum * 0.85);

      gl_FragColor = vec4(linearToSRGB(clamp(color, 0.0, 1.0)), 1.0);
    }
  `,
};

export function createPipeline(renderer, scene, camera, opts = {}) {
  const {
    bloom = { strength: 0.32, radius: 0.62, threshold: 0.92 },
    film = {},
    dof = null, // { focus, aperture, maxblur }
    fxaa = true,
    // 关掉 filmic 输出段（`?nofilm`）。不换掉 filmPass 对象、只置 enabled=false：
    // main.js 的 applyClimate 每帧往 filmPass.uniforms 里写曝光/色阶，对象得还在；
    // EffectComposer 每帧会把 renderToScreen 交给最后一个 enabled 的 pass，
    // 所以禁用它之后 Bloom/FXAA 会自动接管贴屏，不用手动改。
    filmOn = true,
    msaa = 0,
  } = opts;

  renderer.toneMapping = THREE.NoToneMapping;
  // 全部色彩管理收在本管线内：场景在 linear HDR 工作，最后一段手动 sRGB encode
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(dpr);
  composer.setSize(size.x, size.y);

  // MSAA：WebGL2 下对 composer 的 HDR 缓冲开多重采样，缓解细草/建筑边缘。
  // 景深吃的是缓冲上挂的 DepthTexture，多重采样缓冲没有可解析的深度纹理，
  // 两者不能同时开；开景深时忽略 msaa（当前调用方都是 0）。
  if (msaa > 0 && !dof && composer.renderTarget1) {
    composer.renderTarget1.samples = msaa;
    composer.renderTarget2.samples = msaa;
  }

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let dofPass = null;
  if (dof) {
    // 深度直接取自 RenderPass 写好的那张缓冲：不再像 BokehPass 那样
    // 用 MeshDepthMaterial 把整个场景重渲一遍（百万根草叶的场景里这是
    // 唯一按复杂度二倍计费的 pass）。
    //
    // **两张 target 都要挂**：composer 的 readBuffer / writeBuffer 每个
    // needsSwap 的 pass 之后互换，RenderPass 是画进 readBuffer 的，所以场景
    // 隔帧落在 renderTarget1 / renderTarget2 上。只挂一张的话另一帧读不到
    // 深度，CoC 全 0——画面会隔帧在「有景深 / 全清晰」之间闪。
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      const depthTexture = new THREE.DepthTexture(rt.width, rt.height);
      depthTexture.format = THREE.DepthFormat;
      depthTexture.type = THREE.UnsignedIntType;
      rt.depthTexture = depthTexture;
    }
    dofPass = new DofPass(renderer, dof);
    dofPass.setCamera(camera);
    composer.addPass(dofPass);
  }

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(size.x, size.y),
    bloom.strength,
    bloom.radius,
    bloom.threshold,
  );
  if (bloom.enabled !== false) composer.addPass(bloomPass);

  if (fxaa) {
    const fxaaPass = new FXAAPass();
    fxaaPass.enabled = true;
    composer.addPass(fxaaPass);
  }

  const filmPass = new ShaderPass(FILM_SHADER);
  Object.assign(filmPass.uniforms, {});
  for (const [k, v] of Object.entries(film)) {
    if (filmPass.uniforms[k] !== undefined) filmPass.uniforms[k].value = v;
  }
  filmPass.enabled = filmOn;
  filmPass.renderToScreen = true;
  composer.addPass(filmPass);

  // 深度纹理不跟着 WebGLRenderTarget.setSize 走（它只重设颜色附件），
  // 尺寸对不上时 three 会直接抛「Attached DepthTexture is initialized to the
  // incorrect size」。这里手动同步并 dispose，逼它按新尺寸重分配。
  function syncDepthTexture() {
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      const dt = rt.depthTexture;
      if (!dt) continue;
      if (dt.image.width !== rt.width || dt.image.height !== rt.height) {
        dt.image.width = rt.width;
        dt.image.height = rt.height;
        dt.dispose();
        dt.needsUpdate = true;
      }
    }
  }

  // EffectComposer 的 colorspace 处理：我们在 shader 里手动 sRGB encode，
  // 因此把最后一段的 output colorSpace 交给 three 的 colorspace_fragment（已 include）。
  function setSize(w, h) {
    // composer 自己存着一份 _pixelRatio（创建时拷的 renderer.getPixelRatio()），
    // setSize 是乘它算 render target 尺寸的。治理器运行时改像素比只动 renderer，
    // 不跟这一行同步的话整条后处理链仍按旧分辨率渲染，只有最后一次贴屏放大变了——
    // 「降分辨率」等于没降，「提分辨率」也提不上去。dpr 不变时这里是空操作。
    if (composer._pixelRatio !== renderer.getPixelRatio()) {
      composer.setPixelRatio(renderer.getPixelRatio());
    }
    composer.setSize(w, h);
    syncDepthTexture();
    filmPass.uniforms.uResolution.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
    bloomPass.setSize(w, h);
  }
  setSize(size.x, size.y);

  let elapsed = 0;
  return {
    composer,
    bloomPass,
    dofPass,
    filmPass,
    uniforms: filmPass.uniforms,
    // 运行时改焦：焦平面距离写在相机空间，单位是世界距离
    setFocus(dist) {
      if (dofPass) dofPass.uniforms.uFocus.value = dist;
    },
    // 运行时改光圈：沿用 BokehShader 的量纲（每米失焦的屏高比例），
    // 所以 main.js 里按 f 值反推的那套数值不用改。
    setAperture(aperture) {
      if (dofPass) dofPass.uniforms.uAperture.value = aperture;
    },
    render(dt) {
      elapsed += dt;
      filmPass.uniforms.uTime.value = elapsed;
      composer.render(dt);
    },
    setSize,
    setBloom(strength, radius, threshold) {
      if (strength !== undefined) bloomPass.strength = strength;
      if (radius !== undefined) bloomPass.radius = radius;
      if (threshold !== undefined) bloomPass.threshold = threshold;
    },
    dispose() {
      composer.dispose();
    },
  };
}

export { FILM_SHADER };
