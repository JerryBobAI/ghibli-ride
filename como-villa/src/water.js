// 湖面：平面反射 + 深度查表浅滩 + 青绿介质色 + 细波纹 + 距离霾
import * as THREE from 'three';
import { GLSL_SKYFN, SUN_DIR, FOG_COLOR } from './sky.js';
import { createReflector } from './reflector.js';
import { heightAt } from './terrain.js';

// 参考图实测：前景水 sRGB #247889 / #2a7c8d，浅滩 #367f8f，远水融进 #a8cee3 的霾
const DEEP = new THREE.Color('#1a6a7c');
const SHALLOW = new THREE.Color('#3f9ca0');

function buildDepthTexture() {
  const N = 384, EXT = 380, CZ = 6;
  const data = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1) - 0.5) * EXT;
      const z = CZ + (j / (N - 1) - 0.5) * EXT;
      const d = Math.max(0, Math.min(40, -heightAt(x, z)));
      data[j * N + i] = Math.round((d / 40) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, EXT, CZ };
}

export function buildWater(scene, renderer) {
  const { tex: depthTex, EXT, CZ } = buildDepthTexture();
  const refl = createReflector(renderer, scene, 0, { scale: 0.5, res: 1024 });

  const uniforms = {
    uSunDir: { value: SUN_DIR.clone() },
    uZenith: { value: new THREE.Color('#8aa8c4') },
    // 与 sky.js 的 HORIZON 同步（地平霾蓝 #a5d0e8）：远处水面掠射反射
    // 收敛到它，旧值 #cdd9e3 亮白会把远水拉灰
    uHorizon: { value: new THREE.Color('#93c4de') },
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uDeep: { value: DEEP.clone() },
    uShallow: { value: SHALLOW.clone() },
    uFogColor: { value: FOG_COLOR.clone() },
    uFogDensity: { value: 0.0014 },
    uDepthTex: { value: depthTex },
    uDepthRect: { value: new THREE.Vector3(EXT, CZ, 0) },
    uReflTex: { value: refl.rt.texture },
    uReflM: { value: refl.texMatrix },
    uDebug: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: false,
    vertexShader: /* glsl */`
      varying vec3 vWPos;
      varying vec4 vReflCoord;
      uniform mat4 uReflM;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        vReflCoord = uReflM * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vWPos;
      varying vec4 vReflCoord;
      uniform float uTime;
      uniform vec3 uCamPos, uDeep, uShallow, uFogColor, uDepthRect;
      uniform float uFogDensity;
      uniform sampler2D uDepthTex, uReflTex;
      uniform float uDebug;
      ${GLSL_SKYFN}

      float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float wn(vec2 p){
        vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
        return mix(mix(wh(i), wh(i+vec2(1,0)), u.x),
                   mix(wh(i+vec2(0,1)), wh(i+vec2(1,1)), u.x), u.y)*2.0-1.0;
      }
      float wfbm(vec2 p){
        float s=0.0,a=0.5,n=0.0;
        for(int i=0;i<5;i++){ s+=wn(p)*a; n+=a; a*=0.5; p*=2.03; }
        return s/n;
      }

      void main(){
        vec3 V = normalize(uCamPos - vWPos);
        float dist = length(uCamPos - vWPos);

        // ---- 波面：三层风纹（顺风向拉长），振幅随距离收敛防摩尔纹 ----
        float att = max(0.30, 1.0 / (1.0 + dist * 0.010));
        vec2 wind = normalize(vec2(0.85, -0.53));
        vec2 q = vec2(dot(vWPos.xz, wind), dot(vWPos.xz, vec2(wind.y, -wind.x)));
        vec2 p1 = vec2(q.x * 0.16, q.y * 0.42) + vec2(uTime * 0.10, uTime * 0.03);
        vec2 p2 = vec2(q.x * 0.55, q.y * 1.30) - vec2(uTime * 0.17, -uTime * 0.05);
        vec2 p3 = vec2(q.x * 1.9, q.y * 3.4) + vec2(uTime * 0.30, -uTime * 0.10);
        float e = 0.30;
        float a1 = 0.60, a2 = 0.30 * (0.4 + 0.6 * att), a3 = 0.10 * att;
        float h0 = wfbm(p1) * a1 + wfbm(p2) * a2 + wfbm(p3) * a3;
        float hu = wfbm(p1 + vec2(0.0, e)) * a1 + wfbm(p2 + vec2(0.0, e)) * a2 + wfbm(p3 + vec2(0.0, e)) * a3 - h0;
        float hv = wfbm(p1 + vec2(e, 0.0)) * a1 + wfbm(p2 + vec2(e, 0.0)) * a2 + wfbm(p3 + vec2(e, 0.0)) * a3 - h0;
        vec3 N = normalize(vec3(-hv * 2.6 * att, 1.0, -hu * 2.6 * att));

        float cosT = clamp(dot(N, V), 0.0, 1.0);
        float F = 0.022 + 0.978 * pow(1.0 - cosT, 5.0);
        F = min(F, 0.34); // 俯瞰时不要整片镜面（参考图前景仍是青绿水色）

        // ---- 反射 ----
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.015);
        vec3 Rn = normalize(R);
        vec3 skyR = skyBase(Rn);
        vec2 ruv = vReflCoord.xy / max(vReflCoord.w, 0.0001);
        vec2 warp = vec2(hv, hu) * 0.010 * clamp(dist * 0.004, 0.2, 1.0);
        vec3 refl = texture2D(uReflTex, clamp(ruv + warp, vec2(0.002), vec2(0.998))).rgb;
        float edgeD = min(min(ruv.x, ruv.y), min(1.0 - ruv.x, 1.0 - ruv.y));
        refl = mix(skyR, refl, smoothstep(0.0, 0.08, edgeD));
        // 远水反射收敛到地平线霾色（掠射路径全被大气吃掉）
        vec3 horR = skyBase(normalize(vec3(Rn.x, 0.04, Rn.z)));
        refl = mix(refl, horR, smoothstep(180.0, 900.0, dist) * 0.7);

        // ---- 浅滩（深度查表）----
        vec2 duv = (vWPos.xz - vec2(0.0, uDepthRect.y)) / uDepthRect.x + 0.5;
        float depth = (duv.x < 0.0 || duv.x > 1.0 || duv.y < 0.0 || duv.y > 1.0)
          ? 30.0 : texture2D(uDepthTex, duv).r * 40.0;
        float shal = exp(-max(depth, 0.0) * 0.55);
        // 水下岩床：噪声斑块 + 缓慢焦散网（只在见底带）
        float bedN = wfbm(vWPos.xz * 0.55 + 3.7) * 0.5 + 0.5;
        vec3 bed = mix(srgb2lin(vec3(0.26, 0.30, 0.22)), srgb2lin(vec3(0.52, 0.48, 0.35)), bedN);
        float caus = pow(max(wfbm(vWPos.xz * 1.6 + vec2(uTime*0.10, uTime*0.06))
                            * wfbm(vWPos.xz * 3.1 - vec2(uTime*0.07, -uTime*0.05)), 0.0), 1.4) * 2.2;
        bed += vec3(0.55, 0.62, 0.55) * caus;
        // 介质色：深水青绿，见底处抬亮并透出岩床
        // uDeep/uShallow 是 THREE.Color（已是线性），直接乘亮度系数
        vec3 deepC = uDeep * 1.45;
        vec3 shalC = uShallow * 1.25;
        vec3 waterC = mix(deepC, shalC, shal);
        // bed 透出收紧：bedN 门 0.25→0.55、系数 0.55→0.32——旧值让礁裙
        // 前方浅水台地 (depth 1.5-4 m) 半数像素透出黄褐岩床斑 (127,117,83)，
        // 命中岩掩膜 → 画底 v0.88-1.0 残 8%（v52 掩膜像素色值与 bed
        // sRGB(0.52,0.48,0.35) 逐位吻合实锤；参考同带是纯青绿水色）
        waterC = mix(waterC, bed * 0.92, shal * smoothstep(0.55, 0.85, bedN) * 0.32);
        // 水下物体边缘更暗一点（岩影）
        waterC *= 0.92 + 0.16 * bedN;

        // ---- 合成 ----
        float Fw = F * (1.0 - shal * 0.55); // 见底带反射让位
        vec3 col = mix(waterC, refl * 0.82, Fw);
        // 波纹明暗（顺风向的细碎亮暗，俯瞰时水面的主要纹理来源）
        col *= 1.0 + (hv * 0.6 + hu * 0.4) * 0.30 * smoothstep(0.25, 0.6, cosT);
        // 微风白沫：极少量、只在陡波纹峰（参考图几乎没有白帽）
        float foam = smoothstep(0.62, 0.92, wfbm(vWPos.xz * 2.6 + vec2(uTime*0.12, -uTime*0.08)))
                   * smoothstep(0.35, 0.7, abs(hv) * 6.0) * 0.10;
        col = mix(col, vec3(0.75, 0.82, 0.82), foam);
        // 贴岸碎沫线（水线湿石反光）
        float shoreFoam = smoothstep(1.4, 0.2, depth) * smoothstep(0.35, 0.8, wfbm(vWPos.xz * 4.5 + 9.0)) * 0.35;
        col = mix(col, vec3(0.62, 0.72, 0.70), shoreFoam);

        // 太阳微光（太阳在身后，只有极少散射亮点）
        vec3 Rr = normalize(reflect(-V, N));
        float spec = pow(max(dot(Rr, uSunDir), 0.0), 120.0) * 0.35;
        col += vec3(1.0, 0.95, 0.85) * spec * smoothstep(0.2, 0.5, cosT);

        // ---- 距离霾（与 scene.fog 同参）----
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor * 1.05, fogF * (1.0 - Fw * 0.5));

        if (uDebug > 0.5) col = refl;
        if (uDebug > 1.5) col = vec3(shal);
        if (uDebug > 2.5) col = N * 0.5 + 0.5;
        if (uDebug > 3.5) col = vec3(depth / 40.0);
        if (uDebug > 4.5) col = vec3(duv.x, duv.y, 0.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(3200, 128), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0;
  scene.add(mesh);
  refl.hide(mesh);

  return {
    uniforms,
    mesh,
    refl,
    update(camera) {
      uniforms.uCamPos.value.copy(camera.position);
      refl.update(camera);
    },
    setSize(w, h) { refl.setSize(w, h); },
  };
}
