// 后处理：HDR 场景 RT → 阈值 bloom → ACES tonemap → 白平衡/饱和 → grain
import * as THREE from 'three';

export function createPost(renderer, scene, camera) {
  const sceneRT = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
  });
  const mkRT = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
  const bloomLevels = [mkRT(), mkRT(), mkRT(), mkRT()];
  let scratch = mkRT();

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  let quadMesh = null;
  function pass(material, target) {
    if (quadMesh) quadScene.remove(quadMesh);
    quadMesh = new THREE.Mesh(quadGeo, material);
    quadScene.add(quadMesh);
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
    renderer.setRenderTarget(null);
  }

  const VERT = /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;

  const brightMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uThreshold: { value: 1.05 } },
    vertexShader: VERT,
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
    uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2() } },
    vertexShader: VERT,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      uniform vec2 uDir;
      varying vec2 vUv;
      void main() {
        vec3 s = texture2D(tSrc, vUv).rgb * 0.227;
        s += (texture2D(tSrc, vUv + uDir * uTexel * 1.38).rgb + texture2D(tSrc, vUv - uDir * uTexel * 1.38).rgb) * 0.316;
        s += (texture2D(tSrc, vUv + uDir * uTexel * 3.23).rgb + texture2D(tSrc, vUv - uDir * uTexel * 3.23).rgb) * 0.070;
        gl_FragColor = vec4(s, 1.0);
      }
    `,
  });

  const gradMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uExposure: { value: 0.95 },
      uBloom: { value: 0.36 },
      uTime: { value: 0 },
      uSat: { value: 1.10 },
      uContrast: { value: 1.10 },
    },
    vertexShader: VERT,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uExposure;
      uniform float uBloom;
      uniform float uTime;
      uniform float uSat;
      uniform float uContrast;
      varying vec2 vUv;

      vec3 aces(vec3 x) {
        const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
        return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
      }
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      void main() {
        vec3 c = texture2D(tScene, vUv).rgb * uExposure;
        c += texture2D(tBloom, vUv).rgb * uBloom;
        // vignette：线性域、tonemap 前
        vec2 vc = vUv - 0.5;
        c *= 1.0 - dot(vc, vc) * 0.42;
        c = aces(c);
        // 显示空间：饱和 + gamma
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, uSat);
        c = pow(max(c, 0.0), vec3(1.0 / 2.2));
        // 显示空间提对比：参考图暗部压得很低（p10≈(45,26,10)），我们的中间调整体偏高
        c = clamp(mix(vec3(0.5), c, uContrast), 0.0, 1.0);
        c = mix(vec3(0.0), c, 1.06);   // 轻提饱和度，补回上一步压掉的色
        // grain + dither
        c += (hash(vUv * 1913.0 + fract(uTime) * 173.7) - 0.5) * 0.034;
        c += (hash(vUv * 977.0) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });

  function setSize(w, h) {
    sceneRT.setSize(w, h);
    let bw = w >> 1, bh = h >> 1;
    for (const rt of bloomLevels) {
      bw = Math.max(bw >> 1, 4); bh = Math.max(bh >> 1, 4);
      rt.setSize(bw, bh);
    }
  }

  function render(time) {
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);

    brightMat.uniforms.tSrc.value = sceneRT.texture;
    pass(brightMat, bloomLevels[0]);

    for (let i = 0; i < 3; i++) {
      blurMat.uniforms.tSrc.value = bloomLevels[i].texture;
      blurMat.uniforms.uTexel.value.set(1 / bloomLevels[i].width, 1 / bloomLevels[i].height);
      blurMat.uniforms.uDir.value.set(1, 0);
      pass(blurMat, bloomLevels[i + 1]);
      // 垂直模糊：经 scratch 回写（自读写同 RT 是反馈环）
      blurMat.uniforms.tSrc.value = bloomLevels[i + 1].texture;
      blurMat.uniforms.uTexel.value.set(1 / bloomLevels[i + 1].width, 1 / bloomLevels[i + 1].height);
      blurMat.uniforms.uDir.value.set(0, 1);
      scratch.setSize(bloomLevels[i + 1].width, bloomLevels[i + 1].height);
      pass(blurMat, scratch);
      const t = bloomLevels[i + 1]; bloomLevels[i + 1] = scratch; scratch = t;
    }

    gradMat.uniforms.tScene.value = sceneRT.texture;
    gradMat.uniforms.tBloom.value = bloomLevels[3].texture;
    gradMat.uniforms.uTime.value = time;
    pass(gradMat, null);
  }

  // 退出水下时整条链要一起还回去：6 张 HalfFloat RT + 3 个材质 + 全屏 quad。
  // shader 程序在材质 dispose 时释放，RT 的显存要单独 dispose——
  // 只把 scene 清空是不够的，RT 不会跟着走。
  function dispose() {
    sceneRT.dispose();
    for (const rt of bloomLevels) rt.dispose();
    scratch.dispose();
    brightMat.dispose();
    blurMat.dispose();
    gradMat.dispose();
    quadGeo.dispose();
  }

  return { render, setSize, gradMat, sceneRT, dispose };
}
