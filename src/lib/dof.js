// 散景景深：散点收集（scatter-as-gather），替掉 three 的 BokehPass。
//
// BokehPass 的代价是**把整个场景再渲一遍深度**（scene.overrideMaterial =
// MeshDepthMaterial）——这一场景一百多万根草叶，等于按复杂度二倍计费，所以手机
// 上一直关着景深。这里改成直接吃主渲染目标自带的 DepthTexture：只多四张全屏
// 小 pass（打包 / 瓦片最大 CoC / 膨胀 / 半分辨率收集），没有几何 pass。
//
// CoC 的模型沿用原 BokehShader 的**线性距离差**（|z - focus| × aperture，按屏高
// 归一）而不是物理正确的 1/z 差：焦点在 40m 时后者在 200m 就饱和，地面和 3km
// 远山会糊成同一档。线性差让「近处清楚、远处渐糊」这条美术口径不变，滑杆数值
// 也原样可用。
//
// 采样布置（黄金角螺旋、按瓦片 CoC 缩放 tap 数、能量归一化、高光滚成圆盘、
// NaN 丢弃、近焦全分辨率 / 远焦半分辨率混合）来自 codevember 2026/12 的实现。

import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// 共享的镜头模型。uMaxCoc 是「屏高比例」，与旧 BokehPass 的 maxblur 同量纲，
// 乘上缓冲高度换成设备像素；uAperture 是「每米失焦、屏高比例」。
const COC = /* glsl */ `
  uniform float uFocus;     // 视空间距离（世界单位）
  uniform float uAperture;  // 每米失焦的 CoC（屏高比例）
  uniform float uMaxCoc;    // CoC 上限（屏高比例）
  uniform vec2 uRes;        // 全分辨率缓冲尺寸（设备像素）
  uniform float uNear;
  uniform float uFar;

  float maxCocPx() { return uMaxCoc * uRes.y; }

  float cocRadius(float invZ) {
    float z = invZ > 0.0 ? 1.0 / invZ : 1e9;
    return min(abs(z - uFocus) * uAperture, uMaxCoc) * uRes.y;
  }

  // 透视深度 → 视距离倒数（天空 = 0，等于无穷远）
  float invZFromDepth(float d) {
    if (d >= 0.99999) return 0.0;
    float z = d * 2.0 - 1.0;
    return (uFar + uNear - z * (uFar - uNear)) / (2.0 * uNear * uFar);
  }
`;

const PACK_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  ${COC}

  void main() {
    // 天空（清空深度）存 0，等于无穷远，CoC 落在上限
    // 注意：pack 是**半分辨率**（见 setSize 的说明），vUv 是全分辨率的归一化坐标，
    // 采样 tColor/tDepth 时硬件自己按线性过滤缩小——这一步本来就是「缩一半」，
    // 和 gather 半分辨率取色是同一件事，只是提前做了。
    gl_FragColor = vec4(texture2D(tColor, vUv).rgb, invZFromDepth(texture2D(tDepth, vUv).x));
  }
`;

const TILE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tPack;
  uniform int uTile;  // 设备像素
  ${COC}

  void main() {
    ivec2 last = textureSize(tPack, 0) - 1;
    ivec2 base = ivec2(gl_FragCoord.xy) * uTile;
    // CoC 随 |z - focus| 单调，瓦片里只要两个端点就够
    float lo = 1e9, hi = -1e9;
    for (int y = 0; y < uTile; y++) {
      for (int x = 0; x < uTile; x++) {
        float invZ = texelFetch(tPack, min(base + ivec2(x, y), last), 0).a;
        lo = min(lo, invZ);
        hi = max(hi, invZ);
      }
    }
    gl_FragColor = vec4(max(cocRadius(lo), cocRadius(hi)));
  }
`;

const DILATE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tTile;

  void main() {
    ivec2 last = textureSize(tTile, 0) - 1;
    ivec2 p = ivec2(gl_FragCoord.xy);
    float m = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        m = max(m, texelFetch(tTile, clamp(p + ivec2(x, y), ivec2(0), last), 0).r);
      }
    }
    gl_FragColor = vec4(m);
  }
`;

// 收集函数：gather pass 和合成 pass 共用
const GATHER = /* glsl */ `
  const int MIN_TAPS = 8;
  const float FULL = 48.0;  // 观感按 48 tap 标定：tap 少时每个权重相应放大

  vec3 gather(vec2 uv, vec4 p0, float c0, vec2 seed) {
    vec3 acc = p0.rgb;
    if (any(isnan(acc)) || any(isinf(acc))) acc = vec3(0.0);
    float wsum = 1.0;
    // 完整半径：大到能接住前景溢出到清晰像素上的虚化
    float R0 = max(c0, maxCocPx() * 0.5);
    // 附近最糊的东西也就到瓦片给的半径（+1 是权重软边），不用看得更远；
    // tap 数按面积缩，密度和全盘一致
    float R = min(R0, texelFetch(tTile, ivec2(uv * vec2(textureSize(tPack, 0))) / uTile, 0).r + 1.0);
    float area = (R * R) / (R0 * R0);
    int taps = clamp(int(ceil(float(TAPS) * area)), MIN_TAPS, TAPS);
    float dense = FULL * area / float(taps);
    // 每像素转一下螺旋，让一个热点糊成软圆盘而不是一圈点
    float rot = fract(sin(dot(seed, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
    mat2 spin = mat2(cos(rot), sin(rot), -sin(rot), cos(rot));
    float jr = fract(sin(dot(seed, vec2(39.3468, 11.135))) * 24634.6345);
    for (int i = 1; i < taps; i++) {
      float fi = float(i);
      float r = sqrt((fi - jr) / float(taps)) * R;
      vec4 p = texture2D(tPack, uv + spin * uSpiral[i] * r * uTexel);
      float ci = cocRadius(p.a);
      // 比我们更远的东西，不能糊到我们上面超过我们自己的模糊量
      if (p.a * 1.02 < p0.a) ci = min(ci, c0);
      float w = smoothstep(r - 1.0, r + 1.0, ci) * dense;
      vec3 s = p.rgb;
      if (any(isnan(s)) || any(isinf(s))) continue;  // 一个 NaN 会糊成点阵
      s = min(s, vec3(32.0));
      // 失焦高光胀成圆盘
      w *= 1.0 + 0.25 * smoothstep(0.6, 1.6, dot(s, vec3(0.333)));
      acc += s * w;
      wsum += w;
    }
    return acc / wsum;
  }
`;

const GATHER_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tPack;
  uniform sampler2D tTile;
  uniform int uTile;
  uniform vec2 uTexel;          // 1 / 全分辨率设备尺寸
  uniform vec2 uSpiral[TAPS];
  ${COC}
  ${GATHER}

  void main() {
    vec2 size = vec2(textureSize(tPack, 0));
    // pack 与 gather 同为半分辨率，一个像素对一份，直接取中心
    vec2 uv = (floor(gl_FragCoord.xy) + 0.5) / size;
    vec4 p0 = texture2D(tPack, uv);
    float c0 = cocRadius(p0.a);
    gl_FragColor = vec4(gather(uv, p0, c0, gl_FragCoord.xy), c0);
  }
`;

// 合成 pass 只在**半分辨率**上取结果，不再对全分辨率像素重跑一遍收集。
// 实测（M5 Pro / 3200×2000）：原来「中等 CoC 区间（焦点外 556~1111m 那一圈
// 地面）每个全分辨率像素跑一次 48-tap」这一条就吃掉 5.2ms，占 DOF 总成本
// 8.4ms 的六成——比半分辨率收集（2.5ms）和打包+瓦片（2.1ms）都贵。全屏 6.4M
// 像素乘 48 次采样，是这个项目一帧 16.2ms 卡在 60fps 线上的主因。
// 去掉后焦点外的过渡改由 smoothstep 从原像素直接混到半分辨率结果，
// 半径 4~8 设备像素那一段的模糊量略少一点点，肉眼在薄景深里看不出来。
const COMPOSITE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tColor;   // 全分辨率原图：合焦区直接用它，清晰度不受 pack 影响
  uniform sampler2D tDof;     // 半分辨率：颜色 + r 通道塞当时用的 CoC
  uniform sampler2D tPack;
  uniform sampler2D tDepth;
  uniform float uDpr;
  ${COC}

  void main() {
    float NEAR = 2.0 * uDpr;  // 以下原样返回（合焦区，鸟和羽毛）
    float FAR = 4.0 * uDpr;   // 以上全走半分辨率
    vec3 base = texture2D(tColor, vUv).rgb;
    float c0 = cocRadius(invZFromDepth(texture2D(tDepth, vUv).x));
    if (c0 <= NEAR) { gl_FragColor = vec4(base, 1.0); return; }
    // 周围四个半分辨率 texel，按清晰度和我们的接近程度加权：
    // 糊掉的背景不会把鸟的硬边一起带进来
    ivec2 last = textureSize(tDof, 0) - 1;
    vec2 q = gl_FragCoord.xy * 0.5 - 0.75;
    ivec2 i = ivec2(floor(q));
    vec2 f = q - floor(q);
    vec4 soft = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      ivec2 o = ivec2(k & 1, k >> 1);
      vec4 t = texelFetch(tDof, clamp(i + o, ivec2(0), last), 0);
      float d = min(t.a, FAR) - min(c0, FAR);
      vec2 b = mix(1.0 - f, f, vec2(o));
      soft += vec4(t.rgb, 1.0) * (b.x * b.y + 0.01) / (0.25 + d * d);
    }
    gl_FragColor = vec4(
      mix(base, soft.rgb / soft.a, smoothstep(NEAR, FAR, c0)), 1.0);
  }
`;

export class DofPass extends Pass {
  constructor(renderer, opts = {}) {
    super();
    this.needsSwap = true;
    this.renderer = renderer;

    this.taps = opts.taps ?? 48;
    this.tilePx = 8;

    // 共享 uniform 对象：改一次，四个材质同时生效
    this.uniforms = {
      uFocus: { value: opts.focus ?? 40 },
      uAperture: { value: opts.aperture ?? 3.6e-6 },
      uMaxCoc: { value: opts.maxblur ?? 0.0038 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.5 },
      uFar: { value: 4200 },
      uDpr: { value: 1 },
      uTile: { value: 8 },
    };
    const u = this.uniforms;

    const spiral = [];
    for (let i = 0; i < this.taps; i++) {
      spiral.push(new THREE.Vector2(Math.cos(i * 2.39996323), Math.sin(i * 2.39996323)));
    }
    this.spiral = { value: spiral };

    const rtOpts = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.packRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.tileRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.tileDilateRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.dofRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);

    const mat = (frag, extra = {}) => new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: frag,
      uniforms: { ...u, ...extra },
      defines: { TAPS: this.taps },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.packMat = mat(PACK_FRAG, { tColor: { value: null }, tDepth: { value: null } });
    this.tileMat = mat(TILE_FRAG, { tPack: { value: this.packRT.texture } });
    this.dilateMat = mat(DILATE_FRAG, { tTile: { value: this.tileRT.texture } });
    this.gatherMat = mat(GATHER_FRAG, {
      tPack: { value: this.packRT.texture },
      tTile: { value: this.tileDilateRT.texture },
      uTexel: u.uTexel,
      uSpiral: this.spiral,
    });
    this.compMat = mat(COMPOSITE_FRAG, {
      tColor: { value: null },
      tDof: { value: this.dofRT.texture },
      tPack: { value: this.packRT.texture },
      tDepth: { value: null },
    });

    this.quad = new FullScreenQuad(this.packMat);
  }

  setSize(width, height) {
    this.width = width;
    this.height = height;
    const dpr = this.renderer.getPixelRatio();
    this.uniforms.uDpr.value = dpr;
    this.uniforms.uRes.value.set(width, height);
    this.uniforms.uTexel.value.set(1 / width, 1 / height);

    // pack 以前是全分辨率，是这条链里最贵的一步：每帧往 5.8MP 的
    // HalfFloat RGBA 写一遍（3200×1826 下 47MB/帧、60fps 就是 2.8GB/s 的
    // 纯带宽），而它产出的东西**只在 gather 里被半分辨率地取色**，tile 也只
    // 需要它的 invZ 范围。降到半分辨率后采样量少四分之三，观感上唯一的差别
    // 是半分辨率点采样丢掉了全分辨率的高频细节——那部分本来就要被虚化糊掉。
    // 合焦区不受影响：composite 的 NEAR 分支走的是 tColor 原图（见下）。
    this.packRT.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.dofRT.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    // uTile 从此以 **pack 像素**为单位（= 设备像素的一半）
    const tile = Math.max(2, Math.round(this.tilePx * dpr / 2));
    this.uniforms.uTile.value = tile;
    const pw = Math.ceil(width / 2), ph = Math.ceil(height / 2);
    const tw = Math.max(1, Math.ceil(pw / tile));
    const th = Math.max(1, Math.ceil(ph / tile));
    this.tileRT.setSize(tw, th);
    this.tileDilateRT.setSize(tw, th);
  }

  setCamera(camera) {
    this.camera = camera;
  }

  render(renderer, writeBuffer, readBuffer) {
    // 近远裁剪面每帧同步：长焦观察档会改 fov，远裁剪面也可能被调
    if (this.camera) {
      this.uniforms.uNear.value = this.camera.near;
      this.uniforms.uFar.value = this.camera.far;
    }
    this.packMat.uniforms.tColor.value = readBuffer.texture;
    this.packMat.uniforms.tDepth.value = readBuffer.depthTexture;
    this.compMat.uniforms.tColor.value = readBuffer.texture;
    this.compMat.uniforms.tDepth.value = readBuffer.depthTexture;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    renderer.setRenderTarget(this.packRT);
    this.quad.material = this.packMat;
    this.quad.render(renderer);

    renderer.setRenderTarget(this.tileRT);
    this.quad.material = this.tileMat;
    this.quad.render(renderer);

    renderer.setRenderTarget(this.tileDilateRT);
    this.quad.material = this.dilateMat;
    this.quad.render(renderer);

    renderer.setRenderTarget(this.dofRT);
    this.quad.material = this.gatherMat;
    this.quad.render(renderer);

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.material = this.compMat;
    this.quad.render(renderer);

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
  }

  dispose() {
    this.packRT.dispose();
    this.tileRT.dispose();
    this.tileDilateRT.dispose();
    this.dofRT.dispose();
    this.packMat.dispose();
    this.tileMat.dispose();
    this.dilateMat.dispose();
    this.gatherMat.dispose();
    this.compMat.dispose();
    this.quad.dispose();
  }
}
