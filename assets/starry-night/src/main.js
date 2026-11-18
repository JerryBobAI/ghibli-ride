// 装配：探测 → 画天空 → 地形/远山 → 村庄 → 柏树 → 相机 → 管线 → 循环
import * as THREE from '../vendor/three.module.js';
import { paintSkyPlate, buildDome } from './sky.js';
import { buildGround, buildHills } from './terrain.js';
import { buildVillage } from './village.js';
import { buildBushes } from './bushes.js';
import { buildCypress } from './cypress.js';
import { createPipeline } from './pipeline.js';
import { CameraRig } from './camera.js';

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

function fail(msg) {
  const l = $('loader');
  if (l) {
    l.innerHTML = `<h1 style="letter-spacing:.1em">星月夜</h1>
      <div class="sub" style="max-width:36em;line-height:1.9;letter-spacing:.06em;text-align:center">${msg}</div>`;
  }
  console.error(msg);
}

function probeFloatRT(renderer) {
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat });
  try {
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.setRenderTarget(null);
    const gl = renderer.getContext();
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    rt.dispose();
    return ok;
  } catch (e) {
    rt.dispose();
    return false;
  }
}

async function boot() {
  const renderer = new THREE.WebGLRenderer({
    antialias: false, powerPreference: 'high-performance', alpha: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  document.body.appendChild(renderer.domElement);

  if (!renderer.capabilities.isWebGL2) { fail('需要 WebGL2。'); return; }
  if (!probeFloatRT(renderer)) { fail('需要半浮点渲染目标（RGBA16F）。'); return; }

  const spec = await fetch('./spec.json').then((r) => r.json());

  const bar = $('bar'), msg = $('loadMsg');
  const setProgress = (p) => {
    window.__progress = p;
    bar.style.width = `${Math.round(p * 100)}%`;
    if (p < 0.16) msg.textContent = '调颜料 · 群青与柠檬黄';
    else if (p < 0.55) msg.textContent = '起稿 · 天上的涡旋';
    else if (p < 0.78) msg.textContent = '铺笔触 · 一刷一刷地走';
    else if (p < 0.9) msg.textContent = '点星与月';
    else msg.textContent = '做画布肌理';
  };

  const plate = await paintSkyPlate(spec, setProgress);

  // 调试：?dump=sky 直接看画出来的那张画布
  const dump = params.get('dump');
  if (dump) {
    const c = dump === 'normal' ? plate.normalCanvas : dump === 'height' ? plate.heightCanvas : plate.colorCanvas;
    c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#111;z-index:50';
    document.body.appendChild(c);
    $('loader').classList.add('hide');
    window.__ready = true;
    return;
  }

  const scene = new THREE.Scene();
  // 视场：横屏按「横向覆盖整幅画」(hFovDeg) 反推纵向 FOV。
  // 竖屏反过来——锁纵向、横向自然裁切。之前对竖屏也用「保底 52°」，
  // 手机 0.46 的宽高比会把纵向推到 119°，天穹极区（az/el 映射退化处）整片竖条纹挤进画面上方。
  const hFov = (spec.camera.hFovDeg || 60) * Math.PI / 180;
  const vFovFor = (aspect) => {
    if (aspect < 1.05) return Math.min(72, 2 * Math.atan(Math.tan(hFov / 2) / 1.05) * 180 / Math.PI);
    return Math.max(52, 2 * Math.atan(Math.tan(hFov / 2) / aspect) * 180 / Math.PI);
  };
  const camera = new THREE.PerspectiveCamera(vFovFor(window.innerWidth / window.innerHeight), window.innerWidth / window.innerHeight, 0.5, 2600);
  camera.userData.dom = renderer.domElement;

  // —— 光场 ——
  const L = spec.light;
  const hemi = new THREE.HemisphereLight(
    new THREE.Color(L.skyFill[0], L.skyFill[1], L.skyFill[2]),
    new THREE.Color(L.groundFill[0], L.groundFill[1], L.groundFill[2]),
    L.fillIntensity,
  );
  scene.add(hemi);
  const moonLight = new THREE.DirectionalLight(
    new THREE.Color(L.moonColor[0], L.moonColor[1], L.moonColor[2]), L.moonIntensity,
  );
  moonLight.position.set(L.moonDir[0] * 200, L.moonDir[1] * 200, L.moonDir[2] * 200);
  moonLight.target.position.set(0, 0, -10);
  scene.add(moonLight, moonLight.target);

  // —— 天穹 ——
  const dome = buildDome(plate);
  scene.add(dome.mesh);

  // —— 地形、远山、村庄、柏树 ——
  buildGround(scene, spec);
  buildHills(scene, spec);
  buildVillage(scene, spec);
  buildBushes(scene, spec);
  const cypress = buildCypress(scene, spec);

  // —— 管线与相机 ——
  const pipe = createPipeline(renderer, scene, camera);
  const rig = new CameraRig(camera, spec);

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = vFovFor(w / h);
    camera.updateProjectionMatrix();
    rig.setAspect(w / h);
    pipe.setSize(w, h, pr);
  }
  resize();
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);

  // —— 循环 ——
  let t0 = performance.now();
  let last = t0;
  function frame(now) {
    const t = (now - t0) / 1000;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    rig.update(dt, t);
    dome.mat.uniforms.uTime.value = t;
    cypress.userData.update(t);
    pipe.render(t);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 揭幕
  $('loader').classList.add('hide');
  setTimeout(() => $('title').classList.add('hide'), 7000);
  setTimeout(() => $('hint').classList.add('hide'), 9000);

  window.__scene = { scene, camera, renderer, plate, pipe, rig, spec };
  window.__ready = true;
}

boot().catch((e) => fail('启动失败：' + (e?.message || e)));
