// 渲染管线：HDR(RGBA16F) → bloom → 保色软肩 tonemap → 画布肌理/grain → 输出。
// 与写实项目不同：参考画是「已定色的颜料」，这里刻意不用 ACES（会把钴蓝洗灰），
// 改用 knee=0.72 的保色软肩——调色板区间内恒等，只在星月/窗光的高光段压缩。

import * as THREE from '../vendor/three.module.js';

export function createPipeline(renderer, scene, camera) {
  const rtScene = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    samples: 4,
  });
  const mkRT = (w, h) => new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
  });
  const bloomA = [mkRT(2, 2), mkRT(2, 2), mkRT(2, 2), mkRT(2, 2)];
  let scratch = mkRT(2, 2);

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  let quad = null;
  function pass(material, target) {
    if (quad) quadScene.remove(quad);
    quad = new THREE.Mesh(quadGeo, material);
    quadScene.add(quad);
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
    renderer.setRenderTarget(null);
  }

  const FS_VERT = /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
  `;

  const brightMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uThreshold: { value: 0.85 } },
    vertexShader: FS_VERT,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tSrc;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tSrc, vUv).rgb;
        float l = max(c.r, max(c.g, c.b));
        gl_FragColor = vec4(c * max(l - uThreshold, 0.0) / max(l, 1e-4), 1.0);
      }
    `,
  });

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uDir: { value: new THREE.Vector2() },
    },
    vertexShader: FS_VERT,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tSrc;
      uniform vec2 uTexel, uDir;
      varying vec2 vUv;
      void main() {
        vec3 s = texture2D(tSrc, vUv).rgb * 0.227;
        s += (texture2D(tSrc, vUv + uDir * uTexel * 1.38).rgb + texture2D(tSrc, vUv - uDir * uTexel * 1.38).rgb) * 0.316;
        s += (texture2D(tSrc, vUv + uDir * uTexel * 3.23).rgb + texture2D(tSrc, vUv - uDir * uTexel * 3.23).rgb) * 0.070;
        gl_FragColor = vec4(s, 1.0);
      }
    `,
  });

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uExposure: { value: 1.02 },
      uBloomAmt: { value: 0.5 },
      uTime: { value: 0 },
      uSat: { value: 1.06 },
      // 显示空间对比：参考的分带跨度（天空 31→214、山 16→184、村 10→141）
      // 比我们宽，缺的就是被 shoulder + 加色压平的中段
      uContrast: { value: 1.14 },
      uVignette: { value: 0.26 },
      uCanvas: { value: 0.5 },
      // 局部对比：实测参考画的相邻像素梯度是 11.8，我们只有 4.6——
      // 笔触边界太软，整幅画读成一块平滑渐变而不是一刷一刷的油画。
      // 1.5 px 半径的反锐化只拉开笔触边缘，不会像大半径那样出光晕
      uLocal: { value: 0.62 },
      uRes: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: FS_VERT,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uExposure, uBloomAmt, uTime, uSat, uVignette, uCanvas, uContrast, uLocal;
      uniform vec2 uRes;
      varying vec2 vUv;

      // 保色软肩：knee 以下恒等（保留颜料本色），以上指数压到 ceil
      vec3 shoulder(vec3 c) {
        const float knee = 0.72;
        const float ceil = 1.0;
        vec3 t = max(c - knee, 0.0);
        vec3 comp = knee + (ceil - knee) * (1.0 - exp(-t / (ceil - knee)));
        return mix(c, comp, step(vec3(knee), c));
      }
      float h21(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      // 画布经纬肌理
      float canvasTooth(vec2 uv) {
        vec2 p = uv * vec2(1600.0, 1100.0);
        float w1 = sin(p.x * 3.14159) * 0.5 + 0.5;
        float w2 = sin(p.y * 3.14159) * 0.5 + 0.5;
        return mix(0.5, w1 * 0.5 + w2 * 0.5, 0.6);
      }

      void main() {
        vec3 c = texture2D(tScene, vUv).rgb * uExposure;
        c += texture2D(tBloom, vUv).rgb * uBloomAmt;

        // 反锐化用的邻域均值（1.5 px 半径，线性域）。只在显示空间做减法，
        // 免得在 HDR 高光段被 shoulder 吃掉
        vec2 tx = 1.5 / uRes;
        vec3 nb = (
          texture2D(tScene, vUv + vec2(tx.x, 0.0)).rgb
          + texture2D(tScene, vUv - vec2(tx.x, 0.0)).rgb
          + texture2D(tScene, vUv + vec2(0.0, tx.y)).rgb
          + texture2D(tScene, vUv - vec2(0.0, tx.y)).rgb
        ) * 0.25 * uExposure;

        // 暗角（线性域，tonemap 前）
        vec2 vc = vUv - 0.5;
        c *= 1.0 - dot(vc, vc) * uVignette;

        c = shoulder(c);

        // 显示空间：饱和
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, uSat);

        // sRGB 输出
        c = pow(max(c, 0.0), vec3(1.0 / 2.2));
        vec3 nbD = pow(max(nb, 0.0), vec3(1.0 / 2.2));
        c = clamp(c + (c - nbD) * uLocal, 0.0, 2.0);

        // 显示空间对比：枢轴 0.44 略低于中灰——画里暗部要更沉、高光要更亮，
        // 但中灰附近的云带不能被推亮
        c = clamp((c - 0.44) * uContrast + 0.44, 0.0, 1.0);

        // 画布肌理 + 颗粒
        float tooth = canvasTooth(vUv) - 0.5;
        c *= 1.0 + tooth * 0.035 * uCanvas;
        float g = h21(vUv * 1920.0 + fract(uTime) * 173.7) - 0.5;
        c += g * 0.012;
        c += (h21(vUv * 961.7) - 0.5) / 255.0;

        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });

  function setSize(w, h, pr) {
    const W = Math.max(2, Math.floor(w * pr)), H = Math.max(2, Math.floor(h * pr));
    rtScene.setSize(W, H);
    compositeMat.uniforms.uRes.value.set(W, H);
    const hw = Math.max(2, W >> 1), hh = Math.max(2, H >> 1);
    for (const rt of bloomA) rt.setSize(hw, hh);
    scratch.setSize(hw, hh);
  }

  function render(t) {
    renderer.setRenderTarget(rtScene);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);

    brightMat.uniforms.tSrc.value = rtScene.texture;
    pass(brightMat, bloomA[0]);

    const w = bloomA[0].width, h = bloomA[0].height;
    let src = bloomA[0];
    for (let i = 1; i < bloomA.length; i++) {
      blurMat.uniforms.tSrc.value = src.texture;
      blurMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      blurMat.uniforms.uDir.value.set(1, 0);
      pass(blurMat, scratch);
      blurMat.uniforms.tSrc.value = scratch.texture;
      blurMat.uniforms.uDir.value.set(0, 1);
      pass(blurMat, bloomA[i]);
      src = bloomA[i];
    }

    compositeMat.uniforms.tScene.value = rtScene.texture;
    compositeMat.uniforms.tBloom.value = src.texture;
    compositeMat.uniforms.uTime.value = t;
    renderer.setRenderTarget(null);
    pass(compositeMat, null);
  }

  return { rtScene, setSize, render, compositeMat, materials: { brightMat, blurMat } };
}
