// 丁达尔光柱 + 悬浮微粒。
// 光柱：加法混合的竖直薄片，长轴沿太阳方向；屏幕半宽超阈值整根淡出（防近处「浅色板」）。
import * as THREE from 'three';
import { mulberry32 } from './rng.js?v=20261118f';
import { shared, SURFACE_Y } from './water.js?v=20261118e';

const SEED = 44117;

// 太阳光斑：水面上的强光源，光柱由此向下扇形展开（参考图的关键构图锚点）
export function buildSunGlow(scene) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSize: { value: 7.0 } },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform float uSize;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // 必须放在**折射后**的视方位：从水下看太阳被斯涅尔定律压向天顶
        // （22° 仰角 → 46°），按未经折射的 uSunDir 摆，画面上会出现两个太阳
        vec3 ap = -refract(-uSunDir, vec3(0.0, 1.0, 0.0), 0.75);
        // 高度必须取 SURFACE_Y：写死 6.2 时水面一改到 8.4，相机升到 6.6 后
        // 分子变负，光晕被摆到相机后下方，7m 见方的加性贴图 depthTest=false
        // 直接盖满全屏——俯瞰视角整幅白屏的元凶
        vec3 c = uCamPos + ap * ((${SURFACE_Y.toFixed(2)} - uCamPos.y) / max(ap.y, 0.15));
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += position.xy * uSize;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 d = vUv - 0.5;
        float r = length(d) * 2.0;
        float ang = atan(d.y, d.x);
        // 放射状光须：两个角频率相乘才有参考图那种「长短不齐的星芒」，
        // 单一频率读成均匀的齿轮。须的调制必须作用到晕圈上，只调核等于没调。
        float rays = 0.18 + 0.82 * pow(abs(sin(ang * 9.0 + uTime * 0.10)), 3.0)
                          * (0.55 + 0.45 * sin(ang * 23.0 - uTime * 0.23));
        // 核心必须小：pow 指数 4 时亮核占半径的 20%，在 6m 处就是两米多的白盘
        float core = pow(max(1.0 - r, 0.0), 16.0);
        float halo = pow(max(1.0 - r, 0.0), 2.4) * 0.34;
        float I = (core * 7.0 + halo * 0.62) * (0.35 + 1.55 * rays);
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.83) * I, 1.0);
      }
    `,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  scene.add(m);
  return m;
}

export function buildShafts(scene) {
  const group = new THREE.Group();
  // **折射后**的光线方向，和 buildSunGlow 用同一条：从水下看太阳被斯涅尔定律
  // 压向天顶（22° 仰角 → 44° 离垂比），光柱沿着这个方向走才对得上天上的亮斑。
  // 用未经折射的 uSunDir（离垂 68°）时，光柱几乎是横着飞的，长度一算就只有
  // 5.9m，整束卡在水面下 1m 内——水平机位完全看不见。
  const sunDir = shared.uSunDir.value.clone();
  const I = sunDir.clone().negate();
  const cosi = -I.y, eta = 0.75;
  const kk = Math.max(0, 1 - eta * eta * (1 - cosi * cosi));
  const A = I.multiplyScalar(eta).addScaledVector(new THREE.Vector3(0, 1, 0), eta * cosi - Math.sqrt(kk)).normalize();

  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uRayDir: { value: A } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute float aHalfW;
      attribute float aGain;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform vec3 uRayDir;
      varying vec2 vUv;
      varying float vWide;
      varying float vNear;
      varying float vSunT;
      varying float vGain;
      void main() {
        vUv = uv;
        vGain = aGain;
        // 柱面 billboard：薄片绕**自身轴**转到尽量正对相机。
        // 固定朝向时会有半个场景的光柱正好侧对镜头，宽度趋零亮度不减，
        // 屏幕上就是几道硬边亮缝或整片消失（之前所有薄片共用一个朝向）。
        vec3 C = modelMatrix[3].xyz;              // 本束中心（世界系）
        vec3 Ax = normalize(uRayDir);             // 束轴
        vec3 toCam = uCamPos - C;
        vec3 R = cross(Ax, toCam);
        float rl = length(R);
        vec3 fb = abs(Ax.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
        R = rl > 1e-3 ? R / rl : normalize(cross(Ax, fb));   // 视线与束轴重合时的兜底
        // 沿轴渐宽：uv.y=0 是水面端，到底端展成 2.6 倍。
        // 等宽直柱是「灯管」，参考图的光是从水面一点向海床散开的锥形带
        float spread = 1.0 + 1.6 * vUv.y;
        vec3 wp = C + R * position.x * spread + Ax * position.y;

        vec4 cClip = projectionMatrix * viewMatrix * vec4(C, 1.0);
        vec4 eClip = projectionMatrix * viewMatrix * vec4(C + R * aHalfW, 1.0);
        // 屏幕半宽超阈值整根淡出：近处光柱会摊成一块直边浅色板。
        // 按束心处的世界半宽投出来算，逐束恒定，不随顶点位置飘。
        // 阈值随束宽一起放宽：宽度从 1.6m 以内放大到 0.55–1.6m 后，
        // 旧的 0.055–0.13 会把中距离的宽束整根淡出，束场反而比改之前更稀
        vWide = cClip.w > 0.05 && eClip.w > 0.05
              ? 1.0 - smoothstep(0.085, 0.22, abs(eClip.x / eClip.w - cClip.x / cClip.w))
              : 0.0;

        // 与束轴的垂距（不是到顶点的距离）：14m 长的斜束，顶点离得很远但柱体可能贴着相机
        float tAxis = dot(toCam, Ax);
        float dCam = length(toCam - Ax * tAxis);
        vNear = smoothstep(0.34, 1.9, dCam);
        // 朝太阳方向的束更亮：参考图的光柱是一把从太阳扇下来的，不是均匀雾
        // 线性而不是 1.6 次幂：聚光感的另一半来自「只有正对太阳的那两三根亮」，
        // 参考图是整个朝太阳的半边都有一层，背对的一半也不是全黑
        vSunT = max(dot(-normalize(toCam), uSunDir), 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform float uTime;
      varying vec2 vUv;
      varying float vWide;
      varying float vNear;
      varying float vSunT;
      varying float vGain;
      float h21(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float vn2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        float x = (vUv.x - 0.5) * 3.2;
        // 单一宽带剖面。「光太聚」的量纲原因是旧双层剖面的半高宽只有 0.1–0.34m，
        // 10m 处压在屏幕上就是 1–4 像素的实线，再亮就是一道聚光灯。
        // 参考图的束是一整条 2–7° 张角的散射带，中心只比背景亮三四成。
        // 边缘必须归零：旧版边缘还留 18%，平面边界在屏幕上直接是一条直线
        float profile = exp(-x * x * 0.42) * (1.0 - smoothstep(0.55, 1.0, abs(x) * 0.625));
        // 平面 +Y 已转到光线方向 L（向下），uv.y=0 才是水面端 → 上亮下衰
        float yUp = 1.0 - vUv.y;
        // 顶端软化：光柱平面在水面处被几何截断，硬边一眼看出是几张薄片。
        // 竖向不能掉太快：透射光一路照到礁面，pow 2.6 在中段就衰减到 0.1，
        // 画面上只剩水面下方一截，读起来像灯不是光
        float vert = (1.0 - smoothstep(0.90, 1.0, yUp)) * (0.12 + 0.88 * pow(yUp, 1.6));
        // 流动条纹：水面波纹投下的光束纹理
        float streak = vn2(vec2(vUv.x * 6.5 + uTime * 0.12, vUv.y * 2.4 - uTime * 0.5)) * 0.50 + 0.68;
        streak *= 0.80 + 0.20 * vn2(vec2(vUv.x * 14.0, vUv.y * 5.5 - uTime * 0.9));
        // 沿轴的长波调制：整根等亮会让每束都像同一根灯管，真实光束中段有断层
        streak *= 0.42 + 0.58 * vn2(vec2(vUv.x * 1.35 + vGain * 9.0, vUv.y * 0.85 - uTime * 0.06));
        // 0.72：0.42 时束在画面里几乎消失了（整体只抬高 4 个色阶），
        // 但剖面已经摊宽、没有中心尖峰，这个量级不会再回到「白条」
        // 提高到 0.95：太阳升到 70° 后束是近竖直的，落在白沙上的那半段被
        // 加性混合吃掉了，只剩水面下那段还能看见，0.72 在正常机位只剩两根细丝
        float I = profile * vert * streak * vWide * vNear * vGain * (0.55 + 0.75 * vSunT) * 0.95;
        gl_FragColor = vec4(vec3(0.70, 0.89, 1.0) * I, 1.0);
      }
    `,
  });

  const rng = mulberry32(SEED);
  // 束要从水面一路打到海床以下：旧版 length 写成 SURFACE_Y-0.3 是沿「离垂 68°」
  // 的旧方向量的，投影到 y 只有 2.2m，整束悬在水面附近。现在按竖直落差反算长度。
  const height = (SURFACE_Y + 4.0) / Math.max(-A.y, 0.25);
  // 整束场跟着相机平移（group.position 在帧循环里设成相机 xz）：
  // 光柱是平行光束，跟着相机平移不会有视差错觉。
  // 根数是「密度」最直接的杠杆：30 根撒在 17m 内，横拍同时入画五六根，
  // 而且互相叠亮，整片水柱糊成白色。16 根撒到 24m，画面上留 2–3 根才像照片
  const N = 22;
  for (let i = 0; i < N; i++) {
    // 极坐标撒点：中心密、外圈疏，保证抬头时屏幕上处处有束
    const a = rng() * 6.2831853;
    const rr = Math.pow(rng(), 0.62) * 20;
    const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
    // 束宽要按「屏幕上看到的张角」定，不是按几何好看：0.55–1.6m 在 10m 处
    // 是 2.5–7°，和参考图的光带同量级；再细就回到聚光灯
    const width = 0.55 + rng() * 1.05;
    const geo = new THREE.PlaneGeometry(width, height);
    geo.setAttribute('aHalfW', new THREE.BufferAttribute(new Float32Array(4).fill(width * 0.5), 1));
    // 逐束增益：等亮会读成一排等距的灯管，真实光束强弱差得很开；上限压到 0.85
    geo.setAttribute('aGain', new THREE.BufferAttribute(new Float32Array(4).fill(0.30 + rng() * 0.55), 1));
    const m = new THREE.Mesh(geo, mat);
    // 束顶落在水面上，沿折射光线向下延长 —— 朝向交给顶点着色器的柱面 billboard
    m.position.set(px + A.x * height * 0.5, SURFACE_Y + A.y * height * 0.5 - rng() * 0.3, pz + A.z * height * 0.5);
    group.add(m);
  }
  scene.add(group);
  return group;
}

// 悬浮微粒：盒环绕相机 + 最小像素钳制（保能量）
export function buildParticles(scene) {
  const COUNT = 420;
  const rng = mulberry32(SEED + 7);
  const seeds = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    seeds[i * 4] = rng() * 2 - 1;
    seeds[i * 4 + 1] = rng() * 2 - 1;
    seeds[i * 4 + 2] = rng() * 2 - 1;
    seeds[i * 4 + 3] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uHalf: { value: new THREE.Vector3(4, 3, 4) } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec3 uHalf;
      varying float vFade;
      void main() {
        vec3 p = aSeed.xyz * uHalf;
        p.x += sin(uTime * 0.08 + aSeed.w * 40.0) * 0.45;
        p.y += sin(uTime * 0.06 + aSeed.w * 31.0) * 0.28;
        p.z += cos(uTime * 0.07 + aSeed.w * 27.0) * 0.45;
        vec4 mv = viewMatrix * vec4(uCamPos + p, 1.0);
        float dist = -mv.z;
        float sizeM = 0.0016 + aSeed.w * aSeed.w * 0.0020;
        float px = sizeM / max(dist, 0.1) * 1400.0;
        float rendered = max(px, 1.4);
        gl_PointSize = rendered;
        vFade = (px / rendered) * smoothstep(0.4, 1.2, dist) * smoothstep(11.0, 5.0, dist);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      varying float vFade;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float a = (1.0 - smoothstep(0.55, 1.0, length(d) * 2.0)) * vFade * 0.35;
        gl_FragColor = vec4(vec3(0.88, 0.94, 1.0) * a, a);
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}
