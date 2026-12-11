// 统一启动器：探测 → 渲染器 → 相机/场景 → 共享管线 → 帧循环 → 自适应降档
// 每个 demo 只需要实现 build(ctx) 返回场景与 update。
import * as THREE from 'three';
import { createPipeline } from './pipeline.js?v=20261170a';
import { probeWebGL, showFallback } from './probe.js';
import { createGovernor } from './quality.js?v=20261134a';
import { createPerfHud } from './perf.js?v=20261142a';
import { createPerfTelemetry } from './perf-telemetry.js?v=20261159a';
import { t } from './i18n.js?v=20261201a';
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
    showFallback(t('浮点渲染目标不可用（需要 EXT_color_buffer_float），无法启用 HDR 管线。'));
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
    // 后处理两条整屏 pass 的单独称重。空场景标定已证明「像素 × 近零着色成本」
    // 是免费的，而真景每帧同一屏像素要过 4 遍（场景 + Bloom + FXAA + FILM）——
    // 4 遍里哪几遍真值钱，只有逐个关掉才知道。不改画质决策，只做单变量对照。
    fxaa: !params.has('nofxaa'),
    film: !params.has('nofilm'),
    // `?basicshadow`：阴影取样降到 Basic（每像素 1 次，硬边）。
    // 这条是为「阴影到底还值多少钱」准备的：本项目固定的是 PCFShadowMap，
    // 已经是最便宜的软边档——vendor 里的 three 把 PCFSoftShadowMap 删了，
    // 传进去会自己降级成 PCF 并 warn（所以「PCFSoft 贵」这条假设不成立，
    // 别再去调它）。
    basicShadow: params.has('basicshadow'),
  };
  // `?noblur`：关掉全站的毛玻璃（见 site.css 末尾）。窗口合成那一段不归
  // app 的帧节奏管，真机抖不抖只能靠这种单变量对照来分。
  if (params.has('noblur')) document.body.classList.add('noblur');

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
  // 只能是 PCF 或 Basic：vendor 里的 three 已经删掉 PCFSoftShadowMap，传进去
  // 会自己降级成 PCF 并 warn 一行（这一幕以前没人注意，`?basicshadow` 才照出来）。
  renderer.shadowMap.type = DIAG.basicShadow
    ? THREE.BasicShadowMap
    : THREE.PCFShadowMap;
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
  // FXAA 只在像素密度撑不起锯齿时才值。DPR≥1.75 时物理像素是逻辑尺寸的
  // 3 倍以上，锯齿肉眼不可见；而这一遍全屏 pass 在 5.84MP（3200×1826）上
  // 实测吃掉整整一档帧率：关掉它 p50 33.3→16.7、p95 50→16.8，bloom 和
  // 调色都还开着。手机上 DPR 1.5，该开还是开；非 Retina 外接屏（DPR 1）
  // 同理。`?fxaa` 可强制打开做对照。
  const highDPI = renderer.getPixelRatio() >= 1.75;
  pipeOpts.fxaa ??= DIAG.fxaa && !highDPI;
  if (params.has('fxaa')) pipeOpts.fxaa = true;
  pipeOpts.filmOn ??= DIAG.film;
  // ?sea 是水下世界：它自带 ACES 后处理（两条 tonemap 曲线不能共用），
  // 飞行这套 HDR/bloom/DOF 建出来会被整段覆盖——不建，省下一整套全分辨率
  // HalfFloat RT（1600×1000 下约百 MB 级显存）。render / setSize 在
  // main.js 的 ?sea 分支里立刻被换掉，这里的空实现不会真的跑。
  const pipeline = params.has('sea')
    ? { render() {}, setSize() {}, uniforms: {}, dofPass: null }
    : createPipeline(renderer, scene, camera, pipeOpts);

  // `?perf` 角标：真机上唯一能读到帧率的手段（Safari 不给 WebGL 计时器查询）。
  // 截图模式不要，免得污染出片。
  // 角标第三行写清「这是什么条件」：构建号从入口 <script src="main.js?v=…">
  // 上读（构建号只有一个事实源，别在 JS 里再抄一份），再加上当前开着的诊断
  // 开关。这样用户截图回传时不用再问一句「这是哪个地址打开的」。
  const buildTag = (document.querySelector('script[src*="main.js?v="]')?.getAttribute('src') || '')
    .match(/v=([0-9a-z]+)/)?.[1] || '';
  const hideQ = (params.get('hide') || '').trim();
  const diagTag = [
    DIAG.shadow ? '' : '无阴影', DIAG.bloom ? '' : '无泛光', DIAG.grass ? '' : '无草',
    pipeOpts.fxaa ? '' : (DIAG.fxaa ? '高分屏免FXAA' : '无FXAA'), DIAG.film ? '' : '无调色',
    DIAG.basicShadow ? 'Basic阴影' : '',
    hideQ ? `隐藏 ${hideQ}` : '',
  ].filter(Boolean).join(' + ');
  const hudTag = [buildTag ? `build ${buildTag}` : '', diagTag].filter(Boolean).join(' · ');
  // 角标常驻创建（截图模式除外）：真机上没法改地址栏加 `?perf`，所以开关
  // 做成「点左上角标题」——`?perf` 只是让它在进场景时就亮着。
  const perfHud = !isCapture ? createPerfHud({ tag: hudTag }) : null;
  if (perfHud) {
    document.body.appendChild(perfHud.el);
    window.__perf = perfHud.stats;
    if (params.has('perf')) perfHud.setVisible(true);
  }
  // 每 5s 上报一窗 p50/p95 + 渲染开销（/__probe）。composer 每个 pass 都会
  // 调一次 renderer.render，开着 autoReset 的话 info 只会留下最后一个全屏
  // quad 的账——必须关掉、每帧自己 reset。
  renderer.info.autoReset = false;
  const telemetry = isCapture
    ? null
    : createPerfTelemetry({
      renderer,
      stats: perfHud?.stats || {},
      scene: params.has('sea') ? 'sea' : 'sky',
      build: buildTag,
    });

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
    showFallback(t('场景构建失败：{m}', { m: err && err.message ? err.message : t('未知错误') }));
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

  // 视口比物理屏矮多少（见下面的 viewportChin）：声明在 resize 之前，具体实现
  // 在视口诊断那一块接管，避免 resize 依赖后面才初始化的 const（TDZ）。
  let chinOf = () => 0;

  function resize() {
    const w = window.innerWidth;
    // iOS 主屏 App 缩视口时（852 → 793），布局视口只到 793，但**屏幕**仍是 852：
    // 固定层不会被布局视口裁掉，所以把画布按物理高度补齐，多出来的那一条正好
    // 画在屏幕最下面，盖住那条白边；贴底 HUD 靠 CSS 的 --chin 一起下移。
    const chin = chinOf();
    const h = window.innerHeight + chin;
    if (chin) renderer.domElement.style.height = `${h}px`;
    else renderer.domElement.style.height = '';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // 同上：只改缓冲区，不写 inline 样式（高度例外，见上）
    renderer.setSize(w, h, false);
    pipeline.setSize(w, h);
    controller.resize?.(w, h);
  }

  renderer.__onPixelRatioChange = () => {
    // 走 resize()，别在这里另写一遍尺寸——视口的 chin 补偿只在那一处
    resize();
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
  // 一条状态栏的高度（实测 iPhone 15 Pro：852 → 793），底部永久露出一条白边，
  // 贴底 HUD 也随之浮高同样的距离。
  // 这个差额在 CSS 里量不出来（100% 跟着错的视口走），只能拿 screen 的物理
  // 尺寸对照。两条腿：
  //   ① resize() 里按物理高度补画布 + CSS 的 --chin 下移贴底元素（一定能盖住）；
  //   ② 顺手试着让 WebKit 自己把视口拉回来（成功的话 ① 自然归零）。
  // ② 的旧写法是切换一个 position:fixed 探针的 display——固定元素根本不在
  // 布局树里，文档尺寸一点没变，WebKit 不会重新量窗口，等于空转（真机白边
  // 一直没消）。现在改成让**文档根**真的换一次高度，再重塞一遍 viewport meta，
  // 这两下都会逼它重算布局视口；补不回来就交给 ①，不再反复抖。
  const standalone = navigator.standalone === true
    || matchMedia('(display-mode: standalone)').matches;
  const screenLong = Math.max(screen.width, screen.height);
  const screenShort = Math.min(screen.width, screen.height);
  // 量一条 CSS 长度实际是多少 px（100lvh / 100dvh 这类视口单位各报各的）
  const cssLen = (len) => {
    if (!document.body) return 0;
    const d = document.createElement('div');
    d.style.cssText = `position:fixed;top:0;left:0;width:1px;height:${len};visibility:hidden;pointer-events:none`;
    document.body.appendChild(d);
    const h = Math.round(d.getBoundingClientRect().height);
    d.remove();
    return h;
  };
  // 物理高度不只有一个信源，而且它们会**一起错**：这个 bug 的形态就是
  // innerHeight / visualViewport / 100dvh 同时少掉一条状态栏，screen 在某些
  // 版本上也跟着缩。所以这里把能问的都问一遍取最大值——多量的部分只是让画布
  // 长出屏幕被裁掉，不会画错；少算就会留一条边。
  // 每次探测要量两个 CSS 长度（各逼一次布局），而 resize 是高频回调——
  // 250ms 内复用上一次的结果，避免滑动/旋转时反复整页重排。
  let probeCache = { t: -1e9, v: null };
  const viewportProbe = () => {
    if (probeCache.v && performance.now() - probeCache.t < 250) return probeCache.v;
    const inner = window.innerHeight;
    const portrait = window.innerHeight >= window.innerWidth;
    const cands = {
      inner,
      vv: Math.round(window.visualViewport?.height || 0),
      screen: portrait ? screenLong : screenShort,
      avail: portrait ? Math.max(screen.availWidth, screen.availHeight) : Math.min(screen.availWidth, screen.availHeight),
      lvh: cssLen('100lvh'),
      dvh: cssLen('100dvh'),
    };
    let target = inner;
    for (const v of Object.values(cands)) if (v > target) target = v;
    const out = { inner, target, gap: target - inner > 8 ? target - inner : 0, cands };
    probeCache = { t: performance.now(), v: out };
    return out;
  };
  // 这条差额只在 black-translucent 下是「bug」：那是视口被顶上去、底边画不到。
  // 换成 black / default 后状态栏是不透明独立条，视口比 screen 矮一截本来就对，
  // 再按差额撑画布反而是错的（画布超出视口被裁、贴底元素被推出屏幕）。
  const statusBarStyle = document
    .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    ?.getAttribute('content')?.trim().toLowerCase();
  const translucent = statusBarStyle === 'black-translucent';
  const viewportChin = () => (standalone && translucent ? viewportProbe().gap : 0);
  chinOf = viewportChin;

  // 真机取证：主屏 App 里这些数字到底是多少，本地服务收得到（/__probe →
  // /tmp/ghibli-probe.log）。只发数字、只发两次，端点不存在就静默失败。
  const reportViewport = (tag) => {
    if (!standalone) return;
    try {
      const p = viewportProbe();
      const el = renderer.domElement;
      const msg = JSON.stringify({
        v: 'boot', tag, t: Math.round(performance.now()),
        inner: [Math.round(innerWidth), Math.round(innerHeight)],
        screen: [screen.width, screen.height],
        avail: [screen.availWidth, screen.availHeight],
        vv: window.visualViewport
          ? [Math.round(visualViewport.width), Math.round(visualViewport.height), +visualViewport.scale.toFixed(3)]
          : null,
        client: [document.documentElement.clientWidth, document.documentElement.clientHeight],
        gap: p.gap, cands: p.cands,
        mode: [navigator.standalone === true, matchMedia('(display-mode: standalone)').matches],
        meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content'),
        vvTop: window.visualViewport ? +visualViewport.offsetTop.toFixed(2) : null,
        scroll: [scrollX, scrollY, document.documentElement.scrollHeight],
        chin: document.documentElement.style.getPropertyValue('--chin'),
        sb: statusBarStyle, heal: healStat,
        canvas: el ? [el.width, el.height, getComputedStyle(el).height] : null,
        dpr: devicePixelRatio,
        ua: navigator.userAgent,
      });
      if (navigator.sendBeacon) navigator.sendBeacon('/__probe', new Blob([msg], { type: 'text/plain' }));
      else fetch('/__probe', { method: 'POST', body: msg, keepalive: true }).catch(() => {});
    } catch { /* 没端点就算了 */ }
  };
  [2500, 7000].forEach((ms, i) => setTimeout(() => reportViewport(i ? 'late' : 'boot'), ms));
  const metaViewport = document.querySelector('meta[name="viewport"]');
  // 视口重排探针：iOS 只在**文档尺寸变化**时才重新量一次窗口。position:fixed 的
  // 元素不在布局树里，翻它的 display 文档纹丝不动——早先那版就是这么空转的，
  // 而且引用的 healProbe 根本没定义，一触发就 ReferenceError。
  // 现在改成临时塞一个**在正常文档流里**的 100vh 块：文档瞬间比布局视口高一截，
  // 翻转 display + 同步回流逼它重算，量到结果就把它拿走，不留可滚动面积。
  const nudgeViewport = () => {
    if (!document.body) return window.innerHeight;
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'width:1px;height:100vh;margin:0;padding:0;opacity:0;pointer-events:none;';
    document.body.appendChild(el);
    void el.offsetHeight;                        // 文档先长到 100vh
    el.style.display = 'none';
    void document.documentElement.offsetHeight;  // 同步回流：中间不插绘制
    el.style.display = '';
    void document.documentElement.offsetHeight;
    const after = window.innerHeight;
    window.scrollTo(0, 0);
    el.remove();
    return after;
  };
  let healStat = null;
  let lastNudge = -1e9;
  const healViewport = () => {
    const before = window.innerHeight;
    let after = before;
    // 只有 black-translucent 才该是满屏；量出来矮一条状态栏就先抢一次。
    // 每次重排要逼三次布局，所以 1.5s 内只做一次，避免 resize 抖动时连环重排。
    if (standalone && translucent && performance.now() - lastNudge > 1500 && viewportProbe().gap > 8) {
      lastNudge = performance.now();
      after = nudgeViewport();
      probeCache.v = null;   // 重排过，缓存作废
    }
    healStat = [before, after];
    const chin = viewportChin();
    // --chin 是布局侧的唯一开关：画布补偿和贴底元素的位移都读它
    document.documentElement.style.setProperty('--chin', chin ? `${chin}px` : '0px');
    resize();
  };
  // 冷启动时视口可能要两三秒才定下来（首帧、安全区落定、从后台回来各一次），
  // 采样点拉到 9s；补不回来就只会重复设置同样的 --chin，不会闪。
  [0, 300, 1200, 2400, 4000, 6500, 9000].forEach((ms) => setTimeout(healViewport, ms + 60));
  addEventListener('pageshow', () => setTimeout(healViewport, 60));
  addEventListener('orientationchange', () => setTimeout(healViewport, 260));
  addEventListener('resize', () => setTimeout(healViewport, 220));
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
    nudgeViewport();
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

  // ── 自适应锁帧 ──────────────────────────────────────────────────
  // 真机实测的形态是：冷机 60fps，飞一会儿掉到 15~25 并**来回抖**，锁屏放凉
  // 回来又是 60——和设备温度同步，与场景内容、相机朝向都无关（掉帧时甚至
  // 没在看城堡）。这是 GPU 长时间满负荷发热 → 降频 → 回落的循环。
  // 做法：持续低帧若干秒后把帧率上限钉住，帧间隔翻倍，GPU 有了空转间隙，
  // 发热慢一个档，抖动消失。只在调用方传 `frameCap` 时生效（本项目只有
  // 移动端传，桌面交给 vsync）。
  const fcap = options.frameCap || null;
  const fcWarm = fcap ? (fcap.warmupSec ?? 4) * 1000 : 0;
  const fcHold = fcap ? (fcap.holdSec ?? 3) * 1000 : 0;
  const fcMinFps = fcap ? (fcap.minFps ?? 24) : 0;
  const fcCapFps = fcap ? (fcap.capFps ?? 30) : 0;
  const fcInterval = fcCapFps ? 1000 / fcCapFps : 0;
  let fcLocked = false;
  let fcStart = -1;
  let fcLowFor = 0;
  let fcWinSum = 0;
  let fcWinN = 0;
  let fcLastWin = 0;

  function frameCapReset() {
    fcLocked = false;
    fcStart = -1;
    fcLowFor = 0;
    fcWinSum = 0;
    fcWinN = 0;
    fcLastWin = 0;
    perfHud?.setNote('');
  }

  // 每 1 秒结算一个窗口：平均帧率低于 minFps 就累计「低帧时长」，
  // 累计够 holdSec 才锁——偶发的一次卡顿不该把上限钉死。
  function frameCapWatch(now, raw) {
    if (fcStart < 0) { fcStart = now; fcLastWin = now; return; }
    if (now - fcStart < fcWarm) return;
    if (raw > 0 && raw < 400) { fcWinSum += raw; fcWinN++; }
    if (now - fcLastWin < 1000) return;
    const avgMs = fcWinSum / Math.max(1, fcWinN);
    fcWinSum = 0;
    fcWinN = 0;
    fcLastWin = now;
    fcLowFor = (avgMs > 1000 / fcMinFps) ? fcLowFor + 1000 : 0;
    if (fcLowFor >= fcHold && fcInterval) {
      fcLocked = true;
      perfHud?.setNote(`锁 ${fcCapFps}`);
    }
  }

  // ── 高刷屏奇偶配平（隔帧出画）────────────────────────────────────
  // 120Hz 屏上 rAF 每 8.3ms 给一格，而这套场景一帧要 9~12ms：有的帧刚好挤进
  // 一格（8.3ms 后呈现），有的挤不进（要等下一格 16.7ms），呈现间隔就在
  // 8.3 / 16.7 之间来回跳——角标 FPS 读数很高（rAF 次数），画面却一顿一顿，
  // 前飞时位移大、抖得最明显。**根因是节奏不齐，不是帧率不够**：60Hz 屏上
  // 帧间隔恒为 16.7，所以看不出这个问题。
  // 做法：给每帧留够 PACE_BUDGET_MS 的实际渲染预算，取能整除刷新周期的倍数
  // 隔帧出画（120→60、144→72、165→55、240→80）。间隔恒等，运动就顺。
  // **刷新周期必须持续盯着，不能只在启动时量一次**：用户实报「开头很稳，
  // 十几秒后开始抖、而且更厉害」——ProMotion 是可变刷新率，画面稳定在 60fps
  // 一段时间后，系统会把屏幕降到 60Hz 省电；这时启动时按 120 算的「隔一格」
  // 就变成 30fps，抖得比不配平还厉害。所以每 1.5s 重估一次周期并重算倍数。
  // 估计用 p5（最短的那批间隔）：负载高时回调会被推迟，中位数/均值都会偏大，
  // 最短间隔一定等于屏幕周期。
  //
  // 另一半是**负载**：用户第二次实报「显示 120→60 但过一会还是抖，很明显」。
  // 这是机器跑热后一帧塞不进 16.7ms。判据用**出画间距**（两次真正渲染之间的
  // 时间），不用 rAF 间距——配平后一半回调是空跳，rAF 间距里本来就掺着它们，
  // 拿它算会永远误报。
  // 处理顺序是「先降画质、再降帧率」：先让 governor 按新的预算砍分辨率，
  // 砍到底还超，才把倍数加一档（120→40fps / 25ms 预算，再不行 →30fps）。
  // 干净的窗口连续 ~45s 才退一档，避免在临界点来回摆。
  const PACE_BUDGET_MS = 12.5;
  // 真机 A/B：隔帧 / 不隔帧。`?nocap` 一并关掉——那是「关掉所有自行降帧
  // 机制」的开关（见 main.js 的 frameCap），不连隔帧一起关，量出来还是被
  // 配平挡过的数。
  const noPace = params.has('nopace') || params.has('nocap');
  let paceDiv = 1;
  let paceSkip = 0;
  let paceHz = 0;
  let paceLoad = 0;       // 负载加档 0..3，叠在周期算出的倍数上
  let paceOverRun = 0;    // 连续超预算窗口
  let paceSlackRun = 0;   // 连续「成本只占 div-1 格或更少」的窗口
  let paceSpace = [];     // 出画间距样本（真渲染，不含空跳）
  let paceCost = [];      // 渲染完到下一次回调的间隔（≈ 一帧成本，量化到周期）
  let paceLast = null;    // 最近一个监视窗口的结论（QA 读）
  let paceFrozen = false; // QA 用 force() 钉住，别让监视器又改回去
  let rafLast = 0;
  let rafWinT = 0;
  let rafSamples = [];
  let paceVote = 0;
  let pacePeriod = 1000 / 60;
  const paceDivFor = (period) =>
    Math.max(1, Math.min(4, Math.ceil(PACE_BUDGET_MS / period) + paceLoad));
  const paceApply = (div, period) => {
    pacePeriod = period;
    paceHz = Math.round(1000 / period);
    paceDiv = div;
    paceSkip = 0;
    // 隔帧后一帧本来就该占 div 个周期：把 governor 的目标一起抬上去，否则
    // 25/33ms 的**正常**节奏会被它当成超时，一路砍到最低分辨率。
    governor.setTarget?.(Math.min(50, div * period));
    perfHud?.setNote(div > 1
      ? `隔帧 ${paceHz}→${Math.round(1000 / (div * period))}` : '');
  };
  // 每帧调用（丢帧那几次也要调——rAF 回调本身每次刷新都有，正好用来量周期）
  const paceWatch = (now) => {
    if (rafLast) {
      const d = now - rafLast;
      if (d >= 2 && d <= 120) rafSamples.push(d);
      // 空跳回调前面的这段间隔 = 上一次渲染花了多少个周期（vsync 量化）
      if (paceSkip > 0 && d >= 2 && d <= 250) paceCost.push(d);
    }
    rafLast = now;
    if (!rafWinT) rafWinT = now;
    if (now - rafWinT < 1500) return;
    rafWinT = now;
    const rs = rafSamples;
    rafSamples = [];
    const sp = paceSpace;
    paceSpace = [];
    const cs = paceCost;
    paceCost = [];
    if (rs.length < 30) return;
    rs.sort((a, b) => a - b);
    const est = rs[Math.floor((rs.length - 1) * 0.05)];
    // 出画间距超没超：p75 过 1.35 倍预算就算没赶上（偶发一两帧不算）
    sp.sort((a, b) => a - b);
    const budget = paceDiv * pacePeriod;
    const p75 = sp.length ? sp[Math.floor((sp.length - 1) * 0.75)] : 0;
    const over = sp.length >= 20 && p75 > budget * 1.35;
    // 超预算时**不采信**周期估计：回调被一帧的长渲染拖后，量出来的「周期」
    // 其实是自己的成本（120Hz 上会误判成 60Hz），采信了就会把倍数降回去。
    // 只有干净的窗口才允许更新周期——ProMotion 回落 60Hz 那种情况正好是干净的
    // （隔帧的空回调不受影响，仍然准点到达）。
    const period = over ? pacePeriod : est;
    if (over) { paceOverRun++; } else { paceOverRun = 0; }
    // 退档判据：一帧实际只花掉 div-1 格或更少（还有整格空余），才敢降一级。
    // 不能用「间距低于预算」——配平后间距永远正好等于预算，看不出余量。
    cs.sort((a, b) => a - b);
    const costMs = cs.length ? cs[cs.length >> 1] : 0;
    // 量到的是 vsync 量化的「几格」，不是连续值：一格成本会报成 1×周期。
    // 所以余量判据取 div-0.5 格（半格以上的空余才算真的能降一级）。
    const slack = cs.length >= 20 && costMs <= (paceDiv - 0.5) * pacePeriod;
    if (slack) paceSlackRun++; else paceSlackRun = 0;
    let forced = false;
    // 这个项目的 governor 是锁死画质的（cap === min），atFloor 恒真——先降
    // 画质、再降帧率的顺序对别的项目仍然成立，这里不挡。
    paceLast = { period: +period.toFixed(2), budget: +budget.toFixed(1),
      costMs: +costMs.toFixed(1), slack, over, nCost: cs.length,
      slackRun: paceSlackRun, overRun: paceOverRun };
    if (paceOverRun >= 2 && paceLoad < 3 && governor.atFloor) {
      paceLoad++; paceOverRun = 0; forced = true;
    } else if (paceSlackRun >= 4 && paceLoad > 0) {
      paceLoad--; paceSlackRun = 0; forced = true;
    }
    const want = paceDivFor(period);
    if (want === paceDiv) { paceVote = 0; return; }
    // 周期变化要连续两窗确认（防显示器在两种刷新率之间来回切）；负载调整
    // 本身已经是两个窗口以上的结论，直接生效。
    if (forced || want === paceVote) {
      paceVote = 0;
      paceApply(want, period);
    } else paceVote = want;
  };
  const measureRefresh = () => new Promise((resolve) => {
    const ts = [];
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const d = [];
      for (let i = 1; i < ts.length; i++) {
        const v = ts[i] - ts[i - 1];
        // 2ms 以下多半是同一次 vsync 里连发两帧的假间隔；250ms 以上是节流
        if (v >= 2 && v <= 250) d.push(v);
      }
      d.sort((a, b) => a - b);
      // 启动时取 p25（不是中位数）：启动那几帧浏览器有时还按 60Hz 派发，
      // 中位数会被一半 16.7 的样本拉低档（120Hz 屏算出 60 → 不隔帧）。
      // 样本不够（headless 不截图就不出帧）就按 60Hz 处理，行为同旧版。
      resolve(d.length >= 6 ? d[Math.floor((d.length - 1) * 0.25)] : 16.7);
    };
    const tick = (t) => {
      ts.push(t);
      if (done) return;
      if (t - t0 >= 260 && ts.length >= 6) { finish(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(finish, 400);
  });

  // 撤加载屏的时机：等**首帧真正画完**。着色器编译、阴影贴图首渲、
  // 首帧的 mipmap/环境准备全发生在第一帧里；之前这里是建完场景就
  // `ready`，加载屏 0.7s 淡出的过程正好把「空白 → 首帧 → 首次阴影」
  // 这几下露出来，观感就是进去一闪一闪。
  const reveal = () => {
    if (painted) return;
    painted = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.body.classList.add('ready');
      // QA 契约：`__ready` 表示「首帧真的出画了」，和 ?shot 里那个是同一语义。
      // 以前只在 capture 分支置位，普通模式的脚本只能靠轮询 __demo + 硬等，
      // 慢机器上要么等不够、要么白等几十秒。
      window.__ready = true;
      // 首帧之后才去拉音频：BGM + 起降 cue 合计 2.2MB，标了 preload="none"
      // 让浏览器别在首屏和世界资源抢带宽（弱网实测这一项占首屏的一大块）。
      // 这时候拉，到用户点「轻触起飞」时通常已经缓冲好了。
      for (const a of document.querySelectorAll('audio[preload="none"]')) {
        try { a.load(); } catch {}
      }
    }));
  };

  function frame(now) {
    const raw = now - last;
    // 刷新周期监视：丢帧那几次也要看（rAF 回调每次刷新都会来）
    if (!noPace && !fcap && !paceFrozen) paceWatch(now);
    // 锁帧后按间隔丢帧。`last` 不推进，真正出帧时拿到的是完整间隔，
    // 所以 dt 与各处的帧时长统计都还是对的（角标会读成 30fps / 33ms）。
    if (fcLocked && raw < fcInterval - 1.5) return;
    // 高刷屏隔帧出画，同理：`last` 不推进，出画那一次的 raw 是两个刷新周期。
    if (paceSkip > 0) { paceSkip--; return; }
    paceSkip = paceDiv - 1;
    // 出画间距（给负载判据用）：配平后正常值 = paceDiv × 刷新周期
    if (!noPace && !fcap && !paceFrozen && raw > 0 && raw < 200) paceSpace.push(raw);
    last = now;
    if (fcap && !fcLocked) frameCapWatch(now, raw);
    // 主线程忙时：从积分到提交完 draw 的耗时。真机上 p50 被锁帧钳在 33.3，
    // 单看间隔分不清「真的算 33ms」还是「算 5ms、剩下在等 vsync」。
    const tWork = performance.now();
    const dt = Math.min(raw / 1000, 0.05);
    elapsed += dt;
    controller.update?.(elapsed, dt, ctx);
    syncSky();
    renderer.info.reset();   // 一帧一账（见上面的 autoReset = false）
    pipeline.render(dt);
    // 出帧之后的钩子：CSS3D 这类「DOM 层跟随同一个相机」的渲染器要在
    // WebGL 画完之后再画一遍，否则相机矩阵晚一帧、走动时会抖。
    window.__afterFrame?.();
    reveal();
    governor.tick(raw);
    perfHud?.tick(raw, renderer, governor);
    const workMs = performance.now() - tWork;
    const pstats = perfHud?.stats;
    if (pstats) { pstats.lock = fcLocked; pstats.paceDiv = paceDiv; }
    telemetry?.tick(raw, workMs);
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
      window.__afterFrame?.();
    });
    setTimeout(() => {
      window.__ready = true;
    }, 500);
  } else if (fcap) {
    // 移动端已有「发热锁帧」，两套丢帧机制不叠着用
    renderer.setAnimationLoop(frame);
  } else {
    measureRefresh().then((period) => {
      if (!noPace) paceApply(paceDivFor(period), period);
      renderer.setAnimationLoop(frame);
    });
  }

  // 挂起主循环：三处省——GPU 不再出帧、controller 不积分、pipeline 不压
  // post。WebGL 上下文保留，恢复时直接接回；dt 在 frame 里被 clamp 到 0.05，
  // 挂多久回来都不会跳变。
  //
  // 挂起理由不止一个（书房覆盖层、暂停界面），所以按理由记：集合空了才真
  // 接回循环。单布尔的话，两处各挂一次、先恢复的那一处会把另一处抵消掉。
  const halts = new Set();
  let suspended = false;
  const applyHalt = () => {
    const halt = halts.size > 0;
    if (halt === suspended) return;
    suspended = halt;
    renderer.setAnimationLoop(halt ? null : frame);
  };
  const suspendLoop = (reason = 'default') => {
    if (isCapture) return;
    halts.add(reason);
    applyHalt();
  };
  const resumeLoop = (reason = 'default') => {
    halts.delete(reason);
    applyHalt();
  };

  window.__demo = {
    ctx, controller, pipeline, renderer, camera, scene, governor, perfHud,
    suspendLoop, resumeLoop,
    get halted() { return suspended; },
    get haltReasons() { return [...halts]; },
  };
  // 隔帧配平的状态给 QA 读。headless 的刷新率（60Hz 或干脆不出帧）里量不出
  // 高刷，所以丢帧逻辑本身要用 force() 验：帧间隔是否真的翻倍、dt 是否仍对。
  // force() 会同时钉住监视器，否则 1.5s 后它又按实测周期改回去。
  window.__pace = {
    get hz() { return paceHz; },
    get div() { return paceDiv; },
    get load() { return paceLoad; },
    get last() { return paceLast; },
    force(n) { paceFrozen = true; paceApply(Math.max(1, n | 0), pacePeriod); return paceDiv; },
    resume() { paceFrozen = false; },
  };
  // 锁帧状态给 QA 脚本读。注意自然判定路径在桌面上验不出来：这台机器是 GPU
  // 受限，把 CPU 拖慢 8 倍 rAF 仍满帧，低帧只会在真机降频时出现。所以锁帧
  // 机制本身用 forceSlow() 验（帧间隔是否真的翻倍、dt 是否仍正确）。
  window.__framecap = {
    get locked() { return fcLocked; },
    get capFps() { return fcCapFps; },
    reset: frameCapReset,
    // 测试用：跳过观测窗口直接锁上，省得真去把页面拖慢几十秒
    forceSlow() { if (fcInterval) { fcLocked = true; perfHud?.setNote(`锁 ${fcCapFps}`); } return fcLocked; },
  };
  return window.__demo;
}
