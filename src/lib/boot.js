// 统一启动器：探测 → 渲染器 → 相机/场景 → 共享管线 → 帧循环 → 自适应降档
// 每个 demo 只需要实现 build(ctx) 返回场景与 update。
import * as THREE from 'three';
import { createPipeline } from './pipeline.js';
import { probeWebGL, showFallback } from './probe.js';
import { createGovernor } from './quality.js';
import { RNG } from './rng.js';
import { createNoise } from './noise.js';

const params = new URLSearchParams(location.search);
export const isCapture = params.has('shot');
export const captureTime = parseFloat(params.get('t') || '4.0');

export async function boot(options, build) {
  const probe = probeWebGL();
  if (!probe.ok) {
    showFallback(probe.reason);
    return null;
  }
  if (!probe.hdrOk) {
    showFallback('浮点渲染目标不可用（需要 EXT_color_buffer_float），无法启用 HDR 管线。');
    return null;
  }

  const seed = options.seed ?? 7;
  const width = window.innerWidth;
  const height = window.innerHeight;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
    // 截图模式保留缓冲，确保 CDP 捕获的是最后一帧而不是已清空的 backbuffer
    preserveDrawingBuffer: isCapture,
  });
  renderer.domElement.id = 'scene';
  // updateStyle=false：canvas 的 CSS 尺寸交给 site.css 的 `inset:0; 100%`。
  // 默认 true 会给元素写死 inline 的 px 宽高——iOS 主屏 Web App 启动时
  // innerHeight 常常先报一个比真实屏幕矮的值（等安全区/状态栏落定后才变），
  // 那一帧写死的 inline 高度会把画面截短，底部露出一条页面背景（用户看到
  // 的「竖屏底部黑边」）。缓冲区尺寸仍然由 resize 校正，只是不再钉住显示尺寸。
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = options.shadows !== false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    options.fov ?? 45,
    width / height,
    options.near ?? 0.1,
    options.far ?? 2000,
  );
  if (options.position) camera.position.set(...options.position);
  if (options.lookAt) camera.lookAt(...options.lookAt);

  const governor = createGovernor(renderer, options.quality || {});
  const pipeline = createPipeline(renderer, scene, camera, options.pipeline || {});

  const ctx = {
    THREE,
    renderer,
    scene,
    camera,
    pipeline,
    probe,
    rng: RNG(seed),
    noise: createNoise(seed),
    width,
    height,
    isCapture,
    captureTime,
    // demo 可以注册额外资源释放
    disposables: [],
  };

  let controller;
  try {
    controller = (await build(ctx)) || {};
  } catch (err) {
    console.error('[build failed]', err);
    showFallback(`场景构建失败：${err && err.message ? err.message : '未知错误'}`);
    return null;
  }

  // 天空球（createSky 造的背景球）有两个必须处理的坑：
  //  1) 半径必须落在远裁剪面以内，否则跨过 far 的那个四边形会被裁成一块黑菱形；
  //  2) 必须跟着相机走。球心留在原点时，相机的偏置会把「y=0 的天空分界」
  //     投影成一个椭圆暗斑——远景里看起来像一座凭空出现的黑山。
  const skyMeshes = [];
  scene.traverse((o) => {
    if (!o.userData.isSky) return;
    const r = o.geometry?.parameters?.radius || o.geometry?.boundingSphere?.radius || 900;
    const fit = (camera.far * 0.8) / r;
    if (fit < 1) o.scale.setScalar(fit);
    skyMeshes.push(o);
  });
  const syncSky = () => {
    for (const m of skyMeshes) m.position.copy(camera.position);
  };
  syncSky();

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // 同上：只改缓冲区，不写 inline 样式
    renderer.setSize(w, h, false);
    pipeline.setSize(w, h);
    controller.resize?.(w, h);
  }

  renderer.__onPixelRatioChange = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    pipeline.setSize(window.innerWidth, window.innerHeight);
  };

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 90);
  });
  // iOS 主屏 Web App 的视口在启动后还会变一次（安全区落定、Safari 转独立窗口），
  // 而 resize 事件不一定补发：pageshow / visualViewport / 几个延时点都再对一次，
  // 否则渲染缓冲区会停在最初那个偏矮的尺寸（画面被纵向拉伸）。
  addEventListener('pageshow', resize);
  window.visualViewport?.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 90);
  });
  [0, 300, 1200].forEach((ms) => setTimeout(resize, ms));

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) governor.reset();
  });

  document.body.classList.toggle('capture', isCapture);

  let elapsed = 0;
  let last = performance.now();
  let painted = false;

  // 撤加载屏的时机：等**首帧真正画完**。着色器编译、阴影贴图首渲、
  // 首帧的 mipmap/环境准备全发生在第一帧里；之前这里是建完场景就
  // `ready`，加载屏 0.7s 淡出的过程正好把「空白 → 首帧 → 首次阴影」
  // 这几下露出来，观感就是进去一闪一闪。
  const reveal = () => {
    if (painted) return;
    painted = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.body.classList.add('ready');
    }));
  };

  function frame(now) {
    const raw = now - last;
    last = now;
    const dt = Math.min(raw / 1000, 0.05);
    elapsed += dt;
    controller.update?.(elapsed, dt, ctx);
    syncSky();
    pipeline.render(dt);
    reveal();
    governor.tick(raw);
  }

  // 兜底：首帧要是因为上下文丢失永远不来，也别让加载环转到天荒地老
  setTimeout(reveal, 4000);

  if (isCapture) {
    governor.lock();
    // 固定时间采样，场景必须是 t 的纯函数才能稳定出图
    elapsed = captureTime;
    for (let i = 0; i < 4; i++) controller.update?.(elapsed, 0, ctx);
    // 持续出同一帧：compositor 需要新帧才能被 CDP 捕获（一次性渲染常截到黑）
    renderer.setAnimationLoop(() => {
      controller.update?.(elapsed, 0, ctx);
      syncSky();
      pipeline.render(0);
    });
    setTimeout(() => {
      window.__ready = true;
    }, 500);
  } else {
    renderer.setAnimationLoop(frame);
  }

  window.__demo = { ctx, controller, pipeline, renderer, camera, scene };
  return window.__demo;
}
