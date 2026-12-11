// 组装：探测 → 场景（天空/光场 → 地形 → 远景 → 水 → 礁石 → 建筑 → 植被）
//        → 相机（照片构图/自由）→ HDR composer + 胶片收尾 → loop
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { buildSky, SUN_DIR, FOG_COLOR } from './sky.js';
import { buildTerrain, heightAt } from './terrain.js';
import { buildBackdrop } from './backdrop.js';
import { buildWater } from './water.js';
import { buildRocks } from './rocks.js';
import { buildVilla } from './villa.js';
import { buildVegetation } from './vegetation.js';
import { CAMERA } from './layout.js';

const st = document.getElementById('st');
const qs = new URLSearchParams(location.search);
const qaMode = qs.get('qa') === '1';
const camMode = qs.get('cam') || 'free';   // 默认自由探索（初始机位=照片机位）；?cam=photo 锁定构图
const cleanMode = qs.get('clean') === '1';
const noSplash = qs.get('nosplash') === '1';
if (cleanMode) document.body.classList.add('clean');

// ?lang=en 英文 UI（与站内 quiz/piano 同款 pattern）：[中文, 英文] 双语表，
// 本页 JS 侧文案仅 WebGL 报错与环绕按钮两处；静态 HTML 走 index.html 的 data-en 约定。
// export 供其他 src 模块未来 import。
export const IS_EN = qs.get('lang') === 'en';
export const L = {
  webgl2: ['需要 WebGL 2', 'WebGL 2 required'],
  orbit: ['环绕', 'Orbit'],
  orbitStop: ['停转', 'Stop'],
};
export const t = (k) => (IS_EN ? L[k][1] : L[k][0]);

function hideSplash() {
  const sp = document.getElementById('splash');
  if (!sp) return;
  sp.classList.add('out');
  setTimeout(() => sp.remove(), 700);
}

function boot() {
  const mark = (s) => { if (st) st.textContent = '· ' + s; };
  mark('webgl2');
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error(t('webgl2'));

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: qaMode,
  });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // 参考图全图均值 119，原来 1.0 时只有 100——曝光抬一档再配合天光填充
  // 1.12→1.16（v46 实锤：去暖平衡后各带仍系统性欠 b 4-28、暗部 12.6% 超
  // ref 9.6%、全图均值 (105,130,124) 偏暗——曝光 +3.6% 让 b/r 同向收敛）
  renderer.toneMappingExposure = 1.16;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); if (st) st.textContent = 'CTX LOST'; window.__CTXLOST = true;
  });

  const scene = new THREE.Scene();
  // 大气：与水面 shader 内同参（0.0014）。参考图 700 m 外的湖面已经白到接近霾色
  scene.fog = new THREE.FogExp2(FOG_COLOR.clone(), 0.0014);

  const camera = new THREE.PerspectiveCamera(CAMERA.vfov, innerWidth / innerHeight, 0.5, 12000);

  // ---- 光 ----
  const sun = new THREE.DirectionalLight('#fff0d6', 3.15);
  sun.position.copy(SUN_DIR).multiplyScalar(760);
  sun.target.position.set(0, 12, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = -130; sc.right = 130; sc.top = 130; sc.bottom = -130;
  sc.near = 300; sc.far = 1300;
  // 必须手动更新投影矩阵：LightShadow.updateMatrices 只用现成的 projectionMatrix，
  // 改完 left/right/near/far 不调这句，阴影相机永远是构造函数里的 ±5，
  // 场景里除了台地中心一小块之外全都「无阴影」——这是整图没有接触阴影的真因
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.00060;
  sun.shadow.normalBias = 0.10;
  scene.add(sun);
  scene.add(sun.target);
  // 天光填充给到 0.85：参考图暗部占比 9.6%，原来 0.50 时我们到 18.2%，
  // 阴影一片死黑、绿植饱和度也过高；抬高半球光同时把蓝通道提上来
  scene.add(new THREE.HemisphereLight('#cfe0ea', '#6a5842', 0.85));

  // ---- 天空 + IBL ----
  mark('sky');
  const sky = buildSky(scene);
  mark('env');
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), sky.mesh.material));
  // 下半球：湖面 + 岩坡的混合反照率（纯天空会让所有暗面泛蓝）
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(46, 32),
    new THREE.MeshBasicMaterial({ color: '#555849' }),
  );
  envGround.rotation.x = -Math.PI / 2;
  envGround.position.y = -3.5;
  envScene.add(envGround);
  scene.environment = pmrem.fromScene(envScene, 0, 0.1, 120).texture;
  pmrem.dispose();

  // ---- 场景件 ----
  mark('terrain'); if (qs.get('noterrain') !== '1') buildTerrain(scene);
  mark('backdrop'); if (qs.get('nobackdrop') !== '1') buildBackdrop(scene);
  mark('water'); const water = buildWater(scene, renderer);
  const dbgWater = Number(qs.get('dbgwater') || 0);
  if (dbgWater) water.uniforms.uDebug.value = dbgWater;
  if (qs.get('dbgtex') === '1') {
    const pts = [[0, 150], [0, 90], [0, 10], [-40, 30], [60, 0], [0, -60]];
    const probe = pts.map(([x, z]) => `(${x},${z})=${heightAt(x, z).toFixed(1)}`).join(' ');
    window.__heightProbe = probe;
    const tex = water.uniforms.uDepthTex.value;
    const d = tex.image.data;
    let mn = 255, mx = 0, sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 53) { mn = Math.min(mn, d[i]); mx = Math.max(mx, d[i]); sum += d[i]; n++; }
    window.__depthStats = `len=${d.length} w=${tex.image.width} h=${tex.image.height} min=${mn} max=${mx} mean=${(sum / n).toFixed(1)}`;
    if (st) st.textContent = 'depth ' + window.__depthStats;
  }
  mark('rocks'); buildRocks(scene);
  mark('villa'); const villa = buildVilla(scene, renderer);
  mark('vegetation'); const veg = buildVegetation(scene);

  // ---- 机位 ----
  const PHOTO_POS = new THREE.Vector3(...CAMERA.pos);
  const PHOTO_LOOK = new THREE.Vector3(...CAMERA.look);
  camera.position.copy(PHOTO_POS);
  camera.lookAt(PHOTO_LOOK);
  const eul0 = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');

  let controls = null;
  if (camMode === 'free') {
    let pitch = eul0.x, yaw = eul0.y;
    const posQ = qs.get('pos');
    if (posQ) {
      const [px, py, pz, lx, ly, lz] = posQ.split(',').map(Number);
      camera.position.set(px, py, pz);
      camera.lookAt(lx || 0, ly || 0, lz || 0);
      const eul = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
      pitch = eul.x; yaw = eul.y;
    }
    controls = buildFlyControls(camera, renderer.domElement, {
      pitch, yaw, photoPos: PHOTO_POS, photoLook: PHOTO_LOOK,
    });
  }

  // ---- HDR composer ----
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType, samples: 4,
  });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.13, 0.55, 0.86);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // 胶片收尾（显示域）：暗角 + 亮度加权颗粒 + r² 色差 + 轻锐化
  const filmPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uGrain: { value: 0.055 },
      uVig: { value: 0.12 },
      uCA: { value: 0.0040 },
      uSharpen: { value: 0.20 },
      uRes: { value: new THREE.Vector4(1, 1, 1, 1) },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform float uTime, uGrain, uVig, uCA, uSharpen;
      uniform vec4 uRes;
      float fhash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        vec2 q = vUv - 0.5;
        vec4 c = texture2D(tDiffuse, vUv);
        // 径向色差按 r² 增长：中心几乎无色边，只在画面角落可见
        c.r = texture2D(tDiffuse, vUv + q * (dot(q, q) * uCA)).r;
        c.b = texture2D(tDiffuse, vUv - q * (dot(q, q) * uCA)).b;
        // unsharp 4-tap：手机直出叠算法锐化，渲染通体糊是典型的 CG 指纹
        vec2 px = uRes.zw;
        vec3 nb = texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb
                + texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb;
        c.rgb += (c.rgb - nb * 0.25) * uSharpen;
        // 显示域微调色：饱和 +14%、对比 +6%、极轻微暖平衡（参考图是金色时刻）
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        c.rgb = mix(vec3(lum), c.rgb, 1.14);
        c.rgb = (c.rgb - 0.5) * 1.06 + 0.5;
        // 暖平衡废弃：参考实测各带（天/水雾/崖壁粉）b-r=50-72、r 反而低，
        // 「金色时刻压蓝」与参考方向相反——去掉后各槽位 b 全面收敛
        // （原值 ×(1.025, 1.0, 0.972) 让粉 b 欠 9、天带欠 24、水雾带欠 19）
        c.rgb *= vec3(1.0, 1.0, 1.0);
        c.rgb *= 1.0 - uVig * dot(q, q) * 2.4;
        float g = (fhash(vUv * vec2(921.0, 608.0) + fract(uTime * 0.73) * 51.0) - 0.5) * uGrain;
        c.rgb += g * (0.55 + 0.45 * clamp(dot(c.rgb, vec3(0.333)), 0.0, 1.0));
        gl_FragColor = c;
      }
    `,
  });
  composer.addPass(filmPass);

  function setFilmRes() {
    const fs = renderer.getDrawingBufferSize(new THREE.Vector2());
    filmPass.uniforms.uRes.value.set(fs.x, fs.y, 1 / fs.x, 1 / fs.y);
    water.setSize(fs.x, fs.y);
    villa.pool.setSize(fs.x, fs.y);
  }
  setFilmRes();

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    setFilmRes();
  });

  // ---- loop ----
  const clock = new THREE.Clock();
  const tFrozen = 37.0;
  function loop() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = camMode === 'free' ? clock.getElapsedTime() : tFrozen;
    sky.uniforms.uTime.value = t;
    water.uniforms.uTime.value = t;
    villa.pool.uniforms.uTime.value = t;
    if (controls) controls.update(dt);
    // 天空球跟着相机：自由飞行走远也不会飞出穹顶
    sky.mesh.position.copy(camera.position);
    villa.update(camera);
    water.update(camera);
    filmPass.uniforms.uTime.value = t;
    composer.render();
    requestAnimationFrame(loop);
  }
  loop();

  // ---- QA 钩子 ----
  window.__scene = scene;
  window.__pipe = { composer, bloom, renderer, camera, sun, filmPass, water, villa };
  window.__setExpo = (v) => { renderer.toneMappingExposure = v; };
  if (st) st.textContent = `ok ${camMode} · ${scene.children.length} objs` + (window.__depthStats ? ' · ' + window.__depthStats : '') + (window.__heightProbe ? ' · ' + window.__heightProbe : '');

  if (qaMode) {
    const lines = [];
    const m4 = new THREE.Matrix4();
    const pp = new THREE.Vector3(), qq = new THREE.Quaternion(), ss = new THREE.Vector3();
    scene.traverse((obj) => {
      if (!obj.isInstancedMesh) return;
      let inView = 0;
      for (let i = 0; i < Math.min(obj.count, 600); i++) {
        obj.getMatrixAt(i, m4); m4.decompose(pp, qq, ss);
        pp.project(camera);
        if (Math.abs(pp.x) < 1.25 && Math.abs(pp.y) < 1.25 && pp.z > -1 && pp.z < 1) inView++;
      }
      lines.push(`${obj.geometry.type.slice(0, 10)} n=${obj.count} inView=${inView}`);
    });
    window.__qaProbe = lines.join('\n');
  }

  // splash
  if (noSplash) hideSplash();
  else {
    const go = () => { hideSplash(); window.removeEventListener('pointerdown', go); };
    window.addEventListener('pointerdown', go, { once: true });
    document.getElementById('splashGo')?.addEventListener('click', go);
    // 8 秒无操作自动进入（无人值守/截图兜底）
    setTimeout(go, 8000);
  }
}

try {
  boot();
} catch (err) {
  if (st) { st.textContent = `ERR: ${err.message}`; st.style.color = '#ff9c8a'; }
  console.error(err);
}

// ---- 自由飞行控制（与 tianchi / frame-diorama 同款：桌面 + 触屏双手分工）----
function buildFlyControls(camera, dom, init) {
  const st2 = {
    yaw: init?.yaw ?? 0, pitch: init?.pitch ?? -0.05,
    keys: new Set(),
    joy: { id: -1, x: 0, y: 0, sx: 0, sy: 0 },
  };
  const photoPos = init?.photoPos, photoLook = init?.photoLook;
  camera.rotation.order = 'YXZ';

  const goPhoto = () => {
    orbit.on = false; syncOrbitBtn();
    st2.saved = { p: camera.position.clone(), yaw: st2.yaw, pitch: st2.pitch };
    camera.position.copy(photoPos);
    camera.lookAt(photoLook);
    const eul = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    st2.pitch = eul.x; st2.yaw = eul.y;
  };
  const undoPhoto = () => {
    if (!st2.saved) return;
    camera.position.copy(st2.saved.p);
    st2.pitch = st2.saved.pitch; st2.yaw = st2.saved.yaw;
    st2.saved = null;
  };

  const orbit = { on: false, az: 0, cx: 0, cz: 0, r: 120, h: 26, pitch: -0.05 };
  const btnOrbit = document.getElementById('btnOrbit');
  const syncOrbitBtn = () => {
    if (btnOrbit) {
      btnOrbit.textContent = orbit.on ? t('orbitStop') : t('orbit');
      btnOrbit.style.opacity = orbit.on ? '' : '0.72';
    }
  };
  function orbitStart() {
    orbit.r = 120;
    orbit.h = camera.position.y;
    orbit.cx = camera.position.x - Math.sin(st2.yaw) * orbit.r;
    orbit.cz = camera.position.z - Math.cos(st2.yaw) * orbit.r;
    orbit.az = Math.atan2(camera.position.x - orbit.cx, camera.position.z - orbit.cz);
    orbit.pitch = st2.pitch;
    orbit.on = true;
    syncOrbitBtn();
  }
  function orbitToggle() {
    if (orbit.on) { orbit.on = false; st2.yaw = orbit.az; st2.pitch = orbit.pitch; }
    else orbitStart();
    syncOrbitBtn();
  }
  function orbitApplyCam() {
    camera.position.set(orbit.cx + Math.sin(orbit.az) * orbit.r, orbit.h, orbit.cz + Math.cos(orbit.az) * orbit.r);
    st2.yaw = orbit.az;
    camera.rotation.set(orbit.pitch, st2.yaw, 0);
    const minY = heightAt(camera.position.x, camera.position.z) + 2.5;
    if (camera.position.y < minY) camera.position.y = minY;
    if (camera.position.y > 520) camera.position.y = 520;
  }
  function orbitPan(sideM, fwdM) {
    orbit.cx += Math.cos(st2.yaw) * sideM - Math.sin(st2.yaw) * fwdM;
    orbit.cz += -Math.sin(st2.yaw) * sideM - Math.cos(st2.yaw) * fwdM;
    orbitApplyCam();
  }
  function orbitApply(dt) {
    orbit.az += 0.10 * dt;
    orbitApplyCam();
  }
  syncOrbitBtn();

  addEventListener('keydown', (e) => {
    st2.keys.add(e.code);
    if (e.code === 'KeyP' && photoPos) goPhoto();
    if (e.code === 'Space') orbitToggle();
  });
  addEventListener('keyup', (e) => st2.keys.delete(e.code));

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const touchPts = new Map();
  let touchPinch = null;
  let touchLook = -1;
  let touchStick = -1;
  let dragging = false, lx = 0, ly = 0;

  const TAP_MOVE = 10, TAP_MS = 350, DUAL_MS = 400, DUAL2_MS = 600;
  const tapLast = { L: 0, R: 0 };
  let pairAt = 0, pairUndo = null;
  function onHandTap(hand) {
    const now = performance.now();
    tapLast[hand] = now;
    const other = hand === 'L' ? 'R' : 'L';
    if (!tapLast[other] || now - tapLast[other] > DUAL_MS) return;
    tapLast.L = tapLast.R = 0;
    const now2 = performance.now();
    if (pairUndo && now2 - pairAt < DUAL2_MS) {
      const undo = pairUndo;
      pairUndo = null; pairAt = 0;
      undo();
      return;
    }
    if (!photoPos) return;
    pairAt = now2;
    goPhoto();
    pairUndo = undoPhoto;
  }

  dom.addEventListener('contextmenu', (e) => e.preventDefault());
  dom.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      try { dom.setPointerCapture(e.pointerId); } catch (_) {}
      const hand = e.clientX < innerWidth * 0.5 ? 'L' : 'R';
      touchPts.set(e.pointerId, {
        x: e.clientX, y: e.clientY,
        x0: e.clientX, y0: e.clientY, t0: performance.now(),
        moved: 0, hand, pinched: false,
      });
      if (!touchPinch) {
        if (hand === 'L' && touchStick < 0) touchStick = e.pointerId;
        else if (hand === 'R' && touchLook < 0) touchLook = e.pointerId;
      }
      if (touchPts.size === 2) {
        const [a, b] = [...touchPts.values()];
        const span = Math.hypot(a.x - b.x, a.y - b.y);
        const together = performance.now() - Math.max(a.t0, b.t0) < 200 && span < 180;
        if (a.hand === b.hand || together) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          touchPinch = {
            ids: [...touchPts.keys()], d0: d, dPrev: d, active: false,
            cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
          };
          touchStick = -1; touchLook = -1;
          a.pinched = b.pinched = true;
        }
      }
      return;
    }
    if (!e.isPrimary) return;
    dom.setPointerCapture(e.pointerId);
    dragging = true; lx = e.clientX; ly = e.clientY;
  });
  dom.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      const pt = touchPts.get(e.pointerId);
      if (!pt) return;
      const dx = e.clientX - pt.x, dy = e.clientY - pt.y;
      pt.x = e.clientX; pt.y = e.clientY;
      pt.moved += Math.hypot(dx, dy);
      if (touchPinch && touchPinch.ids.includes(e.pointerId)) {
        const a = touchPts.get(touchPinch.ids[0]);
        const b = touchPts.get(touchPinch.ids[1]);
        if (!a || !b) { touchPinch = null; return; }
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        if (!touchPinch.active && Math.abs(d - touchPinch.d0) > 10) touchPinch.active = true;
        if (touchPinch.active && touchPinch.dPrev > 1) {
          const k = clamp(d / touchPinch.dPrev, 0.9, 1.1);
          if (orbit.on) { orbit.r = clamp(orbit.r / k, 15, 520); orbitApplyCam(); }
          else walk(Math.log(k) * 60);
        }
        touchPinch.dPrev = d;
        const mdx = cx - touchPinch.cx, mdy = cy - touchPinch.cy;
        touchPinch.cx = cx; touchPinch.cy = cy;
        if (Math.abs(mdx) > 0.01 || Math.abs(mdy) > 0.01) {
          if (orbit.on) orbitPan(mdx * orbit.r * 0.0016, -mdy * orbit.r * 0.0016);
          else walk(mdy * 0.35, mdx * 0.35);
        }
        return;
      }
      if (e.pointerId === touchStick) {
        const jdx = e.clientX - pt.x0, jdy = e.clientY - pt.y0;
        const m = Math.hypot(jdx, jdy), k2 = m > 60 ? 60 / m : 1;
        st2.joy.x = (jdx * k2) / 60; st2.joy.y = (jdy * k2) / 60;
        return;
      }
      if (e.pointerId !== touchLook) return;
      if (orbit.on) {
        orbit.az -= dx * 0.0042;
        orbit.pitch = clamp(orbit.pitch - dy * 0.0036, -1.2, 0.5);
        orbitApplyCam();
        return;
      }
      st2.yaw -= dx * 0.0032;
      st2.pitch = clamp(st2.pitch - dy * 0.0032, -1.35, 1.35);
      return;
    }
    if (!e.isPrimary || !dragging) return;
    const mdx = e.clientX - lx, mdy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    if (orbit.on) {
      orbit.az -= mdx * 0.0050;
      orbit.pitch = clamp(orbit.pitch - mdy * 0.0040, -1.2, 0.5);
      orbitApplyCam();
      return;
    }
    st2.yaw -= mdx * 0.0034;
    st2.pitch = clamp(st2.pitch - mdy * 0.0034, -1.35, 1.35);
  });
  function endPointer(e, isUp) {
    if (e.pointerType === 'touch') {
      const pt = touchPts.get(e.pointerId);
      touchPts.delete(e.pointerId);
      try { dom.releasePointerCapture(e.pointerId); } catch (_) {}
      if (isUp && pt && !pt.pinched && pt.moved < TAP_MOVE &&
          performance.now() - pt.t0 < TAP_MS) onHandTap(pt.hand);
      if (touchPinch) {
        touchPinch.ids = touchPinch.ids.filter((id) => id !== e.pointerId);
        if (touchPinch.ids.length < 2) touchPinch = null;
      }
      if (e.pointerId === touchLook) touchLook = -1;
      if (e.pointerId === touchStick) { touchStick = -1; st2.joy.x = 0; st2.joy.y = 0; }
      for (const [id, p] of touchPts) {
        if (p.hand === 'L' && touchStick < 0) touchStick = id;
        if (p.hand === 'R' && touchLook < 0) touchLook = id;
      }
      return;
    }
    dragging = false;
    try { dom.releasePointerCapture(e.pointerId); } catch (_) {}
  }
  dom.addEventListener('pointerup', (e) => endPointer(e, true));
  dom.addEventListener('pointercancel', (e) => endPointer(e, false));

  dom.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
    const dx = clamp(e.deltaX * unit, -160, 160);
    const dy = clamp(e.deltaY * unit, -160, 160);
    if (e.ctrlKey) {
      if (orbit.on) { orbit.r = clamp(orbit.r * Math.exp(dy * 0.010), 15, 520); orbitApplyCam(); }
      else walk(Math.log(Math.exp(-dy * 0.010)) * 60);
      return;
    }
    if (e.metaKey) {
      const stepY = clamp(camera.position.y * 0.006, 0.8, 3.0);
      const coarse = Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50;
      if (orbit.on) {
        if (dy) { orbit.h = clamp(orbit.h - (coarse ? Math.sign(dy) * 14 : dy * stepY * 0.8), 8, 520); orbitApplyCam(); }
        if (dx) orbitPan(dx * orbit.r * 0.0064, 0);
      } else {
        if (dy) walk(0, 0, coarse ? -Math.sign(dy) * 14 : -dy * stepY);
        if (dx) walk(dx * 0.35, 0);
      }
      return;
    }
    if (e.altKey) {
      if (orbit.on) orbitPan(dx * orbit.r * 0.0064, dy * orbit.r * 0.0064);
      else walk(-dy * 0.30, dx * 0.35);
      return;
    }
    if (dx === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50) {
      if (orbit.on) { orbit.r = clamp(orbit.r * Math.pow(0.90, Math.sign(e.deltaY)), 15, 520); orbitApplyCam(); }
      else walk(Math.sign(e.deltaY) * -6);
      return;
    }
    if (orbit.on) {
      orbit.az -= dx * 0.0040;
      orbit.pitch = clamp(orbit.pitch - dy * 0.0032, -1.2, 0.5);
      orbitApplyCam();
      return;
    }
    st2.yaw -= dx * 0.0026;
    st2.pitch = clamp(st2.pitch - dy * 0.0022, -1.35, 1.35);
  }, { passive: false });

  const toggleHelp = () => document.body.classList.toggle('help-on');
  document.getElementById('btnHelp')?.addEventListener('click', toggleHelp);
  document.getElementById('helpClose')?.addEventListener('click', toggleHelp);
  document.getElementById('btnPhoto')?.addEventListener('click', goPhoto);
  addEventListener('keydown', (e) => { if (e.code === 'KeyH') toggleHelp(); });

  const fwd = new THREE.Vector3(), rgt = new THREE.Vector3();
  function walk(dz, dx = 0, dyUp = 0) {
    fwd.set(-Math.sin(st2.yaw), 0, -Math.cos(st2.yaw));
    rgt.set(Math.cos(st2.yaw), 0, -Math.sin(st2.yaw));
    camera.position.addScaledVector(fwd, dz);
    camera.position.addScaledVector(rgt, dx);
    camera.position.y += dyUp;
    const minY = heightAt(camera.position.x, camera.position.z) + 2.5;
    if (camera.position.y < minY) camera.position.y = minY;
    if (camera.position.y > 520) camera.position.y = 520;
  }

  return {
    update(dt) {
      let mx = 0, mz = 0, my = 0;
      if (st2.keys.has('KeyW') || st2.keys.has('ArrowUp')) mz += 1;
      if (st2.keys.has('KeyS') || st2.keys.has('ArrowDown')) mz -= 1;
      if (st2.keys.has('KeyA') || st2.keys.has('ArrowLeft')) mx -= 1;
      if (st2.keys.has('KeyD') || st2.keys.has('ArrowRight')) mx += 1;
      if (st2.keys.has('KeyE')) my += 1;
      if (st2.keys.has('KeyQ')) my -= 1;
      mx += st2.joy.x;
      my -= st2.joy.y;
      const boost = st2.keys.has('ShiftLeft') || st2.keys.has('ShiftRight');
      if (orbit.on) {
        if (mz) orbit.r = clamp(orbit.r * Math.exp(-mz * 1.2 * dt), 15, 520);
        if (mx) orbitPan(mx * 60 * dt, 0);
        orbit.h = clamp(orbit.h + my * 60 * dt, 8, 520);
        orbitApply(dt);
        return;
      }
      const speed = boost ? 95 : 42;
      camera.rotation.set(st2.pitch, st2.yaw, 0);
      fwd.set(-Math.sin(st2.yaw), 0, -Math.cos(st2.yaw));
      rgt.set(Math.cos(st2.yaw), 0, -Math.sin(st2.yaw));
      const step = speed * dt;
      camera.position.addScaledVector(fwd, mz * step);
      camera.position.addScaledVector(rgt, mx * step);
      camera.position.y += my * step;
      const minY = heightAt(camera.position.x, camera.position.z) + 2.5;
      if (camera.position.y < minY) camera.position.y = minY;
      if (camera.position.y > 520) camera.position.y = 520;
    },
    goPhoto,
  };
}
