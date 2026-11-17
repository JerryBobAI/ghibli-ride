// 统一启动器：探测 → 渲染器 → 相机/场景 → 共享管线 → 帧循环 → 自适应降档
// 每个 demo 只需要实现 build(ctx) 返回场景与 update。
import * as THREE from 'three';
import { createPipeline } from './pipeline.js?v=20261125e';
import { probeWebGL, showFallback } from './probe.js';
import { createGovernor } from './quality.js';
import { createPerfHud } from './perf.js?v=20261130t';
import { RNG } from './rng.js';
import { createNoise } from './noise.js';

const params = new URLSearchParams(location.search);
export const isCapture = params.has('shot');
export let DIAG = null;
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

  // 真机单变量对照开关：`?noshadow` / `?nobloom`。
  // iPhone 上没有 WebGL 计时器查询，唯一能测的就是 `?perf` 的帧时长。想找出
  // 每帧 70ms 花在哪一段，只能一次关掉一样、读三个数对比。两个都不传时行为
  // 与原来完全一致（不传 ≠ 关）。注意必须在这里关阴影：材质的着色器编译发生在
  // 首帧，那时 shadowMap.enabled 已经是最终值，关得晚会白编译一遍带阴影的版本。
  DIAG = {
    shadow: !params.has('noshadow'),
    bloom: !params.has('nobloom'),
    grass: !params.has('nograss'),
  };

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
  renderer.shadowMap.enabled = options.shadows !== false && DIAG.shadow;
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
  const pipeOpts = { ...(options.pipeline || {}) };
  if (!DIAG.bloom) pipeOpts.bloom = { ...(pipeOpts.bloom || {}), enabled: false };
  const pipeline = createPipeline(renderer, scene, camera, pipeOpts);

  // `?perf` 角标：真机上唯一能读到帧率的手段（Safari 不给 WebGL 计时器查询）。
  // 截图模式不要，免得污染出片。
  // 角标第三行写清「这是什么条件」：构建号从入口 <script src="main.js?v=…">
  // 上读（构建号只有一个事实源，别在 JS 里再抄一份），再加上当前开着的诊断
  // 开关。这样用户截图回传时不用再问一句「这是哪个地址打开的」。
  const buildTag = (document.querySelector('script[src*="main.js?v="]')?.getAttribute('src') || '')
    .match(/v=([0-9a-z]+)/)?.[1] || '';
  const diagTag = [DIAG.shadow ? '' : '无阴影', DIAG.bloom ? '' : '无泛光', DIAG.grass ? '' : '无草'].filter(Boolean).join(' + ');
  const hudTag = [buildTag ? `build ${buildTag}` : '', diagTag].filter(Boolean).join(' · ');
  // 角标常驻创建（截图模式除外）：真机上没法改地址栏加 `?perf`，所以开关
  // 做成「点左上角标题」——`?perf` 只是让它在进场景时就亮着。
  const perfHud = !isCapture ? createPerfHud({ tag: hudTag }) : null;
  if (perfHud) {
    document.body.appendChild(perfHud.el);
    window.__perf = perfHud.stats;
    if (params.has('perf')) perfHud.setVisible(true);
  }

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
    perfHud,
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

  // iOS 主屏 App 的视口收缩 bug（iOS 17 ~ 26 都在）：横竖屏切换、从后台回来、
  // 或某些冷启动路径下，innerHeight / visualViewport / 100dvh 会**一起**少掉
  // 一条状态栏的高度（实测 iPhone 15 Pro：852 → 793），底部永久露出一条 59px
  // 的页面底色，固定底栏也随之整体浮高同样的距离。
  // 这个差额在 CSS 里量不出来（100% 跟着错的视口走），只能拿 screen 的物理
  // 尺寸对照；一旦对不上，就「隐藏一个整屏元素 → 同步回流 → 恢复」，逼
  // WebKit 重新量一次窗口——通常这一下就把视口拉回真实高度。
  const standalone = navigator.standalone === true
    || matchMedia('(display-mode: standalone)').matches;
  const screenLong = Math.max(screen.width, screen.height);
  const screenShort = Math.min(screen.width, screen.height);
  const viewportChin = () => {
    if (!standalone) return 0;
    const physical = window.innerHeight >= window.innerWidth ? screenLong : screenShort;
    const short = physical - window.innerHeight;
    return short > 8 ? short : 0;
  };
  const healProbe = document.createElement('div');
  healProbe.setAttribute('aria-hidden', 'true');
  healProbe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
  document.body.appendChild(healProbe);
  const healViewport = () => {
    if (!viewportChin()) return;
    healProbe.style.display = 'none';
    void healProbe.offsetHeight;   // 同步回流：中间不插绘制，不闪帧
    healProbe.style.display = '';
    resize();
  };
  [0, 300, 1200].forEach((ms) => setTimeout(healViewport, ms + 60));
  addEventListener('pageshow', () => setTimeout(healViewport, 60));
  addEventListener('orientationchange', () => setTimeout(healViewport, 260));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) setTimeout(healViewport, 120);
  });

  // 横向的同一类「视口没跟上」：先竖屏进入、启动页还挂着的时候转横屏，fixed
  // 全屏层会停在旋转前的宽度——屏幕右边留一条页面底色（黑）；一进来就横屏
  // 则不会。判据两条，任一成立就重排：
  //   ① screen.orientation 说是横屏，但 innerWidth/innerHeight 还是竖的
  //      （这就是 WebKit 那条「orientationchange 之后 innerWidth 不更新」的老 bug）；
  //   ② 布局视口宽度（documentElement.clientWidth，fixed 层按它铺满）和
  //      innerWidth 差出一大截——布局视口停在旋转前的尺寸上。
  // 修法沿用上面那条：先滚一下（iOS 上这一下就会带着布局视口重算），不够再
  // 用探针「隐藏 → 同步回流 → 恢复」逼整个文档重排，最后重算渲染尺寸。
  const layoutStale = () => {
    const t = screen.orientation?.type || '';
    const wantLandscape = t ? t.startsWith('landscape') : null;
    const isLandscape = window.innerWidth > window.innerHeight;
    if (wantLandscape !== null && wantLandscape !== isLandscape) return true;
    return Math.abs(document.documentElement.clientWidth - window.innerWidth) > 32;
  };
  const healLayout = () => {
    if (!layoutStale()) return;
    window.scrollTo(0, 0);
    if (!layoutStale()) { resize(); return; }
    healProbe.style.display = 'none';
    void healProbe.offsetHeight;   // 同步回流：中间不插绘制，不闪帧
    healProbe.style.display = '';
    resize();
  };
  [0, 260, 700].forEach((ms) => setTimeout(healLayout, ms));
  addEventListener('resize', () => setTimeout(healLayout, 140));
  addEventListener('pageshow', () => setTimeout(healLayout, 60));
  addEventListener('orientationchange', () => {
    [0, 260, 700].forEach((ms) => setTimeout(healLayout, ms));
  });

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
    perfHud?.tick(raw, renderer, governor);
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

  window.__demo = { ctx, controller, pipeline, renderer, camera, scene, governor, perfHud };
  return window.__demo;
}
