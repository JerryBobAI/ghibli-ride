import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { boot, isCapture, DIAG } from './src/lib/boot.js?v=20261171a';
// 键盘只有一个入口（见 src/lib/keybus.js）：这里只按优先级注册，不再各自监听。
import { onKeydown, LAYER } from './src/lib/keybus.js?v=20261119b';
import { createPause } from './src/lib/pause.js?v=20261119d';
// 画布体检：上下文被系统回收时事件不一定送达，用像素判「这一页有没有画出来」
import { watchCanvas } from './src/lib/canvas-watch.js?v=20261119b';
// 开场模式选择 / 首次引导 / 飞行日志与护照（2026-11-19）
import { createIntro } from './src/lib/intro.js?v=20261200';
import { createJournal, createTracker } from './src/lib/journal.js?v=20261119b';
import { createJournalUI } from './src/lib/journal-ui.js?v=20261141b';
import { makePlaces, nearestRingPoint, faceYaw } from './src/lib/places.js?v=20261121';
// 版本号同样要带：world.js 的 URL 不变时，启发式缓存会把改过的片元 shader 吃掉
import { buildWorld } from './world.js?v=20261200';
import { createPianoRoom } from './piano-room.js?v=pianoroom22';
import { createStarryRoom } from './starry-room.js?v=pianoroom23';
import { createWalkerOverlay } from './walker-overlay.js?v=pianoroom20';
import { ClimateDriver, ALLOWED_WEATHER, ALLOWED_LIGHT } from './climate.js?v=20261122c';
import { createWeatherFX } from './weather-fx.js?v=20261125e';
// 浅海珊瑚礁世界（从 threejs-underwater 搬入）：?sea 直达；两个世界靠整页跳转
// 切换，过场是垂直深潜（underwater/transition.js），它同时充当水下的加载页。
//
// 珊瑚海的场景模块（underwater/index.js 及其 12 个依赖，源码约 180KB）**不进
// 飞行世界的静态图**：只有 ?sea 分支里才动态 import。转场模块仍静态——飞行
// 世界在构建期就要查 `consumeTransition()`（上浮回来要接满屏遮罩），它只有
// 12KB 且纯 DOM，早点加载反而省一次瀑布。
import { createDiveTransition, markTransition, consumeTransition } from './underwater/transition.js?v=20261200';
import { t } from './src/lib/i18n.js?v=20261201a';
// 琴房书桌（popup-books 书房的入口）：只要 site 坐标和交互半径，纯数据
// 模块直接 import，不经过 world.estate（那要到构建完才有）。
import { BOOK_DESK, SITE_CENTER } from './estate-data.js?v=20261200';
import {
  CAPTURE_ROUTES, CINE_PRE_SEC, routeDur, speedAt, flightSecAt, viewFor,
  SEASON_LABEL, WEATHER_LABEL, LIGHT_LABEL,
  routeById, climateLabel,
} from './src/lib/capture-routes.js?v=20261134n';

// 场景意图：吉卜力式卡通渲染。照片级那套（PBR + 间接光 + 浅景深）在这里全部关掉，
// 换成另一套「假」：平涂色阶 + 背面外扩描边 + 有形的体积云 + 强逆光。
// 所有人物的状态都是 t 的纯函数——这是 ?shot&t=N 能稳定出同一帧的前提。

const INK = 0x3a3050; // 描边色。纯黑太脏，吉卜力的线一直是暖紫褐


// 进页那一下点击常常是「放行被自动播放策略拦下的配乐」——用户以为只是让
// 页面出声，这一下却漏进画布，被当成「点鸟 = 加速/转弯」。配乐那边手势
// 一起就给这里打个标记，画布把这一次按压整段吃掉。
// 模块级而不是闭包级：起播在音效块、吃事件在机位控制器，两个不同的闭包。
let audioWakeGate = false;

// ── toon 阶梯 ────────────────────────────────────────────────────
// MeshToonMaterial 用纹理坐标 x = dotNL * 0.5 + 0.5 采样 gradientMap，
// 所以 4 格 NearestFilter 就是 4 阶硬边明暗。数据纹理不参与色彩管理，值即灰度系数。
function makeRamp(stops) {
  const n = stops.length;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = Math.round(THREE.MathUtils.clamp(stops[i], 0, 1) * 255);
    data[i * 4] = c;
    data[i * 4 + 1] = c;
    data[i * 4 + 2] = c;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ── 设备分档 ──────────────────────────────────────────────────────
// 触屏设备（iPhone / iPad）让出景深、缩小阴影贴图；像素比两端都锁 min(dpr, 2)。
// 手机以前是从原生 3× 起跑再连降四档，真机实测只有闪黑没有收益，已改回锁定。
// `?quality=mobile|desktop` 用来在桌面上验证手机那条分支（CDP 模拟不一定
// 能骗过 pointer: coarse 判定）。
const DPR = window.devicePixelRatio || 1;
const Q_OVERRIDE = new URLSearchParams(location.search).get('quality');
const MOBILE = Q_OVERRIDE
  ? Q_OVERRIDE === 'mobile'
  : (matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0);

// 渲染像素比：手机 1.5、桌面 2，不降不升（治理器 cap === min 即锁死）。
// 2026-11-20 真机对照改的档：393×695 的 iPhone 视口按 dpr 减半后
//   dpr2 → 786×1390（1.09MP）  重景 57ms / 轻景 36ms
//   dpr1 → 393×695（0.27MP）   重景 45ms / 轻景 26ms
// 1.5 是这两点之间的折中（0.62MP）：像素砍 44%，重景区约回到 50ms。
// 再往下 1.25 在 393pt 宽的屏上已经能看出软，而重景区仍到不了 33ms——
// 拿观感换的那点帧率不值。
// 录制时 pinRecQuality 钉的就是这个数，预览与成片分辨率始终是同一个。
//
// 桌面 2 → 1.75（2026-11-20 晚）：DPR 2 在 Retina 上要画 500 万~770 万像素，
// 每帧还要过 DOF 五个全屏 pass + 泛光 + 调色，GPU 长时间拉在高频——用户反馈
// 「开了一会风扇就呼呼响」。1.75 线性分辨率降 12.5%、填充率降 23%，在 Retina
// 密度上肉眼几乎分辨不出，功率却是实打实的一档。`?dpr=2` 可回满档对照。
const QUALITY_DPR = MOBILE ? Math.min(DPR, 1.5) : Math.min(DPR, 1.75);

// ── 退出 bfcache（只挂手机）──────────────────────────────────────
// 两个世界都是几百 MB 级的页面（天空约 440MB 堆、海底约 180MB 顶点缓冲），
// 而 iOS Safari 会把离开的整页塞进页面缓存：出海 → 再入海时，上一份海底
// 连同上下文还占着内存，新一页构建到一半就被系统回收——画布黑掉，而且
// three 不会自己重建资源，只能重进；真被恢复出来（pageshow.persisted）也
// 只当一次干净重建。
// **unload 监听已经不管用了**（2026-11-19 真机实测）：挂了这个监听，iPhone
// 上 pagehide 的 persisted 仍然是 true——这一页照样被塞进页面缓存，连带
// 几百 MB 的堆。真正的解法在跳转那一侧：用 location.replace 让引擎没有可
// 缓存的历史项（见 jumpTo）。监听留着只是给还可能认它的引擎，桌面不挂：
// 内存宽裕，而且 Chrome 对 unload 有权限策略，挂了每次加载都留一条 violation。
// ── 真机排障口 ────────────────────────────────────────────────────
// 预览服务器上有一个 /__probe（tools/serve.mjs 把它追加进日志），页面用
// sendBeacon 把关键状态打过去。发布站没有这个端点，请求 404，这里静默吞掉。
// 手机上没有 devtools：「白屏到底是上下文被回收，还是整个渲染进程被杀」只能
// 靠这条时间线分辨——进程一死，beacon 就断在半句话上；页面还活着，日志里就
// 能看到它当时读到的像素特征。
const VER = new URL(import.meta.url).searchParams.get('v') || 'dev';
const probe = (tag, extra = {}) => {
  try {
    const msg = JSON.stringify({ v: VER, tag, ...extra });
    if (navigator.sendBeacon) navigator.sendBeacon('/__probe', new Blob([msg], { type: 'text/plain' }));
    else fetch('/__probe', { method: 'POST', body: msg, keepalive: true }).catch(() => {});
  } catch { /* 没有端点就算了 */ }
};

// ── 屏幕常亮（只挂手机）──────────────────────────────────────────
// 飞行游戏看的就是画面，熄屏等于把一次飞行掐断——真机实测默认「自动锁定」
// 一两分钟就锁，遥测窗口也跟着断档。iOS 16.4 起有 Screen Wake Lock，但
// **低电量模式下系统会直接拒绝**，所以拿不到锁要在日志里留一条：它同时也是
// 一个环境探针（机身不热却掉帧，先看这条有没有被拒）。
// 切后台时系统强制释放锁，回前台必须重新申请。
if (MOBILE && 'wakeLock' in navigator) {
  let sentinel = null;
  let toldDenied = false;
  const acquire = async () => {
    // 未激活的文档申请必被拒：先看可见性与焦点，别白打一趟日志。
    if (sentinel || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    try {
      const s = await navigator.wakeLock.request('screen');
      sentinel = s;
      s.addEventListener('release', () => { if (sentinel === s) sentinel = null; });
      toldDenied = false;
      probe('wake-lock', { on: true });
    } catch (err) {
      sentinel = null;
      if (!toldDenied) {
        toldDenied = true;
        probe('wake-lock-denied', {
          name: String(err?.name || err), vis: document.visibilityState,
          focus: document.hasFocus(),
        });
      }
    }
  };
  document.addEventListener('visibilitychange', acquire);
  // 没有用户手势的申请在 Safari 上更挑剔：启动时试一次，交互后再补一次。
  acquire();
  window.addEventListener('pointerdown', acquire, { passive: true });
  // 看门狗：锁会被系统悄悄收走（真机实测拿到 4 秒后又没了，之后一直空着）。
  // 每 8 秒补一次，后台回来 / 亮屏恢复 / 首帧前被拒都能自愈。
  setInterval(acquire, 8000);
}

if (MOBILE) window.addEventListener('unload', () => {});
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  probe('pageshow-persisted');
  // 真被恢复出来了：这一页的 WebGL 上下文八成已经死了，恢复出来的画面要么
  // 停在旧帧、要么整片白。重载之前先盖一层下潜遮罩同款底色——不盖的话，
  // 从恢复那一刻到新文档画出第一帧这两三秒，就是一屏什么都没有的白。
  try {
    const cover = document.createElement('div');
    cover.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;' +
      'background:linear-gradient(180deg,#ffe9c2 0%,#f7dcae 9%,#cfe2d6 20%,' +
      '#7dc6d0 36%,#2f93b4 56%,#12556f 77%,#061e2c 100%)';
    (document.body || document.documentElement).appendChild(cover);
    void cover.offsetHeight;   // 逼一次样式结算，别等重载把这一帧吞掉
  } catch { /* 没有 body 也照样重载 */ }
  location.reload();
});

// ── 画面设置：院子草 ──────────────────────────────────────────────
// 手机默认关、桌面默认开。这份草只在贴地 / 落地时才看得见（高空有两道塌缩
// 加整片撤绘，见 world.js §7.5），可它要 22.5 万实例、29MB 顶点缓冲，构建时
// 还要多花几秒——手机上这是「进不去」那一侧的成本，桌面上 70+fps 有余量。
// 关掉时草坪**根本不建**（不是建完 visible=false）：这是唯一真正零成本的关法。
// 存在这里而不是放到手写死，是为了让设置面板和 localStorage 共用同一个初值。
const GFX_KEY = 'ghibli-ride.gfx.v1';
const GFX = { grass: !MOBILE };
try {
  const raw = localStorage.getItem(GFX_KEY);
  if (raw) {
    const v = JSON.parse(raw);
    if (typeof v.grass === 'boolean') GFX.grass = v.grass;
  }
} catch { /* 隐私模式 / localStorage 禁用：用默认值 */ }

// 成片调色的基准值。气候给的 grade* 全都是**相对这一组**的倍率/增量，
// 所以 summer / clear / afternoon（grade 全恒等）的像素与加分级之前完全一致，
// 基线截图回归靠这条。
const FILM_BASE = {
  uExposure: 1.04, uContrast: 1.03, uSaturation: 1.05,
  uVignette: 0.30, uGrain: 0.006, uChroma: 0.0006,
};

boot(
  {
    // seed 决定云/山的排布，也决定换圈的节奏（见 stepRoute 的 routeRng）。
    // URL 可以覆盖，QA 用两个 seed 对比「路线是不是真的不一样」。
    seed: Number(new URLSearchParams(location.search).get('seed')) || 1111,
    fov: 50,
    near: 0.5,
    far: 4200,
    position: [-250, 150, 260],
    lookAt: [0, 90, 0],
    shadows: true,
    // 桌面：锁死像素比（cap === min 时治理器既不降也不升）。
    // 默认治理器会在帧时长临界点上「降 15% → 变快 → 150 帧后升 8% → 又慢」
    // 地来回横跳，而每次改像素比都要重建 composer 的 render target，
    // 画面上就是一闪一闪。宁可一档定死，也要画面不抖。
    //
    // 手机：曾经是「从原生 3× 起跑、只降不升」。那条路两头亏——一头是闪：
    // 3 → 2.5 → 2.1 → 1.8 → 1.5 连降四档，每档都要重建整条后处理 render
    // target，画面上就是「刚进去闪黑几下」（用户反馈原话）；另一头当时量到的
    // 是「像素减半帧率只掉 10%」，据此判定填充率不是杠杆。
    // **2026-11-20 真机复测推翻了后半条**：同一台 iPhone、同一航线，
    // dpr2→1 是 57→45ms（重景）/ 36→26ms（轻景），改善 20–30%，填充率是实打实的
    // 一格杠杆。那次的数字对应旧场景与旧测法，无从复核，以这次为准。
    // 现在跟桌面同一套：锁死 QUALITY_DPR（手机 1.5 / 桌面 2），不降不升，
    // 也正好等于录制钉的值（见 pinRecQuality），预览与成片永远是同一个分辨率。
    // `?dpr=` 覆盖：真机单变量对照用（`?dpr=1` 是 1/4 像素）。
    quality: {
      cap: Number(new URLSearchParams(location.search).get('dpr')) || QUALITY_DPR,
      min: Number(new URLSearchParams(location.search).get('dpr')) || QUALITY_DPR,
    },
    // 自适应锁帧（移动端）：冷机 60、热了在 15~25 之间抖。持续低帧 3 秒就把
    // 上限钉在 30——帧间隔翻倍，GPU 有了空转间隙，发热慢一档，抖动消失。
    // 桌面不传，交给 vsync。判定细节与理由见 src/lib/boot.js 的 frameCapWatch。
    // `?nocap` 关掉锁帧，只给真机单变量对照用：锁一旦生效就把 33ms 以下的
    // 读数全挡住，分不清「真算得慢」还是「锁住了」。
    frameCap: MOBILE && !new URLSearchParams(location.search).has('nocap')
      ? { minFps: 24, holdSec: 3, warmupSec: 4, capFps: 30 } : null,
    pipeline: {
      // 平涂画面里 bloom 一开就糖了，只留一点点给太阳和云的高光。
      // 阈值压到 1.28、强度抬到 0.19：日盘（6.0）和云边的暖光才能晕开一圈，
      // 但场景本身的明度都在 1.0 以下，不会被整体吹成糖水。
      bloom: { strength: 0.19, radius: 0.66, threshold: 1.28 },
      // grain 必须低：颗粒会直接吃掉色阶边界，卡通感就没了。
      // 对比与饱和都要压：吉卜力是**低对比、高明度**的平涂。
      // 1.14 的饱和会把 0x8bbb5f 的草地推到荧光绿，1.07 的对比把阴影压成黑块。
      film: FILM_BASE,
      // 薄景深：焦点跟着鸟，地面 200m 处只有 1~2 像素的软化，
      // 远山（3km）压到 maxblur。不是「糖水虚化」——是让眼睛知道
      // 画面有前后：鸟是主体、远山是背景。
      // aperture 3.6e-6：600m 内只有一两像素的软化，远山才到顶。
      // 6.5e-6 会把 400m 处的村镇压成 maxblur——那是「放大看建筑」的死敌。
      // update() 里还会随 fov 把 aperture 再收掉九成（长焦观察档）。
      // 手机仍关着，但理由变了：新实现（src/lib/dof.js）直接吃主缓冲的深度，
      // 不再像 BokehPass 那样把整个场景重渲一遍，成本从「按场景复杂度二倍」
      // 降到 4 个全屏 pass。要不要在真机上开，等实测帧率再定。
      dof: MOBILE || new URLSearchParams(location.search).has('nodof') ? null : { focus: 42, aperture: 3.6e-6, maxblur: 0.0038, taps: 48 },
      // 4× MSAA 试过：和 FXAA 叠在一起反而更软（FXAA 在解析后的图上再抹一遍），
      // 只开 MSAA 关 FXAA 又和原来肉眼无法区分——代价是这几张 HDR target 的
      // 带宽和显存 ×4。没有可见收益，不留。
    },
  },
  async (ctx) => {
    const { scene, camera, renderer, rng } = ctx;

    // ── 潜水 / 浮出：整页跳转 ─────────────────────────────────────
    // 只动 `sea` 这一位，其余查询串原样带过去。早先直接 `new URL('?sea', …)`
    // 是把整个 search 换掉：?quality / ?seed / ?season 落一次水就丢了，
    // 回来还得照原样再敲一遍。sea 用 `=1` 而不是裸 ?sea —— URLSearchParams
    // 没有「只有键」的写法，而消费方一律用 has('sea')，两者等价。
    let jumping = false;
    const jumpTo = (sea) => {
      if (jumping) return;                       // 连点两下别叠两条转场
      jumping = true;
      const u = new URL(location.href);
      if (sea) u.searchParams.set('sea', '1');
      else u.searchParams.delete('sea');
      u.hash = '';
      // replace 而不是 href：href 会给这一页留一条历史项，WebKit 于是把整页
      // 塞进页面缓存——真机实测 pagehide 的 persisted 是 true（unload 监听
      // 那套老办法在现在的 WebKit 上已经不拦了）。被缓存的那份连同几百 MB
      // 的堆一起留在标签里，第二次回天空时基线翻倍，进程直接被系统杀掉。
      // 两个世界本来就是单程票，没有「返回上一页」这个操作，替换历史项
      // 既符合语义，也让引擎没有可缓存的目标。
      location.replace(u.href);
      // 跳转真被拦下（少见）时别把按钮永久锁死
      setTimeout(() => { jumping = false; }, 2500);
    };

    // 交还这一页的显存再跳走。遮罩此刻已经满屏，画面看不出变化：停掉主循环、
    // 丢掉渲染器和 WebGL 上下文，显存立刻还回系统。不还的话，即使页面被
    // bfcache 留着（见文件头），落地页也是「新世界 + 旧世界的显存」一起算，
    // 手机端必炸。这是单程票——这一页不会再被用到。
    // 潜水后这一页不会再被用到。释放期间会触发 webglcontextlost——那是我们
    // 自己干的（见下面天空侧的重试页），不能当成「被系统回收」弹提示。
    let skyLeaving = false;
    const releaseWorld = () => {
      skyLeaving = true;
      try { renderer.setAnimationLoop(null); } catch { /* 已经在停了 */ }
      try {
        // 场景图一拆，树/城堡/云那几百个网格就没人引用了，GC 能一并收走；
        // 只丢上下文的话，JS 侧的顶点数组还挂在场景上。
        scene.traverse((o) => {
          o.geometry?.dispose?.();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x?.dispose?.());
          else m?.dispose?.();
        });
        scene.clear();
      } catch { /* 拆到一半也算拆了 */ }
      try { renderer.dispose(); } catch { /* 资源可能已被拆过 */ }
      try { renderer.forceContextLoss?.(); } catch { /* 没有 lose_context 扩展 */ }
      // 把画布后备缓冲一并交还：只丢上下文时驱动有时还留着那张 IOSurface，
      // 落地页上来就多背一块（遮罩正盖着，看不到任何变化）。
      try { renderer.domElement.width = 0; renderer.domElement.height = 0; } catch { /* 无所谓 */ }
    };

    // ── 水下世界直达（M1）────────────────────────────────────────
    // ?sea 只建珊瑚礁，飞行世界整段跳过。渲染路径换成水下自己的后处理：
    // 两套 tonemap 曲线不同（Uchimura vs ACES），不能共用一条管线，
    // 否则 69 个提交标定出来的水下颜色会整体漂移。
    if (new URLSearchParams(location.search).has('sea')) {
      // 遮罩必须在水下构建之前铺上：整段构建约 2.6s，没遮罩就是白屏。
      // 从天空点「潜水」过来的话，上一页已经把遮罩推到满屏了，这边 instant
      // 直接接住，不重播一遍入场动作。
      // ?notrans 跳过转场（headless 对照构建耗用：遮罩的 blur 动画会和
      // 分段构建抢 rAF，这不是真机现象，但做单变量对照时得能关掉）
      const NOTRANS = new URLSearchParams(location.search).has('notrans');
      const arrived = consumeTransition() === 'in';
      const tr = NOTRANS
        ? { show() { return this; }, setStage() { return this; }, exit() { return Promise.resolve(); }, dispose() {} }
        : createDiveTransition('in', { instant: arrived });
      tr.show();
      document.body.classList.add('is-underwater');
      probe('sea-boot', { arrived });

      // 动态加载珊瑚海（见文件头的说明）。遮罩已经铺上了，这次 fetch 与
      // 世界构建是先后而非并行——但只在 ?sea 页面付出，飞行世界整袋不受影响。
      let sea;
      let seaAudio = null;
      try {
        const { createSeaWorld } = await import('./underwater/index.js?v=20261118k');
        sea = createSeaWorld({
          renderer,
          // 映射到 0.02–0.96：开头留一点启动感，末尾留给「已就绪」
          onStage: (label, frac) => tr.setStage(label, 0.02 + frac * 0.94),
        });
        await sea.build();
        // 珊瑚海自己的声场（见 underwater/audio.js）。天空那套配乐随整页
        // 跳转一起结束，海底不该是静音的——这里换一张「更厚、更远」的图。
        const { createSeaAudio } = await import('./underwater/audio.js?v=20261119d');
        seaAudio = createSeaAudio();
        window.__seaAudio = seaAudio;   // 真机 QA：ctx.state / muted 一眼可见
      } catch (err) {
        // 遮罩 z-index 200 会盖住 boot 的 fallback（60）：真失败时先拆掉它再抛，
        // 让 boot 的「这台设备暂时跑不动」露出按钮，而不是永远停在转场上。
        tr.dispose();
        document.body.classList.remove('is-underwater');
        throw err;
      }
      sea.expose();

      // 上下文被系统回收 = 画布永久黑掉（three 不会自己重建 GPU 资源）。
      // 真机上这通常发生在内存吃紧的第二次入海：不能留一块黑屏什么都不说，
      // 把遮罩重新铺上，给一次明确的重试。上浮时我们主动丢上下文（见下），
      // 那一次要跳过这张重试页。
      let leaving = false;
      const ctxGone = () => {
        try { return renderer.getContext().isContextLost(); } catch { return true; }
      };
      let ctxLostUI = null;
      const showCtxLost = (label = t('画面被系统回收')) => {
        if (leaving || ctxLostUI) return;   // 事件与像素体检可能都来，只铺一张
        const ui = ctxLostUI = createDiveTransition('in', { instant: true });
        ui.show();
        ui.setStage(label, 0.5);
        ui.markReady(t('轻触重新下潜'));
        ui.onTap(() => location.reload());
      };
      renderer.domElement?.addEventListener('webglcontextlost', () => { probe('sea-ctxlost'); showCtxLost(); });
      renderer.domElement?.addEventListener('webglcontextrestored', () => { probe('sea-ctxrestored'); showCtxLost(); });
      // 事件不送达的那一半（见 src/lib/canvas-watch.js）：像素判死
      const seaWatch = watchCanvas(renderer, {
        onDead: (r) => { probe('sea-dead', r); showCtxLost(t('画面没有画出来')); },
      });

      // boot 的 resize / 像素比变化都走 pipeline.setSize，包一层把水下带上
      const _setSize = ctx.pipeline.setSize.bind(ctx.pipeline);
      ctx.pipeline.setSize = (w, h) => { _setSize(w, h); sea.resize(w, h); };
      let lastT = 0;
      ctx.pipeline.render = () => { sea.render(lastT); seaWatch.frame(); };

      // 水下 HUD：手势说明 + 《浮出水面》
      const seaHud = document.getElementById('sea-hud');
      if (seaHud) seaHud.hidden = false;
      document.getElementById('sea-surface-btn')?.addEventListener('click', () => {
        probe('sea-surface');
        const up = createDiveTransition('out');
        up.show();
        up.setStage(t('正在上浮'), 0.18);
        markTransition('out');
        // 必须等遮罩**滑到位**再跳（1.05s 动画 + show() 的双 rAF 起跑）。
        // 早跳到 680ms 会在 62% 处把动画硬切掉：旧页面停在半途，落地页用
        // instant 满屏接上，看到的就是「上滑到白条刚露头就卡住」。
        // 到位后跳过去，两边都是满屏静帧，接力是无缝的。
        const lead = matchMedia('(prefers-reduced-motion: reduce)').matches ? 520 : 1160;
        // 和天空侧同一条纪律：声音跟着遮罩一起走。这里先把配乐和环境音
        // 在 lead 毫秒内淡到 0，到点再 dispose——否则 dispose 的 0.9s 淡出
        // 只走了 0.24s 就被跳转打断，等于没有。
        try { seaAudio?.fadeOut?.(lead); } catch { /* 还没起播 */ }
        // 标记「这一页是上浮回来的」：天空那侧据此把配乐淡入放长一点。
        // sessionStorage 跨整页跳转，消费方读完即删。
        try { sessionStorage.setItem('ghibli:return', '1'); } catch { /* 隐私模式 */ }
        setTimeout(() => {
          // 与天空侧 releaseWorld 同一理由：这一页的 178MB 顶点缓冲和上下文
          // 不能跟着 bfcache 留在内存里，否则下一次入海就是两份海底一起算。
          leaving = true;
          try { renderer.setAnimationLoop(null); } catch { /* 已停 */ }
          try { seaAudio?.dispose(0.15); } catch { /* 已关 */ }
          try { sea.dispose(); } catch { /* 拆到一半也行 */ }
          try { renderer.forceContextLoss?.(); } catch { /* 无扩展 */ }
          try { renderer.domElement.width = 0; renderer.domElement.height = 0; } catch { /* 无所谓 */ }
          // 与天空侧一致：显存还回系统要慢一拍，等两帧 + 220ms 再跳，
          // 别让落地页（天空那一页 175MB 顶点缓冲）和这一页的尾巴叠峰值。
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => jumpTo(false), 220)));
        }, lead);
      });

      tr.setStage(t('珊瑚海已就绪'), 1);
      // 手动画一帧再推走遮罩：boot 的帧循环在这之后才转起来，
      // 少这一帧就会露出黑底
      sea.render(0);
      // 构建途中就被回收的话，上面那次 render 什么都没画出来：遮罩留着，
      // 换成重试态，别把一块黑屏当成「加载完成」交出去
      if (!NOTRANS && ctxGone()) {
        probe('sea-lost-after-build');
        tr.setStage(t('画面被系统回收'), 0.5);
        tr.markReady(t('轻触重新下潜'));
        tr.onTap(() => location.reload());
      } else {
        probe('sea-ready');
        tr.exit();
      }

      return {
        update: (t, dt) => { lastT = t; sea.update(t, dt); },
        resize: (w, h) => sea.resize(w, h),
        dispose: () => { try { seaAudio?.dispose(); } catch { /* 已关 */ } sea.dispose(); },
      };
    }

    // ── 画面被系统回收：天空页的重试页 ───────────────────────────
    // 海底侧早就有这张重试页，天空侧一直没有。真机内存吃紧时浏览器会回收
    // WebGL 上下文：Chrome 实测画布停在最后一帧、几乎看不出来；而上下文被
    // 自动恢复后 three 的 GPU 资源全是旧的，整屏直接画成一片白（实测 avg
    // 250.9）——那一屏没有按钮也没有文案，用户只能杀进程重开，读作「白屏」。
    // 来回潜两次正是最容易触发回收的时刻，所以这张页必须有。
    // 潜水时是我们自己 forceContextLoss（见 releaseWorld），那一次跳过。
    let skyLost = false;
    let upUI = null;          // 上浮那次的遮罩（收到 arrivedFromSea 才建）
    let creepTimer = 0;       // 上浮时细线自己爬的定时器，丢失时要停掉
    const showSkyLost = (label = t('画面被系统回收'), info) => {
      if (skyLeaving || skyLost) return;
      skyLost = true;
      probe('sky-lost-shown', { label, ...info });
      if (creepTimer) { clearInterval(creepTimer); creepTimer = 0; }
      // 上浮遮罩可能已经在屏上：复用它，别叠两块
      const alive = upUI && upUI.el.isConnected && !upUI.el.classList.contains('is-gone');
      const ui = alive ? upUI : createDiveTransition('in', { instant: true });
      if (!alive) ui.show();
      ui.setStage(label, 0.5);
      ui.markReady(t('轻触重新进入'));
      ui.onTap(() => location.reload());
    };
    renderer.domElement?.addEventListener('webglcontextlost', () => { probe('sky-ctxlost'); showSkyLost(); });
    // 浏览器自己把上下文恢复回来也一样没救：three 的资源全是旧的，画出来是白屏
    renderer.domElement?.addEventListener('webglcontextrestored', () => { probe('sky-ctxrestored'); showSkyLost(); });
    // 事件不送达的那一半（见 src/lib/canvas-watch.js）：像素判死
    const skyWatch = watchCanvas(renderer, { onDead: (r) => showSkyLost(t('画面没有画出来'), r) });
    // 构建途中就丢的话，事件已经过去了，补一次现状检查
    try {
      if (renderer.getContext().isContextLost()) showSkyLost();
    } catch { /* 拿不到上下文就当没丢 */ }

    // ── 潜水入口 & 从水下上浮回来 ───────────────────────────────
    // 两个世界走整页跳转（各自一条 tonemap 曲线、各自的世界构建），跳转这段
    // 空窗由同一个垂直深潜遮罩接管：点下去先压下来再跳，落地页 instant 接住。
    document.getElementById('dive-btn')?.addEventListener('click', () => {
      const tr = createDiveTransition('in');
      tr.show();
      tr.setStage(t('正在下潜'), 0.14);
      markTransition('in');
      // 这一页的配乐/风声跟着遮罩一起走：1.1s 内淡到 0，别在跳转那一刻
      // 被文档卸载硬切断（听感上是「咔」一声）。跳转排在 1.16s，
      // 两者刚好对齐——淡出走完，页面才换。
      try { window.__bgm?.fadeOut?.(1100); } catch { /* 没起播过 */ }
      // 同「浮出水面」：等遮罩滑到位（1.05s + 起跑的双 rAF）再跳，别把动画
      // 从中间切断。水下的构建比天空短，落地页这一段由它自己的遮罩接着。
      const lead = matchMedia('(prefers-reduced-motion: reduce)').matches ? 520 : 1160;
      // 遮罩已满屏，这里把天空这一页的显存还掉再走（见 releaseWorld 注释）。
      // 还完再等两帧 + 220ms：forceContextLoss 只是「登记」，驱动真正把缓冲
      // 还回系统要慢一拍；同一时刻就跳走的话，落地页的分配高峰会和这一页的
      // 尾巴叠在一起（真机回到天空时标签被系统杀掉就是这个形态）。
      setTimeout(() => {
        releaseWorld();
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => jumpTo(true), 220)));
      }, lead);
    });
    // ── 湖庄入口：整页跳到 como-villa 照片级子世界 ────────────────
    // 主世界固定色管线读不出 como-villa 的照片级材质（色板翻译两轮都被
    // 吉卜力光照同化，用户截图实锤「还是一样一个风格」）——风格区分改由
    // 渲染管线本身承担。跳转流程照抄潜水：同一枚深潜遮罩压满 → 释放显存
    // → replace 走人。落地页是独立入口（como-villa/index.html，自带
    // splash + 顶部返回钮），不走 ?sea 那套 query 握手。
    document.getElementById('como-btn')?.addEventListener('click', () => {
      const tr = createDiveTransition('in', {
        copy: { kicker: 'GHIBLI RIDE · LAKESIDE', title: t('走进湖庄'), lead: t('崖上有宅，宅前有湖'), status: t('正在走过') },
      });
      tr.show();
      tr.setStage(t('正在走过'), 0.14);
      try { window.__bgm?.fadeOut?.(1100); } catch { /* 没起播过 */ }
      const lead = matchMedia('(prefers-reduced-motion: reduce)').matches ? 520 : 1160;
      setTimeout(() => {
        releaseWorld();
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
          location.replace('como-villa/index.html');
        }, 220)));
      }, lead);
    });
    const arrivedFromSea = consumeTransition() === 'out';
    // 这是本标签里第几次建天空。跨页次数本身就是内存基线的代理指标：
    // 第三次以后开始白，说明死因跟「这个进程里已经建过几个世界」有关。
    let skyN = 0;
    try {
      skyN = (parseInt(sessionStorage.getItem('ghibli:sky-n') || '0', 10) || 0) + 1;
      sessionStorage.setItem('ghibli:sky-n', String(skyN));
    } catch { /* 隐私模式没有存储 */ }
    // 视口三个数分开报：真机上「不是全屏」可能是布局视口缩了、也可能是被
    // 捏合缩放了（visualViewport.scale < 1）。两者在截图里长得一样，
    // innerWidth / clientWidth / vv.scale 一对比就分得开。
    const vv0 = window.visualViewport;
    probe('sky-boot', {
      arrived: arrivedFromSea, mobile: MOBILE, n: skyN,
      dpr: DPR, scr: `${screen.width}x${screen.height}`,
      win: `${innerWidth}x${innerHeight}`,
      client: `${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
      vv: vv0 ? `${Math.round(vv0.width)}x${Math.round(vv0.height)}@${vv0.scale.toFixed(2)}` : 'none',
      app: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
      ua: (navigator.userAgent.match(/iPhone|iPad|CPU OS [0-9_]+/) || [''])[0],
    });
    // 心跳：白屏那一刻页面还活着，这里就还有下一句；进程被杀，日志就到上一句
    // 为止。1s 一次——整段同步构建可能两三秒，2.5s 的心跳分不清「卡在哪一
    // 步」和「已经死了」。只在触屏上挂，桌面没有这条噪音。
    if (MOBILE) {
      const hb = setInterval(() => {
        let heap = 0;
        let lost = null;
        try { heap = Math.round(performance.memory.usedJSHeapSize / 1048576); } catch { /* 没有这个 API */ }
        try { lost = renderer.getContext().isContextLost(); } catch { /* 拿不到就报 null */ }
        probe('sky-hb', {
          ready: window.__ready === true, vis: document.visibilityState, heap, lost,
          win: `${innerWidth}x${innerHeight}`, scale: window.visualViewport?.scale ?? null,
          // clientWidth 和 innerWidth 的差就是「布局视口被挤窄了」的证据
          // （横屏信里出现 177px 白边那次）。两个数一起报才分得清是缩放还是布局。
          client: `${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
        });
      }, 1000);
      setTimeout(() => clearInterval(hb), 60000);
      // 横屏的「不是全屏」只在旋转之后才看得见，而心跳窗口只有 60 秒。
      // 旋转随时随地可能发生，这里单挂一条：横屏下 win 是 852 还是 735，
      // 一眼就能分清是安全区把布局视口挤窄了（cover 没生效），还是别的原因。
      addEventListener('orientationchange', () => setTimeout(() => probe('sky-orient', {
        orient: screen.orientation?.type || '',
        win: `${innerWidth}x${innerHeight}`,
        client: `${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
        scale: window.visualViewport?.scale ?? null,
        insets: (() => {
          const d = document.createElement('div');
          d.style.cssText = 'position:fixed;top:0;left:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
          document.body.appendChild(d);
          const cs = getComputedStyle(d);
          const out = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(',');
          d.remove();
          return out;
        })(),
      }), 400));
      // 崩溃前的最后一句：正常的页面关闭会先发 pagehide；进程被杀不会。
      // persisted=true 就是「这一页被塞进页面缓存了」——那意味着它的整份堆
      // 还压在内存里，下一次落地要跟它一起算。
      window.addEventListener('pagehide', (e) => probe('sky-pagehide', { persisted: !!e.persisted }));
      // 抛异常但线程还活着的话，这条就是死因（同步构建里抛了不会有日志）
      window.addEventListener('error', (e) => probe('sky-error', {
        msg: String(e.message || '').slice(0, 120), line: e.lineno || 0,
      }));
      window.addEventListener('unhandledrejection', (e) => probe('sky-reject', {
        msg: String(e.reason?.message || e.reason || '').slice(0, 120),
      }));
    }
    if (arrivedFromSea) {
      const up = upUI = createDiveTransition('out', { instant: true });
      up.show();
      up.setStage(t('正在浮出水面'), 0.32);
      // 天空世界的构建（约 2.4s）没有真实进度可报。让细线自己往 0.94 缓慢
      // 爬、越爬越慢（ease-out 逼近），观感是「在动」而不是「卡在 32%」；
      // 就绪时再一口气推满。
      let creep = 0.32;
      creepTimer = setInterval(() => {
        creep += (0.94 - creep) * 0.13;
        up.setStage(null, creep);
      }, 220);
      // boot 首帧后才会加 body.ready：那时才说明天空真的画出来了。
      // 20s 兜底：设备跑不动 / 抛异常时别让遮罩永久盖住画面。
      const tUp = performance.now();
      const waitReady = () => {
        const done = document.body.classList.contains('ready');
        if (!done && performance.now() - tUp < 20000) { requestAnimationFrame(waitReady); return; }
        clearInterval(creepTimer);
        creepTimer = 0;
        // 构建期间上下文就被回收了：重试页已经接管，别用「已就绪」把它盖掉
        if (skyLost) return;
        probe('sky-ready', { waited: Math.round(performance.now() - tUp), byTimeout: !done });
        // 就绪直接放行，不再用「轻触继续」把整局游戏挡在一颗按钮后面。
        // 平台边界没变：跨页之后新文档没有用户激活，带声的 AudioContext
        // 必须等一次手势——但那个手势不必是专门点遮罩，转头、加速、任何
        // 一次触摸都算（配乐/环境音在 main.js 里挂的就是窗口级捕获监听）。
        // 遮罩多挡的那一下只是延迟开玩，换不来更多声音。
        if (window.__splash?.reveal) window.__splash.reveal();
        else document.body.classList.add('started');
        probe('sky-auto-reveal');
        up.exit();
      };
      requestAnimationFrame(waitReady);
    }

    // ── 阴影图降频 ───────────────────────────────────────────────
    // 阴影 pass 每帧把整个世界的投影体再渲一遍（实测 88 个 draw call、
    // 230 万三角，占桌面整帧 47%），而世界和太阳都是静止的，里面真正会动
    // 的只有主角和旗帜。移动端改成 3 帧一刷：13fps 下 ≈ 4Hz，鸟在高空时
    // 落在地上的影子本来就看不出来，旗帜影子掉到 4Hz 也读不出抖动。
    // `?shadowsync` 恢复逐帧（真机单变量对照用）。
    const SHADOW_EVERY = MOBILE && !new URLSearchParams(location.search).has('shadowsync') ? 3 : 1;
    // 远处的阴影节拍：阴影相机固定罩着以世界原点为中心、±900m 的盒子。
    // 航线在 1.6~1.9km 上绕行，鸟离盒子越远，盒里的树影在画面上越小——
    // 1.5km 外一株二十米高的树，影子只有一两个像素，可这一刷仍要把
    // **230 万面**完整重画进 shadow map（实测单帧 133 draw call / 2.29M 面）。
    // 所以离盒 1.5km 外加宽到 12 帧一刷，回城立即恢复 3 帧；1200/1500 的
    // 回差防止在边界上每帧来回切。切换那一下强制刷一次，落地不会带着旧影。
    const SHADOW_FAR_EVERY = 12;
    // `?shadowfar` 关掉这一档，回到固定节拍——真机上做单变量对照用。
    const shadowFarGate = SHADOW_EVERY > 1 && !new URLSearchParams(location.search).has('shadowfar');
    let shadowTick = 0;
    let shadowEvery = SHADOW_EVERY;
    let shadowNear = true;
    if (SHADOW_EVERY > 1) {
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;   // 首帧必须先刷一次，否则头三帧无影
    }

    // ── 分帧预热：把「第一帧」拆成 N 帧 ────────────────────────────
    // 真机上进程被杀的位置固定在 first-frame 之后：那一帧要同时编译全部着色器、
    // 上传一百多 MB 顶点缓冲。冷启动扛得住，同一标签里第二次回天空就扛不住——
    // 基线本来就高，再叠一次这样的尖峰，Safari 直接把标签杀掉。
    // 把场景里的可见网格轮流显示、一帧只画一份：编译和上传摊到 N 帧，单帧峰值
    // 只剩 1/N。遮罩此刻还盖着屏幕，看不出任何差别。
    // capture（?shot 截图）不预热：截图要的是确定的一帧，不需要启动耗时。
    if (MOBILE && !isCapture) {
      const leaves = [];
      ctx.scene.traverse((o) => {
        // 只切叶子：父节点的 visible 会连子节点一起藏，切父节点分不出份数
        if (o.visible && (o.isMesh || o.isPoints || o.isLine)) leaves.push(o);
      });
      // 每份至少 40 个：份数太多的话，每帧的固定开销（后处理整条链）反而更贵
      const WARM_N = Math.min(8, Math.floor(leaves.length / 40));
      if (WARM_N > 1) {
        for (let k = 0; k < WARM_N; k++) {
          leaves.forEach((o, i) => { o.visible = i % WARM_N === k; });
          probe('sky-stage', { s: `warm-${k + 1}/${WARM_N}` });
          ctx.pipeline.render(0);
          // 让出一帧再画下一份：合成器出一次画面，GPU 命令队列也排空一次。
          // 不然 N 次绘制的命令会攒在同一个提交里，峰值一点没摊开。
          await new Promise((r) => requestAnimationFrame(() => r()));
        }
        leaves.forEach((o) => { o.visible = true; });
      }
    }

    // 渲染后同帧钩子：截图必须落在 pipeline.render 的同一个任务里。
    // WebGL 的 drawing buffer 一旦交给合成器就被清空，等到下一帧再
    // toDataURL 只会拿到一张黑图；preserveDrawingBuffer 常开会白白吃掉
    // 每一帧的带宽，所以这里只在 render 之后顺手抓一次。
    let afterRender = null;
    // 首次出图也报一句：页面初始化整段是同步的，能走到这里说明模块顶层跑完了。
    let firstFrameProbe = false;
    // 预热期的渲染不算「首帧」：画的是半份场景，读数没有意义，
    // 画布体检也会把「只有天空球」的那几帧当嫌疑犯。
    let warming = false;
    const _pipeRender = ctx.pipeline.render.bind(ctx.pipeline);
    ctx.pipeline.render = (dt) => {
      if (!warming && !firstFrameProbe) { firstFrameProbe = true; probe('sky-stage', { s: 'first-frame' }); }
      _pipeRender(dt); afterRender?.();
      if (!warming) skyWatch.frame();
    };
    // 成片调色的入口（applyClimate 每帧往里写）
    const filmU = ctx.pipeline.uniforms;

    // 暗部抬到 0.48：吉卜力的阴影是「同色的冷版」，不是把颜色乘 0.4 压成黑块。
    // 0.42 时草地背光面已经黑到读不出绿，城堡石墙的接缝也糊成一条脏线。
    const RAMP = makeRamp([0.48, 0.64, 0.84, 1.0]);
    // 山体专用的低对比色阶（见 world.js 里 MAT.mountain 的注释）
    // 山体的色阶再压平一档（0.62 → 0.72）：硬棱面是山体的形，但每面之间
    // 差 20% 亮度就成了「纸板折痕」。吉卜力背景里的山几乎是水彩剪影。
    const RAMP_M = makeRamp([0.72, 0.85, 0.94, 1.0]);
    // 头发专用色阶：顶格压到 0.82。近黑材质在 3.35 的太阳下乘出来那条
    // 亮带，就是近景里「头发在反光」的来源；封顶低一档，亮面回到哑光。
    const RAMP_HAIR = makeRamp([0.46, 0.58, 0.70, 0.82]);
    const rampSoft = RAMP;

    const toon = (color, extra = {}) =>
      new THREE.MeshToonMaterial({ color, gradientMap: rampSoft, ...extra });

    // 主角固有色曝光。太阳 3.35，而 {0xf0ddba} 这类奶白的线性反照率是 0.86——
    // 迎光面算下来落在 HDR 1.5 以上，正好是 Uchimura 曲线最平的那一段：输出
    // 恒在 235/255 以上，色相和明暗阶一起被压没了。实测跟随机位下，鸟身那片
    // 浅色大面有 29% 的像素 ≥235/255（"顶白"）——整只鸟读起来就是一层白蒙蒙
    // 的膜，贴着饱和的田野，自然"不融入"。
    // 环境的反照率本来就低（草地 ~0.1、石墙 ~0.55），所以这不是打光问题，
    // 是主角的固有色定得比世界亮了一个档。扫档结果：1.0 → 顶白 29%，
    // 0.8 → 0.1%，0.6 以下奶白开始失去"白鸟"的辨识度（偏土黄）。取 0.72：
    // 顶白清零，头/身仍是象牙白，暗面阶梯也重新拉得开。
    // 只作用于主角：石墙/树/山那批材质走 toon()，别跟着一起变暗。
    // `?char=0.9` 可以现场调，不必改文件。
    const CHAR_ALBEDO = (() => {
      const v = parseFloat(new URLSearchParams(location.search).get('char'));
      return Number.isFinite(v) && v > 0 ? v : 0.72;
    })();
    const _charC = new THREE.Color();
    // setHex/multiplyScalar/getHex 都在线性工作空间里（three 的 ColorManagement
    // 默认开），所以这是正确的"曝光"缩放，不是朴素地乘 sRGB 分量。
    const charCol = (hex) => _charC.setHex(hex).multiplyScalar(CHAR_ALBEDO).getHex();
    const toonC = (color, extra = {}) => toon(charCol(color), extra);
    // 结构色羽光的运行时开关：?sheen=0 关掉做干净 A/B，?sheen=0.5 减半。
    const SHEEN_K = (() => {
      const v = parseFloat(new URLSearchParams(location.search).get('sheen'));
      return Number.isFinite(v) && v >= 0 ? v : 1;
    })();

    // 描边材质：背面渲染。
    // 曾经的做法是把同一份 geometry 按 lineScale 整体放大一圈当壳，厚度
    // = (scale−1) × 到部件原点的距离，于是同一个角色身上出现 27 倍的差异：
    // 身体 0.114、头 0.041、眼睛 0.003~0.036，翼面更是根部 0（完全没墨）、
    // 翼尖 0.434。近景同一条轮廓上墨线在 2px 和 16px 之间跳。
    //
    // 现在改成**沿法线外扩固定的世界宽度**：为每个部件烘一份外扩过的几何，
    // 厚度不再和部件尺寸挂钩。硬边几何（Box / Extrude / Cone）的顶点是复制的，
    // 各扩各的会在棱角处裂开，所以按「位置相同则法线取平均」先把法线抹平。
    // 同一个 (几何, 宽度) 组合只烘一次。
    //
    // 近裁那道 12m 的 discard 保留：贴脸时该读到对象本身，不是它外面那层墨。
    const INK_NEAR = 12.0;
    // 各部件写的 inkW 是「相对手感的比例」，整体粗细只调这一个系数。
    // 1.6 是 16m 近景 + 19m 游戏机位两处对照定的：再低手臂会和躯干糊在一起。
    const INK_SCALE = 1.6;
    const INK_W = 0.05;
    const outlineMat = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
    outlineMat.onBeforeCompile = (sh) => {
      sh.uniforms.uInkNear = { value: INK_NEAR };
      sh.fragmentShader = 'uniform float uInkNear;\n' + sh.fragmentShader.replace(
        'void main() {',
        'void main() {\n#ifdef USE_FOG\n\tif (vFogDepth < uInkNear) discard;\n#endif');
    };
    // 同一份 shader 源，给个固定 key 免得和别的 MeshBasic 抢程序缓存
    outlineMat.customProgramCacheKey = () => 'ink-outline-nearclip';

    const _inkGeoCache = new WeakMap();
    function inkGeometry(geo, w) {
      let byW = _inkGeoCache.get(geo);
      if (!byW) { byW = new Map(); _inkGeoCache.set(geo, byW); }
      const key = w.toFixed(4);
      const hit = byW.get(key);
      if (hit) return hit;

      const g = geo.clone();
      const pos = g.attributes.position, nor = g.attributes.normal;
      // 位置量化到 1e-4：重复顶点本来就完全重合，抹平法线够用
      const pk = (i) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
      const acc = new Map();
      for (let i = 0; i < pos.count; i++) {
        const k = pk(i);
        let a = acc.get(k);
        if (!a) { a = [0, 0, 0]; acc.set(k, a); }
        a[0] += nor.getX(i); a[1] += nor.getY(i); a[2] += nor.getZ(i);
      }
      for (let i = 0; i < pos.count; i++) {
        const a = acc.get(pk(i));
        const l = Math.hypot(a[0], a[1], a[2]) || 1;
        pos.setXYZ(i,
          pos.getX(i) + (a[0] / l) * w,
          pos.getY(i) + (a[1] / l) * w,
          pos.getZ(i) + (a[2] / l) * w);
      }
      pos.needsUpdate = true;
      g.computeBoundingSphere();
      byW.set(key, g);
      return g;
    }

    // inkW：墨线宽度（世界单位），0 = 不描边
    function part(geo, mat, inkW = INK_W, shadow = true) {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      if (inkW > 0) m.add(new THREE.Mesh(inkGeometry(geo, inkW * INK_SCALE), outlineMat));
      return m;
    }

    // 主角表面纹理：平涂的圆柱/球在近景下就是塑料件。世界的树、田、屋顶都
    // 有高频噪声，主角是唯一一块纯色，贴纸感有一半来自这里。
    // 做法和世界一致——Canvas 画进去；均值压在 0.95 以上，远看等于没加，
    // 近看才有针脚和羽鳞。颜色空间走 sRGB，与 featherTex 相同。
    const makeCharTex = (w, h, draw, repeatX = 1, repeatY = 1) => {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      draw(cv.getContext('2d'), w, h);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return tex;
    };

    // 鸟身：三层羽片叠压。近景（<20m）要能数出羽片，远景只读到一层暖暖的绒面。
    // 第一版只画了半圆的压边弧线，贴图均值压到 0.95——1600 宽的成片里身体
    // 只有几百像素，近看的塑料感全在这里。这版把羽片画全：羽轴、羽缘暗线、
    // 叠压阴影、羽枝；颜色抖动控制在 ±1 色阶，整张图均值仍在 0.95 以上，
    // 远看等于没加。
    // 每个羽片的位置/宽度/色温抖动都走固定哈希，保证截图可复现。
    const bodyFeatherTex = makeCharTex(1024, 512, (g, W, H) => {
      const h1 = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
      g.fillStyle = '#fefcf7';
      g.fillRect(0, 0, W, H);
      const rows = 12, cols = 24;
      const cw = W / cols, chh = H / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const i = r * (cols + 2) + c + 1;
          const x = c * cw + (r % 2 ? cw * 0.5 : 0) + (h1(i) - 0.5) * cw * 0.12;
          const y = (r + 0.62) * chh;
          const wF = cw * (1.02 + h1(i + 3) * 0.14);
          const hF = chh * (1.22 + h1(i + 5) * 0.16);
          // 羽片轮廓：底部圆、顶部收成一点（羽尖朝上）
          g.beginPath();
          g.moveTo(x, y - hF * 0.62);
          g.quadraticCurveTo(x + wF * 0.62, y - hF * 0.10, x + wF * 0.52, y + hF * 0.30);
          g.quadraticCurveTo(x, y + hF * 0.62, x - wF * 0.52, y + hF * 0.30);
          g.quadraticCurveTo(x - wF * 0.62, y - hF * 0.10, x, y - hF * 0.62);
          g.closePath();
          // 羽片本体：轻微色温抖动（-1.5%~+1.5%），均值不变的「绒」
          const warm = 1 + (h1(i + 11) - 0.5) * 0.03;
          g.fillStyle = `rgba(${Math.round(253 * warm)},${Math.round(250 * warm)},${Math.round(244 * warm)},0.50)`;
          g.fill();
          // 羽片内明暗：羽尖提亮、下缘压暗，身体才有绒面的起伏
          const fg = g.createLinearGradient(0, y - hF * 0.62, 0, y + hF * 0.62);
          fg.addColorStop(0.0, 'rgba(255,255,255,0.11)');
          fg.addColorStop(0.55, 'rgba(255,255,255,0.0)');
          fg.addColorStop(1.0, 'rgba(120,100,70,0.09)');
          g.fillStyle = fg;
          g.fill();
          // 叠压阴影：只压下缘一道
          g.strokeStyle = `rgba(150,128,92,${0.06 + h1(i + 7) * 0.05})`;
          g.lineWidth = 1.5;
          g.stroke();
          // 羽轴：中间一道极细亮线
          g.beginPath();
          g.moveTo(x, y - hF * 0.58);
          g.lineTo(x, y + hF * 0.42);
          g.strokeStyle = 'rgba(255,255,255,0.18)';
          g.lineWidth = 1;
          g.stroke();
          // 羽枝：上半段几道斜纹，只在近景可见
          g.strokeStyle = 'rgba(150,128,92,0.045)';
          g.lineWidth = 0.8;
          for (let b = 0; b < 3; b++) {
            const yy = y - hF * 0.34 + b * hF * 0.17;
            const wq = wF * 0.30;
            g.beginPath(); g.moveTo(x - wq, yy + hF * 0.09); g.lineTo(x, yy); g.stroke();
            g.beginPath(); g.moveTo(x + wq, yy + hF * 0.09); g.lineTo(x, yy); g.stroke();
          }
        }
      }
    }, 3, 2);

    // 毛衣：V 字罗纹。128 时一行针脚只有两三个像素，近景读成竖条纹；
    // 256 才画得出「下压的暗边 + 上挑的亮边」这一对，贴图本身有体积感，
    // 再当 bumpMap 用一遍，针脚就真的吃光。均值仍在 0.95 以上，远看是暖白。
    const knitTex = makeCharTex(256, 256, (g, W, H) => {
      const h1 = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
      g.fillStyle = '#fffaf5';
      g.fillRect(0, 0, W, H);
      // 针脚比宽高：真实的平针一针是竖长的小 V，画成正方会读成雪佛龙花纹
      const CW = 12, CH = 14, cols = W / CW, rows = H / CH;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const cx = c * CW + CW * 0.5 + (h1(i) - 0.5) * 1.2;
          const cy = r * CH + CH * 0.5;
          const warm = 1 + (h1(i + 5) - 0.5) * 0.02;
          // 一针两道斜线，交于下方：下压的暗边
          // 0.11 在成片里等于没画：追尾机位一整块后背是光滑的奶油面，
          // 和旁边有羽片的鸟身是两种材质语言。提到 0.17 才有「毛线」的颗粒。
          g.strokeStyle = `rgba(${Math.round(168 * warm)},${Math.round(138 * warm)},${Math.round(122 * warm)},0.17)`;
          g.lineWidth = 2.0;
          g.beginPath();
          g.moveTo(cx - CW * 0.42, cy - CH * 0.42);
          g.quadraticCurveTo(cx - CW * 0.16, cy + CH * 0.04, cx, cy + CH * 0.36);
          g.moveTo(cx + CW * 0.42, cy - CH * 0.42);
          g.quadraticCurveTo(cx + CW * 0.16, cy + CH * 0.04, cx, cy + CH * 0.36);
          g.stroke();
          // 往上一像素的亮边：纱线受光的那一面
          g.strokeStyle = 'rgba(255,255,255,0.15)';
          g.lineWidth = 1.0;
          g.beginPath();
          g.moveTo(cx - CW * 0.40, cy - CH * 0.46);
          g.quadraticCurveTo(cx - CW * 0.14, cy + CH * 0.00, cx + 0.5, cy + CH * 0.32);
          g.stroke();
          // 两针之间压一道浅浅的竖沟，读成罗纹的柱
          g.strokeStyle = 'rgba(150,120,108,0.05)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(cx + CW * 0.5, cy - CH * 0.5);
          g.lineTo(cx + CW * 0.5, cy + CH * 0.5);
          g.stroke();
        }
      }
    }, 4, 3);

    // 裙子：斜纹布。两道一组（一深一浅）的 45° 斜线 + 极淡的横纬线 +
    // 稀疏纱结；256 下单根纱线才分得开，近景不再是一块蓝色渐变。
    const weaveTex = makeCharTex(256, 256, (g, W, H) => {
      const h1 = (n) => { const x = Math.sin(n * 7.113 + 21.37) * 43758.5453; return x - Math.floor(x); };
      g.fillStyle = '#fdfcfa';
      g.fillRect(0, 0, W, H);
      for (let k = -H; k < W + H; k += 6) {
        g.strokeStyle = 'rgba(62,78,116,0.085)';
        g.lineWidth = 2.0;
        g.beginPath(); g.moveTo(k, 0); g.lineTo(k + H, H); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.10)';
        g.lineWidth = 1.0;
        g.beginPath(); g.moveTo(k + 3, 0); g.lineTo(k + 3 + H, H); g.stroke();
      }
      for (let y = 0; y < H; y += 4) {
        g.fillStyle = 'rgba(255,255,255,0.05)';
        g.fillRect(0, y, W, 1);
      }
      for (let i = 0; i < 90; i++) {
        const x = h1(i * 3.1) * W, y = h1(i * 7.7) * H;
        g.fillStyle = h1(i * 5.3) > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(60,76,112,0.06)';
        g.fillRect(x, y, 2, 1);
      }
    }, 4, 2);

    // 围巾：粗棒针。围巾是飘带，UV 拉得很长，横向的短针脚会被拉成
    // 织纹的横向节奏，正好对上布料受风时的褶皱方向。
    // repeat 压到 2×1：UV 自己也铺了三段，再乘 4×3 会碎成细沙，失了粗针的读感。
    const scarfTex = makeCharTex(128, 128, (g, W, H) => {
      g.fillStyle = '#fff9f7';
      g.fillRect(0, 0, W, H);
      for (let r = 0; r < 16; r++) {
        for (let c = 0; c < 16; c++) {
          const x = c * 8 + (r % 2) * 4, y = r * 8;
          g.strokeStyle = 'rgba(140,80,60,0.10)';
          g.lineWidth = 2;
          g.beginPath(); g.moveTo(x + 1, y + 3); g.quadraticCurveTo(x + 4, y + 7, x + 7, y + 3); g.stroke();
          g.strokeStyle = 'rgba(255,255,255,0.10)';
          g.lineWidth = 1;
          g.beginPath(); g.moveTo(x + 1, y + 2); g.quadraticCurveTo(x + 4, y + 6, x + 7, y + 2); g.stroke();
        }
      }
    }, 2, 1);

    // 头发：发丝。近黑的球面在 toon 下是一条光滑的明暗带——没有结构，
    // 读起来就是一颗抛光过的塑料头盔。竖着走的发丝把这条亮带切成一根一根：
    // 暗线在左、亮线在右，一束一束往下垂；均值压在 0.95 以上，远看仍是黑的。
    const hairTex = makeCharTex(256, 256, (g, W, H) => {
      const h1 = (n) => { const x = Math.sin(n * 11.3 + 7.7) * 43758.5453; return x - Math.floor(x); };
      g.fillStyle = '#fff9f5';
      g.fillRect(0, 0, W, H);
      // 18 根主发丝：从上到下带一点弯；暗线加右侧高光，才是一条发束。
      // 第一版 40 根、repeat 3：贴到头上每根只剩两个像素，整片糊成黑的；
      // 发丝要读得出来，一根就得占三四个像素。
      for (let i = 0; i < 18; i++) {
        const x0 = (i + 0.5) * W / 18 + (h1(i) - 0.5) * 6;
        const sway = (h1(i + 11) - 0.5) * 14;
        g.strokeStyle = `rgba(48,36,30,${0.28 + h1(i + 3) * 0.12})`;
        g.lineWidth = 2.6 + h1(i + 7) * 1.8;
        g.beginPath();
        g.moveTo(x0, -4);
        g.bezierCurveTo(x0 + sway, H * 0.33, x0 - sway, H * 0.66, x0 + sway * 0.5, H + 4);
        g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.16)';
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(x0 + 3, -4);
        g.bezierCurveTo(x0 + 3 + sway, H * 0.33, x0 + 3 - sway, H * 0.66, x0 + 3 + sway * 0.5, H + 4);
        g.stroke();
      }
      // 碎发：打散主发丝的等距感
      for (let i = 0; i < 160; i++) {
        const x = h1(i * 2.1) * W, y = h1(i * 3.7) * H, l = 6 + h1(i * 5.3) * 18;
        g.strokeStyle = h1(i * 7.9) > 0.5 ? 'rgba(60,45,38,0.07)' : 'rgba(255,255,255,0.08)';
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (h1(i + 1.3) - 0.5) * 3, y + l); g.stroke();
      }
    }, 2, 2);

    // 靴子：粗皮革。细颗粒 + 一圈虚线缝边，近景里皮面和布面才分得开。
    const leatherTex = makeCharTex(128, 128, (g, W, H) => {
      const h1 = (n) => { const x = Math.sin(n * 9.71 + 55.19) * 43758.5453; return x - Math.floor(x); };
      g.fillStyle = '#fffdfb';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 1400; i++) {
        const x = h1(i * 2.3) * W, y = h1(i * 4.7) * H;
        g.fillStyle = h1(i * 6.1) > 0.5 ? 'rgba(120,90,70,0.05)' : 'rgba(255,255,255,0.06)';
        g.fillRect(x, y, 1.5, 1.5);
      }
      g.strokeStyle = 'rgba(120,90,70,0.10)';
      g.lineWidth = 1;
      for (let x = 2; x < W; x += 8) {
        g.beginPath(); g.moveTo(x, 10); g.lineTo(x + 4, 10); g.stroke();
      }
    }, 3, 2);

    // ── 天空 ────────────────────────────────────────────────────
    // 不用 createSky：那是写实天空（雾霾/浑浊/星空）。这里要的是动画背景美术——
    // 天顶饱和、地平线迅速发白、太阳一圈暖晕，地平线以下读作云海。
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Vector3(0.022, 0.105, 0.46) },
        uHorizon: { value: new THREE.Vector3(0.44, 0.66, 0.87) },
        uBelow: { value: new THREE.Vector3(0.60, 0.73, 0.85) },
        uSunDir: { value: new THREE.Vector3(-0.52, 0.34, -0.78).normalize() },
        uSunColor: { value: new THREE.Vector3(3.2, 2.35, 1.45) },
        uRay: { value: 1 },   // 云隙光强度：0 关掉，便于 A/B 验证贡献
        uTime: { value: 0 },
        uSunK: { value: 1 },
        uOvercast: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          // 天空球跟着相机走（boot 的 syncSky），所以局部坐标就是方向
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vDir;
        uniform vec3 uZenith, uHorizon, uBelow, uSunColor, uSunDir;
        uniform float uRay, uTime, uSunK, uOvercast;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
                     mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
          // 地平线以下：云海。过渡带压得很窄，俯视时才不会露出「球的底」
          col = mix(col, uBelow, smoothstep(0.03, -0.20, h));

          float sd = max(dot(d, uSunDir), 0.0);

          // 日盘：smoothstep 给硬边，pow 项给一圈圈晕。
          // 只用 pow 做盘面时，边缘永远糊——盘和晕必须分开画：
          // 盘是「光源本体」（近白、可以过曝），晕才是颜色。
          // 尺寸标定：sd = cos(视角)。原来 disc 半角 ≈1.3°、贴盘边 3.5°、
          // 内晕 10.6°、散射 40°——晕和散射叠加上 bloom，抬头就是半屏白。
          // 现在按「真太阳 0.27°」往上放一档：盘 0.6°、贴盘边 1.9°、
          // 内晕 7°、散射 31°。盘要小，晕才是吉卜力那种「光很大但不刺」。
          // 逐项再乘 uSunK（气候驱动的阳光强度）：晴天后晌 uSunK=1，
          // 上面这组标定值就是它的「1 倍」；阴雨雪把整组按比例压下去，
          // 而不是另写一套「阴天版日盘」——两套参数迟早对不上。
          float disc = smoothstep(0.99982, 0.99994, sd);
          col += vec3(1.0, 0.97, 0.89) * disc * 2.4 * uSunK;                      // 日盘本体
          col += uSunColor * pow(sd, 1200.0) * 0.60 * uSunK;                      // 贴盘暖边
          col += uSunColor * pow(sd, 140.0) * 0.30 * uSunK;                       // 内晕
          col += uSunColor * pow(sd, 14.0) * 0.045 * uSunK;                       // 大气散射
          col += uSunColor * pow(sd, 18.0) * exp(-abs(h) * 6.0) * 0.45 * uSunK;   // 地平线暖带

          // 色温分侧：向阳半边的天偏暖，背阳半边偏冷蓝。
          // 这一项不用管太阳在不在画面里——只要抬头，天空自己就有光的方向。
          // az 只取水平分量：抬头到天顶时方位角没有意义，不能让天顶跳色。
          vec2 hz = normalize(vec2(d.x, d.z) + vec2(1e-5));
          float az = dot(hz, normalize(uSunDir.xz));
          float band = smoothstep(-0.18, 0.60, h);
          float warm = pow(max(az, 0.0), 1.6) * band;
          float cool = pow(max(-az, 0.0), 1.6) * band;
          col *= 1.0 + warm * vec3(0.11, 0.035, -0.075);
          col *= 1.0 + cool * vec3(-0.055, -0.012, 0.065);

          // 阴雨天：一整层随高度变亮的云底盖住太阳。日盘已被 uSunK 压掉，
          // 这一层负责把「天」本身变成灰的，而不是只把阳光调暗。
          if (uOvercast > 0.02) {
            vec2 q = d.xz / max(0.12, d.y + 0.25) * 2.2 + vec2(uTime * 0.004, 0.0);
            float n = vn(q * 1.7) * 0.60 + vn(q * 4.3 + 7.0) * 0.40;
            float deck = smoothstep(0.35, 0.75, n) * smoothstep(-0.02, 0.18, h) * uOvercast;
            vec3 deckCol = mix(vec3(0.55, 0.58, 0.64), vec3(0.82, 0.84, 0.88),
                               smoothstep(0.2, 0.9, h));
            col = mix(col, deckCol, deck * 0.75);
          }

          // ── 云隙光 ──
          // 画在天空本身上：天空最先落笔、不写深度，地形和大鸟盖上去就等于遮挡，
          // 不需要后处理的深度纹理，也不会像加色柱体那样把地面一起提亮。
          {
            vec3 S = uSunDir;
            // 与太阳轴正交的一组基。太阳接近天顶时 cross 退化，加个微量扰动兜底
            vec3 T = normalize(cross(S, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 1e-4, 1e-4));
            vec3 B = cross(S, T);
            float sdc = clamp(dot(d, S), -1.0, 1.0);
            float ang = acos(sdc);                    // 与太阳的夹角
            float th = atan(dot(d, B), dot(d, T));    // 绕太阳轴的方位
            // 光带宽度用低频噪声打乱：等宽等距的规则条纹一眼是条形码
            float nb = h21(vec2(floor(th * 22.0), 3.7)) * 0.55
                     + h21(vec2(floor(th * 55.0), 9.1)) * 0.45;
            // 频率按**屏幕**定：50° 视场铺 1600px，一个周期约 14° 时
            // 画面里落在 7 道左右，是「一束光」的量；再稀就只剩渐变。
            float bands = pow(0.5 + 0.5 * sin(th * 26.0 + nb * 3.0), 2.2);
            // 衰减是这条光带的**全部**成本：加色项乘的是 uSunColor(3.2,2.35,1.45)，
            // exp 衰减太慢——0.8 时 60° 外还剩 0.45，加出 1.9，整幅画面饱和成白；
            // 4.2 时角上仍有 0.07，被 bloom 一放大还是一圈拉丝。
            // 「太阳太大」的真身就是这个，不是日盘。
            // cos 的 56 次幂：8° 处还剩 0.55、20° 只剩 0.02、40° 归零——
            // 光带收成一团围着太阳的爆闪，离开它十几度就干净了。
            float fall = pow(max(cos(ang), 0.0), 90.0);
            // 只在天上，且只在朝太阳的那半边天——背光时看不到云隙光，这是对的
            float mask = smoothstep(-0.05, 0.14, h) * smoothstep(-0.10, 0.55, sdc);
            col += uSunColor * bands * fall * mask * 0.45 * uRay;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 40, 24), skyMat);
    sky.userData.isSky = true;
    sky.frustumCulled = false;
    scene.add(sky);

    // 雾色必须等于天空地平线色，否则远景和天会接出一条亮边
    // 雾拉远：山脊在 3~3.7km，原来的 3400 终点会把近山糊成一片白，只剩下剪影——
    // 读起来是一排棉花糖，不是山。留四成轮廓，远山才和近山分得出层。
    // 950~5200 时 3.5km 的山吃掉 60% 雾，山只剩一团淡蓝纸片。
    // 真实大气在 3.5km 处大约两三成，改成 1400~9000：近处不受影响，
    // 中景农田不再发灰，山体的林带和岩理才回得来。
    // 再收一档（1100~6200）：3.5km 的山吃掉约 47% 雾。吉卜力的远山是**蓝紫色**
    // 的，不是灰褐色——这点差异全靠空气透视给，山体本身的颜色反而是次要的。
    // 颜色也往紫偏一点（0xa8cbe4 → 0xa6c6e6），和天空地平线同族。
    scene.fog = new THREE.Fog(0xa6c6e6, 1100, 6200);

    // ── 光照 ────────────────────────────────────────────────────
    const sunDir = skyMat.uniforms.uSunDir.value;

    // 逆光镶边：主角（大鸟 + 骑手）在朝太阳看的时候，剪影边缘镶一圈暖光。
    // 卡通描边是黑的，逆光帧里主角会和背景糊成一块深色剪影——正是这一圈
    // 最边缘的暖光把形体重新「抬」出来。只给主角用，不给建筑和树：
    // 全场景都起边光，画面会变成一圈发光的贴纸。
    const backRim = {
      uSunW: { value: sunDir },
      // 暖金边光。之前为了「掺一成天光蓝」调到 (0.95, 0.87, 0.70)，
      // 但那是**线性空间**，换算成 sRGB 已经接近纯白：逆光里亮面被
      // mix 到 0.30，就成了人物轮廓外的一圈白晕。回到明确的暖金，
      // 白晕消失；阴影面的冷紫由半球光和天光负责，边光只负责暖。
      uRimCol: { value: new THREE.Vector3(1.0, 0.72, 0.42) },
      uRimK: { value: 1 },   // 运行时可关：调试/验收时要能干净地 A/B
      // 地面反射色：每帧按鸟脚下的地表反照率更新（world.bounceAt）
      uBounce: { value: new THREE.Vector3(0.20, 0.26, 0.14) },
      uBounceK: { value: 1 },
    };
    function addBackRim(mat, strength) {
      const s = strength.toFixed(2);
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, backRim);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            varying vec3 vRimN;
            varying vec3 vRimP;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vRimP = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vRimN = normalize(mat3(modelMatrix) * normal);`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            uniform vec3 uSunW;
            uniform vec3 uRimCol;
            uniform float uRimK;
            uniform vec3 uBounce;
            uniform float uBounceK;
            varying vec3 vRimN;
            varying vec3 vRimP;`)
          // 锚点只能用 opaque_fragment：MeshToonMaterial 的片元着色器里
          // **没有** envmap_fragment（那是 MeshBasicMaterial 才有的），
          // 拿它当锚点 .replace() 会静默什么都不替换，整段 GLSL 永不进编译。
          .replace('#include <opaque_fragment>', `{
              vec3 N = normalize(vRimN);
              vec3 V = normalize(cameraPosition - vRimP);
              // 边缘度：法线越垂直于视线越贴轮廓，三次方只留最外一圈
              float edge = 1.0 - abs(dot(N, V));
              float rim = pow(clamp(edge, 0.0, 1.0), 3.0);
              // 逆光度：相机越对着太阳，这圈光越亮；顺光时基本没有。
              // 不能用 pow 硬压——这条航线最逆光的机位也只有 0.7 的点积，
              // 平方后只剩一半，画面里根本看不出。
              float back = smoothstep(-0.10, 0.85, dot(-V, uSunW));
              // 必须是**有界混色**，不能加色：大块平面侧对镜头时整片都满足
              // N⊥V，加色会把它糊成白纸（t=48 实测）；mix 封顶则无论多逆光
              // 都只是「染一层暖」。
              // 封顶从 0.45 收到 0.30、混色目标从 ×1.18 收到 ×0.92：主角固有
              // 色压到 0.45 之后，边光相对变强，0.45 的白混会把轮廓重新糊回
              // 一层白边；0.30 × 不到 1 的暖色，才是"边光"而不是"白边"。
              float w = clamp(rim * back * back * ${s} * uRimK, 0.0, 0.30);
              // 亮面不要边光：边光的作用是把逆光里塌成剪影的暗部重新「抬」
              // 出来；已经晒得很亮的象牙白毛衣再往近白 mix，就是一圈白晕，
              // 远看像过曝。按当前出射亮度衰减，暗面照旧、亮面最多留 20%。
              float lum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
              w *= mix(0.20, 1.0, 1.0 - smoothstep(0.50, 1.20, lum));
              outgoingLight = mix(outgoingLight, uRimCol * 0.92, w);

              // 地面反射：**朝下的面**吃到脚下的反照率。toon 的暗部本来只有
              // 半球光那一层固定的蓝紫——飞过湖面、压过林梢、掠过城堡石墙，
              // 底色都是同一个，模型就像贴在这片天地外面。按脚下地貌补一层，
              // 冷暖和色相才会跟着环境走。加色且只吃下半球，不会糊平明暗。
              float down = clamp(-N.y, 0.0, 1.0);
              // 乘 diffuseColor：不乘 albedo 的加色，近黑的头发会被草地
              // 反射直接染成橄榄绿（绿 × 黑本来该是几乎看不见的），
              // 侧脸和后背一圈绿光就是这么来的。乘上反照率之后，亮面
              // 基本不变（系数 0.30 → 0.45 抵回来），暗面只拿到自己
              // 反照率那一点，绿光不会再从黑发里「发」出来。
              outgoingLight += uBounce * diffuseColor.rgb * pow(down, 1.4) * 0.45 * uBounceK;
            }
            #include <opaque_fragment>`);
      };
      return mat;
    }

    // ── 结构色羽毛（薄膜干涉）──────────────────────────────────
    // 蜂鸟的羽色不是颜料：羽小枝的薄膜随**视角**改变光程，同一个位置从正面
    // 到掠射会整段扫过青绿 → 蓝紫 → 铜金。卡通鸟如果只靠固有色，飞过去是
    // 「一块会动的板」；这层视角相关的偏光让翼面在镜头掠过时自己换色。
    //
    // 做法：在 toon 光照之后按掠射角 fres 取三段色带，**有上限的加色**叠回
    // 反射光（试过按比例混色：三段色带比奶白的翼面暗得多，混出来是「脏」，
    // 不是「偏光」）。amt 封顶 0.55，掠射再强也不会糊成白纸。羽片相位用
    // 局部坐标错开，否则整个翼面同一时刻翻色，读起来像塑料膜而不是羽毛。
    // 暗部不染：结构色要有光才有彩。
    const sheen = {
      uSheenK: { value: SHEEN_K },
      uSheenA: { value: new THREE.Color(0x2f8f8a) }, // 青绿（正面）
      uSheenB: { value: new THREE.Color(0x6a5bd6) }, // 蓝紫（半掠射）
      uSheenC: { value: new THREE.Color(0xd98a4a) }, // 铜金（掠射收尾）
    };
    // tipMask 是 GLSL 表达式，用固有色把羽光限制在应该反光的部位
    function addSheen(mat, strength, tipMask) {
      const s = strength.toFixed(2);
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, sheen);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            varying vec3 vShN;
            varying vec3 vShP;
            varying vec3 vShL;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vShP = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vShN = normalize(mat3(modelMatrix) * normal);
            vShL = transformed;`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            uniform float uSheenK;
            uniform vec3 uSheenA;
            uniform vec3 uSheenB;
            uniform vec3 uSheenC;
            varying vec3 vShN;
            varying vec3 vShP;
            varying vec3 vShL;`)
          .replace('#include <opaque_fragment>', `{
              vec3 N = normalize(vShN);
              vec3 V = normalize(cameraPosition - vShP);
              // 掠射因子：正对 0 → 侧对 1（薄膜的实际光程在掠射方向最长）
              float fres = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
              // 羽片相位错开：局部坐标拉开一点，相邻羽片不同步翻色
              float band = 0.5 + 0.5 * sin(vShL.x * 1.9 + vShL.z * 1.3 + 0.7);
              // 扫得快一点：一片翼上同时看到青绿 → 蓝紫 → 铜金三段，才读作
              // 干涉色；系数太小整片翼落在同一段里，就只是「染了一层绿」。
              float t = fract(fres * 2.6 + band * 0.45);
              vec3 irid = t < 0.55
                ? mix(uSheenA, uSheenB, smoothstep(0.0, 0.55, t))
                : mix(uSheenB, uSheenC, smoothstep(0.55, 1.0, t));
              // 暗部（背光面 / 阴影）不染结构色
              float lum0 = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
              float lit = smoothstep(0.05, 0.60, lum0);
              // 指数 0.9：追尾机位是俯视翼面的，真实掠射角只有 0.2~0.4，指数
              // 压到 2.4 / 1.35 时整帧只有十几个像素显色（1600×1000 实测）。
              // 卡通鸟不追求物理级薄膜，0.9 让常见机位就有一成到三成混色。
              float amt = pow(fres, 0.9) * mix(0.40, 1.0, band) * ${s} * uSheenK * lit * (${tipMask});
              amt = clamp(amt, 0.0, 0.55);
              // 加色而不是混色：三段色带在线性空间里比翼面（奶白 ~0.6）暗得多，
              // 按比例混是把翅膀往暗里拉，读成「脏」而不是「偏光」。结构色
              // 本质是反射光的干涉，叠在反射光上才对；amt 有上限，不会糊白。
              outgoingLight += irid * amt * (0.55 + 0.55 * lum0) * 1.6;
            }
            #include <opaque_fragment>`);
      };
      mat.customProgramCacheKey = () => `char-sheen-${s}-${tipMask}`;
      return mat;
    }

    // 阳光再暖一档（0xfff0d2 → 0xffe4ab）：吉卜力最标志性的不是某一种绿，
    // 而是**金色阳光打在暖白墙面上**。色温不够时，石墙会读成冷灰，
    // 整张图就只剩「卡通」没有「夏日午后」。
    const sun = new THREE.DirectionalLight(0xffe4ab, 3.35);
    sun.position.copy(sunDir).multiplyScalar(900);
    sun.castShadow = true;
    // 阴影盖到 r≈1.3km：只罩城堡那 540m 时，森林和整片山坡是没有投影的，
    // 树全糊成一片均匀的绿——真实感一半来自「地面上有影子」。
    // 4096 摊到 2600m 宽是 0.63m/texel，十米宽的树冠还有十几像素，够用。
    // 手机取 2048（1.27m/texel）：这张图每帧都要重画一遍全场景几何，而且是
    // 纯填充开销，跟屏幕上画了多少东西无关；PCFSoft 的软边本来就会吃掉一半
    // 硬边信息，减半在手机上基本看不出来，省下来的填充分给像素比更划算。
    const SHADOW_SIZE = MOBILE ? 2048 : 4096;
    sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 3600;
    // 实测（M5 Pro / 3200×1826）：城堡上空一帧要画 10.8M 三角形，其中阴影
    // pass 占 2.27M（同帧差分），几乎全是森林——树每帧都被完整重画进这张图。
    // 这块直接决定帧间隔：城堡带 26% 的帧超 21ms，其余航段 0.8%。
    // 从 ±1300 收到 ±900：森林在阴影相机里的面积降到 48%，同时 texel 从
    // 0.63m 细到 0.44m。900m 外的树影在画面上只有几个像素，收掉看不出来。
    sun.shadow.camera.left = -900;
    sun.shadow.camera.right = 900;
    sun.shadow.camera.top = 900;
    sun.shadow.camera.bottom = -900;
    // 只改 left/right 等属性不重算投影矩阵的话，shadow camera 还是
    // DirectionalLightShadow 构造时的默认 ±5m 细缝——全城建筑都不进
    // shadow map，城堡只剩原点附近那点巧合影子
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.7;
    scene.add(sun);
    scene.add(sun.target);

    // 半球光负责「阴影里不是黑的」。toon 材质的环境项不过色阶，直接加，
    // 所以强度不能高，否则所有明暗台阶都被抬平。
    // 地面反射色往蓝紫推（0x64758c → 0x6d7cab）：阳光越暖，阴影里的蓝紫
    // 就越要显出来，冷暖对比才是吉卜力。两边一起暖，画面就成一张黄纸。
    const hemi = new THREE.HemisphereLight(0xa8d4ff, 0x6d7cab, 0.88);
    scene.add(hemi);
    const fill = new THREE.DirectionalLight(0x9fd0ff, 0.75);
    fill.position.set(0.62, 0.30, 0.72).multiplyScalar(600);
    scene.add(fill);

    // 室内灯：庄园的墙朝里，太阳照不进来，只剩半球光的蓝灰——进门那几秒
    // 屋里是一片冷雾。一盏跟着人走的暖色点光把地板、墙面、顶梁的暖色抬回来。
    // 亮度按「在不在屋里」（roomW）淡入淡出，室外恒 0。
    // 不切 visible：光源数量一变，全场景材质要重编译，进出门口各卡一下。
    // decay=1 而不是默认 2：衰减太快的话 5m 外就没了，屋里像只照到脚下。
    const roomLamp = new THREE.PointLight(0xffcf9a, 0, 32, 1.0);
    scene.add(roomLamp);

    // ── 材质库 ──────────────────────────────────────────────────
    const M = {
      stone: toon(0xe8dabb),
      stoneDark: toon(0xcbb896),
      roof: toon(0xc04c3d),
      roofDark: toon(0x9a3930),
      grass: toon(0x8fbd6a),
      rock: toon(0xa89577),
      win: new THREE.MeshBasicMaterial({ color: 0x3b3147 }),
      flag: new THREE.MeshBasicMaterial({ color: 0xd8563f, side: THREE.DoubleSide }),
      bark: toon(0x8a6a4e),
      leaf: toon(0x74b25f),
      leafDark: toon(0x558c4a),
      blade: toon(0xe9dcc2),
      water: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true }),
      mist: toon(0xf2f8fb),
    };

    // ── 世界 ────────────────────────────────────────────────────
    // 几何在 world.js 里合批生成：一座山丘上的城堡、山脚镇子、拼布农田、
    // 森林、湖与河谷，最后只剩十几次 draw call。
    // 两个条件都要：`?nograss` 是排查用的强制关，GFX.grass 是用户设置。
    const noGrass = !DIAG.grass || !GFX.grass;
    probe('sky-stage', { s: 'world-start' });
    const world = await buildWorld({
      scene, rng, RAMP, RAMP_M, INK, sunDir, sun,
      // 院子草：手机上撮数砍半——实测这一份草单帧 6.8M 三角，占整帧四成，
      // 而飞行时单根草叶不足一个像素。?nograss 是给真机测成本用的开关。
      grassClumps: MOBILE ? 225000 : undefined,
      // 树冠细分：手机 0（20 面/瓣），桌面 1（80 面/瓣）。手机一冠不足一个
      // 指甲盖，棱角看不见；桌面看得清剪影，用户明确要求「Mac 上树要圆」。
      // 两边 RNG 抽取次数都是 240（crownGeo 里补位到 det=1 的顶点数），
      // 所以世界布局逐棵一致，换的只有面数。
      treeDet: MOBILE ? 0 : 1,
      noGrass,
      // 真机排障：整段构建是同步的，心跳插不进来；每段开始报一次，
      // 进程被杀时日志就停在最后那句（见 world.js 的 onStage 说明）。
      onStage: (s) => probe('sky-stage', { s }),
    });
    probe('sky-stage', { s: 'world-done' });

    // ── 分帧预热：把「第一帧」拆成 N 帧 ────────────────────────────
    // 真机上进程被杀的位置固定在 first-frame 之后：那一帧要同时编译全部着色器、
    // 上传一百多 MB 顶点缓冲。冷启动扛得住，同一标签里第二次回天空就扛不住——
    // 基线本来就高，再叠一次这样的尖峰，Safari 直接把标签杀掉。
    // 把场景里的可见网格轮流显示、一帧只画一份：编译和上传摊到 N 帧，单帧峰值
    // 只剩 1/N。遮罩此刻还盖着屏幕（下潜/上浮那条渐变，或启动页），看不出差别。
    // capture（?shot 截图）不预热：截图要的是确定的一帧，不需要启动耗时。
    if (MOBILE && !isCapture) {
      const leaves = [];
      scene.traverse((o) => {
        // 只切叶子：父节点的 visible 会连子节点一起藏，切父节点分不出份数
        if (o.visible && (o.isMesh || o.isPoints || o.isLine)) leaves.push(o);
      });
      // 每份至少 20 个：份数越多单帧峰值越低，代价只是每帧的固定开销
      // （后处理整条链，手机上约 10ms）多几次。
      const WARM_N = Math.min(8, Math.floor(leaves.length / 20));
      if (WARM_N > 1) {
        warming = true;
        for (let k = 0; k < WARM_N; k++) {
          leaves.forEach((o, i) => { o.visible = i % WARM_N === k; });
          probe('sky-stage', { s: `warm-${k + 1}/${WARM_N}` });
          ctx.pipeline.render(0);
          // 让出一帧再画下一份：合成器出一次画面，GPU 命令队列也排空一次。
          // 不然 N 次绘制的命令会攒在同一个提交里，峰值一点没摊开。
          // 必须带上定时器兜底：页面被切到后台时 rAF 直接停派（切走那一刻
          // 正卡在预热里，这个 await 就永远不 resolve——整段构建挂在半路，
          // 回到前台才继续）。定时器在后台只是降频，不会停。
          await new Promise((r) => {
            const t = setTimeout(r, 200);
            requestAnimationFrame(() => { clearTimeout(t); r(); });
          });
        }
        leaves.forEach((o) => { o.visible = true; });
        // 阴影图只跟着第一份刷过：整帧复算一次，reveal 那一帧才有全场的影子。
        // 正常模式下 shadowMap.autoUpdate 是关的（见上面的降频），不补这一下
        // 就得等到下一次 needsUpdate，头几秒的阴影是残缺的。
        renderer.shadowMap.needsUpdate = true;
        ctx.pipeline.render(0);
        warming = false;
      }
    }

    const castle = world.group;
    // `?hide=` 诊断：按构建阶段 kind 隐藏（逗号分隔、子串匹配）。
    // 例：`?hide=trees` / `?hide=castle` / `?hide=trees,castle`。
    // 隐藏同时生效在阴影 pass（castShadow 的对象也不画），所以量到的是
    // 「几何 + 阴影 + 填充」的总和——正是真机上想知道的那个数。
    {
      const list = (new URLSearchParams(location.search).get('hide') || '')
        .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (list.length) {
        castle.traverse((o) => {
          const k = o.userData?.kind || '';
          if (k && list.some((h) => k.includes(h))) o.visible = false;
        });
      }
    }
    // 院子草：高空巡航时整片草都塌成退化三角形，可以直接不画。
    // 用 let：设置面板开启时才现场建（world.ensureYardGrass），要能换引用。
    let yardGrass = world.yardGrass;
    // 草不进首屏构建：它是构建期第二大的单点（桌面实测 462ms、29MB 顶点
    // 缓冲），而默认机位在 2km 高空——两道塌缩加整片撤绘让它一帧都画不到。
    // 等 body.ready（首帧真正画完、启动页显示「轻触起飞」）之后再建：
    // 那时用户还在读启动页，这 460ms 的卡顿看不见；早一步挂 requestIdleCallback
    // 会抢在首帧和 ready 之间，省下的时间又被它吃回去。
    if (!noGrass) {
      // 再读一次 GFX.grass：这一小段窗口里用户可能在设置里关掉草，
      // 关掉的草不该被已经排好的 idle 回调又建回来。
      const build = () => { if (GFX.grass && !yardGrass) yardGrass = world.ensureYardGrass(); };
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
      const kick = () => idle(build, { timeout: 1500 });
      if (document.body.classList.contains('ready')) kick();
      else {
        const mo = new MutationObserver(() => {
          if (!document.body.classList.contains('ready')) return;
          mo.disconnect();
          kick();
        });
        mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      }
    }
    const windmills = world.windmills;
    const flags = world.flags;

    // ── 琴房里的 2D 钢琴（实验）──────────────────────────────
    // colorfigures 的钢琴是一张 SVG 线稿，进不了 3D；用 CSS3D 把它当成立在
    // 琴房西墙前的一块画，和场景共用同一个相机。走进屋里才会显示。
    const pianoArg = new URLSearchParams(location.search).get('piano');
    const pianoMode = ['stand', 'floor'].includes(pianoArg) ? pianoArg : 'frame';
    const pianoRoom = createPianoRoom({
      scene, camera, estate: world.estate, mode: pianoMode, roomLamp,
    });
    // 右墙那幅《星月夜》：静帧挂画，点进去是全屏实景
    const starryRoom = createStarryRoom({ scene, camera, estate: world.estate, renderer });
    // DOM 层（CSS3D 挂画）之后要跑的更新：后面还有人叠层渲染，先备好钩子
    const afterFrames = [pianoRoom?.update, starryRoom?.update].filter(Boolean);
    window.__afterFrame = () => { for (const u of afterFrames) u(); };

    // 近山的高度上界（m，可低于 0 = 不在山体里）。世界的地形函数 heightAt
    // 里**没有**这两层山——它们是独立的合并网格，所以「贴着地面飞」那套
    // 限位管不到它们：半径推到 3km 的时候，鸟会直接从山腰穿过去。
    // 每座峰按圆锥剖面取一个保守值，再把整片山的包络取最大。
    // 城堡占位：脚下一带最高的建筑上表面（不在建筑上返回 -1e9）。
    // 和 ridgeAt 是同一类东西——「脚下这一列有多高的实体」，只是那座是山、这座是房。
    const castleTopAt = world.castleTopAt;
    // 步行口径的城堡占位（圈外三座填了 walkR = 建筑实际包络 + 几米）：
    // 净空圆柱 r 是给飞行净空的保守罩，比墙根大出几十米裸坡——walkBlocked /
    // groundAt 直接读它会把人拦在半坡草地上、顶到屋顶高度（隐形墙）。
    const castleWalkAt = world.castleWalkAt;
    const ridgePeaks = world.ridgePeaks;
    const RIDGE_BASE = -40;      // 圆锥底缘的高度（和 world.js 的摆放一致）
    // 贴地飞行的余量（m）。民居、树、风车都不到这个高度，靠地形这一层一起兜住。
    const GROUND_CLEAR = 15;
    const ridgeAt = (x, z) => {
      let top = 0;
      for (let i = 0; i < ridgePeaks.length; i++) {
        const p = ridgePeaks[i];
        const dx = x - p.x, dz = z - p.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d >= p.R) continue;
        const y = p.apex - (p.apex - RIDGE_BASE) * (d / p.R);
        if (y > top) top = y;
      }
      return top;
    };

    // 预设是「整帧的参数」，不是逐材质的开关：URL 决定初值，之后由驱动插值。
    // URL 传进来的组合不过 sanitize——表外组合（比如冬天雨天）是给美术试的。
    const qp = new URLSearchParams(location.search);
    // ?route=<id>：QA 用精选路线当起点。气候、环、机位角整包跟着路线走，
    // 单独传 ?season/?weather/?light/?ring 仍可逐项覆盖——构图验收要能拿
    // 同一条航线换天气重拍，不能被路线的预设锁死。
    const qpRoute = routeById(qp.get('route'));
    const climate = new ClimateDriver(qpRoute ? {
      season: qp.get('season') || qpRoute.climate.season,
      weather: qp.get('weather') || qpRoute.climate.weather,
      light: qp.get('light') || qpRoute.climate.light,
    } : {
      season: qp.get('season') || 'summer',
      weather: qp.get('weather') || 'clear',
      light: qp.get('light') || 'afternoon',
    }, { check: false });

    // 雨雪粒子挂在场景上、跟着相机走盒子，独立于 world 的合批；
    // seed 固定，粒子分布只由 t 决定，?shot 截图才可复现。
    // 粒子的近镜头虚化直接引用景深 uniform：光圈滑杆 / 长焦收光圈同一帧生效。
    const fx = createWeatherFX(
      { scene, camera },
      { seed: 991, lens: ctx.pipeline?.dofPass?.uniforms ?? null },
    );

    // ── 起降架 ──────────────────────────────────────────────────
    // 城堡庭院里有一扇 90° 的空草坪：world.js 的院中摆件全都避开了这一片
    // （井 123°、菜圃 169~208°、草垛 232~250°、晾衣绳 304°、马厩 85°）。
    // 起降架就摆在这里——鸟不是凭空消失在地面，它得有个落脚的去处。
    //
    // 「架」而不是「坪」：木台下面有横梁、四角有立柱、边上有一圈矮桩。
    // 从三百米高空俯冲下来时先看到的是这圈深色阴影和旗子，
    // 一块平铺在地上的贴图在那一时刻什么都读不出来。
    const PERCH = (() => {
      const px = 104, pz = -14;              // r = 105：在柏树圈（61）和城墙（150）之间
      const py = world.heightAt(px, pz);
      const g = new THREE.Group();
      g.position.set(px, py, pz);
      scene.add(g);

      const wood = toon(0xc2925f), woodD = toon(0xa97a4c), woodW = toon(0x8b6240);
      const paint = toon(0xf3e6ce);
      const DECK = 10.4;                      // 半宽 21m：要有余量，但不能大到把鸟稀释掉

      // 台面：一条一条板铺出来，交替两个木色。整块大板在这个尺度下是一张塑料桌。
      for (let i = 0; i < 9; i++) {
        const w = (DECK * 2) / 9;
        const p = part(new THREE.BoxGeometry(DECK * 2, 0.62, w * 0.95), i % 2 ? wood : woodD, 0.06);
        p.position.set(0, 1.04, -DECK + w * (i + 0.5));
        g.add(p);
      }
      // 横梁：深色，压在台面下沿。没有它台面就是浮在草上的一张纸。
      for (const s of [-1, 1]) {
        const b = part(new THREE.BoxGeometry(DECK * 2, 0.86, 1.5), woodW, 0.05);
        b.position.set(0, 0.42, s * (DECK - 1.8));
        g.add(b);
      }
      // 落地圈：俯视时唯一能一眼读出「这里是降落点」的东西
      const ring = new THREE.Mesh(new THREE.RingGeometry(4.7, 5.8, 56), paint);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 1.37;
      g.add(ring);
      // 四角立柱
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const c = part(new THREE.CylinderGeometry(0.44, 0.54, 7.2, 8), woodW, 0.05);
        c.position.set(sx * (DECK - 0.7), 3.9, sz * (DECK - 0.7));
        g.add(c);
      }
      // 一圈矮桩：给台面一圈竖向节奏，远看是个「场地」而不是一块板
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const post = part(new THREE.CylinderGeometry(0.17, 0.21, 2.1, 6), woodW, 0.03);
        post.position.set(Math.cos(a) * 7.9, 2.36, Math.sin(a) * 7.9);
        g.add(post);
      }
      // 旗杆 + 三角旗：这一帧里唯一的「活物」，风一吹就知道这里是高处的空地。
      //
      // 位置是三个约束一起解出来的：台面上四个角全不行——
      //   · 外角（镜头这一侧）：13m 杆正好戳在鸟和镜头之间，旗面横切画面上沿；
      //   · 另两个角：离径向进场航线只有 10.9m，翼展 22m 会刮到；
      //   · 内角：和镜头-鸟的连线只差 2.5°，杆正好立在鸟背后。
      // 所以杆不立在台上，立到台侧 22m 的草坪上：离航线 22m（净空 11m），
      // 离镜头轴线 32°，落在画框左缘——是个坐标点，不是个障碍物。
      const POLE_OFF = new THREE.Vector2(4.9, 21.5);   // 相对台心的世界偏移
      const poleY = world.heightAt(px + POLE_OFF.x, pz + POLE_OFF.y) - py;
      const pole = part(new THREE.CylinderGeometry(0.16, 0.21, 13.0, 6), woodW, 0.035);
      pole.position.set(POLE_OFF.x, poleY + 6.5, POLE_OFF.y);
      g.add(pole);
      // 旗面挂在杆顶的枢轴上（枢轴在杆上，不在旗心）：绕旗心转会变成原地打转
      const flagPivot = new THREE.Group();
      flagPivot.position.set(POLE_OFF.x, poleY + 12.1, POLE_OFF.y);
      const flag = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.5, 0.12), M.flag);
      flag.position.x = 2.4;
      flag.castShadow = true;
      flagPivot.add(flag);
      g.add(flagPivot);

      return {
        pos: new THREE.Vector3(px, py, pz),
        top: py + 1.35,
        // 鸟的原点在腹下 1.6m：正好是腿撑起来之后的脚底
        stand: py + 1.35 + 1.62,
        flag: flagPivot,
        // 落地机位固定朝主堡。鸟在院子里会转圈，相机要是跟着它的朝向走，
        // 画面就变成绕着鸟公转——落地之后该是「一架架好的摄影机」。
        fwd: new THREE.Vector3(-px, 0, -pz).normalize(),
      };
    })();

    // ── 云 ──────────────────────────────────────────────────────
    // 吉卜力的云不是「雾」，是**有轮廓的固体**：几团球堆出塔状剪影，
    // 顶部亮、底部青紫。用 flatShading 的低面球合并成单个几何，
    // 每朵云一次 draw call。
    // 三段：底部的冷紫灰（阴影面，不是灰）、中段的过渡、顶部的白。
    // 只用两段时底部一压深就变成脏灰，压浅又没有体积——积云的立体感全在底部的冷色里。
    // 底的冷紫要压够（0x9fabc9 还是偏灰），顶要带一点奶油暖（纯白会读成塑料）。
    // 这一对颜色差就是积云「有体积」的全部——只靠高度分色时，云底和天空
    // 只差一个小台阶，远看还是一片白。
    const cloudBot = new THREE.Color(0x7f8cb8);
    const cloudMid = new THREE.Color(0xb6c4dc);
    const cloudTop = new THREE.Color(0xfffdf5);

    // 云的形状走 **SDF**，不再是一堆球的并集。
    // 球并集的轮廓永远是几段圆弧相切，无论怎么调明暗，远看都是「一串珠子」；
    // 这是几何问题，不是颜色问题。改成距离场：每个瓣只在标量场里加一笔，
    // 等值面把相邻的瓣**融成一条连续曲面**，轮廓才会出现积云那种
    // 「团块连着团块」的起伏和凹口。
    // MarchingCubes 输出的是归一化立方体（±0.5）里的曲面，取出来按目标尺寸缩放。
    // 68 → 56：面数按 res² 走，云从 0.55M 降到 ~0.37M。云的轮廓在这个尺寸下
    // 本来就是软边色块，56 的等值面在画面里仍是圆的；再往下（48）凹口开始
    // 变成直角块，就不像积云了。
    const MC_RES = 56;
    const _mcMat = new THREE.MeshBasicMaterial(); // 只为满足构造签名，从不参与渲染
    let _mc = null;
    const getMC = () => {
      if (!_mc) {
        _mc = new MarchingCubes(MC_RES, _mcMat, false, false, 320000);
        _mc.isolation = 80;
      }
      _mc.reset();
      return _mc;
    };

    // 云的「受光面」用手算，不交给材质：
    // 材质光照按顶点法线走，近景云就成了「一串打了光的球」。这里改成按
    // **顶点相对云心的径向**与太阳方向做半兰伯特，得到的是整朵云一块大斜面的
    // 明暗——手绘云就是这么分面的。再叠一个很轻的法线项，让每个鼓包自己有体积。
    // 云有自己的 rotation.y，所以要把太阳方向先转回云的局部坐标。
    const _cloudUp = new THREE.Vector3(0, 1, 0);
    function makeCloudGeo(w, h, d, n, seedRng, sunWorld, rotY = 0) {
      const sun = new THREE.Vector3().copy(sunWorld).applyAxisAngle(_cloudUp, -rotY).normalize();
      const mc = getMC();
      // 塔状分布：层高越高收得越拢、瓣越小，底部大瓣铺开。
      // SDF 下不需要几十个球去「填满」，十来个瓣的场叠加就够了——
      // 数量多了反而把小凹口抹平，云就成了一团馒头。
      const lobes = Math.max(20, Math.round(n * 0.72));
      // 等值面半径的公式是 r = sqrt(strength / (isolation + subtract))，
      // 所以 strength 得反推成 rad²*(80+SUB)。写成 rad²*subtract 的话
      // 实际半径只有设定的一半，小瓣全被吞进大瓣里，整朵云糊成一个馒头。
      // SUB 越大、场的截断越贴近表面，瓣与瓣的鼓包越明显（越接近并集）。
      const SUB = 120;
      const ISO = 80;
      for (let i = 0; i < lobes; i++) {
        const a = seedRng.range(0, Math.PI * 2);
        const hh = seedRng.range(0, 1);
        const spread = 1 - hh * 0.50;
        const rr = Math.sqrt(seedRng.range(0, 1)) * spread;
        const dome = Math.max(0.45, 1 - rr * rr * 0.65);
        // 瓣与瓣的间距要略小于半径之和：太近（间距 < 半径）就融成一个球，
        // 那就回到「一只馒头」；太远又成串珠。间距 ≈ 1.5 倍半径时，
        // 表面上的鼓包最清楚。
        const rad = seedRng.range(0.052, 0.090) * (1.0 - hh * 0.22);
        mc.addBall(
          0.5 + Math.cos(a) * rr * 0.30,
          0.5 + (-0.22 + hh * 0.44 * dome),
          0.5 + Math.sin(a) * rr * 0.30,
          rad * rad * (ISO + SUB), SUB,
        );
      }
      // 扇贝边：主瓣按面积均匀撒，落在轮廓附近的很少，剪影就成了一条平滑弧，
      // 云看起来像一块吹胀的橡皮。沿外圈补一圈「镶边瓣」，每个瓣在剪影上
      // 顶出一个鼓包——手绘云的边就是一圈连着的圆弧，不是一条平滑曲线。
      // 半径比主瓣大一档、高度错开，鼓包才不会连成一条平直的边。
      const ringN = Math.max(9, Math.round(n * 0.20));
      for (let i = 0; i < ringN; i++) {
        const a = (i / ringN) * Math.PI * 2 + seedRng.range(-0.14, 0.14);
        const hh = seedRng.range(0.10, 0.80);
        const rr = seedRng.range(0.84, 0.96);
        const rad = seedRng.range(0.074, 0.108) * (1.0 - hh * 0.26);
        mc.addBall(
          0.5 + Math.cos(a) * rr * 0.30,
          0.5 + (-0.22 + hh * 0.44 * Math.max(0.45, 1 - rr * rr * 0.65)),
          0.5 + Math.sin(a) * rr * 0.30,
          rad * rad * (ISO + SUB), SUB,
        );
      }
      mc.update();

      // 取场生成的那一层曲面，复制成自己的几何（MarchingCubes 实例要复用）。
      // MarchingCubes 给的是非索引三角形：每个三角形三个独立顶点。
      // 直接 computeVertexNormals 会算成**逐面法线**，云面上就是一格一格的横条纹；
      // 顶点色同理，插值不出连续渐变。所以先焊一遍顶点，再算法线。
      const src = mc.geometry;
      const cnt = mc.count;
      const raw = new THREE.BufferGeometry();
      raw.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array(src.attributes.position.array.slice(0, cnt * 3)), 3));
      const geo = mergeVertices(raw, 1e-4);
      raw.dispose();
      geo.computeVertexNormals();

      // 按目标尺寸归一到 w/h/d。两处和规格不同：
      // ① w/d 乘 1.5：球时代的瓣是「绕环铺开 + 自身半径外扩」，
      //    实际宽度一直是规格的 1.3~2 倍，直接按 w 归一云会缩水一半；
      // ② 高度不用 h：h 是薄云的规格，一压就成了浮在空中的煎饼。
      //    积云高宽比约 0.6，取 W*0.62 与 1.55h 中较大者。
      const W = w * 1.75, D = d * 1.75;
      const tall = Math.max(W * 0.36, h * 1.25);
      geo.computeBoundingBox();
      const b0 = geo.boundingBox;
      geo.scale(
        W / Math.max(1e-3, b0.max.x - b0.min.x),
        tall / Math.max(1e-3, b0.max.y - b0.min.y),
        D / Math.max(1e-3, b0.max.z - b0.min.z),
      );
      geo.computeBoundingBox();
      const b1 = geo.boundingBox;

      // 削平底部。积云的底是一条相对平直的线，SDF 出来的是圆底，
      // 远看像一块浮在空中的棉花糖。把最下面 15% 的高度压扁。
      const flatY = b1.min.y + (b1.max.y - b1.min.y) * 0.18;
      {
        const pa = geo.attributes.position;
        for (let i = 0; i < pa.count; i++) {
          const y = pa.getY(i);
          if (y < flatY) pa.setY(i, flatY + (y - flatY) * 0.30);
        }
        pa.needsUpdate = true;
      }
      // 底对齐 baseY（沿用球的定位语义：云底挂在 s.y - 0.22h）
      const baseY = -h * 0.22;
      geo.computeBoundingBox();
      geo.translate(0, baseY - geo.boundingBox.min.y, 0);
      geo.computeVertexNormals();

      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const span = Math.max(0.001, bb.max.y - bb.min.y);
      const p = geo.attributes.position;
      const nor = geo.attributes.normal;
      const cxc = (bb.min.x + bb.max.x) * 0.5;
      const cyc = (bb.min.y + bb.max.y) * 0.5;
      const czc = (bb.min.z + bb.max.z) * 0.5;
      const colors = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        // 三样一起定「这一笔该多深」：
        // ① 在云里的高度 —— 积云越往下越冷；② 法线的朝上度 —— 鼓包的顶面亮、
        // 侧面暗；③ 径向受光 —— 整朵云一块大斜面。合成一个 0(白)→1(冷紫) 的
        // shade，比单用高度更接近手绘的三段读法。
        const t = (p.getY(i) - bb.min.y) / span;
        const up = THREE.MathUtils.clamp(nor.getY(i) * 0.5 + 0.5, 0, 1);
        const dx = p.getX(i) - cxc, dy = p.getY(i) - cyc, dz = p.getZ(i) - czc;
        const inv = 1 / (Math.hypot(dx, dy, dz) || 1);
        const nd = (dx * sun.x + dy * sun.y + dz * sun.z) * inv;
        const lit = THREE.MathUtils.clamp(0.5 + 0.55 * nd, 0, 1);
        const shade = THREE.MathUtils.clamp(
          0.50 * (1 - t) + 0.30 * (1 - up) + 0.20 * (1 - lit), 0, 1);
        // 再拉一次曲线：线性 shade 会把整朵云的中段全塞进 mid 灰，
        // 远看是一团淡紫。压到 0.28 以下才是纯白，冷色只留给底部与背光。
        const s2 = THREE.MathUtils.smoothstep(shade, 0.08, 0.78);
        if (s2 < 0.55) c.copy(cloudTop).lerp(cloudMid, s2 / 0.55);
        else c.copy(cloudMid).lerp(cloudBot, (s2 - 0.55) / 0.45);
        c.multiplyScalar(0.99 - s2 * 0.08);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return geo;
    }

    // 云**不受光**：用 MeshBasicMaterial 只吃顶点色。
    // 这是从三版里试出来的——toon 材质会按顶点法线给明暗，而云的明暗是
    // 一笔一笔手绘的（底冷、顶暖、受光侧亮），交给光照反而会把整体推进
    // toon 色阶的几个台阶里。关掉光照后，明暗只剩顶点色
    // 里的「顶白 / 底冷紫」，轮廓的扇贝边保留，才是手绘云的读法。
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      fog: true,
    });
    // 山腰云的材质变体：不吃雾。SDF 扁云在 3km 外被场景雾压成蓝紫胶囊，
    // 「山腰白云」的读感全靠它**比雾亮**——保持本色，远看才是一朵白。
    // 坑：clone 不复制 onBeforeCompile（three 的 Material.copy 不拷它），
    // rim/grade 补丁必须在下面抽成函数后**显式**挂到 beltMat 上，
    // 否则山腰云无声地丢掉暖边与天气染色。
    const beltMat = cloudMat.clone();
    beltMat.fog = false;
    // 云只吃顶点色，所以脸的明暗是烤死的——但**剪影边缘**必须随视角变：
    // 法线越垂直于视线的顶点越靠近轮廓，在那里补一圈暖边光，
    // 云就从「一张有渐变的白纸」变成「一块有厚度的受光的形体」。
    // 再接一项逆光透光：视线正对太阳时整朵云微微发亮，像被穿透的薄纱。
    // 两项都是贴在 outgoingLight 上的线性 HDR 量，会照常过 tonemap 和 bloom，
    // 所以亮边会被镜头晕开——这正是日式背景美术里云边那圈「毛光」。
    const cloudRim = {
      uSunW: { value: sunDir },
      uRimColor: { value: new THREE.Vector3(1.0, 0.93, 0.79) },
    };
    // 云的「天气色」：暖光时刻整体染暖，阴雨天去饱和压亮。
    // 单独一组 uniform，是因为 rim 只在边缘起效，改不动云本身的固有色。
    const cloudGrade = {
      uCloudTint: { value: new THREE.Vector3(1, 1, 1) },
      uCloudGrey: { value: 0 },
    };
    // 挂一份引用，方便运行时 A/B（onBeforeCompile 的 uniforms 不在 material 上）
    cloudMat.userData.rim = cloudRim;
    cloudMat.userData.grade = cloudGrade;
    // 补丁体只写一份：cloudMat 与 beltMat 各挂一次。weather uniform 是
    // 共享对象（applyClimate 改 cloudGrade 一处，两套 shader 同时生效）。
    const patchCloud = (shader) => {
      Object.assign(shader.uniforms, cloudRim, cloudGrade);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWN;
          varying vec3 vWP;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
          // 云网格带旋转，季节还会做一次竖向拉伸；这里用 modelMatrix 转法线
          // 只是近似（非等比缩放严格要逆置矩阵），边光方向会略偏——够用。
          vWN = normalize(mat3(modelMatrix) * normal);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uSunW;
          uniform vec3 uRimColor;
          uniform vec3 uCloudTint;
          uniform float uCloudGrey;
          varying vec3 vWN;
          varying vec3 vWP;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= uCloudTint;
          float cl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(cl) * vec3(0.82, 0.84, 0.90), uCloudGrey);`)
        .replace('#include <envmap_fragment>', `#include <envmap_fragment>
          {
            vec3 N = normalize(vWN);
            vec3 V = normalize(cameraPosition - vWP);
            // 边缘度：|N·V| 越小越贴轮廓；平方两次让亮边只留在最外一圈
            float edge = 1.0 - abs(dot(N, V));
            float rim = pow(clamp(edge, 0.0, 1.0), 4.0);
            // 受光侧：朝太阳的鼓包才起边光，背光侧不该有白边
            float lit = clamp(dot(N, uSunW) * 0.5 + 0.5, 0.0, 1.0);
            lit *= lit;
            float back = pow(clamp(dot(-V, uSunW), 0.0, 1.0), 3.0);
            outgoingLight += uRimColor * rim * (0.14 + 0.62 * lit);
            outgoingLight += uRimColor * back * (0.06 + 0.10 * rim);
          }`);
    };
    cloudMat.onBeforeCompile = patchCloud;
    beltMat.onBeforeCompile = patchCloud;

    // ── 四季云型 ───────────────────────────────────────────────
    // 云只在启动时建一次（SDF 几何掏一次要几百毫秒），季节差异只能靠
    // **缩放 + 显隐**表达，不重建几何。够用的三根轴：
    //   c   这一层保留几成（按每团云的固定 hash 抽，不是整层开关）
    //   sy  竖向拉伸：夏 1.3 = 塔状积云，冬 0.55 = 压扁的层云
    //   s   整体大小：秋天的云更薄更小
    //   y   高度修正（米）：夏云更高、冬云更低
    // 每层顺序：[近景航线同高, 中景散云, 山谷低云, 高空积云顶]
    const CLOUD_PROFILE = {
      // 第 5 层（ly=4）是山腰云带：缠在近山山腰上的横扁云，四季常驻。
      // sy 压到 0.72：山腰云是「条带」不是「塔」，厚了会像一顶顶帽子。
      spring: [{ c: 1.00, sy: 1.00, s: 1.00, y: 0 }, { c: 1.00, sy: 1.00, s: 1.00, y: 0 },
        { c: 0.85, sy: 0.95, s: 1.00, y: 0 }, { c: 0.90, sy: 1.00, s: 1.00, y: 0 },
        { c: 1.00, sy: 0.62, s: 1.00, y: 0 }],
      summer: [{ c: 1.00, sy: 1.15, s: 1.05, y: 10 }, { c: 1.00, sy: 1.30, s: 1.05, y: 20 },
        { c: 1.00, sy: 1.10, s: 1.00, y: 10 }, { c: 1.00, sy: 1.35, s: 1.10, y: 30 },
        { c: 1.00, sy: 0.66, s: 1.05, y: 0 }],
      autumn: [{ c: 0.85, sy: 0.90, s: 0.95, y: 15 }, { c: 1.00, sy: 0.85, s: 0.95, y: 25 },
        { c: 0.55, sy: 0.80, s: 0.95, y: 10 }, { c: 0.75, sy: 0.90, s: 0.90, y: 25 },
        { c: 1.00, sy: 0.60, s: 0.95, y: 0 }],
      winter: [{ c: 0.65, sy: 0.55, s: 0.90, y: -20 }, { c: 0.80, sy: 0.60, s: 0.90, y: -10 },
        { c: 0.10, sy: 0.50, s: 0.90, y: -10 }, { c: 0.70, sy: 0.60, s: 0.90, y: 0 },
        { c: 1.00, sy: 0.56, s: 0.90, y: 0 }],
    };
    // 天气那道乘数：下雪/阴雨时天空已经有一层阴云底，山谷里再飘着几团
    // 晴天的白云，读起来就是「下雪天还挂着夏天的云」——把低云基本收干净。
    // 山腰云（第 5 项）不跟天气收：山腰缠雾是地形现象，雨天反而更浓。
    const CLOUD_WX = {
      clear: [1.00, 1.00, 1.00, 1.00, 1.00],
      overcast: [0.80, 0.90, 0.25, 0.80, 0.90],
      rain: [0.55, 0.70, 0.20, 0.60, 0.85],
      snow: [0.50, 0.55, 0.05, 0.55, 0.75],
    };
    const cloudItems = [];
    let cloudKey = '';
    const applyCloudItem = (it) => {
      const s = it.fade * it.size;
      it.mesh.visible = it.fade > 0.02;
      it.mesh.scale.set(s, s * it.sy, s);
      it.mesh.position.y = it.baseY + it.ty;
    };
    // 只写目标值；实际缩放/显隐在 updateClouds 里缓动。
    // 首帧（每团云第一次拿到目标）直接落在目标上：截图路径只跑几帧，
    // 缓动会截到一半，`?shot&t=N` 就不是目标季节的样子了。
    function cloudTargets(p) {
      if (!cloudItems.length) { cloudKey = ''; return; }
      const key = p.season + '|' + p.weather;
      if (key === cloudKey) return;
      cloudKey = key;
      const prof = CLOUD_PROFILE[p.season] || CLOUD_PROFILE.spring;
      const wx = CLOUD_WX[p.weather] || CLOUD_WX.clear;
      for (const it of cloudItems) {
        const pr = prof[it.ly];
        it.tOn = it.h01 < pr.c * wx[it.ly] ? 1 : 0;
        it.tSize = pr.s;
        it.tSy = pr.sy;
        it.ty = pr.y;
        if (!it.init) {
          it.init = true;
          it.fade = it.tOn;
          it.size = pr.s;
          it.sy = pr.sy;
          applyCloudItem(it);
        }
      }
    }
    // 季节/天气切换按指数缓动，约 2.5s 走完，和气候本身的过渡同一个节奏
    function updateClouds(dt) {
      if (dt <= 0 || !cloudItems.length) return;
      const k = 1 - Math.exp(-1.2 * dt);
      for (const it of cloudItems) {
        it.fade += (it.tOn - it.fade) * k;
        it.size += (it.tSize - it.size) * k;
        it.sy += (it.tSy - it.sy) * k;
        applyCloudItem(it);
      }
    }

    // 光柱的网格要能跟着太阳重摆。数组必须先于 applyClimate 存在：
    // 首帧那次 applyClimate 在光柱构建之前就跑（此刻数组还是空的）。
    const shaftMeshes = [];
    const _SUN_UP = new THREE.Vector3(0, 1, 0);
    const _shaftQ = new THREE.Quaternion();
    // 太阳落点的固定抬升量。预分配是因为这颗向量现在每帧都要用（见 update 末尾）。
    const _SUN_OFFSET = new THREE.Vector3(0, 150, 0);

    // ── 主角的季节色偏 ──
    // 世界的四季是「换材质色」（leafMix / groundMix），主角原本没有任何对应钩子：
    // 一年四季都由同一套夏天正午的固有色照着。秋天的世界整体压暗转暖，主角还是
    // 那片奶白，就成了画面里最亮的东西——这就是「跟秋天融合度不够」。
    // 试过两条错路：① 调暖 hemi/fill，几乎无效（toon 的暗档是 0.48×3.35≈1.6，
    // 暗面也被太阳主导，环境光只占小头，主角色相 59°→58°）；
    // ② 向秋季橙混色，皮肤和围巾被染成橙红，像晒伤而不是受光。
    // 最后用乘性色偏：只改「光」不改固有色身份，皮肤还是皮肤、围巾还是红的。
    // 材质在主角构建完之后才存在，所以这里先建空表，applyClimate 每帧调用时
    // 若表为空直接返回；主角建完再补一次 applyCharTint。
    const charTintMats = [];
    const charTintLast = [NaN, NaN, NaN];
    // ?cmul=1.05,0.95,0.85 现场覆盖季节色偏：调强度不用改 climate.js 再刷一遍。
    const CHAR_MUL_OVERRIDE = (() => {
      const v = new URLSearchParams(location.search).get('cmul');
      if (!v) return null;
      const a = v.split(',').map(Number);
      return a.length === 3 && a.every((n) => Number.isFinite(n) && n > 0) ? a : null;
    })();
    function addCharTint(mat) {
      // 防重复：同一材质可能既被懒构建的路径登记（骑手形象变体）、又被建好后的
      // 全树遍历登记——重复登记结果一样，但每帧会白算几遍。
      if (charTintMats.some((it) => it.mat === mat)) return;
      charTintMats.push({ mat, base: mat.color.clone() });
    }
    function applyCharTint(mul) {
      if (!charTintMats.length || !mul) return;
      if (mul[0] === charTintLast[0] && mul[1] === charTintLast[1] && mul[2] === charTintLast[2]) return;
      charTintLast[0] = mul[0]; charTintLast[1] = mul[1]; charTintLast[2] = mul[2];
      for (const it of charTintMats) {
        const b = it.base;
        it.mat.color.setRGB(b.r * mul[0], b.g * mul[1], b.b * mul[2]);
      }
    }

    // 一帧的气候参数全部落到具体 uniform / 灯光上。每帧都写，代价是一串
    // 赋值——内部不要 new 任何对象，否则每帧都给 GC 添活。
    // 太阳位置不在这里写：update() 末尾那处是位置的单一真源，这里再写一次
    // 会让默认光照下的太阳跳位（900 vs 1400 的半径差）。
    function applyClimate(p) {
      // 共享同一个 Vector3：天空、光柱、逆光边、云边光、世界云影全都读它，
      // 谁也不用 clone——换光照方向才不可能不同步。
      sunDir.fromArray(p.sunDir).normalize();
      // 光柱的朝向是几何量，不在 uniform 里：太阳方向一变就得重摆，
      // 否则 HUD 切黄金时刻后太阳转了、光柱还指着午后。
      if (shaftMeshes.length) {
        _shaftQ.setFromUnitVectors(_SUN_UP, sunDir);
        for (const m of shaftMeshes) m.quaternion.copy(_shaftQ);
      }
      skyMat.uniforms.uSunColor.value.fromArray(p.sunHalo);
      skyMat.uniforms.uZenith.value.fromArray(p.zenith);
      skyMat.uniforms.uHorizon.value.fromArray(p.horizon);
      skyMat.uniforms.uBelow.value.fromArray(p.below);
      skyMat.uniforms.uSunK.value = p.sunK;
      skyMat.uniforms.uOvercast.value = p.overcast;

      sun.color.fromArray(p.sunColor);
      sun.intensity = p.sunIntensity;
      hemi.color.fromArray(p.hemiSky);
      hemi.groundColor.fromArray(p.hemiGround);
      hemi.intensity = p.hemiIntensity;
      fill.color.fromArray(p.fillColor);
      fill.intensity = p.fillIntensity;

      scene.fog.color.fromArray(p.fogColor);
      scene.fog.near = p.fogNear;
      scene.fog.far = p.fogFar;

      cloudGrade.uCloudTint.value.fromArray(p.cloudTint);
      cloudGrade.uCloudGrey.value = p.cloudGrey;

      world.uniforms.uLeafMix.value = p.leafMix;
      world.uniforms.uLeafColor.value.fromArray(p.leafColor);
      world.uniforms.uDullMix.value = p.dullMix;
      world.uniforms.uGroundMix.value = p.groundMix;
      world.uniforms.uGroundColor.value.fromArray(p.groundColor);
      world.uniforms.uSnow.value = p.groundSnow;
      world.uniforms.uSnowUp.value = p.snowUp;
      world.uniforms.uSnowLine.value = p.snowLine;
      world.uniforms.uWet.value = p.wet;
      world.uniforms.uIce.value = p.ice;
      world.uniforms.uSkyLow.value.fromArray(p.waterSkyLow);
      world.uniforms.uSkyHigh.value.fromArray(p.waterSkyHigh);

      // 成片调色。写的是**相对 FILM_BASE 的倍率/增量**：夏季晴空午后所有
      // grade 都是恒等，这几个赋值合起来就是原样写回，像素不变。
      // uFade 的语义是「朝抬黑后的颜色混多少」，0.35 是公式里的满档系数，
      // 这里只把 gradeLift 当强度传，钳在 0~0.5 免得雨雪天把画面洗白。
      if (filmU) {
        filmU.uExposure.value = FILM_BASE.uExposure * p.gradeExposure;
        filmU.uSaturation.value = FILM_BASE.uSaturation * p.gradeSat;
        filmU.uFade.value = THREE.MathUtils.clamp(p.gradeLift, 0, 0.5);
        filmU.uShadowTint.value.fromArray(p.gradeShadow);
        filmU.uHighTint.value.fromArray(p.gradeHigh);
        filmU.uSplitK.value = p.gradeSplit;
      }

      applyCharTint(CHAR_MUL_OVERRIDE || p.charMul);

      // 四季云型：这里只写目标，缩放/显隐的缓动在 updateClouds 里
      cloudTargets(p);
    }
    applyClimate(climate.params);   // 首帧不能等 update：截图路径只跑几帧

    // ── 五条巡航环（环与环之间随机游走）──────────────────────────────
    //
    // 大圈在外（离城 1476~2307m），湖圈（996~2072m）和城堡草地圈（632~1904m）
    // 套在里面，两两之间留 ≥200m 的间隙。每条环都是顺时针、绕开城堡的大回环：
    // 转圈时鸟的切线永远垂直于半径，相机挂在正后方看不到城堡，所以「从塔尖
    // 上方压过去」这件事交给降落/起飞航线（buildLandRoute / buildTakeoffRoute），
    // 巡航段只负责在五个尺度上把庭院、湖、城堡、田野和远山轮流送进画面。
    //
    // 控制点只写 [x, z]，高度按「地面 + 净空」算：heightAt 在湖面是负的，
    // 所以湖圈压得低；近山脚下 ridgeAt 会顶上来，大圈/超大圈自动抬到山脚以上
    // 再留 60m。各环控制点数不同（12 / 12 / 15 / 12 / 12），换圈不是逐点插值，
    // 而是在等弧长采样表上按比例混（见 routePointAt），点序和点数都不需要
    // 一一对应。**绕行方向必须一致（有向面积为负）**：startRingMorph 的相位
    // 对齐假定两环最近点的切线同向，反向的环会让换圈时对飞/顿住。
    const RING_SPECS = [
      {
        key: 'castle', label: '城堡草地圈', base: 330, clear: 150, wave: 1.7,
        // 顺时针（与原内圈同向）：东侧草地上空起笔，绕北、西、南一圈回来。
        pts: [
          [300, -1000], [-300, -650], [-620, 120], [-520, 780], [-150, 1300],
          [450, 1600], [1150, 1450], [1620, 1000], [1780, 420], [1680, -180],
          [1350, -600], [850, -950],
        ],
      },
      {
        // 湖圈是「贴水低飞」的那一圈：原来的 340/150 让基面成了主导项，
        // 整圈浮在水面之上 340m——速度读不出来，也谈不上低飞。
        // 底限不是越低越好：压到 60/70 时水面离鸟只有 60m，确实够低，但湖圈
        // 到城堡隔着 280m 高的东岸山脊，城堡被完全挡住。190/110 是实测出来
        // 的平衡点——西侧离水百米级，城堡仍露在对岸山脊之上。
        // 形状按手上的红圈拟过：绕湖一整圈后向东兜住河道大弯，北缘要爬城堡
        // 南坡（地形 126m，clear 110 会把它抬到 236，这一段会明显抬升）。
        key: 'lake', label: '湖圈', base: 190, clear: 110, wave: 1.3,
        pts: [
          [-1560, 1470], [-970, 1910], [-390, 1970], [50, 1890], [470, 1720],
          [1010, 1410], [1280, 710], [630, 300], [20, 430], [-310, 520],
          [-690, 570], [-1400, 760],
        ],
      },
      {
        key: 'outer', label: '大圈', base: 430, clear: 160, wave: 1.1,
        pts: [
          [-600, -1350], [-1300, -700], [-1900, 150], [-2050, 900], [-1750, 1500],
          [-1150, 2000], [-300, 2150], [600, 2100], [1350, 1800], [1850, 1250],
          [1950, 550], [1850, -250], [1500, -950], [1000, -1500], [300, -1900],
        ],
      },
      {
        // 庭院圈：绕宅院外围一圈（半径约 550m，按红圈拟的）。宅院本身只有
        // 110×155m，所以这圈读起来是「贴着庄园转」而不是「绕院子」。北缘压在
        // 城堡北坡上（地形 131m），clear 90 抬到 221；这条路径 castleTopAt 全是
        // −1e9（不切楼），真正的障碍只有坡。
        key: 'estate', label: '庭院圈', base: 200, clear: 90, wave: 1.4,
        pts: [
          [-800, -810], [-710, -560], [-460, -400], [-170, -400], [110, -510],
          [250, -790], [180, -1080], [40, -1300], [-180, -1460], [-480, -1540],
          [-750, -1370], [-820, -1070],
        ],
      },
      {
        // 超大圈：最外那圈，全程贴着近山脚内侧（半径 2.4~2.75km，离边界 4km
        // 还有 1.2km 余量）。只在一处（−1790, 1760）蹭到山体锥面 9m，ridgeAt
        // 会自动抬。高度沿用大圈的 430/160，再往上就只剩云了。
        key: 'huge', label: '超大圈', base: 430, clear: 160, wave: 1.1,
        pts: [
          [-2400, 560], [-1790, 1760], [-580, 2320], [720, 2290], [1940, 1760],
          [2580, 570], [2420, -730], [1790, -1820], [760, -2640], [-610, -2660],
          [-1710, -1880], [-2330, -750],
        ],
      },
      {
        // 白城堡圈：北湖庄的圈外观赏环（far）。绕城堡丘（CHILL）一周，南半环
        // 压着丘前草坡（城堡正面朝湖，从这段环上 canDrop 落地，起身仰看正面），
        // 北半环掠过丘背。城堡石造占位 r85 内的点会被 canDrop 筛掉，落点只会
        // 选草坡。far: true = 不进自动游走的候选集（pickOtherRing），只走
        // 「去某地」跳转、玩家在圈外松手时按最近距离接环两条路。
        key: 'schloss', label: '白城堡圈', base: 150, clear: 120, wave: 0.8,
        far: true,
        pts: [
          [1000, -6480], [889, -6211], [731, -6100], [509, -6100], [351, -6211],
          [240, -6480], [351, -6749], [509, -6860], [731, -6860], [889, -6749],
        ],
      },
      {
        // 东湖村圈：东圈外世界的观赏环（far）。绕湖西北岸的小镇一周——
        // 不能绕谷心：谷心东南就是小湖（VLAKE，噪声扭曲后实际半径 240~912m），
        // r360 的环整条泡在湖面与过渡带里，环上挑不出能站人的落点，跳转后
        // 只会触发「回起降架」。绕镇 r320，西南半环压着田埂草甸（落点段），
        // 东北半环掠过屋顶——落在村口抬头就是小镇正面。
        key: 'eastvale', label: '东湖村圈', base: 130, clear: 90, wave: 1.2,
        far: true,
        pts: [
          [5146, -313], [5085, -127], [4925, -9], [4727, -9], [4567, -127],
          [4506, -313], [4567, -499], [4727, -617], [4925, -617], [5085, -499],
        ],
      },
      {
        // 茜色谷圈：西圈外世界的观赏环（far）。绕白城堡丘一周，东坡正对城堡
        // 正面（丘门朝垭口）：从这段环上降落，起身抬头就是白城堡的仰角构图。
        // 秋林的树顶 ~135m，base 150 保证全程掠过林线之上。
        key: 'westglow', label: '茜色谷圈', base: 150, clear: 110, wave: 1.2,
        far: true,
        pts: [
          [-4790, 590], [-4870, 360], [-5060, 240], [-5280, 240], [-5470, 360],
          [-5550, 590], [-5470, 820], [-5290, 940], [-5070, 940], [-4880, 820],
        ],
      },
      {
        // 北汀湖庄圈：北圈外世界的绕湖大环（far）。半径 650m，湖面、庄园丘坡、
        // 白城堡山脚全在同一圈视野里——和白城堡圈互补：那条贴湖看城堡，
        // 这条绕湖看全景。东西两侧的过渡带草坡是降落段。
        key: 'northlake', label: '北汀湖庄圈', base: 180, clear: 120, wave: 1.1,
        far: true,
        pts: [
          [1200, -5560], [1076, -5380], [751, -5260], [349, -5260], [24, -5380],
          [-100, -5560], [-24, -5740], [349, -5860], [751, -5860], [1076, -5740],
        ],
      },
    ];
    const ringPoint = (spec, i) => {
      const [x, z] = spec.pts[i];
      const y = Math.max(spec.base, world.heightAt(x, z) + spec.clear, ridgeAt(x, z) + 60)
        + Math.sin(i * spec.wave) * 14;
      return new THREE.Vector3(x, y, z);
    };
    // 等弧长采样表：位置 + 单位切线，512 段。u 就是弧长比例，两条环在同一个
    // u 上「走了同样的百分比」，逐点混合才不会一头快一头慢。
    const RING_N = 512;
    const rings = RING_SPECS.map((spec) => {
      const curve = new THREE.CatmullRomCurve3(
        spec.pts.map((_, i) => ringPoint(spec, i)), true, 'catmullrom', 0.5,
      );
      const pos = new Float32Array(RING_N * 3);
      const tan = new Float32Array(RING_N * 3);
      const _v = new THREE.Vector3(), _t = new THREE.Vector3();
      for (let i = 0; i < RING_N; i++) {
        curve.getPointAt(i / RING_N, _v);
        curve.getTangentAt(i / RING_N, _t).normalize();
        pos[i * 3] = _v.x; pos[i * 3 + 1] = _v.y; pos[i * 3 + 2] = _v.z;
        tan[i * 3] = _t.x; tan[i * 3 + 1] = _t.y; tan[i * 3 + 2] = _t.z;
      }
      return { key: spec.key, label: spec.label, len: curve.getLength(), pos, tan };
    });

    // 单条环上的采样。pos / tan 传 null 就跳过那一路——云避让只需要位置，
    // 不用白算一遍切线。
    function ringSample(ring, u, pos, tan) {
      let f = u * RING_N;
      f -= Math.floor(f / RING_N) * RING_N;
      const i = f | 0, k = f - i, j = (i + 1) % RING_N;
      const a = i * 3, b = j * 3;
      if (pos) {
        pos.set(
          ring.pos[a] + (ring.pos[b] - ring.pos[a]) * k,
          ring.pos[a + 1] + (ring.pos[b + 1] - ring.pos[a + 1]) * k,
          ring.pos[a + 2] + (ring.pos[b + 2] - ring.pos[a + 2]) * k,
        );
      }
      if (tan) {
        tan.set(
          ring.tan[a] + (ring.tan[b] - ring.tan[a]) * k,
          ring.tan[a + 1] + (ring.tan[b + 1] - ring.tan[a + 1]) * k,
          ring.tan[a + 2] + (ring.tan[b + 2] - ring.tan[a + 2]) * k,
        ).normalize();
      }
    }

    // 当前这一帧的混合环：routeW = 0 时就是 routeRing，1 时是 routeTarget，
    // 中间是两个等弧长点列的逐点 lerp。端点直接取单环采样，所以「落在某条环
    // 上」是精确的，不会因为混合算法带来几米误差。
    const _rpA = new THREE.Vector3(), _rpB = new THREE.Vector3();
    const _rtA = new THREE.Vector3(), _rtB = new THREE.Vector3();
    // 采样时统一加相位偏移：源环 routePhaseOff / morphFromOff，目标环 morphToOff。
    // 不加的话两环按「同样的百分比」混，混出来的是一条横跨地图的怪曲线。
    function routePointAt(u, out) {
      if (routeTarget === routeRing || routeW <= 1e-4) return ringSample(rings[routeRing], u + routePhaseOff, out, null);
      if (routeW >= 1 - 1e-4) return ringSample(rings[routeTarget], u + morphToOff, out, null);
      ringSample(rings[routeRing], u + morphFromOff, _rpA, null);
      ringSample(rings[routeTarget], u + morphToOff, _rpB, null);
      out.copy(_rpA).lerp(_rpB, routeW);
    }
    function routeTangentAt(u, out) {
      if (routeTarget === routeRing || routeW <= 1e-4) return ringSample(rings[routeRing], u + routePhaseOff, null, out);
      if (routeW >= 1 - 1e-4) return ringSample(rings[routeTarget], u + morphToOff, null, out);
      ringSample(rings[routeRing], u + morphFromOff, null, _rtA);
      ringSample(rings[routeTarget], u + morphToOff, null, _rtB);
      out.copy(_rtA).lerp(_rtB, routeW).normalize();
    }
    function routeLength() {
      if (routeTarget === routeRing || routeW <= 1e-4) return rings[routeRing].len;
      if (routeW >= 1 - 1e-4) return rings[routeTarget].len;
      return rings[routeRing].len + (rings[routeTarget].len - rings[routeRing].len) * routeW;
    }


    {
      const crng = rng.fork(2201);
      // 四层：航线同高的近景大团、中景散云、山谷薄云、高空积云顶。
      // 航线在 330~386，所以低云压到 130~210 填山谷，高云抬到 520 以上，
      // 中间那一层才和鸟同高、能被穿过去。
      // w/d 是**半径**。一整团云的直径 ≈ 2×w，所以要除以二才符合直觉：
      // 半径 110 的云是 220m 宽，正好是一个有分量的近景云。
      const specs = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + crng.range(-0.35, 0.35);
        const rad = crng.range(950, 1600);
        specs.push({ ly: 0, x: Math.cos(a) * rad, y: crng.range(300, 400), z: Math.sin(a) * rad, w: crng.range(85, 135), h: crng.range(55, 95), d: crng.range(70, 115), n: 48 });
      }
      for (let i = 0; i < 12; i++) {
        const a = crng.range(0, Math.PI * 2);
        const rad = crng.range(1500, 2700);
        specs.push({ ly: 1, x: Math.cos(a) * rad, y: crng.range(200, 560), z: Math.sin(a) * rad, w: crng.range(130, 260), h: crng.range(80, 155), d: crng.range(100, 190), n: 56 });
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + crng.range(-0.5, 0.5);
        const rad = crng.range(700, 1900);
        specs.push({ ly: 2, x: Math.cos(a) * rad, y: crng.range(95, 165), z: Math.sin(a) * rad, w: crng.range(120, 210), h: crng.range(46, 80), d: crng.range(105, 185), n: 52 });
      }
      // 高空积云顶：压在 680 以上，不挡视线，只负责把空镜头填掉。
      // 2026-11-15 整体上抬 120m：爬升上限放到 230 之后，鸟最高飞到 y≈616、
      // 机位 630，原来 580 那层云会正好糊在镜头前（整屏白）。
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + crng.range(-0.6, 0.6);
        const rad = crng.range(1000, 2300);
        specs.push({ ly: 3, x: Math.cos(a) * rad, y: crng.range(700, 940), z: Math.sin(a) * rad, w: crng.range(140, 280), h: crng.range(85, 165), d: crng.range(120, 230), n: 58 });
      }
      // 山腰云带（ly=4）：缠在最高几座近山山腰上的横扁云——吉卜力的近山
      // 腰上总有一条横云，把「背景画」钉在山体上。挑 apex 最大的 6 座
      // （≥460 才够高，山腰云卡在林带之上、雪线之下），每座一朵卡在坡面。
      // 近山整体在 3km 外，云心距航线最少 ~600m，不做 pathGap 过滤（keep）。
      // 排在 specs 末尾：建形走同一个 crng，顺序在最后才不会扰动已有云的形状。
      {
        const peaks = world.ridgePeaks
          .filter((p) => p.apex > 460)
          .sort((a, b) => b.apex - a.apex)
          .slice(0, 6);
        for (const pk of peaks) {
          const a = crng.range(0, Math.PI * 2);
          const rr = pk.R * crng.range(0.30, 0.60);
          // 长轴贴等高线（径向角 a 的切向 = a+π/2；rotation.y 的长轴指向
          // (cos θ, -sin θ)，故 θ = -切向角）。侧看才是「一条云横在山腰」，
          // 随机朝向会撞上长轴指向视线的角度，缩成一根窄条。
          specs.push({
            ly: 4, keep: true,
            rotY: -(a + Math.PI / 2) + crng.range(-0.18, 0.18),
            x: pk.x + Math.cos(a) * rr, y: pk.apex * crng.range(0.48, 0.60), z: pk.z + Math.sin(a) * rr,
            w: crng.range(340, 460), h: crng.range(70, 100), d: crng.range(180, 260), n: 52,
          });
        }
      }
      // 云不能挡在航线上。一团近景云就足够把整帧劈成两半，
      // 而且它离相机只有百来米，看上去像一堵白墙。
      //
      // 判据要分两个方向：水平距离不够，但整团云在航线上下 70m 开外，
      // 那就是「从云底下穿过去」，是最好看的镜头之一，不能误杀。
      // 只按 3D 距离过滤会把这类全删掉，天空就空了。
      const _cp = new THREE.Vector3();
      // 每条环都要避让：换圈是随时可能发生的，只给开场那条环清云，
      // 换过去正好撞进一堵白墙。
      const pathGap = (x, y, z) => {
        let best = Infinity, dy = 0;
        for (const ring of rings) {
          for (let i = 0; i < 160; i++) {
            ringSample(ring, i / 160, _cp, null);
            const d = Math.hypot(_cp.x - x, _cp.z - z);
            if (d < best) { best = d; dy = y - _cp.y; }
          }
        }
        return { horiz: best, dy };
      };
      for (const s of specs) {
        const g = pathGap(s.x, s.y, s.z);
        // 侧向留得比顶底更宽：从鸟身后往前看时，贴边的云会把鸟剪影压成白上加白；
        // 而头顶/脚下的云恰恰是「穿云」镜头的主角，只留一倍云高。
        // keep 的山腰云不做这道过滤：近山在 3km 外，本来就不占航线。
        const tooCloseIn3D = !s.keep && g.horiz < 1.05 * Math.max(s.w, s.d) + 215 && Math.abs(g.dy) < 1.05 * s.h + 95;
        if (tooCloseIn3D) continue;
        // 先定朝向再建几何：几何里的受光面要按「已经转到这个朝向」的太阳算。
        // 山腰云的朝向在 spec 里（等高线对齐），不抽 crng——它排在 specs 末尾，
        // 少抽的次数只影响它自己，不会扰动前面任何云的形状序列。
        const rotY = s.rotY !== undefined ? s.rotY : crng.range(0, Math.PI * 2);
        const m = new THREE.Mesh(makeCloudGeo(s.w, s.h, s.d, s.n, crng, sunDir, rotY), s.ly === 4 ? beltMat : cloudMat);
        m.position.set(s.x, s.y, s.z);
        m.rotation.y = rotY;
        m.castShadow = false;
        m.receiveShadow = false;
        scene.add(m);
        // 固定 hash 用黄金比序列算，不消耗 crng——否则每团云多抽一次，
        // 后面所有云的形状/朝向全变，等于无端换了一个世界。
        cloudItems.push({
          mesh: m, ly: s.ly, baseY: s.y, h01: (cloudItems.length * 0.6180339887) % 1,
          fade: 1, size: 1, sy: 1, tOn: 1, tSize: 1, tSy: 1, ty: 0, init: false,
        });
      }
    }
    // 建完之后立刻落位：首帧的 applyClimate 跑在云之前，那时 cloudItems 还是空的
    cloudTargets(climate.params);

    // ── 体积光（云隙光）────────────────────────────────────────
    // 吉卜力天空里的光是**画出来的实体**：几道从云缝斜插下来的亮带，
    // 上端融进天、下端落进地，被山脊和云挡住就断开。
    // 省钱又能立住的画法：每道用一根开口圆柱，而不是一张平面贴片——
    // 平面一转机位就露馅成一张纸，圆柱从任何角度看都有厚度。
    // 片元按 |N·V| 收边，柱心亮、柱缘归零，读起来才是一束光而不是一根管子。
    //
    // 方向必须严格平行于太阳：光柱不平行，一眼假。所以全部沿 sunDir 摆放，
    // 只把落点撒在城堡外圈 1100~2800m。必须远：光柱是**远景**现象，
    // 摆在航线附近时会变成一根几十米宽的亮管子从镜头前扫过（第一版实测
    // 有一道直接糊掉半屏）。下端也要离地，让它在山前就淡完——
    // 吉卜力画的光柱很少真的落到地面上。
    const shafts = [];
    {
      const srng = rng.fork(7701);
      const LEN = 2600;
      const q = new THREE.Quaternion().setFromUnitVectors(_SUN_UP, sunDir);
      const center = new THREE.Vector3();
      // 按「云缝」成簇：一束光里并排三四道才算云隙光；
      // 均匀撒一圈的话，画面上就只有孤零零一根白划痕（t=4 实测就是这样）。
      // 半径必须让**柱心**落在 camera.far=4200 以内：柱体沿太阳方向铺开，
      // 若按柱底摆放，远端会被远裁剪面硬切，柱子在画面里凭空消失
      // （这一版就踩过：半径 2000~4200 + 底端锚定，一半柱子直接没了）。
      const plan = [];
      for (let c = 0; c < 5; c++) {
        const ca = (c / 5) * Math.PI * 2 + srng.range(-0.34, 0.34);
        const cr = srng.range(1500, 2600);
        const cnt = 3 + Math.floor(srng.range(0, 3));
        for (let j = 0; j < cnt; j++) {
          plan.push({
            a: ca + srng.range(-0.17, 0.17),
            r: cr * srng.range(0.90, 1.10),
            w: srng.range(40, 105),
            y: srng.range(520, 1100),
            s: srng.range(1.6, 2.2),
            seed: srng.range(0, 90),
          });
        }
      }
      for (const sp of plan) {
        const { a, r, w } = sp;
        // 每道各自一个材质只为各自的 uStrength；着色器源码同一份，
        // 程序缓存里仍然只编译一次
        const mat = new THREE.ShaderMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide,
          fog: false,
          uniforms: {
            uColor: { value: new THREE.Color(1.0, 0.93, 0.78) },
            uStrength: { value: sp.s },
            uAlign: { value: 1 },
            // 共享天空的太阳方向而非 clone：三方（天空/世界/光柱）同向
            uSunDir: { value: sunDir },
            uTime: { value: 0 },
            uSeed: { value: sp.seed },
          },
          vertexShader: /* glsl */ `
            varying vec2 vUvS;
            varying vec3 vNrm;
            varying vec3 vView;
            varying vec3 vWPos;
            void main() {
              vUvS = uv;
              vec4 wp = modelMatrix * vec4(position, 1.0);
              vWPos = wp.xyz;
              vNrm = normalize(mat3(modelMatrix) * normal);
              vView = cameraPosition - wp.xyz;
              gl_Position = projectionMatrix * viewMatrix * wp;
            }
          `,
          fragmentShader: /* glsl */ `
            precision highp float;
            uniform vec3 uColor;
            uniform float uStrength;
            uniform float uAlign;
            uniform float uTime;
            uniform float uSeed;
            uniform vec3 uSunDir;
            varying vec2 vUvS;
            varying vec3 vNrm;
            varying vec3 vView;
            varying vec3 vWPos;
            float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
            float vn2(vec2 p){
              vec2 i = floor(p), f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
                         mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
            }
            void main() {
              vec3 V = normalize(vView);
              // 柱心对着相机（N·V→1）最亮，柱缘掠射时归零
              // 剖面：线积分意义下柱体的亮度应正比于 |n·V|（穿过柱体的弦长），
              // 但那是一条宽钟形，二十几根叠起来整片天发白、没有「一道一道」。
              // 高次幂把能量压回中轴，才读得出光柱。代价是孤立一根像白绳，
              // 所以必须成簇出场（见下方 plan 的注释）。
              float cc = abs(dot(normalize(vNrm), V));
              float core = pow(cc, 2.4);
              // 上下两端都要软：光的来源在云里，不该有一条硬顶边；
              // 落地前也要收干净，否则地上会插一排亮棒子
              float along = smoothstep(0.02, 0.10, vUvS.y)
                          * (1.0 - smoothstep(0.80, 0.99, vUvS.y));
              // 沿轴的两层低频噪声：光柱里本来就有厚薄。
              // 一条从头到尾等宽等亮的白带只会读成火箭尾迹——这一层是「体积」的来源。
              float n = vn2(vec2(vUvS.y * 2.2 - uTime * 0.05, uSeed)) * 0.62
                      + vn2(vec2(vUvS.y * 6.0 + uTime * 0.09, uSeed + 7.3)) * 0.38;
              float thick = 0.45 + 1.05 * smoothstep(0.25, 0.78, n);
              // 机位穿过去时淡掉：贴着光柱飞还满屏亮，就成了雾
              float d = length(cameraPosition - vWPos);
              float near = smoothstep(900.0, 1700.0, d);
              // 远淡出必须收在 camera.far=4200 之前：否则柱体被远裁剪面
              // 硬切出一条平边，前面调多少次强度都白搭（实测两根柱子凭空消失）。
              float far = 1.0 - smoothstep(3300.0, 4000.0, d);
              // 顺着光柱轴线看过去时收掉七成：那是「正对着灯看」的角度，
              // 加色混合会把几道柱子叠成一团过曝白斑（t=40 处实测整只鸟被吃掉）。
              // 现实里这时会眩光，画面里要的是还能看见东西。
              // 顺着光柱轴线看过去时几乎收干净（0.97）：这些柱子是**远景**现象，
              // 正对着太阳时看到的是「眩光」，不是二十几束光柱一起叠成白墙。
              // 0.90 在抬头看太阳时仍能加出 4 以上，整屏过曝——「太阳太大」的大半是它。
              float headOn = 1.0 - 0.97 * smoothstep(0.15, 0.80, abs(dot(V, uSunDir)));
              float a = core * along * thick * near * far * headOn * uStrength * uAlign;
              gl_FragColor = vec4(uColor * a, a);
            }
          `,
        });
        const geo = new THREE.CylinderGeometry(w * 0.66, w, LEN, 9, 1, true);
        const m = new THREE.Mesh(geo, mat);
        center.set(Math.cos(a) * r, sp.y, Math.sin(a) * r);
        m.position.copy(center);
        m.quaternion.copy(q);
        // 光柱又长又大，包围球会把相机包在里面，视锥判定会一帧有一帧无
        m.frustumCulled = false;
        m.renderOrder = 4;
        scene.add(m);
        shafts.push(mat);
        shaftMeshes.push(m);
      }
    }

    // ── 鸟群 ────────────────────────────────────────────────────
    // 吉卜力的天空里几乎从不缺这一层。远看只是一串会扇动的点，
    // 但正是这串点把「天空有厚度」讲清楚了。
    // 扇翅直接掰顶点（每只 36 个顶点，16 只，开销可忽略），
    // 用 MeshBasic 是因为它们离得远，只要剪影，不需要参与光照。
    const flock = new THREE.Group();
    // 绕在城堡上空：首帧从东南方看过去，正好是塔尖右侧的一串剪影。
    // 高度必须离航线 100m 以上——鸟群是纯色剪影，一旦被机位穿过，
    // 屏幕上就是一块十几米宽的蓝板子糊在草地上。
    flock.position.set(-96, 470, 118);
    flock.rotation.y = 1.2;
    flock.scale.setScalar(1.7);
    scene.add(flock);
    const flockBirds = [];
    {
      const frng = rng.fork(5501);
      const sil = new THREE.Shape();
      sil.moveTo(0, 1.00);
      sil.lineTo(2.50, -0.50);
      sil.lineTo(1.95, -1.00);
      sil.lineTo(0, -0.20);
      sil.lineTo(-1.95, -1.00);
      sil.lineTo(-2.50, -0.50);
      sil.closePath();
      const base = new THREE.ExtrudeGeometry(sil, { depth: 0.14, bevelEnabled: false });
      base.rotateX(-Math.PI / 2);
      const silMat = new THREE.MeshBasicMaterial({ color: 0x4e5a72, side: THREE.DoubleSide });
      for (let i = 0; i < 16; i++) {
        const geo = base.clone();
        const pos = geo.attributes.position;
        const oy = new Float32Array(pos.count);
        const ax = new Float32Array(pos.count);
        for (let v = 0; v < pos.count; v++) {
          oy[v] = pos.getY(v);
          ax[v] = Math.abs(pos.getX(v));
        }
        const m = new THREE.Mesh(geo, silMat);
        const row = Math.ceil(i / 2);
        const side = i % 2 ? 1 : -1;
        m.position.set(
          i === 0 ? 0 : side * row * 7.6 + frng.range(-1.4, 1.4),
          frng.range(-3.5, 3.5),
          i === 0 ? 0 : row * 5.8 + frng.range(-1.4, 1.4),
        );
        m.rotation.y = frng.range(-0.18, 0.18);
        m.scale.setScalar(frng.range(0.85, 1.2));
        flock.add(m);
        flockBirds.push({ geo, oy, ax, pos, phase: frng.range(0, 6.28) });
      }
    }

    // ── 大鸟 ────────────────────────────────────────────────────
    // 卡通鸟的辨识度几乎全在剪影：长颈、宽翼弦、锯齿后缘羽尖、扇形尾；
    // 身体必须是「前胸鼓、尾端收」的水滴形，正球体 + 一个头会读成飞碟。
    const bird = new THREE.Group();
    bird.userData.backRim = backRim;   // 运行时 A/B 用
    scene.add(bird);
    let headPivot; // 鸟头枢轴：主镜头从正后方看，头必须侧过去才露喙
    // 鞍垫三件（羊毛垫 / 深一档的底层 / 坐痕暗环）。第一视角里人自己的身体不画，
    // 低头却看见一张红垫子摊在腿该在的位置，读起来像飘在鸟屁股后面；
    // 见 syncFollowBtn——POV 下整组不画，露出的是鸟背本身（裸骑）。
    const saddleParts = [];
    const birdLegs = []; // 落地时要把腿从「收起」扳到「撑地」
    const MB = {
      // 头和身体用同一套羽鳞：球面 UV 上鳞片是横的，接缝处对得上。
      body: toonC(0xf0ddba, { map: bodyFeatherTex }),
      // 脖子单独一套材质、**不挂**羽鳞贴图：TubeGeometry 的 u 是沿颈长、
      // v 是绕圆周，512px 里 18 列鳞片被压进 2.4 个单位长的管子上，
      // 整根脖子会变成一道一道的竖条纹（远看像罗纹袜，比光滑更假）。
      neck: toonC(0xf0ddba),
      wing: toonC(0xe0c48e),
      tip: toonC(0x4b8d82),
      // 身体顶点色渐变的两端（胸→背），同样按主角曝光压一档
      bodyCol: new THREE.Color(charCol(0xf7e8ca)),
      // 背面的青绿往湖蓝方向收一档（0x4e8f7c → 0x538c82）：原来的青绿
      // 饱和度比环境里的湖水和远山都高，追尾机位里是一块自己发光的绿，
      // 和背景脱开；偏蓝一点、降一点饱和，才像同一束天光下的羽毛。
      backCol: new THREE.Color(charCol(0x538c82)),
      // 喙挂顶点色（见下方喙的梯度），颜色留在材质上，顶点色只做明暗乘子
      beak: toonC(0xe8a13f, { vertexColors: true }),
      leg: toonC(0xd89a52),
      eye: new THREE.MeshBasicMaterial({ color: 0x2a2233 }),
      white: new THREE.MeshBasicMaterial({ color: 0xfdfbf5 }),
      crest: toonC(0xd8564a),
    };

    // ── 羽片壳（身体 / 脖子 / 头 / 尾共用）─────────────────────────
    // 平滑曲面 + 贴图只能画出「有羽毛」，画不出「一片压一片」的立体层次。
    // 这里沿体表撒一层朝后倒的 alpha-test 羽片：每片浮在表面外一两厘米，
    // 羽尖再往外翘，叠出真正的厚度和毛边剪影。
    // 各部位共用同一套羽片几何与材质，采样和配色各自给一份——颜色走
    // instanceColor，材质保持白底，接缝处才看不出色差。
    const h1 = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
    const GA = Math.PI * (3 - Math.sqrt(5)); // 黄金角：点距均匀、天然错位
    // 羽片剪影：白底 + alpha，颜色由 instanceColor 乘进来。
    // 基部压暗、羽尖提亮：一排压一排时靠这个读出上下层，别全靠光照。
    const featherTex = (() => {
      const fCv = document.createElement('canvas');
      fCv.width = 128; fCv.height = 256;
      const fg = fCv.getContext('2d');
      fg.beginPath();
      fg.moveTo(64, 250);
      fg.quadraticCurveTo(24, 214, 20, 156);
      fg.quadraticCurveTo(18, 88, 44, 34);
      fg.quadraticCurveTo(58, 8, 64, 5);
      fg.quadraticCurveTo(70, 8, 84, 34);
      fg.quadraticCurveTo(110, 88, 108, 156);
      fg.quadraticCurveTo(104, 214, 64, 250);
      fg.closePath();
      const fGrad = fg.createLinearGradient(0, 256, 0, 0);
      fGrad.addColorStop(0.0, '#c9c3b4');
      fGrad.addColorStop(0.55, '#e8e3d7');
      fGrad.addColorStop(1.0, '#ffffff');
      fg.fillStyle = fGrad;
      fg.fill();
      // 羽轴 + 几道羽枝：远处看不见，近景能读出「片」而不是「贴纸」
      fg.strokeStyle = 'rgba(118,118,110,0.32)';
      fg.lineWidth = 2.4;
      fg.beginPath();
      fg.moveTo(64, 242);
      fg.quadraticCurveTo(63, 130, 64, 18);
      fg.stroke();
      fg.strokeStyle = 'rgba(130,130,122,0.16)';
      fg.lineWidth = 1.3;
      for (let b = 0; b < 6; b++) {
        const yy = 46 + b * 30;
        const half = 18 + Math.sin(b * 1.7) * 12;
        fg.beginPath();
        fg.moveTo(64, yy + 14);
        fg.lineTo(64 - half, yy);
        fg.moveTo(64, yy + 14);
        fg.lineTo(64 + half, yy);
        fg.stroke();
      }
      const tex = new THREE.CanvasTexture(fCv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return tex;
    })();

    // 羽片平面：局部 +y 是羽尖、+z 是体表法线。整片沿 +z 弯一点，
    // 羽尖自然离开身体；4 段高度够了，再多也只是沉在 alpha 里。
    const featherGeo = new THREE.PlaneGeometry(1, 1, 1, 4);
    {
      const fp = featherGeo.attributes.position;
      for (let i = 0; i < fp.count; i++) {
        const yy = fp.getY(i) + 0.5; // 0 = 基部，1 = 羽尖
        fp.setZ(i, 0.12 * yy * yy);
      }
      fp.needsUpdate = true;
      featherGeo.computeVertexNormals();
      // instanceColor 只在材质 vertexColors 打开时才进片元；几何缺 color
      // 属性时 WebGL 会拿到全零属性、整片变黑，所以补一份纯白。
      featherGeo.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(fp.count * 3).fill(1), 3),
      );
    }
    const featherMat = new THREE.MeshToonMaterial({
      color: 0xffffff,
      vertexColors: true,
      gradientMap: RAMP,
      map: featherTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });

    // 采样 → 实例矩阵。调用方只给贴体位置、法线、羽流方向和配色，
    // 「浮起量 + 绕法线随机歪」在这里统一加，各部位的手感才一致。
    // samples: [{ p, n, dir, len, wid, col, lift?, liftJitter?, twist? }]
    const _M4 = new THREE.Matrix4();
    const _SCL = new THREE.Vector3();
    const _N = new THREE.Vector3(), _Dir = new THREE.Vector3();
    const _Right = new THREE.Vector3(), _P = new THREE.Vector3();
    const _Col = new THREE.Color();
    const buildFeatherShell = (samples) => {
      const mesh = new THREE.InstancedMesh(featherGeo, featherMat, samples.length);
      mesh.frustumCulled = false;
      // 不投影：阴影贴图没有 alpha-test 深度材质，羽片实心四边形会在
      // 地上叠出一块比本体还大的影子。各部位本体已经投影。
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        _N.copy(s.n).normalize();
        // 羽流方向投影到切平面；极点处退化时退化成朝下
        _Dir.copy(s.dir).addScaledVector(_N, -s.dir.dot(_N));
        if (_Dir.lengthSq() < 1e-5) _Dir.set(0, -1, 0).addScaledVector(_N, _N.y);
        _Dir.normalize();
        _Dir.applyAxisAngle(_N, (h1(i * 3.1) - 0.5) * (s.twist ?? 0.5));
        _Right.crossVectors(_Dir, _N).normalize();
        _P.copy(s.p).addScaledVector(
          _N, (s.lift ?? 0.028) + (h1(i * 5.1) - 0.5) * (s.liftJitter ?? 0.020),
        );
        _M4.makeBasis(_Right, _Dir, _N);
        _M4.scale(_SCL.set(s.wid, s.len, 1));
        _M4.setPosition(_P);
        mesh.setMatrixAt(i, _M4);
        _Col.copy(s.col).multiplyScalar(0.94 + h1(i * 7.7) * 0.12);
        mesh.setColorAt(i, _Col);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      return mesh;
    };

    {
      // 身体：球体逐顶点整形——前胸外扩、尾端收窄，再叠一层背高腹低的顶点色。
      // 白鸟压在白天空上会糊成一团，必须给它第二个色面。
      const bodyGeo = new THREE.SphereGeometry(1, 30, 22);
      const bp = bodyGeo.attributes.position;
      const bc = new Float32Array(bp.count * 3);
      const tmpC = new THREE.Color();
      for (let i = 0; i < bp.count; i++) {
        const x = bp.getX(i), y = bp.getY(i), z = bp.getZ(i);
        const front = Math.max(0, -z); // 1 = 胸
        const back = Math.max(0, z); // 1 = 尾
        const w = 0.92 + front * 0.24 - back * 0.46;
        const h = 0.84 + front * 0.10 - back * 0.40;
        const px = x * 1.48 * w, py = y * 1.30 * h, pz = z * 2.55;
        bp.setXYZ(i, px, py, pz);
        const t = THREE.MathUtils.smoothstep(y, 0.02, 0.62);
        tmpC.copy(MB.bodyCol).lerp(MB.backCol, t);
        // 接触暗部：马鞍和骑手压住的那片背原本没有任何遮蔽，交界处只剩一圈墨线，
        // 读起来是两张纸叠在一起。顶点色里沿曲面压一档，比贴片干净（无 z-fighting），
        // 也比屏幕空间 AO 便宜。范围按「到鞍座中心的三维距离」取，压在 16% 以内。
        const ao = 1 - 0.16 * (1 - THREE.MathUtils.smoothstep(
          Math.hypot(px, (py - 0.95) * 0.9, pz + 0.45), 0.7, 2.0));
        tmpC.multiplyScalar(ao);
        bc[i * 3] = tmpC.r;
        bc[i * 3 + 1] = tmpC.g;
        bc[i * 3 + 2] = tmpC.b;
      }
      bp.needsUpdate = true;
      bodyGeo.computeVertexNormals();
      bodyGeo.setAttribute('color', new THREE.BufferAttribute(bc, 3));
      const bodyMat = new THREE.MeshToonMaterial({
        color: 0xffffff, vertexColors: true, gradientMap: RAMP, map: bodyFeatherTex,
      });
      bird.add(part(bodyGeo, bodyMat, 0.05));

      // 身体：与顶点整形同一套公式，羽片必须贴在真实体表上，不能按理想椭球撒
      {
        const deform = (xn, yn, zn, out) => {
          const front = Math.max(0, -zn), back = Math.max(0, zn);
          const w = 0.92 + front * 0.24 - back * 0.46;
          const hh = 0.84 + front * 0.10 - back * 0.40;
          return out.set(xn * 1.48 * w, yn * 1.30 * hh, zn * 2.55);
        };

        const N0 = 1150;                   // 采样数，扣掉鞍布区域后约 900 片
        const P0 = new THREE.Vector3(), Pa = new THREE.Vector3(), Pb = new THREE.Vector3();
        const T1 = new THREE.Vector3(), T2 = new THREE.Vector3();
        const Na = new THREE.Vector3();
        const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3();
        const BACK = new THREE.Vector3(0, 0, 1);
        const COL = new THREE.Color();
        const samples = [];
        const EPS = 0.02;

        for (let i = 0; i < N0; i++) {
          const yn = 1 - (i + 0.5) * 2 / N0;
          const rr = Math.sqrt(Math.max(0, 1 - yn * yn));
          const th = GA * i;
          const xn = Math.cos(th) * rr, zn = Math.sin(th) * rr;
          deform(xn, yn, zn, P0);

          // 鞍布盖住的背脊不撒：羽片浮在布面上会从布顶戳出来
          if (Math.abs(P0.x) < 0.96 && P0.z > -1.42 && P0.z < 0.56 && P0.y > 0.58) continue;

          // 球面两个切向，数值差分得到变形后的切向，再叉出朝向
          T1.set(-zn, 0, xn);
          if (T1.lengthSq() < 1e-6) T1.set(1, 0, 0);
          T1.normalize();
          nC.set(xn, yn, zn);
          T2.crossVectors(nC, T1).normalize();
          nA.copy(nC).addScaledVector(T1, EPS).normalize();
          nB.copy(nC).addScaledVector(T2, EPS).normalize();
          deform(nA.x, nA.y, nA.z, Pa).sub(P0);
          deform(nB.x, nB.y, nB.z, Pb).sub(P0);
          Na.crossVectors(Pa, Pb).normalize();
          if (Na.dot(P0) < 0) Na.negate();

          // 颜色：和身体顶点色同一个渐变 + 同一套鞍座 AO
          const tc = THREE.MathUtils.smoothstep(yn, 0.02, 0.62);
          COL.copy(MB.bodyCol).lerp(MB.backCol, tc);
          const ao = 1 - 0.16 * (1 - THREE.MathUtils.smoothstep(
            Math.hypot(P0.x, (P0.y - 0.95) * 0.9, P0.z + 0.45), 0.7, 2.0));
          COL.multiplyScalar(ao);

          const len = 0.42 + h1(i * 1.7) * 0.16;
          samples.push({
            p: P0.clone(), n: Na.clone(), dir: BACK,
            len, wid: len * (0.78 + h1(i * 2.3) * 0.16), col: COL.clone(),
          });
        }
        bird.add(buildFeatherShell(samples));
      }

      // 脖子：沿曲线扫出的管。直筒脖子会让整只鸟读成企鹅
      const neckCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.60, -2.30),
        new THREE.Vector3(0, 2.05, -3.22),
        new THREE.Vector3(0, 3.40, -3.88),
      ]);
      // 径向 14：10 段时脖子的剪影是一圈直边，近景能数出来（曲面上正常反光
      // 看不出问题，只有剪影露相）。多 4 段，几十个顶点，成本可忽略。
      const neckGeo = new THREE.TubeGeometry(neckCurve, 20, 0.50, 14, false);
      {
        // 等粗的管读成一根杆，脑袋像插在杆子上。根部 1.3 倍、贴近头处 0.6 倍。
        const np = neckGeo.attributes.position;
        const samples = [];
        for (let i = 0; i <= 32; i++) samples.push(neckCurve.getPoint(i / 32));
        const v = new THREE.Vector3();
        for (let i = 0; i < np.count; i++) {
          v.fromBufferAttribute(np, i);
          let bi = 0, bd = Infinity;
          for (let k = 0; k < samples.length; k++) {
            const d = v.distanceToSquared(samples[k]);
            if (d < bd) { bd = d; bi = k; }
          }
          const t = bi / 32;
          v.sub(samples[bi]).multiplyScalar(THREE.MathUtils.lerp(1.25, 0.88, t)).add(samples[bi]);
          np.setXYZ(i, v.x, v.y, v.z);
        }
        np.needsUpdate = true;
        neckGeo.computeVertexNormals();
      }
      const neckMesh = part(neckGeo, MB.neck, 0.05);
      bird.add(neckMesh);

      // 脖子羽片壳：脖子刻意不挂羽鳞贴图（管子的 UV 会把鳞片压成竖条纹），
      // 但整根光滑的管又太平。补一层短羽，羽尖朝身体那头倒。
      {
        const SEG = 20;
        const frames = neckCurve.computeFrenetFrames(SEG, false);
        const NK = 1200;
        const samples = [];
        const pN = new THREE.Vector3(), pB = new THREE.Vector3();
        const dn = new THREE.Vector3(), dir = new THREE.Vector3();
        const pos = new THREE.Vector3();
        const col = new THREE.Color(charCol(0xf0ddba));
        for (let i = 0; i < NK; i++) {
          const t = (i + 0.5) / NK;
          // 沿管插值 Frenet 帧；环上采样角走黄金角，相邻羽片绕颈错开，
          // 不会排成一条竖缝。
          const fi = t * SEG;
          const i0 = Math.min(SEG - 1, Math.floor(fi));
          const fk = fi - i0;
          pN.copy(frames.normals[i0]).lerp(frames.normals[i0 + 1], fk).normalize();
          pB.copy(frames.binormals[i0]).lerp(frames.binormals[i0 + 1], fk).normalize();
          const ang = GA * i;
          dn.copy(pN).multiplyScalar(Math.cos(ang)).addScaledVector(pB, Math.sin(ang)).normalize();
          // 管半径在顶点整形时按 t 从 1.25 倍收到 0.88 倍
          const R = 0.50 * THREE.MathUtils.lerp(1.25, 0.88, t);
          neckCurve.getPoint(t, pos).addScaledVector(dn, R);
          // 切线从身体指向头，取反 = 羽片朝身体那头倒
          neckCurve.getTangent(t, dir).negate();
          const len = 0.17 + h1(i * 1.7) * 0.08;
          samples.push({
            p: pos.clone(), n: dn.clone(), dir: dir.clone(),
            len, wid: len * (0.50 + h1(i * 2.3) * 0.14),
            // 根部（贴近身体）压暗一点，读作压进身上的阴影
            col: col.clone().multiplyScalar(0.92 + t * 0.08),
            lift: 0.008, liftJitter: 0.010, twist: 0.9,
          });
        }
        const neckShell = buildFeatherShell(samples);
        bird.add(neckShell);
      }

      // 头整体挂在一个枢轴上，好做「转头」。
      // 主镜头在鸟的正后方，喙和眼全都朝前 = 完全看不见，头就只剩一个白球。
      // 让头偏航 40°~60° 侧过去，喙在剪影上支棱出来——这一下才读得成「鸟」。
      headPivot = new THREE.Group();
      headPivot.position.set(0, 3.70, -3.95);
      bird.add(headPivot);

      const head = part(new THREE.SphereGeometry(0.92, 24, 18), MB.body, 0.05);
      headPivot.add(head);

      // 头部羽片壳：整颗头都铺，只抠出眼窝、喙根和脖子接口三处
      {
        const HR = 0.92;
        // 950 撒完再去掉正脸/下侧/冠羽根，只剩三百来片，颅顶在近景是一块
        // 秃皮（黑色底球直接露出来）。加密到 2.6 倍才够一层「绒毯」。
        const HN = 2600;
        const samples = [];
        const n = new THREE.Vector3(), dir = new THREE.Vector3(0, 0, 1);
        const col = new THREE.Color(charCol(0xf0ddba));
        // 脖子从下方偏后插进头球（头枢轴下 0.30、后 0.07），管半径 0.44，
        // 在半径 0.92 的球面上约占 29° 的圆。下侧只抠这一小块——早先一刀切
        // yn<-0.42，把头底整片剃光，侧面近景就是一块光滑的奶油色下巴。
        const NECK_PLUG = new THREE.Vector3(0, -0.30, 0.07).normalize();
        for (let i = 0; i < HN; i++) {
          const yn = 1 - (i + 0.5) * 2 / HN;
          const rr = Math.sqrt(Math.max(0, 1 - yn * yn));
          const th = GA * i;
          const xn = Math.cos(th) * rr, zn = Math.sin(th) * rr;
          n.set(xn, yn, zn);
          if (n.dot(NECK_PLUG) > 0.87) continue;  // 脖子接口的那一小块
          const px = n.x * HR, py = n.y * HR, pz = n.z * HR;
          // 正脸整片都铺（脸颊、眼下、下巴）。早先一律剃掉 zn<-0.40 的前半张
          // 脸，近景就是一块光溜溜的奶油色头皮，眼睛和喙像贴在光板上。
          // 现在只抠真正的「非羽毛区」：眼珠和嘴。
          // 眼窝：眼珠中心在局部 (±0.40, 0.20, -0.70)，球面点离它 0.34 以外
          // 才收，留一圈窄边，羽片侧缘不会扎进黑色眼珠。
          let eyeHit = false;
          for (const s of [-1, 1]) {
            const dx = px - 0.40 * s, dy = py - 0.20, dz = pz + 0.70;
            if (dx * dx + dy * dy + dz * dz < 0.34 * 0.34) { eyeHit = true; break; }
          }
          if (eyeHit) continue;
          // 嘴：上喙是从 z=-0.315、半径 0.40 的根往前收的锥，下颌再窄一档。
          // 羽片可以一直长到喙根边上，但不能盖住锥面——否则嘴边糊一圈白毛。
          if (pz < -0.28) {
            const rBeak = 0.40 * (1 - THREE.MathUtils.clamp((-0.315 - pz) / 1.85, 0, 1));
            if (Math.hypot(px, py - 0.10) < rBeak + 0.05) continue;
            const rJaw = 0.26 * (1 - THREE.MathUtils.clamp((-0.55 - pz) / 0.739, 0, 1));
            if (Math.hypot(px, py + 0.15) < rJaw + 0.03) continue;
          }
          // 冠羽根不避了。三根红翎在球面内的那一段本来就埋着，真正的
          // 穿出点只有一个点（y≈0.48, z≈0.74）；任何「方向夹角」留口子
          // 都会在颅顶剃出一块比冠羽宽十倍的光板，近景就是一块秃皮。
          // 羽片围着翎根长反而更像一撮从绒里冒出来的呆毛。
          // 头部是小球，羽片一长就从轮廓上支棱出去，头顶变成一颗毛球。
          // 长度压到身体羽片的三分之一，但**宽度按身体的比例给**（宽≈长）：
          // 早先又短又窄，片与片之间露着黑色底球，近景读成一块秃皮。
          const len = 0.13 + h1(i * 1.7) * 0.07;
          samples.push({
            p: n.clone().multiplyScalar(HR),
            n: n.clone(),
            dir: dir.clone(),
            len, wid: len * (0.78 + h1(i * 2.3) * 0.16),
            // 颅顶向后过渡时掺一点背脊青绿，和身体那头呼应
            col: col.clone().lerp(MB.backCol, THREE.MathUtils.smoothstep(yn, 0.35, 0.95) * 0.20),
            lift: 0.005, liftJitter: 0.005, twist: 0.8,
          });
        }
        headPivot.add(buildFeatherShell(samples));
      }

      // 喙：上下两瓣，中间留一道缝。锥尖朝 -z（前），锥体默认朝 +y，转 -90°。
      // 8 棱锥在近景是几个硬邦邦的三角面；顶点色沿「根→尖」和「底→顶」各给
      // 一档明暗（尖端和上脊提亮、根部压下），锥面才有圆喙的体积感。
      const beakGrad = (geo) => {
        const p = geo.attributes.position;
        const c = new Float32Array(p.count * 3);
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < lo) lo = y; if (y > hi) hi = y; }
        const span = hi - lo || 1;
        for (let i = 0; i < p.count; i++) {
          const t = (p.getY(i) - lo) / span; // 0 = 喙根，1 = 喙尖
          const x = p.getX(i), z = p.getZ(i);
          const rr = Math.hypot(x, z) || 1;
          // 转过 -90° 后局部 +z 朝上：z/r 就是「上脊程度」
          const k = (0.80 + 0.32 * t * t) * (0.94 + 0.12 * (z / rr));
          c[i * 3] = k; c[i * 3 + 1] = k; c[i * 3 + 2] = k;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
        return geo;
      };
      const beak = part(beakGrad(new THREE.ConeGeometry(0.40, 1.85, 8)), MB.beak, 0.045);
      beak.position.set(0, 0.10, -1.24);
      beak.rotation.x = -Math.PI / 2;
      headPivot.add(beak);
      const jaw = part(beakGrad(new THREE.ConeGeometry(0.26, 1.12, 8)), MB.beak, 0.04);
      jaw.position.set(0, -0.15, -0.92);
      jaw.rotation.x = -Math.PI / 2;
      jaw.scale.y = 0.66;
      headPivot.add(jaw);

      // 眼：大眼珠 + 高光点，卡通脸的全部表情都在这。
      // 位置要偏正面（离 -z 轴 ~35°）：绕到 180° 正着看时，眼睛还落在
      // 头球的可视面里；原先放在 ±0.58 横向，等于贴着头球轮廓线，正面看不见。
      for (const s of [-1, 1]) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.245, 14, 12), MB.eye);
        e.position.set(0.40 * s, 0.20, -0.70);
        e.scale.set(1, 1.12, 0.72);
        headPivot.add(e);
        const g = new THREE.Mesh(new THREE.SphereGeometry(0.082, 8, 8), MB.white);
        g.position.set(0.455 * s, 0.30, -0.82);
        headPivot.add(g);
        // 第二颗小高光：大点在上内、小点在下外，是卡通眼的双灯位。
        // 只有单点时珠子在近景读成一张贴纸，两颗才「玻璃」。
        // z 取 -0.845（眼珠椭球面附近），再往前的球心会整个浮在眼眶外。
        const g2 = new THREE.Mesh(new THREE.SphereGeometry(0.036, 6, 6), MB.white);
        g2.position.set(0.50 * s, 0.10, -0.85);
        headPivot.add(g2);
      }

      // 冠羽：三根向后上方甩的红翎
      for (let i = 0; i < 3; i++) {
        const c = part(new THREE.ConeGeometry(0.15, 1.6 - i * 0.28, 6), MB.crest, 0.03);
        c.position.set((i - 1) * 0.10, 0.56 - i * 0.08, 0.36 + i * 0.34);
        c.rotation.x = 1.34 + i * 0.14;
        c.rotation.z = (i - 1) * 0.30;
        headPivot.add(c);
      }

      // 尾：一块扇形尾羽板（不是一束锥体）。
      // 相机挂在鸟正后方，锥体尾羽是正对镜头看过去的一摞尖端——像一束乱刺；
      // 换成有面积的扁扇，再抬 10°，才有「尾巴」这个形。
      {
        const ts = new THREE.Shape();
        ts.moveTo(-0.55, 0.00);
        ts.lineTo(-1.62, 1.85);
        ts.lineTo(-1.16, 2.14);
        ts.lineTo(-0.80, 1.80);
        ts.lineTo(-0.38, 2.30);
        ts.lineTo(0.04, 1.92);
        ts.lineTo(0.46, 2.34);
        ts.lineTo(0.86, 1.88);
        ts.lineTo(1.24, 2.20);
        ts.lineTo(1.62, 1.85);
        ts.lineTo(0.55, 0.00);
        ts.closePath();
        const tailGeo = new THREE.ExtrudeGeometry(ts, { depth: 0.22, bevelEnabled: false });
        // 顶点色要在 rotateX 之前按「向后距离」取（此时就是 shape 的 y）
        const tp = tailGeo.attributes.position;
        const tc = new Float32Array(tp.count * 3);
        const tA = MB.wing.color.clone(), tB = MB.tip.color.clone(), tC = new THREE.Color();
        for (let i = 0; i < tp.count; i++) {
          tC.copy(tA).lerp(tB, THREE.MathUtils.smoothstep(tp.getY(i), 0.55, 1.70));
          tc[i * 3] = tC.r; tc[i * 3 + 1] = tC.g; tc[i * 3 + 2] = tC.b;
        }
        tailGeo.setAttribute('color', new THREE.BufferAttribute(tc, 3));
        tailGeo.rotateX(Math.PI / 2); // +y → +z（向后），挤出厚度 → -y
        tailGeo.translate(0, 0.11, 0);
        const tailMat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: RAMP });
        const tailMesh = part(tailGeo, tailMat, 0.045);
        tailMesh.name = 'tail';
        tailMesh.position.set(0, 0.52, 2.00);
        // 抬 25° 会让尾巴正对追尾相机，直接读成第三片翼；10° 才像尾羽
        tailMesh.rotation.x = -0.17;
        tailMesh.scale.set(0.80, 1, 0.78);
        bird.add(tailMesh);

        // 尾羽壳：扁扇面上再压一层朝后倒的羽片。尾板只有 0.22 厚，羽片
        // 浮 1~2cm 正好盖住板面；板的缩放/抬升在采样时一并算进去，壳才能
        // 和板严丝合缝，不会从侧面露出来。
        {
          const pts = ts.getPoints();
          const inside = (px, py) => {
            let hit = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
              const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
              if ((yi > py) !== (yj > py)
                && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
            }
            return hit;
          };
          const cos = Math.cos(-0.17), sin = Math.sin(-0.17);
          const rot = (v) => v.set(v.x, v.y * cos - v.z * sin, v.y * sin + v.z * cos);
          const samples = [];
          const P = new THREE.Vector3(), N = new THREE.Vector3(), D = new THREE.Vector3();
          const cc = new THREE.Color();
          // 上下两面各撒一半：上限按「总样本数」卡，否则两面平分后每面只剩一半
          for (let i = 0; i < 3600 && samples.length < 460; i++) {
            const sx = -1.55 + h1(i * 3.7) * 3.1;
            const sy = 0.18 + h1(i * 5.3) * 2.05;
            if (!inside(sx, sy)) continue;
            // 尾板局部（z=0 那面是上表面）→ 鸟局部：缩放、抬 10°、平移
            P.set(sx * 0.80, 0.11, sy * 0.78);
            rot(P); P.y += 0.52; P.z += 2.00;
            N.set(0, 1, 0); rot(N);
            D.set(0, 0, 1); rot(D);
            // 和尾板顶点色同一条「根 tan → 尖青绿」渐变
            cc.copy(MB.wing.color).lerp(MB.tip.color, THREE.MathUtils.smoothstep(sy, 0.55, 1.70));
            const len = 0.26 + h1(i * 1.7) * 0.14;
            const wid = len * (0.48 + h1(i * 2.3) * 0.14);
            samples.push({
              p: P.clone(), n: N.clone(), dir: D.clone(),
              len, wid, col: cc.clone(),
              lift: 0.018, liftJitter: 0.012, twist: 0.45,
            });
            // 尾板同样两面都撒：追尾机位常从下往上看到尾板底面。
            P.set(sx * 0.80, -0.11, sy * 0.78);
            rot(P); P.y += 0.52; P.z += 2.00;
            N.set(0, -1, 0); rot(N);
            samples.push({
              p: P.clone(), n: N.clone(), dir: D.clone(),
              len, wid, col: cc.clone(),
              lift: 0.018, liftJitter: 0.012, twist: 0.45,
            });
          }
          bird.add(buildFeatherShell(samples));
        }
      }

      // 腿：收在腹下
      for (const s of [-1, 1]) {
        const leg = part(new THREE.CylinderGeometry(0.17, 0.17, 1.3, 7), MB.leg, 0.045);
        leg.position.set(0.62 * s, -0.92, 0.75);
        leg.rotation.x = 1.05;
        bird.add(leg);
        birdLegs.push(leg);
      }
    }

    // 鞍毯：鸟背上的一块软垫，把骑手和鸟「绑」在一起。
    // 少了它，人是浮在鸟背上的。
    // 第一版是一块 BoxGeometry——六条硬边、一个纯色，近景就是一截红木头。
    // 现在拆两层：赭红羊毛厚垫 + 深一档的下缘；形状用超椭球压出来，
    // 四条边是软的，球面 UV 正好还能接着用织纹。
    {
      // 把球压成「有厚度的圆角方」：指数 < 1 把中间的面顶出去，
      // 上下变平、四周留一圈软倒角。极点落在垫子正中，正好被骑手盖住。
      const pillowGeo = (rx, ry, rz, segX, segY, ex, ey) => {
        const geo = new THREE.SphereGeometry(1, segX, segY);
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          p.setXYZ(i,
            Math.sign(x) * Math.pow(Math.abs(x), ex) * rx,
            Math.sign(y) * Math.pow(Math.abs(y), ey) * ry,
            Math.sign(z) * Math.pow(Math.abs(z), ex) * rz);
        }
        geo.computeVertexNormals();
        return geo;
      };
      // 绗缝鼓包：做在几何上，不做在贴图上。球面 UV 会把 45° 的格子
      // 顺着经纬线拉成长条纹——试过贴图版，垫子直接读成一块上过清漆的
      // 木头。改成按 xz 平面的菱形格直接掰顶点：缝线压下去 2cm、格心鼓着，
      // toon 那两三档色阶正好把这道起伏切成明暗块。
      const quilt = (geo, S, depth) => {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const u = (x + z) * Math.SQRT1_2, v = (z - x) * Math.SQRT1_2;
          const pu = Math.sin(Math.PI * u / S), pv = Math.sin(Math.PI * v / S);
          const bulge = pu * pu * pv * pv;           // 格心 1，缝线 0
          const len = Math.hypot(x, y, z) || 1;
          const d = depth * (1 - bulge);
          p.setXYZ(i, x - (x / len) * d, y - (y / len) * d, z - (z / len) * d);
        }
        geo.computeVertexNormals();
      };
      // 垂坠：整块布按鸟背的弧度往下弯。平底盘子和「搭在背上的布」之间，
      // 差的就是这一道弯——盘子边缘平伸出去，怎么改都像托盘。
      const drape = (geo, k) => {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), z = p.getZ(i);
          p.setY(i, p.getY(i) - k * (x * x + z * z));
        }
        geo.computeVertexNormals();
      };
      // 茜草红压到深一档：垫子是装备，不是主角。之前那档亮砖红比裙子还跳，
      // 远看第一眼就是那只红圈；压深之后它退到背景层，裙子才站回主位。
      // 不挂贴图：球面 UV 会把任何斜纹顺着纬线拉成一圈一圈，近看就是木纹。
      // 这块面的织物感全部交给几何绗缝。
      const padMat = toon(0x753f34);
      // 垫子：茜草红羊毛。ex 取 0.5 是圆角方，取 0.3 就是砖头。
      // 厚度压到 0.092：原来 0.130 的侧壁是个吹鼓的筒，怎么看都是泳圈。
      // 64×32 是为了接得住绗缝——40×16 顶点间距比缝线间距还宽，压出来只剩几道坑。
      //
      // 平面形状：x 0.90、z 1.20，比裙摆（0.95）窄、比身高出的前后各 0.25 左右。
      // 这样两侧的垫边藏进裙摆，布料落到垫子外面的只有前后两片——
      // 不是套在人身上的一圈，而是压在屁股底下的一张垫子。
      const padGeo = pillowGeo(0.90, 0.092, 1.20, 64, 32, 0.50, 0.62);
      quilt(padGeo, 0.30, 0.026);
      drape(padGeo, 0.05);
      const pad = part(padGeo, padMat, 0.05);
      pad.position.set(0, 0.980, -0.58);
      bird.add(pad);
      saddleParts.push(pad);
      // 底层：同剖面、深一档的薄垫，只比羊毛垫大一圈、矮一截。
      // 试过米色——2 米宽的垫子下面压一圈米白，读成托盘和轮胎；
      // 压深之后就是「厚垫子的下缘」，不抢戏。
      const underGeo = pillowGeo(0.92, 0.052, 1.24, 40, 14, 0.50, 0.62);
      drape(underGeo, 0.05);
      const under = part(underGeo, toon(0x552f27), 0.035);
      under.position.set(0, 0.955, -0.58);
      bird.add(under);
      saddleParts.push(under);
      // 试过在后沿加一道「卷起的布边」：圆柱半悬在垫子轮廓外，
      // 从侧面看就是一根躺着的香蕉。垫子自己的圆角边已经够读了，删掉。

      // 骑手压在马鞍上的接触暗环。人坐得住、布压得下去，全靠接触处那一条暗带；
      // 没有它，人和鞍就是两张叠起来的纸。
      //
      // 形态是「环」不是「圆盘」：裙摆半径 0.87（1.02 × 0.85），圆盘被裙子一盖，
      // 露出来的本来就只有外面一圈；按环来画，边缘才不会在马鞍面上留下一个
      // 莫名其妙的圆。混合用普通 alpha——试过 MultiplyBlending，在这条 HDR
      // 管线里它没按乘法走，整片直接把画面刷成了白块（探针图确认）。
      const seatAOTex = makeCharTex(256, 256, (g, W, H) => {
        g.clearRect(0, 0, W, H);
        const rg = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2);
        rg.addColorStop(0.00, 'rgba(70,54,44,0)');
        rg.addColorStop(0.72, 'rgba(70,54,44,0)');
        rg.addColorStop(0.86, 'rgba(70,54,44,0.62)');
        rg.addColorStop(1.00, 'rgba(70,54,44,0)');
        g.fillStyle = rg;
        g.fillRect(0, 0, W, H);
      });
      // ?noao 关掉，便于 A/B
      if (!new URLSearchParams(location.search).has('noao')) {
        const seatAO = new THREE.Mesh(
          new THREE.PlaneGeometry(2.15, 2.25),
          new THREE.MeshBasicMaterial({
            map: seatAOTex, transparent: true, depthWrite: false,
            polygonOffset: true, polygonOffsetFactor: -4,
          }),
        );
        seatAO.rotation.x = -Math.PI / 2;
        seatAO.position.set(0, 1.108, -0.52);
        bird.add(seatAO);
        saddleParts.push(seatAO);
      }
    }

    // 翅膀：Shape 拉轮廓 + 挤出薄板。后缘做成锯齿，远看就是一圈羽毛尖；
    // 翼尖用顶点色过渡到青绿，不需要第二份几何。
    // 左翼直接 group.scale.x = -1——three 的 WebGLState 会按世界矩阵行列式
    // 翻转正面朝向，所以背面外扩的描边在镜像后依然正确，不用另建镜像几何。
    let wingL, wingR;
    {
      const shape = new THREE.Shape();
      shape.moveTo(0.00, 1.90); // 前缘根
      shape.lineTo(3.60, 1.45); // 前缘中
      shape.lineTo(6.10, 0.30); // 前缘尖
      shape.lineTo(6.95, -1.00); // 翼尖
      // 后缘：沿一条基准曲线生成羽尖/羽缺。旧版只有 5 个大三角，远看是一把
      // 锯齿刀；12 齿、齿深 0.26、齿距 ~0.55 才是「一圈扇贝边」。基准曲线
      // 的六个控制点沿用旧轮廓（中段最鼓），齿深/齿高在基准上下对称展开，
      // 整翼面积基本不变。
      const BASE = [[6.95, -1.05], [6.25, -1.95], [5.20, -2.62], [3.60, -2.88], [2.20, -2.66], [0.90, -2.42], [0.20, -2.24]];
      const baseAt = (x) => {
        for (let i = 1; i < BASE.length; i++) {
          if (x >= BASE[i][0] || i === BASE.length - 1) {
            const [x0, y0] = BASE[i - 1], [x1, y1] = BASE[i];
            const k = THREE.MathUtils.clamp((x - x0) / (x1 - x0), 0, 1);
            return y0 + (y1 - y0) * k;
          }
        }
        return BASE[0][1];
      };
      {
        const TEETH = 12;
        const x0 = 6.60, x1 = 0.55;
        for (let i = 0; i < TEETH; i++) {
          const xa = x0 + (x1 - x0) * (i / TEETH);
          const xb = x0 + (x1 - x0) * ((i + 1) / TEETH);
          const xt = (xa + xb) * 0.5;
          // 羽缺（上提）→ 羽尖（下探）：下探量按齿宽给一点错落
          shape.lineTo(xa, baseAt(xa) + 0.10);
          shape.lineTo(xt, baseAt(xt) - 0.14 - 0.05 * Math.sin(i * 2.1));
          shape.lineTo(xb, baseAt(xb) + 0.10);
        }
      }
      shape.lineTo(0.20, -2.24); // 后缘根
      shape.closePath();

      const wingGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.48, bevelEnabled: false });
      // Shape 的 XY → 世界 XZ：shape.y 变成 -z（机头方向），挤出厚度变成 y
      wingGeo.rotateX(-Math.PI / 2);
      wingGeo.translate(0, -0.24, 0);
      // 沿展向把翼面压成上翘的弧。平板翼在俯视角下就是一块板，
      // 有一点点弧度，明暗台阶才会沿着翼展铺开。
      const wa = wingGeo.attributes.position;
      for (let i = 0; i < wa.count; i++) {
        const x = Math.max(0, wa.getX(i)) / 6.95;
        wa.setY(i, wa.getY(i) + Math.pow(x, 1.9) * 1.35);
      }
      wa.needsUpdate = true;
      wingGeo.computeVertexNormals();

      const wp = wingGeo.attributes.position;
      const wcol = new Float32Array(wp.count * 3);
      const cA = MB.wing.color.clone(), cB = MB.tip.color.clone();
      const cTmp = new THREE.Color();
      for (let i = 0; i < wp.count; i++) {
        // 展向：翼根 tan → 翼尖青绿
        cTmp.copy(cA).lerp(cB, THREE.MathUtils.smoothstep(wp.getX(i), 4.4, 6.6));
        // 弦向暗部：单色平板在俯视角下整面同一个光照台阶，读成纸片。
        // 后缘压一档（z 越大越靠后），翼面才有「厚度」和羽毛层。
        const zk = THREE.MathUtils.smoothstep(wp.getZ(i), 0.1, 2.4);
        cTmp.multiplyScalar(1.0 - zk * 0.26);
        wcol[i * 3] = cTmp.r;
        wcol[i * 3 + 1] = cTmp.g;
        wcol[i * 3 + 2] = cTmp.b;
      }
      wingGeo.setAttribute('color', new THREE.BufferAttribute(wcol, 3));
      // ── 羽毛：画进贴图，不摆贴片 ──────────────────────────────
      // 试过在翼面上叠一层羽片几何：翼面是 Shape 挤出的，顶面被三角化成若干
      // 大三角形，羽片平面和底下三角面的法线差十几度，toon 分段把同一块翼面
      // 劈成两档亮度；羽片间露出的缝就变成一排浅色虚线（品红探针 A/B 实拍确认）。
      // 画进贴图里，线条永远跟着翼面走，还能画出羽轴、羽缘和叠压感，零 z-fighting。
      // UV 由 ExtrudeGeometry 的 WorldUVGenerator 给，uv = 形状坐标 (x, y)，
      // 所以纹理用 repeat/offset 把「展向 0~6.95 / 弦向 -2.86~1.90」归一化。
      const featherTex = (() => {
        // 1024 → 2048：1600 宽的成片里翼面只有三百来像素，1024 贴图已经够用；
        // 拉到 2048 是为了长焦近景（竖屏路线 / 玩家拉近）——羽轴和羽枝要经得起
        // 两倍放大。代价只是一张 8MB 的 canvas 纹理。
        const W = 2048, H = 1024;
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const g2 = cv.getContext('2d');
        g2.fillStyle = '#ffffff';
        g2.fillRect(0, 0, W, H);
        // 展向每单位 294px、弦向每单位 215px：两个方向比例不同，画的时候要各自换算，
        // 否则椭圆会变成横向拉长的「眼睛」。
        const SX = W / 6.95, SY = H / 4.76;
        // 固定哈希：羽片的宽窄/色温抖动必须可复现，?shot 截图才能逐帧对比。
        const h1 = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
        const LEAD = [[0, 1.90], [1.6, 1.70], [3.55, 1.46], [5.05, 0.81], [6.25, 0.18], [6.95, -0.60]];
        const TRAIL = [[0, -2.24], [1.6, -2.66], [3.55, -2.86], [5.05, -2.70], [6.25, -1.32], [6.95, -1.00]];
        const at = (tab, x) => {
          for (let i = 1; i < tab.length; i++) {
            if (x <= tab[i][0] || i === tab.length - 1) {
              const [x0, y0] = tab[i - 1], [x1, y1] = tab[i];
              return y0 + (y1 - y0) * THREE.MathUtils.clamp((x - x0) / (x1 - x0), 0, 1);
            }
          }
          return tab[0][1];
        };
        const feather = (x, y, len, wid, rot, fill, line, seed = 0) => {
          const L = len * SY, Wd = wid * SX;
          // 羽片轮廓：底部收在一点、中段最宽、顶端再收成羽尖
          const path = () => {
            g2.beginPath();
            g2.moveTo(0, 0);
            g2.quadraticCurveTo(Wd * 0.62, L * 0.40, 0, L);
            g2.quadraticCurveTo(-Wd * 0.62, L * 0.40, 0, 0);
            g2.closePath();
          };
          g2.save();
          g2.translate(x * SX, (1.90 - y) * SY);
          g2.rotate(rot);
          // 羽片下面垫一道偏移阴影：羽片之间才会互相「压」出层次
          g2.save();
          g2.translate(4, 10);
          path();
          g2.fillStyle = 'rgba(96,84,58,0.16)';
          g2.fill();
          g2.restore();
          path();
          g2.fillStyle = fill;
          g2.fill();
          // 羽片内的明暗：基部压暗、中段透白、羽尖再收一点——一片羽要读成
          // 「圆柱形羽片」而不是「贴纸」，靠的就是这一道沿羽长的渐变。
          const grad = g2.createLinearGradient(0, 0, 0, L);
          grad.addColorStop(0.00, 'rgba(118,100,70,0.16)');
          grad.addColorStop(0.35, 'rgba(118,100,70,0.03)');
          grad.addColorStop(0.62, 'rgba(255,255,255,0.10)');
          grad.addColorStop(1.00, 'rgba(132,116,88,0.10)');
          g2.fillStyle = grad;
          g2.fill();
          // 片间色温抖动：暖/冷各一半，幅度压在 ±2 色阶内，远看是绒不是斑点
          const j = h1(seed * 7.13 + 3.37);
          g2.fillStyle = j > 0.5
            ? `rgba(255,250,238,${(0.05 + (j - 0.5) * 0.14).toFixed(3)})`
            : `rgba(214,224,238,${(0.04 + (0.5 - j) * 0.10).toFixed(3)})`;
          g2.fill();
          // 羽枝：沿羽片中线两侧的细斜纹。只在近景可见，远看平均进羽片色。
          g2.strokeStyle = 'rgba(120,106,78,0.07)';
          g2.lineWidth = 1.2;
          for (let s = 0.10; s < 0.92; s += 0.11) {
            const bx = 2 * (1 - s) * s * Wd * 0.62;
            const by = 2 * (1 - s) * s * L * 0.40 + s * s * L;
            g2.beginPath(); g2.moveTo(0, by); g2.lineTo(bx * 0.92, by + L * 0.022); g2.stroke();
            g2.beginPath(); g2.moveTo(0, by); g2.lineTo(-bx * 0.92, by + L * 0.022); g2.stroke();
          }
          // 羽轴：从基部到近羽尖的一道亮线
          g2.beginPath();
          g2.moveTo(0, L * 0.02);
          g2.lineTo(0, L * 0.93);
          g2.strokeStyle = 'rgba(255,255,255,0.24)';
          g2.lineWidth = 2.4;
          g2.stroke();
          // 羽片外缘：暗线压住轮廓（羽枝/羽轴已经把路径换掉了，得重新描一遍）
          path();
          g2.lineWidth = 5.2;
          g2.strokeStyle = line;
          g2.stroke();
          g2.restore();
        };
        // 长飞羽：从近前缘一路铺到后缘，按展向张成扇形。
        // 鸟翼的辨识度来自「一束平行长羽 + 一圈扇贝边」，不是「三排叠瓦鳞片」——
        // 叠瓦短羽画出来是鱼鳞/网兜，远看完全不像翅膀。
        // 从左往右画，后画的盖住前一片的右缘，天然就有了压叠顺序。
        const N = 16;
        for (let i = 0; i < N; i++) {
          const t = i / (N - 1);
          const x = 0.22 + t * 6.0;
          const lead = at(LEAD, x), trail = at(TRAIL, x);
          const ch = lead - trail;
          const k = 1 - 0.30 * t;                        // 外段弦长收缩
          const jw = (h1(i + 17) - 0.5) * 0.03;          // 羽宽抖动
          const jr = (h1(i + 29) - 0.5) * 0.05;          // 羽向抖动
          feather(x, lead - ch * 0.02, ch * 0.82 * k,
            0.30 * (1 - 0.15 * t) + jw, 0.05 + t * 0.55 + jr,
            i % 2 ? '#f7f4ea' : '#fbf8f0', '#c8c0ab', i + 1);
        }
        // 中覆羽：长羽羽根上再压一层，翼面中段才有「层」而不是一张大扇子
        for (let i = 0; i < 9; i++) {
          const t = i / 8;
          const x = 0.35 + t * 4.1;
          const lead = at(LEAD, x), trail = at(TRAIL, x);
          const ch = lead - trail;
          feather(x, lead - ch * 0.04, ch * 0.40, 0.32 + (h1(i + 41) - 0.5) * 0.03,
            0.05 + t * 0.30, '#fbf7ee', '#d2cab6', i + 30);
        }
        // 肩部小覆羽：只在翼根那一段加一层短的，压住长羽的羽根——
        // 整翼都铺短羽会回到「鳞片」的读法
        for (let i = 0; i < 6; i++) {
          const t = i / 5;
          const x = 0.55 + t * 2.55;
          const lead = at(LEAD, x), trail = at(TRAIL, x);
          const ch = lead - trail;
          feather(x, lead - ch * 0.03, ch * 0.27, 0.34, 0.06 + t * 0.22,
            '#fdfbf6', '#d7d1c0', i + 60);
        }
        // 翼尖青绿走顶点色（见 wingGeo 的 color 属性）：试过画进贴图，
        // 但挤出的侧壁 UV 不按世界 x 走，翼面上会多出一块硬边矩形色块，
        // 比原来的三角台阶更扎眼，退回顶点色。
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.repeat.set(1 / 6.95, 1 / 4.76);
        tex.offset.set(0, 2.86 / 4.76);
        tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return tex;
      })();

      // 翅膀**不挂**逆光镶边：翼面是两大块近乎侧对镜头的平面，
      // 整片都满足 N⊥V，镶边会把 tan 渐变洗成白纸，鸟的形体反而丢了。
      // 镶边只给有曲率的形体（头/身/骑手），那里它才真的像「一圈边光」。
      const wingMat = new THREE.MeshToonMaterial({
        color: 0xffffff, vertexColors: true, gradientMap: RAMP, map: featherTex,
      });
      // 遮罩按顶点色的冷色程度给：翼根 tan（g−r 为负）只吃 30% 底量，
      // 向翼尖过渡到青绿（g−r ≈ 0.2）满量。整面翼在掠射时都会偏光，
      // 但羽根不会跟着泛紫。
      addSheen(wingMat, 0.75, 'mix(0.30, 1.0, smoothstep(0.0, 0.12, vColor.g - vColor.r))');

      // 初级飞羽：翼尖外伸的五根「手指」。
      // 这是整只鸟最省力也最有效的辨识线索——一片光滑的板永远像滑翔翼，
      // 指尖分出几根错落的羽，剪影立刻变成鸟。
      // 五根而不是四根：中间三根最长、外缘两根收短，尾端才读成一把「扇」，
      // 四根等长时远看像钉耙。每根中段沿展开方向弯 0.14~0.2，直三角是钉子，
      // 带弧度的羽片在追尾机位才立得起来。
      // [根 x, 根 y, 尖 x, 尖 y, 根宽, 弯度]
      // 羽尖的展向（x）间距必须拉匀：两根羽尖 x 挨在一起时，追尾机位里
      // 它们会糊成一片「蹼」，五根反而比四根更不像手指。
      // 提到 IIFE 外面：后面的羽片壳要沿这五个形状撒羽，得共用同一份轮廓。
      const PRIM_SPEC = [
        [6.80, -1.12, 8.10, -1.42, 0.54, 0.10],
        [6.48, -1.62, 7.62, -2.30, 0.70, 0.16],
        [6.06, -2.02, 7.10, -3.00, 0.74, 0.18],
        [5.56, -2.40, 6.52, -3.58, 0.66, 0.16],
        [5.10, -2.68, 5.92, -3.90, 0.48, 0.12],
      ];
      const primShapes = PRIM_SPEC.map(([ax, ay, bx, by, w0, bend]) => {
        const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
        const nx = -dy / L, ny = dx / L;
        // 两侧从羽根经控制点收到羽尖：控制点同时带「宽度」和「弯度」两个
        // 偏移量，弯度沿同一侧法线叠在宽度上，羽片就整体朝展开方向弓出去。
        const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
        const sh = new THREE.Shape();
        sh.moveTo(ax + nx * w0, ay + ny * w0);
        sh.quadraticCurveTo(mx + nx * (w0 + bend), my + ny * (w0 + bend), bx, by);
        sh.quadraticCurveTo(mx + nx * (bend - w0), my + ny * (bend - w0), ax - nx * w0, ay - ny * w0);
        sh.closePath();
        return sh;
      });
      const primGeo = (() => {
        const g = new THREE.ExtrudeGeometry(primShapes, { depth: 0.16, bevelEnabled: false });
        g.rotateX(-Math.PI / 2);
        g.translate(0, -0.16, 0);
        // 和翼面同一条展向弧，否则飞羽会和翼尖错开一截
        // 弧只做到翼尖为止（clamp）。fly-past 6.95 继续套这条公式，
        // 斜率会飙到 2.5 以上，羽片被立成侧壁、法线背光，读起来就是几根黑爪子。
        const pa = g.attributes.position;
        for (let i = 0; i < pa.count; i++) {
          const k = THREE.MathUtils.clamp(pa.getX(i) / 6.95, 0, 1);
          pa.setY(i, pa.getY(i) + Math.pow(k, 1.9) * 1.35);
        }
        pa.needsUpdate = true;
        g.computeVertexNormals();
        // UV 重排：ExtrudeGeometry 默认拿 shape 坐标当 UV，五根羽会各自
        // 落在贴图的不同角落，什么都对不上。这里按「离哪根羽轴最近」把
        // 每个顶点投到那根羽的局部坐标：u = 羽根→羽尖，v = 横向 0..1。
        // 羽面就有一张顺着羽轴走的羽枝贴图，掠射角下光板也不会发玻璃。
        const ua = g.attributes.uv;
        for (let i = 0; i < pa.count; i++) {
          const vx = pa.getX(i), vy = -pa.getZ(i);   // shape 的 y = world -z
          let bestF = 0, bestD = Infinity;
          for (let f = 0; f < PRIM_SPEC.length; f++) {
            const [ax2, ay2, bx2, by2] = PRIM_SPEC[f];
            const dx = bx2 - ax2, dy = by2 - ay2, L2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((vx - ax2) * dx + (vy - ay2) * dy) / L2));
            const d = Math.hypot(vx - (ax2 + dx * t), vy - (ay2 + dy * t));
            if (d < bestD) { bestD = d; bestF = f; }
          }
          const [ax2, ay2, bx2, by2, w02] = PRIM_SPEC[bestF];
          const dx = bx2 - ax2, dy = by2 - ay2, L = Math.hypot(dx, dy) || 1;
          const along = ((vx - ax2) * dx + (vy - ay2) * dy) / (L * L);
          const lat = ((vx - ax2) * (-dy / L) + (vy - ay2) * (dx / L)) / (w02 || 1);
          ua.setXY(i, THREE.MathUtils.clamp(along, 0, 1), THREE.MathUtils.clamp(lat * 0.5 + 0.5, 0, 1));
        }
        ua.needsUpdate = true;
        return g;
      })();
      // 指羽贴图：白底 + 偏暗的羽枝 + 提亮的羽轴。乘在青色基色上，
      // 近看是一根羽毛而不是一块塑料；均值贴着白色，远看不改大色块。
      // 羽片壳是平的，掠射角下会缩成一条边——板面自己带纹，这个角度
      // 才不至于又回到「玻璃板」。
      const primTex = (() => {
        const cv = document.createElement('canvas');
        cv.width = 256; cv.height = 128;
        const g2 = cv.getContext('2d');
        g2.fillStyle = '#ffffff';
        g2.fillRect(0, 0, 256, 128);
        // 羽枝：从羽轴斜着扫向羽尖
        for (let x = -18; x < 280; x += 7) {
          for (const s of [-1, 1]) {
            g2.beginPath();
            g2.moveTo(x, 64);
            g2.lineTo(x + 15, 64 + s * 62);
            g2.strokeStyle = 'rgba(84,110,104,0.18)';
            g2.lineWidth = 2.2;
            g2.stroke();
          }
        }
        // 羽轴：一条横贯的浅亮线（u 从羽根到羽尖）
        g2.strokeStyle = 'rgba(255,255,255,0.85)';
        g2.lineWidth = 5;
        g2.beginPath(); g2.moveTo(0, 64); g2.lineTo(256, 64); g2.stroke();
        // 羽根压一点、羽尖提亮
        const grd = g2.createLinearGradient(0, 0, 256, 0);
        grd.addColorStop(0, 'rgba(0,0,0,0.10)');
        grd.addColorStop(0.85, 'rgba(0,0,0,0)');
        grd.addColorStop(1, 'rgba(255,255,255,0.18)');
        g2.fillStyle = grd;
        g2.fillRect(0, 0, 256, 128);
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return tex;
      })();
      // 初级飞羽是整只鸟结构色最该出手的地方：细长、曲面，镜头一掠就整根
      // 翻色，和蜂鸟「指尖闪一下」的读法一致。整根都染，不套遮罩。
      // 基色必须压到翼尖的同一种青（MB.tip）：早先那档浅薄荷在正午光下
      // 被提成近白，五根指羽和身后的深青翼膜像两个部件。镶边强度也从
      // 1.0 收到 0.65——薄板整根泛光会把青色再洗亮一档，又离开翼尖了。
      const primMat = addSheen(toonC(0x4b8d82, { map: primTex }), 0.65, '1.0');

      // ── 翼面羽片壳 ────────────────────────────────────────────
      // 铺满翼面试过两版，都不行，原因不是「平板做不了羽片」：
      //  · 采样按 y=±0.24 的平板给，忘了翼面沿展向有 1.35 内凹弧 → 整片
      //    埋进板下面；
      //  · y 改对之后，内凹弧的斜面上羽片和板面共面，而追尾机位是掠着
      //    翼面看的——品红探针里每片只剩一条几像素的细划痕，叠四排也只是
      //    把翼面磨毛，出不了层次。
      // 能立住的是**后缘**：羽片沿法线后倾、羽尖抬离板面，从任何角度都在
      // 轮廓外多出一圈真正的绒边。翼背中段交给下面的随机覆羽层，
      // 四周的挤出侧壁交给轮廓绒边，翼腹另铺一层朝下的短羽。
      const wingShellSamples = (() => {
        const pts = shape.getPoints();
        const inside = (px, py) => {
          let hit = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
            if ((yi > py) !== (yj > py)
              && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
          }
          return hit;
        };
        // 几何本身把展向弧 clamp 在翼尖（x=6.95）：初级飞羽伸到 8.1，
        // 不 clamp 的话解析高度比实际高出 0.4，指尖的羽片全悬在空中。
        const arc = (x) => Math.pow(Math.min(Math.max(0, x), 6.95) / 6.95, 1.9) * 1.35;
        const slope = (x) => (x <= 0 ? 0
          : 1.35 * 1.9 / 6.95 * Math.pow(Math.min(x, 6.95) / 6.95, 0.9));
        // 羽片配色必须和翼板顶点色走同一条展向过渡（板面 4.4 开始转青、
        // 6.6 全青）。早先羽片晚转、只掺 85%，翼尖的青膜被一层奶油色
        // 盖住，远看整片翼背都是黄的。提亮也只给 tan 段——青段乘 1.3
        // 会发白，反而更像掉色；后缘压一档同理，和板面共用一套。
        const tipK = (x) => THREE.MathUtils.smoothstep(x, 4.4, 6.6);
        const wingCol = (x, z, bright) => {
          const k = tipK(x);
          cc.copy(MB.wing.color).lerp(MB.tip.color, k);
          cc.multiplyScalar(1 + (1 - k) * (bright - 1));
          cc.multiplyScalar(1 - THREE.MathUtils.smoothstep(z, 0.1, 2.4) * 0.26);
          return cc;
        };
        // 顶面的真实高度。翼面是 Shape 挤出的粗三角剖分：阵向弧只写在
        // 三个角顶点上，一个三角面能从翼根一直铺到翼尖——面内是**平面**，
        // 中段比解析的 0.24+arc(x) 能高出 0.2。按解析高度锚羽片，整片
        // 埋进板下面（品红探针只剩两条边漏出来的几撮）。这里把顶面三角形
        // 收出来，按 (x,z) 重心插值取真实 y，羽根才贴在看得见的那层面上。
        const topTris = (() => {
          const gp = wingGeo.attributes.position, ix = wingGeo.index;
          const out = [];
          const triN = (ix ? ix.count : gp.count) / 3;
          for (let t = 0; t < triN; t++) {
            const a = ix ? ix.getX(t * 3) : t * 3;
            const b = ix ? ix.getX(t * 3 + 1) : t * 3 + 1;
            const c = ix ? ix.getX(t * 3 + 2) : t * 3 + 2;
            const ax = gp.getX(a), ay = gp.getY(a), az = gp.getZ(a);
            const bx = gp.getX(b), by = gp.getY(b), bz = gp.getZ(b);
            const cx = gp.getX(c), cy = gp.getY(c), cz = gp.getZ(c);
            const ux = bx - ax, uy = by - ay, uz = bz - az;
            const vx = cx - ax, vy = cy - ay, vz = cz - az;
            const ny = uz * vx - ux * vz;
            const nl = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1;
            if (ny / nl < 0.5) continue;      // 只要朝上的那一面
            out.push([ax, ay, az, bx, by, bz, cx, cy, cz]);
          }
          return out;
        })();
        const surfaceY = (x, z) => {
          for (let i = 0; i < topTris.length; i++) {
            const t = topTris[i];
            const ax = t[0], az = t[2], bx = t[3], bz = t[5], cx = t[6], cz = t[8];
            const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
            if (Math.abs(d) < 1e-6) continue;
            const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
            const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
            const l3 = 1 - l1 - l2;
            if (l1 >= -1e-4 && l2 >= -1e-4 && l3 >= -1e-4) {
              return l1 * t[1] + l2 * t[4] + l3 * t[7];
            }
          }
          return 0.24 + arc(x);              // 兜底：剖分边界漏点
        };
        // [弦向比例 0=前缘 1=后缘, 根数, 基准长度, 宽/长, 浮起, 法线后倾]
        // 后倾 = 法线往 -z 侧倒：羽片平面就沿 +z 翘起，羽尖离板面，
        // 掠射角下才不会被压成划痕。浮起要够抵消半片羽被压下去的量。
        // 后缘用两排错开：单排时羽片根部在板上虽然重叠，羽尖各飞各的，
        // 剪影上就成了一排等距的锯齿缺口。内排短一档、错半格填缝，
        // 外面那排才是真正的轮廓，合起来是连续的绒边而不是梳子。
        const ROWS = [
          // 前缘一排短绒：覆羽的撒点锚点被「沿羽向推半片」了，前缘那一条
          // 只有羽根侧面擦过，俯视时先露出一道板色。这里补一排贴着前缘的
          // 短羽，羽片朝后伏，前缘才有连续的轮廓。
          [0.06, 28, 0.30, 0.52, 0.040, 0.10],
          [0.52, 24, 0.44, 0.54, 0.050, 0.12],
          [0.90, 30, 0.60, 0.46, 0.072, 0.26],
          [0.99, 34, 0.84, 0.38, 0.088, 0.34],
        ];
        const samples = [];
        const P = new THREE.Vector3(), N = new THREE.Vector3(), D = new THREE.Vector3(0, 0, 1);
        const cc = new THREE.Color();
        let seed = 0;
        for (const [k, nRow, len0, wRat, lift0, tilt] of ROWS) {
          for (let i = 0; i < nRow; i++) {
            // 展向 0.45 → 6.72 均布；每片再错开一点，相邻排不会排成竖线
            const x = 0.45 + ((i + 0.5 + (h1(seed * 1.3) - 0.5) * 0.6) / nRow) * 6.27;
            // 弦向：前缘固定 z=-1.90，后缘跟着锯齿曲线走
            const zFront = -1.90, zBack = -baseAt(x);
            const z = zFront + (zBack - zFront) * k + (h1(seed * 2.7) - 0.5) * 0.20;
            if (!inside(x, -z)) { seed++; continue; }
            const s = slope(x), y = surfaceY(x, z);
            N.set(-s, 1, -tilt).normalize();   // 顶面法线 + 后倾
            P.set(x, y, z);
            // 和翼板顶点色同一条「根 tan → 尖青绿」+「后缘压一档」
            // 比翼板的顶点色晚一点、少一点地掺青：羽片浮在板面上，跟着
            // 板面在 4.4 就转青会先于底下的贴图变绿，翼尖读成一条苔痕。
            wingCol(x, z, 1.0);
            const len = len0 * (0.88 + h1(seed * 1.7) * 0.24);
            samples.push({
              p: P.clone(), n: N.clone(), dir: D.clone(),
              len, wid: len * (wRat + h1(seed * 2.3) * 0.10),
              col: cc.clone(),
              lift: lift0, liftJitter: 0.010, twist: 0.30,
            });
            seed++;
          }
        }
        // ── 覆羽层：铺满翼背 ──────────────────────────────────────
        // 上面那几排只管轮廓。翼面本身是一块平板，贴图上的羽枝在中近景
        // 还是读成「一块画了花纹的木板」——身体是一层叠一层的短羽，翼面
        // 一马平川，俯视时最扎眼的就是这层落差。这里整片铺满。
        //
        // 点位用**随机撒**，不打格子：按行排（哪怕隔行错半格）在俯视
        // 下会连成一张规整的菱形网，像压花皮革而不像毛。白噪声撒 1200
        // 片、片长 0.34 时覆盖率达到 4 倍，看不出洞，也看不出格。
        //
        // 羽片必须斜着立在板上：平铺的羽片和板面共面，深度测试里九成
        // 被吃掉（品红探针只剩零星划痕），法线给多少抖动都没用。每片
        // 绕前缘翘 0.28~0.58，前半片压进板里、后半片像瓦一样浮起，
        // 羽尖离板 0.1 上下——掠射角下也有厚度。
        // 0.38 而不是 0.32：0.32 的覆羽之间留缝，缝隙露出冷色底板，
        // 近景读成一张网格；加大一档让相邻羽片互相压住，板色只在深处透。
        const COVER = { n: 3400, tries: 18000, x0: 0.12, x1: 6.84, len: 0.38 };
        let cover = 0;
        for (let i = 0; i < COVER.tries && cover < COVER.n; i++) {
          const x = COVER.x0 + h1(i * 3.1 + 11) * (COVER.x1 - COVER.x0);
          const zFront = -1.90, zBack = -baseAt(x);
          const z = zFront + h1(i * 7.7 + 23) * (zBack - zFront);
          if (!inside(x, -z)) continue;
          const s = slope(x);
          const t = 0.24 + h1(i * 3.7 + 5) * 0.26;
          N.set(-s + (h1(i * 4.3 + 7) - 0.5) * 0.26, 1, -t).normalize();
          // 比翼板底色亮一档：同色系的平面羽片叠在平面上等于没叠，
          // 只有明度差能把「片」从「板」里拉出来。但 1.30 在近景里是一片
          // 白叶片撒在青底上，像碎瓷；1.14 加 ±5% 的逐片色温抖动，
          // 羽片之间才有绒面该有的细落差，而不是一张亮度完全一致的网格。
          wingCol(x, z, 1.14 * (0.95 + h1(i * 9.1 + 31) * 0.10));
          const len = COVER.len * (0.78 + h1(i * 1.7 + 3) * 0.44);
          // 羽尖略有散开（不是一排排平行线），远看才像绒
          const dv = new THREE.Vector3((h1(i * 5.1 + 9) - 0.5) * 0.40, 0, 1).normalize();
          // 羽片几何是**以中心为锚**的：把锚点沿羽向推半个羽长，羽根才落在
          // 撒点上、整根朝后上方翘出去。不推的话锚点在撒点上，斜立之后只剩
          // 羽尖一截露在板外，近看是一排排锯齿状的碎点，根本不像毛。
          P.set(x, surfaceY(x, z), z).addScaledVector(dv, len * 0.5);
          samples.push({
            p: P.clone(), n: N.clone(), dir: dv,
            len, wid: len * (0.58 + h1(i * 2.3 + 13) * 0.14),
            col: cc.clone(),
            lift: 0.050, liftJitter: 0.012, twist: 0.22,
          });
          cover++;
        }
        // ── 翼腹覆羽 ──────────────────────────────────────────────
        // 底面和顶面只差一个挤出厚度，高度直接减 0.48；法线朝下、绕前缘
        // 翘的方向也反过来（后倾要给 -z，羽尖才往板外垂）。翼腹只在滚转
        // 时露脸，但那一露就是整片光板——和翼背是同一种「板」的读法。
        const UNDER = { n: 2200, tries: 12000, x0: 0.12, x1: 6.84, len: 0.30 };
        let under = 0;
        for (let i = 0; i < UNDER.tries && under < UNDER.n; i++) {
          const x = UNDER.x0 + h1(i * 2.9 + 31) * (UNDER.x1 - UNDER.x0);
          const zFront = -1.90, zBack = -baseAt(x);
          const z = zFront + h1(i * 6.1 + 47) * (zBack - zFront);
          if (!inside(x, -z)) continue;
          const s = slope(x);
          const t = 0.24 + h1(i * 4.9 + 19) * 0.26;
          N.set(s + (h1(i * 2.7 + 61) - 0.5) * 0.22, -1, -t).normalize();
          wingCol(x, z, 1.0);
          const len = UNDER.len * (0.78 + h1(i * 1.3 + 71) * 0.44);
          const dv = new THREE.Vector3((h1(i * 5.7 + 83) - 0.5) * 0.40, 0, 1).normalize();
          P.set(x, surfaceY(x, z) - 0.48, z).addScaledVector(dv, len * 0.5);
          samples.push({
            p: P.clone(), n: N.clone(), dir: dv,
            len, wid: len * (0.58 + h1(i * 3.3 + 95) * 0.14),
            col: cc.clone(),
            lift: 0.045, liftJitter: 0.012, twist: 0.22,
          });
          under++;
        }
        // ── 轮廓绒边 ──────────────────────────────────────────────
        // 翼板是挤出体，四周有一圈 0.48 高的平滑侧壁：俯视时读成一条硬
        // 轮廓线，压坡时就是一堵光板墙。鸟翼的边缘本来全是羽尖，没有墙。
        // 沿外轮廓撒半立羽片：羽面贴着侧壁（法线朝外），羽长顺着轮廓
        // 走——前缘、翼尖、后缘齿都各自沿自己的边，才不会拧成花。
        // 侧壁高 0.48，羽宽约 0.2，三层错开才盖得满。
        // 另外顶面和底面各加一排**平躺**的外沿羽：侧壁那几层立面朝外，
        // 俯视/仰视时只看到一条薄边，轮廓仍是硬切线；外沿这排躺着、
        // 羽尖越过轮廓一撮，剪影才有真正的毛边。
        {
          const nPts = pts.length;
          const OUT2 = new THREE.Vector2();
          for (let i = 0; i < nPts; i++) {
            const a = pts[i], b = pts[(i + 1) % nPts];
            const ex = b.x - a.x, ey = b.y - a.y;
            const el = Math.hypot(ex, ey);
            if (el < 1e-4) continue;
            OUT2.set(-ey / el, ex / el);
            const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
            // 多边形绕向不靠猜：中点往外探一步，探到里面就翻过来
            if (inside(mx + OUT2.x * 0.05, my + OUT2.y * 0.05)) OUT2.multiplyScalar(-1);
            // 世界坐标的外法线（shape.y → world -z）
            const outX = OUT2.x, outZ = -OUT2.y;
            const steps = Math.max(1, Math.round(el / 0.15));
            for (let k = 0; k < steps; k++) {
              const f = (k + 0.5) / steps;
              const x = a.x + ex * f, z = -(a.y + ey * f);
              if (x < 0.30) continue;              // 翼根埋在身体里
              // 羽流顺轮廓走，且统一朝后：世界切向的 z 分量为负就翻转
              let tx = ex / el, tz = -ey / el;
              if (tz < 0) { tx = -tx; tz = -tz; }
              const dv = new THREE.Vector3(
                tx + (h1(i * 7.1 + k * 2.3) - 0.5) * 0.18,
                -0.06 + h1(i * 5.9 + k * 4.7) * 0.10,
                tz,
              ).normalize();
              const yTop = 0.24 + arc(x);
              // 侧壁高 0.48，羽片是两头尖的梭形（中段最宽、两端收成点），
              // 理论宽度盖不住整条墙——两层必留一道中缝。三层错开，
              // 各层宽度再放宽一档，墙才从顶到底都是毛。
              for (let tier = 0; tier < 3; tier++) {
                const hh = h1(i * 13.7 + k * 3.9 + tier * 91.1);
                N.set(outX + (hh - 0.5) * 0.12, -0.18, outZ + (h1(i * 9.3 + k + tier * 41) - 0.5) * 0.12).normalize();
                const len = 0.30 + hh * 0.14;
                wingCol(x, z, 0.97);
                P.set(x, yTop - 0.07 - tier * 0.165, z);
                samples.push({
                  p: P.clone(), n: N.clone(), dir: dv,
                  len, wid: len * (0.58 + h1(i * 4.1 + k * 1.7 + tier * 7) * 0.16),
                  col: cc.clone(),
                  lift: 0.020, liftJitter: 0.008, twist: 0.24,
                });
              }
              // 顶面（face=0）和底面（face=1）各一排平躺外沿羽
              for (let face = 0; face < 2; face++) {
                const down = face === 1;
                const hh = h1(i * 17.3 + k * 5.1 + face * 133.7);
                const len = 0.30 + hh * 0.14;
                // 羽流往外 + 往后。前缘的外法线朝前，两者相消后仍朝外，
                // 羽尖压在轮廓上，读成一撮被风吹回来的绒毛。
                const dv2 = new THREE.Vector3(
                  outX + (h1(i * 6.3 + k * 3.3 + face * 17) - 0.5) * 0.16,
                  down ? -0.06 : 0.03,
                  outZ + 0.45,
                ).normalize();
                // 羽面法线朝上（底面朝下）再往板外偏一点：整片贴着板沿
                // 往外淌，羽尖垂过侧壁，俯视时才有越出轮廓的毛尖。
                N.set(outX * 0.35, down ? -1 : 1, outZ * 0.35).normalize();
                wingCol(x, z, down ? 0.95 : 1.02);
                // 中心往板内缩，羽尖只探出约 len/4——探太多会变成一圈锯齿
                const inset = len * 0.25;
                P.set(
                  x - outX * inset, down ? yTop - 0.488 : yTop + 0.008, z - outZ * inset,
                );
                samples.push({
                  p: P.clone(), n: N.clone(), dir: dv2,
                  len, wid: len * (0.58 + h1(i * 3.7 + k * 2.9 + face * 23) * 0.18),
                  col: cc.clone(),
                  lift: 0.012, liftJitter: 0.006, twist: 0.30,
                });
              }
            }
          }
        }
        // ── 初级飞羽（指尖五根）的羽片壳 ──────────────────────────
        // 翼背已经铺满短羽，指尖这五根还是五片光滑的挤出板：近看像五根
        // 塑料指套，表面一道纹都没有，颜色又比翼尖亮一档，和青色翼膜
        // 完全脱节。顶面、底面各铺一层顺羽轴的小羽片，再沿每根的轮廓
        // 加一圈越过边缘的外沿羽，指尖才读成「长飞羽」而不是「手套」。
        // 颜色不套 wingCol 的展向渐变：这五根本身就该是青色，羽片和
        // primMat 同一个基色，只做明度抖动，近看才是同一根羽上的毛。
        {
          const IN = new THREE.Vector2();
          for (let fi = 0; fi < PRIM_SPEC.length; fi++) {
            const [ax, ay, bx, by] = PRIM_SPEC[fi];
            const poly = primShapes[fi].getPoints();
            const inPoly = (px, py) => {
              let hit = false;
              for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
                if ((yi > py) !== (yj > py)
                  && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
              }
              return hit;
            };
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const q of poly) {
              minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
              minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
            }
            // 羽轴方向：shape 的 y 在世界里是 -z
            const aL = Math.hypot(bx - ax, by - ay) || 1;
            const ux = (bx - ax) / aL, uz = -(by - ay) / aL;
            const teal = (hh) => cc.copy(MB.tip.color).multiplyScalar(0.92 + hh * 0.18);
            // 顶面 / 底面：撒点铺羽。指羽只有 0.16 厚，两面各来一层，
            // 滚转时露出的底面才不会又变回光板。羽片必须比翼背那层更细：
            // 指羽本身只有一米多长，用 0.3 的羽片会把它整根吞掉，五个
            // 指瓣糊成一个绒球，剪影上「手」的读法就没了。
            for (let i = 0; i < 220; i++) {
              const px = minX + h1(i * 2.3 + fi * 17.1) * (maxX - minX);
              const py = minY + h1(i * 4.7 + fi * 31.7) * (maxY - minY);
              if (!inPoly(px, py)) continue;
              const wz = -py;
              for (let face = 0; face < 2; face++) {
                const down = face === 1;
                const hh = h1(i * 5.9 + fi * 7.3 + face * 41.3);
                const len = 0.13 + hh * 0.07;
                const dv = new THREE.Vector3(
                  ux + (h1(i * 3.1 + fi + face * 11) - 0.5) * 0.24,
                  down ? -0.05 : 0.04,
                  uz + (h1(i * 6.7 + fi * 3 + face * 23) - 0.5) * 0.24,
                ).normalize();
                N.set(
                  -ux * 0.50 + (h1(i * 8.3 + fi + face * 5) - 0.5) * 0.24,
                  down ? -1 : 1,
                  -uz * 0.50 + (h1(i * 9.7 + fi + face * 13) - 0.5) * 0.24,
                ).normalize();
                teal(hh);
                P.set(px, arc(px) + (down ? -0.172 : 0.012), wz)
                  .addScaledVector(dv, len * 0.5);
                samples.push({
                  p: P.clone(), n: N.clone(), dir: dv,
                  len, wid: len * (0.46 + h1(i * 2.9 + fi + face * 3) * 0.14),
                  col: cc.clone(), lift: 0.016, liftJitter: 0.006, twist: 0.26,
                });
              }
            }
            // 轮廓外沿：指羽的剪影全是硬切线，沿每根的形状边撒半立羽，
            // 羽尖越过边缘一撮，五根才长出毛边。
            for (let i = 0; i < poly.length; i++) {
              const a = poly[i], b = poly[(i + 1) % poly.length];
              const ex = b.x - a.x, ey = b.y - a.y;
              const el = Math.hypot(ex, ey);
              if (el < 1e-4) continue;
              IN.set(-ey / el, ex / el);
              const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
              if (inPoly(mx + IN.x * 0.02, my + IN.y * 0.02)) IN.multiplyScalar(-1);
              const outX = IN.x, outZ = -IN.y;
              const steps = Math.max(1, Math.round(el / 0.17));
              for (let k = 0; k < steps; k++) {
                const f = (k + 0.5) / steps;
                const px = a.x + ex * f, wz = -(a.y + ey * f);
                for (let face = 0; face < 2; face++) {
                  const down = face === 1;
                  const hh = h1(i * 3.7 + k * 5.3 + fi * 19.1 + face * 67.7);
                  const len = 0.10 + hh * 0.05;
                  const dv = new THREE.Vector3(
                    outX + (h1(i * 2.1 + k * 3.7 + fi) - 0.5) * 0.20,
                    down ? -0.07 : 0.03,
                    outZ + 0.30,
                  ).normalize();
                  N.set(outX * 0.40, down ? -1 : 1, outZ * 0.40).normalize();
                  teal(hh);
                  const inset = len * 0.24;
                  P.set(
                    px - outX * inset,
                    arc(px) + (down ? -0.172 : 0.012),
                    wz - outZ * inset,
                  );
                  samples.push({
                    p: P.clone(), n: N.clone(), dir: dv,
                    len, wid: len * (0.46 + h1(i * 1.3 + k + fi) * 0.14),
                    col: cc.clone(), lift: 0.008, liftJitter: 0.004, twist: 0.30,
                  });
                }
              }
            }
          }
        }
        return samples;
      })();

      const makeWing = (side) => {
        const g = new THREE.Group();
        // 翼根整体往后放：脖子和头在 z=-3~-5，翼根留在 z=0 附近，
        // 头和颈才露在翼展之前，剪影不是一个「人 + 一片板」。
        // 翼根压到身体中腰：挂在高处会把背脊整个盖住，追尾机位只剩一片翼面
        g.position.set(1.15 * side, 0.22, 0.15);
        if (side < 0) g.scale.x = -1;
        // 翼面描边加粗：白翼压在白云上时，靠色差救不回来，只有墨线能保住剪影
        g.add(part(wingGeo, wingMat, 0.05));
        g.add(part(primGeo, primMat, 0.04));
        // 羽片壳挂在翼组里：扇翅时跟着翼面一起转，不会和板面脱开。
        g.add(buildFeatherShell(wingShellSamples));
        bird.add(g);
        return g;
      };
      wingR = makeWing(1);
      wingL = makeWing(-1);
    }

    // ── 骑手 ────────────────────────────────────────────────────
    // 尺寸故意不写实：卡通里「人」相对坐骑偏大，读起来才像在骑而不是被驮着。
    const MR = {
      // 配色是一组「奶油黄 + 靛蓝 + 皮革棕」：奶油黄毛衣在最上、靛蓝
      // 裙子在下、深棕腰带把两件分开；围巾是亮一档的砖红，鞍毯压深一档，
      // 同色系分三层，远看才不会红成一片。
      // 之前是粉毛衣 + 亮蓝裙 + 朱红围巾，三块各说各话，近看像塑料玩具。
      // 毛衣/裙子挂一层近白纹理：这两个面占了骑手的六成体积，纯色时
      // 近景就是两根塑料管。纹理均值在 0.95 以上，远看等于没加。
      // 同一张图再当 bumpMap 用一遍（scale 压得很小）：toon 只在两档
      // 色阶间跳，光靠贴图亮度分不出针脚的起伏，得让法线也动一点。
      // 深赭黄在背光那一侧整块沉下去，跟亮奶油色的大鸟差出两个档，
      // 远看就是人身上压了一块黑影。浅奶油黄把明度抬回场景这一档；
      // 珊瑚粉试过，又回到「胳膊像没穿衣服」的老问题。
      // 色相再往象牙白收一档（0xf2d79a → 0xf2dfc8）：黄奶油和鸟身的
      // 黄奶油是同一个色相，黄金时刻的暖光一照，人和鸟又糊成一个金色块；
      // 象牙白在暖光里保住自己的身份，午后也不会脏。
      // 躯干挂顶点色渐变（见下方 torso）：后背是一大块正对镜头的浅色面，
      // toon 的色阶和针织贴图都在这块上抹平，需要一点「肩亮腰沉」的
      // 几何明暗把布的体积托起来。
      sweater: toonC(0xf2dfc8, { map: knitTex, bumpMap: knitTex, bumpScale: 0.038, vertexColors: true }),
      // 袖子只深一档，深多了胳膊就成另一件衣服
      sweaterD: toonC(0xe8d3b4, { map: knitTex, bumpMap: knitTex, bumpScale: 0.038 }),
      // 顶点色：裙摆往下压一档暗（几何那边写 color 属性），
      // toon 把褶子的明暗抹平之后，这是布还能读出「垂」的唯一办法
      skirt: toonC(0x4f6f9f, { map: weaveTex, bumpMap: weaveTex, bumpScale: 0.020, vertexColors: true }),
      skirtD: toonC(0x3b5680, { map: weaveTex, bumpMap: weaveTex, bumpScale: 0.020 }),
      // 裤装造型（丸子/背带款）的下装：织纹同裙子，色相留给 RIDER_LOOKS 定
      pants: toonC(0x8a6ec4, { map: weaveTex, bumpMap: weaveTex, bumpScale: 0.020 }),
      pantsD: toonC(0x745aae, { map: weaveTex, bumpMap: weaveTex, bumpScale: 0.020 }),
      // 肤色要比鸟身（0xf0ddba 奶油）深且粉一档：同明度同色相时，
      // 近景里手和胳膊直接读成鸟的羽毛，人兽粘成一块。
      skin: toonC(0xf0be95),
      // 深棕，不是纯黑：纯黑会把发丝贴图整片吃掉，只剩一颗塑料头盔。
      // 发丝贴图 + 低顶色阶 + 弱一档的逆光镶边（见下面的 addBackRim 列表）：
      // 三样合起来，近景才读成「有发束的头发」而不是「上了釉的黑球」。
      hair: toonC(0x3d322d, {
        map: hairTex, bumpMap: hairTex, bumpScale: 0.04, gradientMap: RAMP_HAIR,
      }),
      tie: toonC(0xb5503a),
      bead: new THREE.MeshBasicMaterial({ color: 0x49b8b2 }),
      eye: new THREE.MeshBasicMaterial({ color: 0x2a2233 }),
      eyeHi: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      mouth: toonC(0x93504a),
      blush: toonC(0xe89b86),
      // 围巾压深到砖红：上身已经是浅暖色，围巾不压深就粘在一起；
      // 飘带是整身唯一的大块动态，必须自己跳出来
      // 飘带挂顶点色：纯色平面在 toon 下只有两档，风一吹还是一张硬纸板。
      // 尾端压暗 14%、两列再差 4%，布翻过来时明暗有过渡，才有厚度。
      scarf: toonC(0xb04a36, {
        map: scarfTex, bumpMap: scarfTex, bumpScale: 0.024,
        side: THREE.DoubleSide, vertexColors: true,
      }),
      boot: toonC(0x6b4a34, { map: leatherTex, bumpMap: leatherTex, bumpScale: 0.018 }),
    };

    // 主角整体加逆光镶边。眼睛/白点这类 MeshBasic 不加：它们本就是纯色小块，
    // 起边光只会让五官发光。头发近黑，轮廓确实最需要暖光，但 1.0 的强度
    // 在纯黑上不是「边光」而是「高光」——近景里读成头发在反光，压到 0.55。
    // MB.wing / MB.tip 只借用 .color 给翅膀顶点着色，翼面本身走 wingMat，
    // 所以这里不列它们——列了也只是给一个没挂到网格上的材质打补丁。
    for (const m of [
      MB.body, MB.beak, MB.leg, MB.crest,
      MR.sweater, MR.sweaterD, MR.skirt, MR.skirtD, MR.pants, MR.pantsD, MR.skin,
      MR.tie, MR.mouth, MR.scarf, MR.boot,
    ]) addBackRim(m, 1.0);
    addBackRim(MR.hair, 0.55);

    const rider = new THREE.Group();
    rider.position.set(0, 0.92, -0.60);
    rider.scale.setScalar(0.85);
    bird.add(rider);
    // 下鸟要把骑姿换成站姿：四肢的句柄留在这里，切姿态只改旋转和脚的位置，
    // 不重建网格、不动材质。s 的顺序就是建模时的 [-1, 1]（左 / 右）。
    const riderLimbs = { legs: [], boots: [], arms: [], tails: [] };
    const headParts = [];   // 头组部件(站姿收颈 baseZ+0.20*kk,见 setRiderPose)
    // 两个尺度。骑在鸟上时 0.85 —— 翼展 22m 的大鸟背上，人得按这个比例才
    // 「坐得住」；可是同一副身体下到地上就是 3.3m 的巨人：庄园的一层墙高
    // 4.2m、大门 3.1m，他站在门廊下头顶快碰到横梁，整条街都像玩具屋
    // （用户截图：「是不是层高搞错了」）。所以下鸟时整体缩到 0.45
    // （本地上下一共 3.87 高 → 1.74m），上鸟时再长回去，缩放做成过场动画的一部分。
    const RIDE_SCALE = 0.85;
    const WALK_SCALE = 0.45;
    // rider 原点到脚底的本地距离（脚底在 y≈−1.09）：骑姿/站姿的世界偏移
    // 都从这里 × 当前缩放算，姿态函数在建模块里赋值，句柄留到外面给下鸟用。
    const RIDER_FEET_LOCAL = 1.094;
    const WALK_FEET = RIDER_FEET_LOCAL * WALK_SCALE;    // 0.49
    let setRiderPose = () => {};
    let setRiderWalk = () => {};

    let updateScarf = () => {};
    let updateSkirtHem = () => {};
    let hairStrandsRef = null;
    // 围巾挂在**鸟**的局部坐标里（顶点按「骑手脖子 → 后上方 3.5m」写死），
    // 不是 rider 的子节点。下鸟时 rider 搬走，围巾留在原地会浮在鸟背上，
    // 所以人在地上时直接收起来——3.5m 的飘带在一个人身上也没法复用。
    let scarfMesh = null;
    // 造型切换的显隐句柄：三套发型组 / 裤装 / 背带 / 裙。构建块里建好后
    // 赋进来——applyRiderLook 在构建块外，直接引用块内 const 会 ReferenceError
    // （boot 中途炸、__demo 不挂、页面停在已启动黑屏，2026-11-21 实锤）。
    let riderLookParts = null;
    {
      // 肩到腰压一道顶点色（腰 0.90）：追尾机位里后背是最大的一块浅色面，
      // 压出上亮下沉的走向，这块面才有「布裹着身体往下坠」的意思，
      // 而不是一堵刷了奶油漆的墙。和裙摆的垂坠渐变同一套做法。
      const torsoGeo = new THREE.CylinderGeometry(0.62, 0.84, 1.6, 20);
      {
        const tp = torsoGeo.attributes.position;
        const col = new Float32Array(tp.count * 3);
        for (let i = 0; i < tp.count; i++) {
          const w = THREE.MathUtils.clamp(0.5 - tp.getY(i) / 1.6, 0, 1);
          const v = 1 - 0.10 * w;
          col[i * 3] = v; col[i * 3 + 1] = v; col[i * 3 + 2] = v;
        }
        torsoGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
      const torso = part(torsoGeo, MR.sweater, 0.04);
      torso.position.y = 1.02;
      torso.rotation.x = 0.20;
      rider.add(torso);

      // 腰带：深色皮革短筒，把上身和裙子的交界收住。
      // 没有它，毛衣和裙子就是一整块布直接换了颜色；一条深腰带
      // 把赭黄上身和蓝裙子分成两件，人和裙子才各有形状。
      // 半径要压在躯干外面、位置要落在躯干自身的轴线上：躯干绕 y=1.02
      // 的圆心斜了 0.20，在 y=0.80 处轴线已经前移 0.044。腰带照旧绕自己
      // 的圆心倾斜、半径又只比毛衣大一丁点，就会一段埋进去一段冒出来，
      // 冒出那几段在画面里就是几块突兀的红方块。
      const hem = part(new THREE.CylinderGeometry(0.820, 0.840, 0.18, 28), MR.boot, 0.03);
      hem.position.set(0, 0.80, -0.044);
      hem.rotation.x = 0.20;
      rider.add(hem);

      // 披风下摆：一圈稍大的短筒，让轮廓不是一根光柱子。
      // 36 段 + 按角度捏出的 7 道竖褶：近景里平筒就是一段塑料管，
      // 布料的体积感九成来自这些折痕，下摆也顺着褶子起伏。
      // 9 道小褶在 toon 的两三档色阶下直接被抹平，读成灯罩；7 道、深度
      // 再给到 5%，法线才翻得动，暗面上才看得到一道一道的布。
      // 下摆放到 1.14：坐下去时裙摆是摊开盖在垫子上的，1.02 只比垫边宽一点，
      // 垫子就从裙子四周露成一圈；放到 1.14，两侧的垫边被裙摆压住，
      // 只有前后两片露出来——坐姿的轮廓才对。
      //
      // 裙摆还要「垂」：网格整体跟着躯干前倾 0.20，硬筒的下摆就是一个斜口，
      // 近看像一只歪着放的桶。布是往下垂的，所以按离腰的远近把 z 方向的
      // 落差顶回去，摆线落回水平——这是「坐着的布」和「焊在身上的筒」的分界。
      // 同时把筒高从 0.60 收到 0.46：下摆要落在垫子面之上，不能埋进去。
      // 72 段：7 道褶在 36 段下每道只有五个顶点，摆边会被描边切成锯齿；
      // 段数翻倍之后褶线才是圆滑的起伏。
      const SKIRT_H = 0.46, SKIRT_TILT = 0.20;
      const skirtGeo = new THREE.CylinderGeometry(0.86, 1.14, SKIRT_H, 72);
      const hemW = new Float32Array(skirtGeo.attributes.position.count);
      {
        const sp = skirtGeo.attributes.position;
        const half = SKIRT_H * 0.5;
        for (let i = 0; i < sp.count; i++) {
          const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i);
          const ang = Math.atan2(z, x);
          const k = 0.5 - 0.5 * Math.cos(ang * 7);
          const r = 1 + k * 0.05;
          const w = THREE.MathUtils.clamp((half - y) / SKIRT_H, 0, 1);
          hemW[i] = w;
          sp.setXYZ(i, x * r, y + k * 0.016 + z * r * Math.tan(SKIRT_TILT) * w, z * r);
        }
        // 腰到摆压一道渐变（顶点色，摆边暗 14%）：toon 的色阶把褶子的明暗
        // 抹平了，布的体积只剩轮廓在说话；摆边压深一档，至少裙摆下面
        // 有一层自己压出来的暗，布才有「往下垂」的重量。
        const col = new Float32Array(sp.count * 3);
        for (let i = 0; i < sp.count; i++) {
          const v = 1 - 0.14 * hemW[i];
          col[i * 3] = v; col[i * 3 + 1] = v; col[i * 3 + 2] = v;
        }
        skirtGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        skirtGeo.computeVertexNormals();
      }
      const skirt = part(skirtGeo, MR.skirt, 0.04);
      skirt.position.y = 0.37;
      skirt.rotation.x = SKIRT_TILT;
      rider.add(skirt);
      // 下摆随风的抖动：直接掰圆筒最下面一圈顶点。
      // 硬邦邦的一圈裙边在飞的时候是最假的地方——布是会抖的，
      // 而「抖」只要 0.3 个单位的位移就能读出来。
      // 描边和裙身共用同一份 geometry，所以一起动，不会裂开。
      const skirtBase = Float32Array.from(skirtGeo.attributes.position.array);
      const skirtPos = skirtGeo.attributes.position;
      updateSkirtHem = (t) => {
        for (let i = 0; i < skirtPos.count; i++) {
          // 权重在建形时就算好了：腰 0、摆 1。不能再用 y 现算——
          // 垂坠那一项已经改过下摆的 y，现算会把摆边读成腰。
          const k = hemW[i] * hemW[i];
          if (k <= 0) continue;
          const ang = Math.atan2(skirtBase[i * 3 + 2], skirtBase[i * 3]);
          const flut = Math.sin(ang * 3.0 + t * 5.2) * 0.075
                     + Math.sin(ang * 5.0 - t * 7.3) * 0.030;
          const r = 1.0 + flut * k;
          skirtPos.setXYZ(i,
            skirtBase[i * 3] * r,
            skirtBase[i * 3 + 1] + flut * k * 0.32,
            skirtBase[i * 3 + 2] * r);
        }
        skirtPos.needsUpdate = true;
        skirtGeo.computeVertexNormals();
      };
      updateSkirtHem(0);

      const HEAD_Y = 2.36, HEAD_Z = -0.30, HEAD_R = 0.68;
      const head = part(new THREE.SphereGeometry(HEAD_R, 26, 18), MR.skin, 0.04);
      head.position.set(0, HEAD_Y, HEAD_Z);
      rider.add(head); head.userData.headZ = head.position.z; headParts.push(head);

      // 头发：球壳在正前方（-z）挖掉一个 0.32π 的开口当脸，
      // 其余整圈包住——这是「发际线」最省事的做法。
      // 一头盔直接扣上去会把脸吃掉；只挖口子不补刘海，又变成秃额头。
      const hair = part(
        new THREE.SphereGeometry(0.735, 32, 22, Math.PI * 1.71, Math.PI * 1.58, 0, Math.PI * 0.76),
        MR.hair, 0.035,
      );
      hair.position.set(0, HEAD_Y, HEAD_Z);
      rider.add(hair); hair.userData.headZ = hair.position.z; headParts.push(hair);

      // 补一顶「头顶盖」。phi 开口是一条从北极到南极的经线缝，
      // 脸前面那道口子的上半段会一直开到头顶——不补的话，天灵盖是秃的
      // （第一版渲染出来头顶一条肉色头皮，就是这道缝）。
      const crown = part(
        new THREE.SphereGeometry(0.738, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.34),
        MR.hair, 0.035,
      );
      crown.position.set(0, HEAD_Y, HEAD_Z);
      rider.add(crown); crown.userData.headZ = crown.position.z; headParts.push(crown);

      // 齐刘海：一道压在眉毛上方的弧形发片，正好盖住开口的上沿
      const bangs = part(
        new THREE.SphereGeometry(0.752, 20, 8, Math.PI * 1.27, Math.PI * 0.46, Math.PI * 0.25, Math.PI * 0.21),
        MR.hair, 0.03,
      );
      bangs.position.set(0, HEAD_Y, HEAD_Z);
      rider.add(bangs); bangs.userData.headZ = bangs.position.z; headParts.push(bangs);

      // 双马尾：从耳后甩出来的两束，是这个角色唯一读得清的剪影特征
      // （原来那顶宽檐帽就是干这个的，帽子一摘就得有东西顶上）
      // 双马尾的方向用「把 +y 转到目标方向」显式求解，不用欧拉角试。
      // 欧拉角三个分量互相耦合，试出来的方向常常和想象里正好相反
      // （第一版两束都朝前甩到鸟脖子上），显式给方向向量一次就对。
      const tails = [];
      const TAIL_UP = new THREE.Vector3(0, 1, 0);
      // 三套发型的分组：切换形象时按 RIDER_LOOKS[i].model 整组显隐。
      // 马尾组原有的 mount 直接挂 rider——挪进 tailsG 只改挂载，句柄引用不变。
      const tailsG = new THREE.Group();
      const bunsG = new THREE.Group();
      const wigsG = new THREE.Group();
      const wigs = [];   // 披肩发束：{mesh, phase}，和马尾一样进飞行摆动
      rider.add(tailsG, bunsG, wigsG);
      for (const sx of [-1, 1]) {
        const mount = new THREE.Group();
        mount.position.set(0.70 * sx, 2.52, -0.08);
        const dir = new THREE.Vector3(sx * 0.70, 0.20, 0.68).normalize(); // 外、略上、略后
        mount.quaternion.setFromUnitVectors(TAIL_UP, dir);
        // 站姿的马尾方向：骑在鸟上时是往外上后方甩（不然会糊在鸟脖子上），
        // 站到地上还保持同一个角度，两束就横着戳出来像犄角（下鸟第一版实测）。
        // 站姿改成往外下垂、略后，切姿态时 slerp 过去。
        const standDir = new THREE.Vector3(sx * 0.42, -0.80, 0.42).normalize();
        const standQ = new THREE.Quaternion().setFromUnitVectors(TAIL_UP, standDir);
        // 摆动必须挂在内层：three 的 rotation 和 quaternion 是同一个量，
        // 往 mount.rotation 写一个正弦，就把上面定好的朝向整个冲掉了
        // （第一版两束马尾因此直挺挺冲天）。基线留在 quaternion 上，晃动走内层。
        const inner = new THREE.Group();
        mount.add(inner);
        // 发圈要**套在**马尾上：圆柱塞在尾巴里只会露出一个红洞。
        const tie = part(new THREE.TorusGeometry(0.255, 0.055, 6, 14), MR.tie, 0.025);
        tie.position.y = 0.20;
        tie.rotation.x = Math.PI / 2;
        inner.add(tie);
        // 一头粗一头细：CylinderGeometry 的「底」在 -y，所以粗端在 y=0。
        // 24 段 + 圆周上 5 道纵向沟：9 段的光锥在近景就是一根黑色犄角，
        // 有了沟才读成「一束头发」。粗端（y=0）沟最深，发尖收拢。
        const tailGeo = new THREE.CylinderGeometry(0.075, 0.255, 1.15, 24, 1);
        {
          const tp = tailGeo.attributes.position;
          for (let i = 0; i < tp.count; i++) {
            const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i);
            const rr = Math.hypot(x, z);
            if (rr < 1e-4) continue;
            const ang = Math.atan2(z, x);
            const wide = THREE.MathUtils.clamp((0.575 - y) / 1.15 + 0.5, 0, 1);
            const k = 1 + 0.085 * wide * Math.cos(ang * 5 + 0.4);
            tp.setXYZ(i, x * k, y, z * k);
          }
          tailGeo.computeVertexNormals();
        }
        const tail = part(tailGeo, MR.hair, 0.035);
        tail.position.y = 0.575;
        inner.add(tail);
        tailsG.add(mount);
        mount.userData.headZ = mount.position.z; headParts.push(mount);
        tails.push({ mesh: inner, phase: sx > 0 ? 0 : 1.7 });
        riderLimbs.tails.push({ mount, rideQ: mount.quaternion.clone(), standQ });
      }

      // 丸子头（kenney female-b 参考）：头顶双丸子 + 后脑蓬发 + 一条发带。
      // 全部静态件挂 headParts，站姿收颈跟着动；不进摆动数组——丸子是刚性髻。
      for (const sx of [-1, 1]) {
        const bun = part(new THREE.SphereGeometry(0.26, 18, 14), MR.hair, 0.035);
        bun.position.set(0.40 * sx, HEAD_Y + 0.50, HEAD_Z - 0.02);
        bun.userData.headZ = bun.position.z; bunsG.add(bun); headParts.push(bun);
      }
      {
        const bunBack = part(new THREE.SphereGeometry(0.56, 22, 16), MR.hair, 0.035);
        bunBack.position.set(0, HEAD_Y + 0.10, HEAD_Z + 0.40);
        bunBack.scale.set(1.12, 0.82, 0.95);
        bunBack.userData.headZ = bunBack.position.z; bunsG.add(bunBack); headParts.push(bunBack);
        // 发带：XY 平面的上半弧，横过头顶不挡脸；半径 0.72 恰好趴在发壳（0.735）外
        const band = part(new THREE.TorusGeometry(0.72, 0.045, 6, 24, Math.PI), MR.tie, 0.03);
        band.position.set(0, HEAD_Y + 0.04, HEAD_Z);
        band.userData.headZ = band.position.z; bunsG.add(band); headParts.push(band);
      }
      rider.add(bunsG);

      // 披肩长发（kenney female-f 参考）：耳后两束垂发 + 后脑一大团。
      // 束用马尾同款「mount 定方向 + inner 摆动」结构，进 hairStrandsRef
      // 一起吃风；方向一次定死（自然垂下、微往外后），不参与骑/站切换——
      // 束长只到肩，骑姿离垫面还有距离，不会插进鸟背。
      for (const sx of [-1, 1]) {
        const mount = new THREE.Group();
        mount.position.set(0.60 * sx, HEAD_Y + 0.02, HEAD_Z + 0.16);
        const dir = new THREE.Vector3(sx * 0.10, -0.92, 0.36).normalize();
        mount.quaternion.setFromUnitVectors(TAIL_UP, dir);
        const inner = new THREE.Group();
        mount.add(inner);
        const wigGeo = new THREE.CylinderGeometry(0.105, 0.185, 0.78, 20, 1);
        {
          const tp = wigGeo.attributes.position;
          for (let i = 0; i < tp.count; i++) {
            const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i);
            const rr = Math.hypot(x, z);
            if (rr < 1e-4) continue;
            const ang = Math.atan2(z, x);
            const wide = THREE.MathUtils.clamp((0.39 - y) / 0.78 + 0.5, 0, 1);
            const k = 1 + 0.075 * wide * Math.cos(ang * 5 + 0.4);
            tp.setXYZ(i, x * k, y, z * k);
          }
          wigGeo.computeVertexNormals();
        }
        const wig = part(wigGeo, MR.hair, 0.035);
        wig.position.y = 0.39;
        inner.add(wig);
        wigsG.add(mount);
        mount.userData.headZ = mount.position.z; headParts.push(mount);
        wigs.push({ mesh: inner, phase: sx > 0 ? 0.9 : 2.6 });
      }
      {
        const wigBack = part(new THREE.SphereGeometry(0.60, 22, 16), MR.hair, 0.035);
        wigBack.position.set(0, HEAD_Y - 0.02, HEAD_Z + 0.34);
        wigBack.userData.headZ = wigBack.position.z; wigsG.add(wigBack); headParts.push(wigBack);
      }
      hairStrandsRef = tails.concat(wigs);

      // 脸：两眼 + 高光 + 嘴。直径 1.36 的头在画面上只有二三十像素，
      // 能读出来的只有「两个深色点」和「它们下面的深色点」——这就够了，
      // 再多细节只会变成脏点。
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10), MR.eye);
        eye.position.set(0.262 * sx, 2.28, -0.905);
        eye.scale.set(1.0, 1.22, 0.42);
        rider.add(eye); eye.userData.headZ = eye.position.z; headParts.push(eye);
        const hi = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6), MR.eyeHi);
        hi.position.set(0.292 * sx, 2.325, -0.965);
        rider.add(hi); hi.userData.headZ = hi.position.z; headParts.push(hi);
      }
      const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 8), MR.mouth);
      mouth.position.set(0, 2.07, -0.945);
      mouth.scale.set(1.55, 0.72, 0.42);
      rider.add(mouth); mouth.userData.headZ = mouth.position.z; headParts.push(mouth);

      // 腮红：两片压扁的浅粉贴在颧骨上。近景里肤色再白，没有这两块
      // 脸就是一颗光球——高光能画亮，脸色画不出来。
      for (const sx of [-1, 1]) {
        const blush = new THREE.Mesh(new THREE.SphereGeometry(0.10, 12, 8), MR.blush);
        blush.position.set(0.375 * sx, 2.10, -0.845);
        blush.scale.set(1.30, 0.55, 0.30);
        rider.add(blush); blush.userData.headZ = blush.position.z; headParts.push(blush);
      }

      // 项链：参考图里那条细串珠，转成 6 段的圆环，远远地只是一道青色短线
      const bead = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.032, 6, 20), MR.bead);
      bead.position.set(0, 1.92, -0.30);
      bead.rotation.x = Math.PI / 2 - 0.22;
      bead.rotation.z = 0.10;
      rider.add(bead);

      // 手臂：往前下方抓住鸟背。
      // 8 段圆柱在近景就是两根没封口的六棱柱，末端一个生硬的截面。
      // 换成胶囊（两端封口带弧）+ 袖口罗纹 + 一只抓住鸟背的手。
      for (const s of [-1, 1]) {
        const armG = new THREE.Group();
        armG.position.set(0.58 * s, 1.34, -0.74);
        armG.rotation.x = -1.02;
        armG.rotation.z = 0.24 * s;
        // 胶囊必须以**肩**为轴，不能以自身中点为轴：站姿要转到 ~175° 才垂下，
        // 以中点为轴时另一半（0.775）会从肩后翘到脑后，近景里就是一根插在后脑的
        // 黑棍（用户「手没有自然地前后挥动」的第一现场）。改成从 -0.10（肩内一
        // 点点）伸到 +0.75（腕），手仍在 +0.82——骑姿前伸长度不变，站姿整条手臂
        // 落在肩正下方，前后摆才像摆臂而不是甩棍。
        const arm = part(new THREE.CapsuleGeometry(0.17, 0.51, 6, 14), MR.sweaterD, 0.04);
        arm.position.y = 0.325;
        armG.add(arm);
        const cuff = part(new THREE.CylinderGeometry(0.185, 0.165, 0.16, 16), MR.sweaterD, 0.03);
        cuff.position.y = 0.62;
        armG.add(cuff);
        // 手在 +y 那头：也就是伸到鸟背上的那一端。
        // 球太大就读成拳击手套——压扁、比袖口略小，像一只按在羽毛上的巴掌。
        const hand = part(new THREE.SphereGeometry(0.175, 14, 12), MR.skin, 0.03);
        hand.position.y = 0.82;
        hand.scale.set(1.08, 0.66, 1.20);
        armG.add(hand);
        rider.add(armG);
        riderLimbs.arms.push(armG);
      }

      // 腿：跨在鸟背两侧往下垂。腿和靴子挂在**髋关节组**里，走路时整条腿
      // 绕髋前后摆；直接转胶囊本身只能绕它的中心转，上下两截反向甩，读成剪刀。
      // 髋在 (0.62s, 0.42)，腿/靴的本地偏移按「绕髋转 0.40 之后落回原位」反推。
      // 裤装造型（丸子/背带）的裤管比腿胶囊粗半档包在外面、束口筒收在脚踝，
      // 同挂 legG——腿怎么摆裤怎么摆，姿态系统零改动；裙装时整组隐形。
      const pantsG = new THREE.Group();
      const pantLegParts = [];
      for (const s of [-1, 1]) {
        const legG = new THREE.Group();
        legG.position.set(0.62 * s, 0.42, 0.02);
        legG.rotation.x = 0.20;
        legG.rotation.z = 0.40 * s;
        const leg = part(new THREE.CapsuleGeometry(0.21, 1.08, 6, 14), MR.skirtD, 0.04);
        leg.position.set(-0.16 * s, -0.48, 0);
        legG.add(leg);
        const pant = part(new THREE.CapsuleGeometry(0.235, 1.02, 6, 14), MR.pants, 0.04);
        pant.position.set(-0.16 * s, -0.46, 0);
        legG.add(pant);
        pantLegParts.push(pant);
        const cuff = part(new THREE.CylinderGeometry(0.20, 0.245, 0.22, 14), MR.pantsD, 0.03);
        cuff.position.set(-0.16 * s, -1.14, 0);
        legG.add(cuff);
        pantLegParts.push(cuff);
        const boot = part(new THREE.SphereGeometry(0.27, 12, 10), MR.boot, 0.035);
        boot.position.set(-0.22 * s, -1.25, 0.05);
        boot.scale.set(1.0, 0.86, 1.18);
        legG.add(boot);
        rider.add(legG);
        riderLimbs.legs.push(legG);
        riderLimbs.boots.push(boot);
      }
      // 裤臀：一小节接在毛衣底下的筒，把两条裤管的根部连成一片，
      // 不然裆部镂空能看穿到鸟背。斜度跟躯干一致（0.20）。
      {
        const pantHip = part(new THREE.CylinderGeometry(0.84, 0.88, 0.34, 24), MR.pants, 0.04);
        pantHip.position.set(0, 0.33, -0.02);
        pantHip.rotation.x = 0.20;
        pantsG.add(pantHip);
      }
      rider.add(pantsG);

      // 背带 + 胸兜（kenney female-f 参考）：两条斜肩带贴在毛衣前面，
      // 一只方兜压在胸口——tie 材质（辅件色），背带款时才显形。
      const strapsG = new THREE.Group();
      for (const sx of [-1, 1]) {
        const strap = part(new THREE.CapsuleGeometry(0.075, 0.40, 4, 10), MR.tie, 0.03);
        strap.scale.z = 0.55;
        strap.position.set(0.27 * sx, 1.52, -0.62);
        strap.rotation.x = 0.20;
        strap.rotation.z = -0.22 * sx;
        strapsG.add(strap);
      }
      {
        const pouch = part(new THREE.BoxGeometry(0.34, 0.30, 0.12), MR.tie, 0.03);
        pouch.position.set(0, 1.26, -0.66);
        pouch.rotation.x = 0.20;
        strapsG.add(pouch);
      }
      rider.add(strapsG);
      // 全部造型部件建完，把显隐句柄交给块外的 applyRiderLook
      riderLookParts = { tailsG, bunsG, wigsG, strapsG, pantsG, pantLegParts, skirt };

      // 骑姿 / 站姿两套基准。骑姿是建模原位（腿外张 0.40 跨在鸟背两侧、
      // 手臂前压 -1.02 按在羽毛上）；站姿收腿垂手。k 在 0..1 之间给中间值，
      // 上下鸟的过场就是逐帧 lerp 这一套（不是两帧之间硬切）。
      const RIDE_POSE = { legX: 0.20, legZ: 0.40, armX: -1.02, armZ: 0.24 };
      // armZ 0.12→0.38：站着时手臂贴得太死，读起来像两块板；外张一点才有
      // 「人站着」的轮廓，也让手在背影机位下探出躯干外——摆动才看得见。
      // armX 取 -3.02（≈173°，略前于垂直）给摆臂留对称余量：以 -2.78
      // （159°）为中心再叠 ±0.92，一端会到 -1.86（106°，手臂水平指向前方），
      // 背面看只剩一根被透视压扁的短桩。走路摆幅见 setRiderWalk。
      // 手臂的挂点也跟着两套姿态走：骑姿挂在 z=-0.74（胸前、按着鸟背），
      // 站姿必须收到体侧（z≈-0.16）——只改旋转不改挂点的话，垂下来的
      // 手臂仍然在胸前，背影机位被躯干完全挡住，走路只看得到两条腿。
      // 躯干是底半径 0.84 的钟形圆柱：站姿挂点必须放到钟外（0.78）才看得见，
      // 挂在 0.52 时整条手臂（半径 0.17）埋在毛衣里，影子都不露。
      const ARM_RIDE = { x: 0.58, z: -0.74 };
      const ARM_STAND = { x: 0.76, z: -0.10 };
      const STAND_POSE = { legX: 0.02, legZ: 0.07, armX: -3.05, armZ: 0.32 };
      setRiderPose = (k) => {
        const kk = THREE.MathUtils.clamp(k, 0, 1);
        // 站姿收颈:躯干恒 0.20 前倾=骑姿伏鸟背的角度,站到地上就是「驼背
        // 探头」(用户截图实锤「脖子太靠前」);头组(壳/发/脸/马尾)也整体
        // 前探。站姿躯干收到 0.05、头组后收 0.20;骑姿不变,过场随 kk 渐变。
        torso.rotation.x = 0.20 + (0.05 - 0.20) * kk;
        for (const hp of headParts) hp.position.z = hp.userData.headZ + 0.20 * kk;
        const legX = RIDE_POSE.legX + (STAND_POSE.legX - RIDE_POSE.legX) * kk;
        const legZ = RIDE_POSE.legZ + (STAND_POSE.legZ - RIDE_POSE.legZ) * kk;
        // 手臂的建模朝向是「手在 +Y 那头」：骑姿 -1.02 是把手按到鸟背上，
        // 站姿要转到接近 180°（-2.78）才垂下来。写 -0.10 的话手会朝天举着。
        const armX = RIDE_POSE.armX + (STAND_POSE.armX - RIDE_POSE.armX) * kk;
        for (let i = 0; i < riderLimbs.legs.length; i++) {
          riderLimbs.legs[i].rotation.set(legX, 0, legZ * (i === 0 ? -1 : 1));
        }
        for (let i = 0; i < riderLimbs.arms.length; i++) {
          const sgn = i === 0 ? -1 : 1;
          riderLimbs.arms[i].position.set(
            (ARM_RIDE.x + (ARM_STAND.x - ARM_RIDE.x) * kk) * sgn,
            riderLimbs.arms[i].position.y,
            ARM_RIDE.z + (ARM_STAND.z - ARM_RIDE.z) * kk,
          );
          // 外张方向左右对称：Rz 正角把 +y 倒向 -x，同一个 armZ 乘 sgn 时两只
          // 手其实都朝**内**——骑姿里正好按向鸟背中线，站姿里却会并到裙子里面去。
          // 站姿改乘 -sgn 向体侧张开，两者按 kk 有号插值，过场中不会跳。
          const zRide = RIDE_POSE.armZ * sgn;
          const zStand = -STAND_POSE.armZ * sgn;
          riderLimbs.arms[i].rotation.x = armX;
          riderLimbs.arms[i].rotation.z = zRide + (zStand - zRide) * kk;
        }
        for (const t of riderLimbs.tails) {
          t.mount.quaternion.slerpQuaternions(t.rideQ, t.standQ, kk);
        }
      };
      // 走路摆动：在站姿上叠前后摆，手和腿反相（左腿前 = 右臂前），
      // 幅度由 w 收放——站住不动时手脚必须回到静止位，不能还在晃。
      setRiderWalk = (phase, w) => {
        const sw = Math.sin(phase) * w;
        const cw = Math.cos(phase * 2) * w;
        // 躯干随步伐轻微侧倾：只摆手不晃身，整个人读起来像挂在原地摆的
        // 木偶；0.04rad 的侧倾在背影机位就够把「在走」写出来。
        rider.rotation.z = sw * 0.04;
        for (let i = 0; i < riderLimbs.legs.length; i++) {
          const d = i === 0 ? 1 : -1;
          riderLimbs.legs[i].rotation.x = STAND_POSE.legX + sw * 0.52 * d;
        }
        for (let i = 0; i < riderLimbs.arms.length; i++) {
          const d = i === 0 ? 1 : -1;
          // 摆幅 ±0.55rad（31°）：绕接近垂直的 armX 前后摆，手在髋侧划弧。
          // 加大到 0.92 反而糟——那会让一个极端越过水平线，手臂变成朝前
          // 伸的横杆。手臂是整根胶囊，没有肘，靠前后摆 + 外张的呼吸分量
          // 给「挥舞」感。
          riderLimbs.arms[i].rotation.x = STAND_POSE.armX - sw * 0.72 * d;   // 0.42→0.72:0.45 缩放+背面机位下 0.42 读不出摆动(用户「手没有自然地前后挥动」实锤);以 -3.05(175°)为中心 ±0.72 到 148°~202°,离水平线(90°)余量足不越杠
          riderLimbs.arms[i].rotation.z = (STAND_POSE.armZ + cw * 0.10) * (i === 0 ? 1 : -1);
        }
      };

      // 围巾：每帧重建顶点的飘带（15×2 个顶点，CPU 开销可忽略）
      const SEG = 15;
      const scarfGeo = new THREE.BufferGeometry();
      const scarfArr = new Float32Array((SEG + 1) * 2 * 3);
      const idx = [];
      for (let i = 0; i < SEG; i++) {
        const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2, d = (i + 1) * 2 + 1;
        idx.push(a, b, d, a, d, c);
      }
      scarfGeo.setIndex(idx);
      scarfGeo.setAttribute('position', new THREE.BufferAttribute(scarfArr, 3));
      // 围巾挂了针织贴图，UV 得自己给：u 沿飘带长度铺 3 段（贴图自身 repeat 4×3，
      // 合起来从头到尾十来段），v 只分左右两列。缺 UV 时 WebGL 给 (0,0)，
      // 整条围巾会采样同一个纹素——等于又退回纯色。
      const scarfUv = new Float32Array((SEG + 1) * 2 * 2);
      for (let i = 0; i <= SEG; i++) {
        const f = i / SEG, o = i * 4;
        scarfUv[o] = f * 3; scarfUv[o + 1] = 0;
        scarfUv[o + 2] = f * 3; scarfUv[o + 3] = 1;
      }
      scarfGeo.setAttribute('uv', new THREE.BufferAttribute(scarfUv, 2));
      // 长度方向 1.0 → 0.86 压暗，左右两列再差 4%：飘带绕自身轴翻滚时，
      // 明暗跟着翻，读成一条有厚度的布；纯色平面则永远是一张色纸。
      const scarfCol = new Float32Array((SEG + 1) * 2 * 3);
      for (let i = 0; i <= SEG; i++) {
        const v = 1 - 0.14 * (i / SEG), o = i * 6;
        const v2 = v * 0.96;
        scarfCol[o] = v; scarfCol[o + 1] = v; scarfCol[o + 2] = v;
        scarfCol[o + 3] = v2; scarfCol[o + 4] = v2; scarfCol[o + 5] = v2;
      }
      scarfGeo.setAttribute('color', new THREE.BufferAttribute(scarfCol, 3));
      // 手搓几何必须自己补 normal。缺了它，MeshToonMaterial 对光照做 normalize(0) 得 NaN，
      // 这个 NaN 会被 bloom 的模糊核从一个小点扩散成整屏黑——画面全黑但控制台一声不响。
      scarfGeo.computeVertexNormals();
      const scarf = new THREE.Mesh(scarfGeo, MR.scarf);
      scarf.frustumCulled = false;
      bird.add(scarf);
      scarfMesh = scarf;

      const scarfOrigin = new THREE.Vector3(0, 3.02, -0.86); // 骑手颈后（bird 局部）
      updateScarf = (t) => {
        for (let i = 0; i <= SEG; i++) {
          const f = i / SEG;
          // 宽度从头到尾收窄：等宽的一条从头飘到尾，读起来是一面旗不是围巾
          const w = 0.30 * (1 - f * 0.46);
          const sway = Math.sin(f * 5.0 - t * 6.4) * 0.62 * f;
          const lift = Math.sin(f * 3.2 - t * 5.2) * 0.34 * f;
          // 翻滚：绕飘带自身轴线转，屏幕上才有「布翻过来」的明暗交替。
          // 一条永远正对镜头的平面，无论是多漂亮的曲线都还是纸片。
          const tw = f * 2.6 + t * 1.7;
          const cx = scarfOrigin.x + sway;
          const cy = scarfOrigin.y + lift - f * 0.34;
          const cz = scarfOrigin.z + f * 3.5;
          const ox = Math.cos(tw) * w;
          const oy = Math.sin(tw) * w;
          const o = i * 6;
          scarfArr[o] = cx - ox;
          scarfArr[o + 1] = cy - oy;
          scarfArr[o + 2] = cz;
          scarfArr[o + 3] = cx + ox;
          scarfArr[o + 4] = cy + oy;
          scarfArr[o + 5] = cz;
        }
        scarfGeo.attributes.position.needsUpdate = true;
        scarfGeo.computeVertexNormals(); // 顶点在动，法线要跟着重算
      };
      updateScarf(0);
    }

    // ── 主人翁形象：四套配色 + 马尾长度，设置 → 视角页里切换 ─────────
    // 豆蔻=原版；茜茜=魔女风（黑紫发短马尾、亮红围巾）；青麦=田园风（栗发、
    // 草绿裙、麦黄围巾）；海铃=海洋风（深栗发长马尾、海蓝裙、樱粉围巾）。
    // 只换色不换形：材质从 MR 克隆改色——针织/发丝贴图、渐变坡、逆光镶边
    // （onBeforeCompile 注入，clone 会带走）全都继承，骑姿/裙摆那些动画句柄
    // 零风险。马尾长度是每个形象的第二个特征，缩 mount 即可，发圈跟着缩。
    // 三套「整体造型」（用户从 kenney chibi 候选里挑的 b + f，马尾是原版保底）：
    // model 决定发型三选一（bun 双丸子 / dungaree 披肩+背带 / dress 双马尾+裙）
    // 和下装二选一（裤 / 裙），色值按参考模型的贴图色相配。
    const RIDER_LOOKS = [
      { name: t('丸子'), model: 'bun',      tail: 1.0, hair: 0xc96a42, sweater: 0xf0b23e, sweaterD: 0xdda02f, pants: 0x8a6ec4, pantsD: 0x745aae, skirt: 0x4f6f9f, skirtD: 0x3b5680, scarf: 0xd4544a, tie: 0xf0b23e, boot: 0x35333a },
      { name: t('背带'), model: 'dungaree', tail: 1.0, hair: 0xc96a42, sweater: 0x40404a, sweaterD: 0x34343d, pants: 0x5b7fc7, pantsD: 0x4d6db2, skirt: 0x4f6f9f, skirtD: 0x3b5680, scarf: 0xb04a36, tie: 0xf0b23e, boot: 0x8a6ec4 },
      { name: t('马尾'), model: 'dress',    tail: 1.0, hair: 0x3d322d, sweater: 0xf2dfc8, sweaterD: 0xe8d3b4, pants: 0x8a6ec4, pantsD: 0x745aae, skirt: 0x4f6f9f, skirtD: 0x3b5680, scarf: 0xb04a36, tie: 0xb5503a, boot: 0x6b4a34 },
    ];
    const RIDER_LOOK_KEYS = ['hair', 'sweater', 'sweaterD', 'pants', 'pantsD', 'skirt', 'skirtD', 'scarf', 'tie', 'boot'];
    let riderLookIdx = 0;
    const riderLookMats = new Map(); // idx → { hair: mat, sweater: mat, ... }（懒构建）
    const riderLookMatsFor = (i) => {
      let m = riderLookMats.get(i);
      if (m) return m;
      m = {};
      for (const k of RIDER_LOOK_KEYS) {
        const mat = MR[k].clone();
        mat.color.setHex(RIDER_LOOKS[i][k]); // 先设变体色再登记：季节色偏的 base 要记这个
        addCharTint(mat);
        m[k] = mat;
      }
      riderLookMats.set(i, m);
      return m;
    };
    // 网格 → MR 键反查（一次）：切形象时按键换材质。没键的（眼睛/腮红这些
    // Basic 材质）不动；围巾不在 rider 子树上（挂在鸟身上），单独标。
    {
      const keyOf = new Map(Object.entries(MR).map(([k, m]) => [m, k]));
      rider.traverse((o) => {
        if (o.isMesh && keyOf.has(o.material)) o.userData.matKey = keyOf.get(o.material);
      });
      if (scarfMesh) scarfMesh.userData.matKey = 'scarf';
    }
    const applyRiderLook = (i) => {
      const idx = ((i % RIDER_LOOKS.length) + RIDER_LOOKS.length) % RIDER_LOOKS.length;
      const v = RIDER_LOOKS[idx];
      const mats = riderLookMatsFor(idx);
      rider.traverse((o) => {
        if (o.isMesh && o.userData.matKey && mats[o.userData.matKey]) o.material = mats[o.userData.matKey];
      });
      if (scarfMesh && mats.scarf) scarfMesh.material = mats.scarf;
      for (const t of riderLimbs.tails) t.mount.scale.setScalar(v.tail);
      // 造型切换：发型三选一、下装二选一、背带只属于背带款。
      // 材质对隐形部件照样换好——切形象时所有 matKey 材质都是当次的，
      // 显隐只管「哪个造型的几何露出来」。
      const P = riderLookParts;
      if (P) {
        const dress = v.model === 'dress';
        P.tailsG.visible = dress;
        P.bunsG.visible = v.model === 'bun';
        P.wigsG.visible = v.model === 'dungaree';
        P.strapsG.visible = v.model === 'dungaree';
        P.pantsG.visible = !dress;
        for (const p of P.pantLegParts) p.visible = !dress;
        P.skirt.visible = dress;
      }
      riderLookIdx = idx;
      return v.name;
    };
    // 记住的形象：建模完立即应用（在下面季节色偏遍历之前，克隆体正好被
    // 遍历登记，base 记的就是变体色）。设置 UI 在外层作用域，走 window 把手。
    {
      let saved = 0;
      try { saved = (parseInt(localStorage.getItem('ghibli-ride:rider-look'), 10) || 0) % RIDER_LOOKS.length; } catch { }
      applyRiderLook(saved);
    }
    window.__riderLook = {
      apply: applyRiderLook,
      list: () => RIDER_LOOKS.map((v) => v.name),
      colors: (i) => {
        const h = (n) => n.toString(16).padStart(6, '0');
        const l = RIDER_LOOKS[i];
        // 色点第二拍取「下装主色」：裙装给裙色，裤装给裤色——按钮上的
        // 两个色块要和人物身上真实看得到的两块布对应
        return { hair: h(l.hair), skirt: h(l.model === 'dress' ? l.skirt : l.pants) };
      },
      get: () => riderLookIdx,
    };
    // 设置模块在 module 顶层、早于 boot 回调执行，读不到上面的把手——
    // 挂好就喊一声，那边先查再听，两边谁先谁后都能接上。
    window.dispatchEvent(new CustomEvent('ride:riderlook'));

    // 主角不吃 shadowmap：4096² 盖 ±1300 ≈ 63cm/texel，对 ~2m 高的主角
    // 只有 3 个 texel，PCF 半影糊满全身——整只泡在自己的自阴影半影里
    // 读成冷灰（「草地有太阳、主角没有」的根因）。castShadow 保留：
    // 草地 shader 自己采样 shadowmap，主角的影子还落在草上。
    bird.traverse((o) => { if (o.isMesh) o.receiveShadow = false; });

    // 季节色偏在这时候才登记：鸟和骑手的所有网格都已经挂到 bird 下面了。
    // 用遍历而不是按名字列——身体和翅面的材质是「白色 + 顶点色」建的，名字藏在
    // 内层作用域里取不到；描边是 MeshBasicMaterial，天然被 isMeshBasicMaterial 挡掉。
    // 同一材质会被多个网格复用，用 Set 去重：重复登记虽然结果一样（每次都从 base
    // 重算），但每帧会多写几遍。
    {
      const seen = new Set();
      bird.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) {
          if (!m.color || m.isMeshBasicMaterial || seen.has(m)) continue;
          seen.add(m);
          addCharTint(m);
        }
      });
      // applyClimate 在主角建好之前就跑过第一帧，那时表还是空的；补这一次，
      // 首帧就是正确的季节颜色。
      applyCharTint(CHAR_MUL_OVERRIDE || climate.params.charMul);
    }

    // ── 飞行路径 ────────────────────────────────────────────────
    // 一圈的基准秒数（所有环都一样：环越长，地速越快）。设置·速度里的
    // 「航线速度」倍率就在这个基准上做除法：2× → 一圈 32 秒。
    const LAP_BASE = 64;
    // 实际的一圈秒数，**可变**。倍率一改就要换，而且必须同时把 flightT 按
    // 比例重标（applyTune），否则 u = flightT / lapSec 会跳变、鸟瞬移。
    let lapSec = LAP_BASE;
    // 环 0 的地面速度（m/s）：采样按弧长均匀，所以沿航线每秒走这么多米。
    // 驾驶位移的速度必须用它，否则航向和速度方向对不上——点鸟加速（boost）
    // 时航线走 2.7 倍，偏移速度还按原速算就偏了 35°。
    const lapSpeedBase = () => rings[0].len / lapSec;
    // 各环的现时速（km/h）：「1×」这个倍率本身没有直觉，442 / 202 / 705
    // 才是能看懂的读数。面板的说明行里跟着滑杆实时刷新。
    const lapInfo = () => rings.map((r) => Math.round(r.len / lapSec * 3.6)).join(' / ') + ' km/h';
    // 相位偏置：让 t=0（演示打开的第一帧）就是封面。没人会先看第 4 秒。
    // 所有环共用同一个相位比例；0.136 是在城堡草地圈上重新挑过的——
    // 原来那个值对应的是老内圈（掠过主堡塔尖），换环之后必须重新看一眼封面。
    const PHASE = 0.136;
    // 航线相位（0~1）：所有采样都从这一个数取，避免几处各算一遍走偏。
    const phaseU = () => ((flightT / lapSec + PHASE) % 1 + 1) % 1;
    // 弧长比例 u 对应的 flightT：精选路线的瞬移与 ?route QA 共用这一条换算。
    const flightTForU = (u) => ((((u - PHASE) % 1) + 1) % 1) * lapSec;
    // ?shot&t=N 的截图路径里 flightT 直接等于 t；带 ?route 时把 t 解释成
    // 「路线开始后的第 N 秒」，所以加一个固定偏移。
    // 它要等 tuningLoad 之后才能算：一圈秒数取决于存档里的「航线速度」倍率。
    let qaRouteOffset = 0;

    // ── 各环之间随机游走的状态 ────────────────────────────────
    // routeRing 是**当前所在的环**（过渡中 = 出发环），routeTarget 是这段的
    // 目标环，routeW 是两者按 smoothstep 混到几成（0 = 全在 routeRing，
    // 1 = 全在 routeTarget）。过渡一收尾就把 routeRing 挪到 routeTarget、
    // routeW 归零，所以「在中间再换目标」这种没有合法起点的情况不会出现；
    // 过渡期间收到的选圈请求先存进 routePending，等落地再走。
    // ?ring=1 给 QA 挑开场环（越界就夹回来，别让一个手写 URL 把演示打崩）；
    // 和 ?route= 同时出现时，显式传的 ring 优先。
    const qpRing = qp.get('ring');
    const ringArg = qpRing == null || qpRing === ''
      ? null
      : THREE.MathUtils.clamp(Math.round(Number(qpRing)) || 0, 0, RING_SPECS.length - 1);
    let routeRing = qpRoute
      ? (ringArg ?? qpRoute.ring)
      : (ringArg ?? 0);
    let routeTarget = routeRing;
    let routeW = 0;
    let routeMorphT = 1;        // 过渡进度 0~1，1 = 已经落在目标环上
    let routeMorphing = false;
    let routeMorphSec = 18;     // 这一段过渡的时长（按两环间距算）
    let routeMorphFast = false; // 这一段是「点按钮指定」的赶路（时长按快档算）
    let routePending = -1;      // 过渡中又收到选圈：等这段走完再执行
    let routePendingFast = false;
    let routeLegEnd = -1;       // 本段结束时的圈序号（flightT / lapSec，可带小数）
    let routePickArmed = false; // 握过舵、还没按位置选过圈
    // 角标里点过某条环就锁住：调试时想「钉在这一条上」比对，随机游走必须停。
    // 锁上后 ① 松手接环、② 随机换圈都不再动它，只有再点「自动」才恢复。
    let ringLock = false;
    // 相位偏移：各环的 u=0 起点在各自环上的位置完全不同（城堡圈起在东侧
    // 草地，湖圈起在湖西南），所以**同一个 u 落在环上的点能差一公里多**。
    // 换圈时必须先把目标环转一个相位、让两环「在同一处」对上，见
    // startRingMorph；对齐后的偏移一直带着（routePhaseOff），不然换完那一
    // 刻位置会跳一下。过渡期间两条环各用各的：源环 morphFromOff、目标环
    // morphToOff。
    let routePhaseOff = 0;
    let morphFromOff = 0;
    let morphToOff = 0;
    // 航线时钟相对真实秒的倍率（油门 / 收翅 / 俯冲都会改它，实测 0.7~1.2）。
    // 换圈的相位判据要靠它把「沿轨 m/s」算准：不加的话模型以为鸟比实际快，
    // 会容忍更大的横漂，收翅慢飞时就会飘成「空中停住」。
    let routeClockK = 1;
    const RING_COUNT = rings.length;
    // 快档换圈（点角标里的环按钮）额外把航线时钟 ×2：从 debug 窗口点名去某条环
    // 是「赶路」，17 秒的过渡读成没反应。几何原样保留——时长同时除以同一个倍率，
    // 判据也按同一个倍率算，所以挑出来的相位、侧滑角、横移全部不变，只是整段
    // 走得更快（峰值地速 ~600m/s，仍在机头护栏 900m/s 以内）。
    const MORPH_FAST_SPEED_K = 2;
    let routeMorphSpeedK = 1;
    const ROUTE_MORPH_MIN = 14;
    // 上限 30 是三条嵌套环时代的数（最远一对 800m）。加了庭院圈（r≈550、
    // 贴着城堡北坡）和超大圈（r≈2.6km）之后，最远一对实测 3.1km
    // （huge→lake 的远端），30s 封顶意味着 100m/s 的横漂——读起来会像被
    // 一股风横着推走。45s 时同样这一段峰值约 105m/s→换算成航向偏角仍在
    // 「压坡度改航向」的范围内，长距离换圈也不会飘上整整一分钟。
    const ROUTE_MORPH_MAX = 45;
    const routeRng = rng.fork(3301);
    const nextRouteSpan = () => {
      const r = routeRng.next();
      return r < 0.5 ? 1 : r < 0.82 ? 2 : 3;   // 1~3 圈，长的那几圈让它「记住」一条环
    };
    // 当前混合环的地面速度：一圈还是 lapSec 秒，所以大圈飞得快一点。
    // 驾驶位移、空速、风声都从这里取，三者不会各说各的。
    const lapSpeed = () => routeLength() / lapSec;

    const _pickP = new THREE.Vector3();
    // 松手接环：按「离哪条环最近」加权随机。这个距离就是换过去要横着漂
    // 多远，所以权重直接对应「被拽回去」有多狠：在远郊松手时大圈最近，
    // 大概率接着绕大圈；在湖上松手就接湖圈。权重用「相对最近那条的差距」
    // 算（先减最小值再取指数），不用绝对距离的平方——鸟飞到 3km 边界外时
    // 每条环都很远，平方项会一起下溢成 0，最后变成永远选 0 号环。
    //
    // 距离取**全环最近点**，不是「同一个 u 那点」：各环的 u=0 起点不在
    // 同一处，同一个 u 在两条环上能差一公里（见 routePhaseOff），拿它当选圈
    // 依据等于按一个不存在的关系做选择。64 段粗采样对 1~4km 的环够用。
    const pickRingByRadius = () => {
      const bx = bird.position.x, bz = bird.position.z;
      const ds = [];
      let dmin = Infinity;
      for (let i = 0; i < RING_COUNT; i++) {
        let d = Infinity;
        for (let k = 0; k < 64; k++) {
          ringSample(rings[i], k / 64, _pickP, null);
          const dd = Math.hypot(_pickP.x - bx, _pickP.z - bz);
          if (dd < d) d = dd;
        }
        ds.push(d);
        if (d < dmin) dmin = d;
      }
      // 差距 260m → 0.37 倍，700m → 0.068 倍：近的那条压倒性大概率，但仍是随机。
      const w = [];
      let sum = 0;
      for (let i = 0; i < RING_COUNT; i++) {
        const wi = Math.exp(-(ds[i] - dmin) / 260);
        w.push(wi); sum += wi;
      }
      let r = routeRng.next() * sum;
      for (let i = 0; i < RING_COUNT; i++) { r -= w[i]; if (r <= 0) return i; }
      return RING_COUNT - 1;
    };
    // 均匀地「换到其它任意一条」，而不是固定 A→B→A：环多了才像随机游走。
    // 圈外观赏环（far）不进候选集——均匀随机选到它等于把巡游中的玩家一把
    // 拽去 5.5km 外；它们只走「去某地」跳转和圈外松手就近接环两条路。
    // 只抽一次 routeRng，抽取次数与旧实现一致。
    const pickOtherRing = () => {
      const cand = [];
      for (let i = 0; i < RING_COUNT; i++) {
        if (i !== routeRing && !RING_SPECS[i].far) cand.push(i);
      }
      return cand[Math.floor(routeRng.next() * cand.length)];
    };
    // 开始一段换圈。时长按两环的实际间距给：间距 300m → 约 18s（和原来的
    // 内→外一样），湖圈↔大圈 800m → 约 26s，最远一对（3.1km）→ 45s。夹在
    // 14~45s：再快就会读成
    // 「被横着推过去」，再慢又会让人觉得「怎么一直在慢慢飘」。
    const startRingMorph = (to, fast = false) => {
      if (to < 0 || to === routeRing) {
        routeTarget = routeRing; routeW = 0; routeMorphing = false; routeMorphT = 1;
        routeMorphFast = false;
        routeMorphSpeedK = 1;
        morphFromOff = morphToOff = routePhaseOff;
        return;
      }
      const u0 = phaseU() + routePhaseOff;   // 源环此刻的相位
      // 目标环的采样相位要减掉 routePhaseOff。routePointAt 里源环取 u+routePhaseOff、
      // 目标环取 u+morphToOff，两环的**相对**相位差是 d − routePhaseOff。以前判据
      // 直接按 d 算，评估的是一条不会发生的航线：起始页 routePhaseOff=0 恰好对得上，
      // 换过几次圈之后它逐段累积（实测到 0.9 圈），判据就彻底瞎了——挑出来的相位
      // 落地后变成 15m/s 的倒飞、切线侧滑 180°。
      const bOff = -routePhaseOff;
      // ① 相位对齐。各环的 u=0 起点在环上各占一处，直接按「同一个 u」混，
      //    两环在同一点上能差 1.1~1.7km（实测城堡圈→湖圈 1163m）。那段时间
      //    位移导数 = 两个方向相差很大的沿轨速度 + 整段几十 m/s 的横向漂移，
      //    两个沿轨分量互相抵消，鸟会在空中顿住、然后机头朝前**倒着飞**
      //    十几秒。所以要在目标环上挑一个相位。
      //
      //    判据不能是「离当前位置最近」：那样挑出来的点在**侧面**，横向位移
      //    全部压在垂直方向（城堡圈→大圈实测航向偏出 50°，读起来是横着平移）。
      //    挑「前方汇合」——目标点在身前、侧滑角最小——位移的主体就变成沿轨
      //    前进，横的那一截摊在几公里航程上。两种候选都算一遍取好的那个，
      //    所以最坏也退化成原来的最近点。
      const speedK = fast ? MORPH_FAST_SPEED_K : 1;
      // 过渡期间的实际沿轨速度：航线时钟的基础倍率 × 快档额外倍率
      const speedA = rings[routeRing].len / lapSec * routeClockK * speedK;
      const speedB = rings[to].len / lapSec * routeClockK * speedK;
      // vRef 只当「地速太低就别算方向」的门槛用；真正的快慢基准是下面逐点的
      // vExp。曾经拿 vRef = min(speedA, speedB) 当统一基准去罚超速，从慢环切到
      // 快环（庭院圈 50m/s → 城堡圈 112m/s）时终点速度本身就等于 2.2×vRef，
      // 整段被判超速，所有候选被这一项顶成同一个分，判据直接失去分辨力。
      const vRef = Math.max(40, Math.min(speedA, speedB));
      const CRAB_TAPS = 17;
      // 时长律是「横不横」的总开关：漂移速度 ≈ 1.5×间距/时长，而时长 ∝ 间距，
      // 所以除数直接决定了漂移速度（除数 130 时恒定 ~195m/s ≈ 1.6×巡航速，
      // 航向被顶出 58°）。除数拉到 95 后漂移降到 ~140m/s，同样的间距时长涨
      // 约 37%（实测城堡圈→大圈 6.6s→17.5s，因为判据同时选了间距更大的
      // 相位）。再往下（80）收益递减且明显变拖，不取。
      // 倍率快档下时长同除 speedK：整段的弧长、漂移量、侧滑角全都不变，
      // 只是用两倍速度走完，所以上面挑出来的相位不用重算。
      const durBase = (gap) => (fast
        ? THREE.MathUtils.clamp(gap / 95, 3.5, 18)
        : THREE.MathUtils.clamp(gap / 40, ROUTE_MORPH_MIN, ROUTE_MORPH_MAX));
      const durFor = (gap) => durBase(gap) / speedK;
      // 该相位下整段过渡里最难看的几处，都折成「角度」相加：
      //   ① 侧滑——真实速度相对名义前进方向（两切线混合）偏出去多少。漂移项
      //      ẇ·(pB−pA) 是纯横向的，它就是「横着飞」的度量。
      //   ② 掉速/冲速——两条环的沿轨速度互相抵消时地速会塌下去（外圈→湖圈
      //      实测最狠到 15m/s，鸟在空中几乎定住）；反过来漂移项和沿轨同向时
      //      地速会冲到基准的两三倍（实测 551m/s，读起来是「弹射」）。
      //      两者都相对**该点应有的速度** vExp 衡量，不跟固定的 vRef 比。
      //   ③ 甩头——相邻采样点之间速度方向转得太快。只看 ①② 时，方向可以
      //      在两个采样点之间甩过去（城堡圈→超大圈实测机头单帧转了 22°，
      //      读起来是「抽了一下」）；这一项按度/秒罚。
      // 端点处 w 的导数恰好是 0，①② 都自然归零，所以落地/出发不会被罚。
      const crabFor = (d, dur) => {
        // 这段过渡里 u 推进多少（真实时长 × 航线钟倍率 × 快档倍率 ÷ 一圈秒数）
        const du = dur * routeClockK * speedK / lapSec;
        let worst = 0;
        let prevAng = NaN;
        for (let k = 0; k < CRAB_TAPS; k++) {
          const x = k / (CRAB_TAPS - 1);
          const w = x * x * (3 - 2 * x);
          const dw = 6 * x * (1 - x) / dur;   // smoothstep 的导数 = 漂移速度系数
          const u = u0 + du * x;
          ringSample(rings[routeRing], u, _rpA, _rtA);
          ringSample(rings[to], u + d + bOff, _rpB, _rtB);
          // 真实速度 = 两条环各自沿轨速度的加权和 + 相位差位移的漂移项
          const vx = (1 - w) * speedA * _rtA.x + w * speedB * _rtB.x + dw * (_rpB.x - _rpA.x);
          const vz = (1 - w) * speedA * _rtA.z + w * speedB * _rtB.z + dw * (_rpB.z - _rpA.z);
          const spd = Math.hypot(vx, vz);
          // 名义前进方向 = 两条切线的混合（和 routeTangentAt 同一套语义）
          const tx = (1 - w) * _rtA.x + w * _rtB.x;
          const tz = (1 - w) * _rtA.z + w * _rtB.z;
          const tl = Math.hypot(tx, tz);
          const cosT = tl > 1e-6 && spd > 1e-6 ? (vx * tx + vz * tz) / (tl * spd) : 0;
          let bad = Math.acos(THREE.MathUtils.clamp(cosT, -1, 1)) * 180 / Math.PI;
          // 该点应有的地速：两条环沿轨速度按同一权重混合（和 w 同步从 A 走到 B）
          const vExp = Math.max(1, (1 - w) * speedA + w * speedB);
          const ratio = spd / vExp;
          // 掉速比侧滑更难看：地速塌到应有速度 60% 以下时鸟在空中几乎停住
          bad += 180 * Math.max(0, 0.6 - ratio);
          // 冲速：超过应有速度 1.8 倍开始罚（实测不罚时峰值到 5 倍，像弹射）
          bad += 150 * Math.max(0, ratio - 1.8);
          if (spd > vRef * 0.25) {
            const ang = Math.atan2(vz, vx);
            if (!Number.isNaN(prevAng)) {
              let da = ang - prevAng;
              while (da > Math.PI) da -= 2 * Math.PI;
              while (da < -Math.PI) da += 2 * Math.PI;
              const rate = Math.abs(da) * 180 / Math.PI / (dur / (CRAB_TAPS - 1));
              bad += 2 * Math.max(0, rate - 30);
            }
            prevAng = ang;
          }
          if (bad > worst) worst = bad;
        }
        return worst;
      };
      const gapFor = (d) => {
        let s = 0;
        for (let k = 0; k < 8; k++) {
          const u = u0 + k / 8;
          ringSample(rings[routeRing], u, _rpA, null);
          ringSample(rings[to], u + d + bOff, _rpB, null);
          s += Math.hypot(_rpA.x - _rpB.x, _rpA.z - _rpB.z);
        }
        return s / 8;
      };
      // 候选一：最近点（粗 256 格 + 细化到 1/2048 圈）。老判据，留着兜底——
      // 两环形状凑巧使得最近点的过渡也不难看时，就没必要换相位。
      ringSample(rings[routeRing], u0, _rpA, null);
      let nearD = 0, nearGap = Infinity;
      const COARSE = 256;
      for (let k = 0; k < COARSE; k++) {
        const d = k / COARSE;
        ringSample(rings[to], u0 + d + bOff, _rpB, null);
        const g = Math.hypot(_rpA.x - _rpB.x, _rpA.z - _rpB.z);
        if (g < nearGap) { nearGap = g; nearD = d; }
      }
      const step = 1 / COARSE;
      for (let k = -8; k <= 8; k++) {
        const d = nearD + (k * step) / 8;
        ringSample(rings[to], u0 + d + bOff, _rpB, null);
        const g = Math.hypot(_rpA.x - _rpB.x, _rpA.z - _rpB.z);
        if (g < nearGap) { nearGap = g; nearD = d; }
      }
      // 候选二：前方汇合。整圈扫 128 格，再在胜出者附近细化一格。
      // 每个候选的时长按它自己的间距算——间距大的自然摊得久，侧滑才压得住。
      let fwdD = nearD, fwdBest = Infinity;
      for (let k = 0; k < 128; k++) {
        const d = k / 128;
        const c = crabFor(d, durFor(gapFor(d)));
        if (c < fwdBest) { fwdBest = c; fwdD = d; }
      }
      for (let k = -4; k <= 4; k++) {
        const d = fwdD + k / 1024;
        const c = crabFor(d, durFor(gapFor(d)));
        if (c < fwdBest) { fwdBest = c; fwdD = d; }
      }
      // 谁赢用谁的相位 + 时长。前方汇合只在严格更优时才换掉最近点，
      // 所以最坏情况就是改之前的行为，不会「变差」。
      let bestD = nearD;
      if (fwdBest < Infinity && fwdBest < crabFor(nearD, durFor(gapFor(nearD))) - 1e-6) {
        bestD = fwdD;
      }
      // ② 时长跟着选中的相位走：间距越大摊得越久，横向速度才不会顶上去
      routeMorphSec = durFor(gapFor(bestD));
      // 计时（dt/morphSec）和实际推进（航线时钟 × 这个倍率）用的是同一个
      // 归一化的秒，所以几何一点没变，只是被压缩进更短的墙钟时间里。
      routeMorphSpeedK = speedK;
      // QA 快照：能直接看出这次换圈选的是最近点还是前方汇合、各自多少分。
      if (window.__demo) window.__demo.lastMorph = {
        u0, off: routePhaseOff, nearD, fwdD, fwdBest, nearScore: crabFor(nearD, durFor(gapFor(nearD))),
        bestD, dur: routeMorphSec, fast, gap: gapFor(bestD), clockK: routeClockK,
      };
      routeMorphFast = fast;
      morphFromOff = routePhaseOff;
      morphToOff = bestD;
      routeTarget = to;
      routeMorphT = 0;
      routeMorphing = true;
      routeW = 0;
    };

    const _p = new THREE.Vector3();
    const _t0 = new THREE.Vector3();
    const _t1 = new THREE.Vector3();
    const _up = new THREE.Vector3(0, 1, 0);
    const _right = new THREE.Vector3();
    const _upv = new THREE.Vector3();
    const _fwd = new THREE.Vector3();
    const _m = new THREE.Matrix4();
    const _camGoal = new THREE.Vector3();
    const _skyFrom = new THREE.Vector3();   // 飞天收天交接：俯视机位
    const _skyLook = new THREE.Vector3();   // 飞天：视线落点 / 交接视线落点
    const _skyDir = new THREE.Vector3();    // 飞天：相机→视线落点方向
    const skyExitRel = new THREE.Vector3(); // 交还航线时机位相对鸟的偏移
    let skyExitHeld = false;
    const _camClamp = new THREE.Vector3();
    const _look = new THREE.Vector3();
    const _toBird = new THREE.Vector3();
    // 跟随镜头的「主体」。鸟背上有人时就是鸟本人；下鸟之后换成站地上的人，
    // 否则人走出去二十米，镜头还挂在鸟身上，画面里只剩一只空鸟。
    // 只在 ground 相位生效——空中那些 bird.position 的用法全都乘了 (1−groundW)，
    // 换成这个向量在空中的结果完全一样。
    const _camFocus = new THREE.Vector3();
    const _camTmp = new THREE.Vector3();      // 过场里取 rider 世界位置用
    // ── 第一视角 ──
    // 两个眼位，都是骑手本地坐标系（缩放 0.85 之后生效）。
    // 步行 = 真实人眼：建模时两眼的中间点（脸部 z=−0.905 / y=2.28），
    // 略微收进脸面一点，避免正前方贴着近裁面。
    // 人自己那具身体在 POV 下整体不画（见 syncFollowBtn）：步行时相机就在头骨里，
    // 不画比让近裁面把脸切成一圈破面便宜；骑乘时虽然撤开了，早先的环绕实验里
    // 躯干 + 项链也会糊满下半屏（「眼前一堵奶油色编织墙」），一并藏掉。
    // 骑乘 = 同一个起点再叠「抬高 / 后撤」两个偏移，都是设置页「镜头」里的
    // 滑杆（povRise / povBack）。后撤能把鸟头缩得更小，但鞍垫在骑手 z −0.58、
    // 就压在身下——眼睛一退到垫子后面，那张红垫子就摊在画面下沿（用户实拍
    // 指出「不应该可以看到坐垫呀」）。所以鞍垫在 POV 下整组不画（见
    // syncFollowBtn 的 saddleParts），后撤只剩「鸟头变小、骑具感变强」一件事。
    const POV_EYE_LOCAL = new THREE.Vector3(0, 2.28, -0.86);
    // 侧向固定往左挪一点：鸟颈不在正中，构图不至于像瞄准镜。
    const POV_EYE_SIDE = -0.35;
    // 骑乘广角本来写死 100°，现在挪到滑杆（TUNING.povFov）：50° 竖视角鸟头
    // 占半屏，100° 横向约 125° 才像 pov-ride-world 那种「载具一块、世界铺开」；
    // 再往上走 110° 以上边缘开始有鱼眼拉伸。滑杆上限 fovMax=88 是给跟随机位
    // 的，第一视角这一段单独抬顶（见 fovCap），不能动全局。
    // 步行第一视角不加：人眼就是 50° 上下，撑开反而像摇篮镜头。
    // 骑乘去抖动（参考 pov-ride-world 的「物理骑行平衡」）：航线压坡最多 49°，
    // 人坐在鸟背上靠身体找平衡——头只跟着歪三成，而且是慢慢歪过去；
    // 拐弯时整幅地平线不再跟着甩。数值都是「留多少给眼睛」。
    const POV_ROLL_KEEP = 0.35;   // 鸟坡度的 35%
    const POV_ROLL_RATE = 4.5;    // 1/s：越大越跟手，越小越稳
    const POV_BOB_KEEP = 0.25;    // 鸟上下 ±0.9m 的振翅起伏只留四分之一
    // 步行第一视角的眼位竖直低通（1/s）：只压地面贴采样点那一路的抖动，
    // 水平一点不动。τ≈200ms，走动起步/上台阶读成「人自己带节奏」，不拖影。
    const POV_WALK_Y_RATE = 5;
    // 步行第一视角 A/D 的转身速率（rad/s）。飞行默认 1.15，走路给到 2.2：
    // 站住转半圈约 1.4 秒，按住一秒转 126°——「一按就扭头」的手感靠它，
    // 但因为是按 dt 积分，点一下只转 4°，不会再出现旧版那种一按甩一大截。
    const POV_WALK_TURN = 2.2;
    let povEyeYS = 0;             // 低通后的眼位高度
    // 整姿低通（pitch/yaw 一道）。骑手姿态是从**航线切线**拼出来的，而切线
    // 是按 RING_N=512 个采样线性插值的：曲率一变，切线方向在采样边界上就有
    // 折点。220m/s 时每帧正好跨过 0.6~0.9 个采样，折点几乎逐帧落在画面上。
    // 跟随机位有 camAzS 的 λ=9 低通挡着，第一视角把骑手姿态原样抄给相机，
    // 一个都不挡——同一条航线实测相机 yaw 的二阶差分 POV 0.155°、follow
    // 0.018°，差 8.6 倍，而每帧转角中位数几乎一样（0.108 / 0.113）。
    // 所以「抖」不是转得快，是转得不匀。补上跟随机位同一道「目标 + 低通」。
    // 环顾偏移（viewYawOff / viewPitch）在外层乘，不受这道影响，仍然跟手。
    // `?povrate=N` 覆盖（0 = 关掉，回到原样），用来对着看。
    const POV_POSE_RATE = 12;     // 1/s：τ≈83ms，30Hz 的逐帧折点衰减到 ~1/16
    const _povEye = new THREE.Vector3();
    const _povQ = new THREE.Quaternion();
    const _povQSm = new THREE.Quaternion();   // 整姿低通的当前值
    const _povPoseRate = (() => {
      const raw = new URLSearchParams(location.search).get('povrate');
      const v = raw === null ? NaN : Number(raw);
      return Number.isFinite(v) ? Math.max(0, v) : POV_POSE_RATE;
    })();
    // 进第一视角的第一帧：低通状态（povRollS / _povQSm）还留着上一次退出时
    // 的值，若在那里慢慢飘回来，切进来会先「晃一段」（实测切入后 0.5s 内
    // roll 二阶差分从 0.000 抬到 0.074）。进场直接对齐到当前目标。
    let povPoseReset = false;
    const _povQYaw = new THREE.Quaternion();
    const _povQPitch = new THREE.Quaternion();
    const _povYawAxis = new THREE.Vector3(0, 1, 0);   // rider 本地 Y
    const _povPitchAxis = new THREE.Vector3(1, 0, 0); // rider 本地 X
    // 拆压坡用。YXZ 的重建顺序是 Qy·Qx·Qz（已对 three 的 Euler 实跑核对过），
    // 所以 z 分量就是 rider 姿态里的滚转，改它不会动到航向和俯仰。
    const _povEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    const _toCastle = new THREE.Vector3();
    const _lat = new THREE.Vector3();
    const _fwdH = new THREE.Vector3();
    const _dirV = new THREE.Vector3();   // 驾驶时的世界航向
    const _offV = new THREE.Vector3();   // 偏移量的世界速度
    // 换圈期间机头的朝向来源：相邻两帧的航线位移 = 真实速度方向。
    // 见 4905 行附近的说明。
    const _prevRouteP = new THREE.Vector3();
    const _noseD = new THREE.Vector3();
    const _noseSmooth = new THREE.Vector3();
    let _havePrevRouteP = false;
    let _noseSmoothOk = false;
    // 换圈中**真实航向**的变化率。切线只在「沿轨」那一半是对的，换圈时位移
    // 有一半是横向漂移，坡度必须改由这个驱动（见姿态那段的长注释）。
    let _noseHdg = 0;
    let _noseHdgOk = false;
    let _noseYaw = 0;
    // 实际画出来的航线坡度（滚转角速度限幅后的值）；NaN = 还没初始化
    let _bankPathShown = NaN;
    // 被山托着爬升时的机头抬升角。terrLiftV 是逐帧导数，尖峰能到几千 m/s，
    // 直接映射成角度会单帧顶满 0.26rad（第一视角整幅画面抽一下）。低通后再用。
    let climbPitch = 0;
    const _shaftDir = new THREE.Vector3();
    const CASTLE_FOCUS = world.focus;

    // 机位角度分两层，别合回一个数：
    //   ① viewYaw —— 设置页「视角」里选的预设角，**只有设置页写它**，落盘；
    //      跟随 → 自由 → 跟回来回切都原样带着，刷新后也还在。
    //   ② viewYawOff —— 拖拽 / 双指攒出来的临时偏移，不落盘。它叠在预设上
    //      用来随手环顾，但不把预设改掉——松手再切一次跟随，回到的仍是预设。
    // 相机用的是合成角 viewYaw + viewYawOff。
    const VIEW_KEY = 'ghibli-ride.view.v1';
    const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    let viewYaw = 0;
    let viewYawOff = 0;
    let viewPitch = 0;
    // 环顾之后自动归位的计时：最后一次拖拽 / 双指的时刻（performance.now）。
    // 之前只有 R 键和重选预设会清零，随手拖一下镜头就永远停在那个角度，
    // 预设还高亮着「正后方」但画面对不上——这就是「视角不是一直生效」。
    let lastLookMs = -1e9;
    // 预设角是唯一落盘的视角状态：读坏了就当正面（0）。
    try {
      const saved = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null');
      if (saved && typeof saved.yaw === 'number' && Number.isFinite(saved.yaw)) {
        viewYaw = wrapPi(saved.yaw);
      }
    } catch { /* 隐私模式 / localStorage 禁用：用默认正面 */ }
    // ?route QA：机位角跟着路线走，但不写回 localStorage（截图不该改用户设置）。
    // 竖屏（宽高比 < 1）自动换成该路线那套竖屏机位；?vy / ?vp 只给 QA 微调
    // 机位用（度数），不落盘、也不参与录制。
    if (qpRoute) {
      const v = viewFor(qpRoute, innerWidth / Math.max(1, innerHeight));
      viewYaw = wrapPi(v.yaw + (Number(qp.get('vy')) || 0) * Math.PI / 180);
      viewPitch = v.pitch + (Number(qp.get('vp')) || 0) * Math.PI / 180;
    }
    const saveViewPreset = () => {
      try { localStorage.setItem(VIEW_KEY, JSON.stringify({ yaw: viewYaw })); } catch { }
    };

    // ── 三种机位 ────────────────────────────────────────────────
    // 跟随（默认）：追尾机位挂在鸟身后，构图由航线决定。
    // 第一视角：机位钉在骑手眼睛上，是跟随的一种（followCam 仍为 true），
    //   只是取景从「拍鸟」换成「骑手在看」。拖拽环顾沿用 viewYawOff/viewPitch。
    // 自由：机位**停在原地**，拖拽环顾、右键拖平移、滚轮变焦。
    //   切换只认右上角三态按钮（跟随 → 第一视角 → 自由）与 I / O 键——
    //   点图面不再切（防误触）。
    //
    // 键盘不飞自由机位，但驾驶键**照样驾驶鸟**：跟不跟随是「看」的选择，
    // 不是「开」的选择。自由视野里按 W 是鸟加速，机位留在原地看它飞走——
    // 想回到鸟身上按 I 或右上角那颗「跟随」按钮，不靠按驾驶键顺手触发。
    let followCam = true;
    let povCam = false;

    // ── 调试盘旋 ────────────────────────────────────────────────
    // FPS 角标上的三个入口：两个小圈（主宅 / 院子）+ 一个大圈（整座庄园）。
    // 只给看房子用——开启时相机每帧覆盖，鸟照常自己飞；再点同一个圈退出。
    // 圆心和看点都是站点坐标（x 沿 120° 切线、y 沿 210° 径向），
    // 在 world.estate.siteToWorld 里换成世界坐标；ry 是看点标高。
    const DEBUG_ORBITS = {
      // 半径要够大，房子才不会被压成一张远景色块（主宅 44×22m，r=62 时
      // 立面和坡屋顶各占画面一成多，比墙外的小红房子明显大）。
      // 机位高度都按「院子上面多少米」算：庄园搬到风车前空地后平台只有 70m，
      // 原来按 128.5m 写的绝对值会直接飞进云里。
      // estate 圈的看点前移到院子（y=55），否则门一侧会把主宅切出画面。
      // 主宅檐口 71.3、屋脊 76.5；第四个圈再退到庄园外围（r=175）。
      house: { site: [55, 19], look: [55, 19], r: 84, y: 115.5, ry: 81.5, speed: 0.14 },
      court: { site: [55, 70], look: [55, 60], r: 64, y: 113.5, ry: 76.5, speed: 0.16 },
      estate: { site: [55, 70], look: [55, 52], r: 125, y: 153.5, ry: 76.5, speed: 0.08 },
      wide: { site: [55, 77.5], look: [55, 60], r: 175, y: 181.5, ry: 73.5, speed: 0.06 },
    };
    let debugOrbit = null;
    // 返回当前生效的圈（null = 已退出）。没有庄园时返回 null，按钮点了等于没点。
    function startDebugOrbit(key) {
      const preset = DEBUG_ORBITS[key];
      if (!preset) return null;
      if (debugOrbit && debugOrbit.key === key) {
        debugOrbit = null;
        return null;
      }
      const est = world.estate;
      if (!est || !est.siteToWorld) return null;
      const c = est.siteToWorld(preset.site[0], preset.site[1]);
      const l = est.siteToWorld(preset.look[0], preset.look[1]);
      // 起始方位取当前机位相对圆心的方位：从跟随 / 自由切过来时镜头顺着接上，
      // 不先跳到某个固定角度。
      const a0 = Math.atan2(camera.position.z - c.z, camera.position.x - c.x);
      debugOrbit = {
        key,
        cx: c.x, cz: c.z,
        lookX: l.x, lookZ: l.z, lookY: preset.ry,
        r: preset.r, y: preset.y, speed: preset.speed,
        a: Number.isFinite(a0) ? a0 : 0,
      };
      return key;
    }
    // 调试盘旋是「整屏接管相机」的模式，不是一次性的运镜：不显式退出的话，
    // 之后降落/起飞/切跟随都会被它盖住——实测「庭院圈」开着按降落，鸟已经
    // 飞出 1.3km，相机还在绕院子转。任何一次取景意图的切换都要先退它。
    const endDebugOrbit = () => {
      if (!debugOrbit) return;
      debugOrbit = null;
      ctx.perfHud?.setOrbitActive?.(null);
    };
    let freeYaw = 0;
    let freePitch = 0;
    const freePos = new THREE.Vector3();
    let freeR0 = 0;   // 切入自由视野那一刻的机位半径：钳制圈的兜底下限（圈外世界 5200+）
    // 自由机位升降的长按加速：同方向按住越久，爬升/下降越快（见 update 那一支）
    let freeLiftHold = 0;
    let freeLiftDir = 0;
    const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
    // 自由机位的键盘状态：只认这几个键，且焦点不在按钮/输入框上时才吃
    const keys = new Set();
    const KEYMAP = {
      KeyW: 'fwd', ArrowUp: 'fwd', KeyS: 'back', ArrowDown: 'back',
      KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
      // 空格不在表里：它是「俯冲一拍」，走自己的包络（见 diveAge / DIVE_SPLIT）
      KeyQ: 'down', KeyE: 'up', ShiftLeft: 'fast', ShiftRight: 'fast',
    };

    // ── 手感参数 ────────────────────────────────────────────────
    // 所有「范围和手感」的量集中在这里，面板直接改它。
    // 规则：**默认值就是之前实测调好的那一档**，面板只负责让人自己走得更远。
    // 不把常量散在原地，是因为「上限能不能再大点」这类反馈每次都要改代码——
    // 一个 localStorage 记住的面板顶得上十轮改代码。
    const TUNE_SPEC = [
      { k: 'liftUp', label: t('飞升上限'), min: 80, max: 2000, step: 50, unit: 'm', g: t('高度'),
        d: t('相对航线还能往上爬多少（E / ⌘+双指上滑）。航线本身在 330~450m，往上 700m 就越过云顶（520m）；想真的钻到云海上面可以一直拉到 2000') },
      { k: 'liftClear', label: t('离地净空'), min: 20, max: 220, step: 5, unit: 'm', g: t('高度'),
        d: t('下降时至少离地多高；调小就能贴着谷底飞') },
      { k: 'castleCap', label: t('城堡上空'), min: 80, max: 700, step: 20, unit: 'm', g: t('高度'),
        d: t('飞到城堡正上方时，额外允许多爬多少（不让鸟撞进塔尖）') },
      { k: 'throttleMax', label: t('油门上限'), min: 1.2, max: 6, step: 0.2, unit: '×', g: t('速度'),
        d: t('按住 ↑ / W 能到几倍速；巡航速度记为 1×') },
      { k: 'throttleHold', label: t('到顶用时'), min: 0.5, max: 4, step: 0.1, unit: 's', g: t('速度'),
        d: t('油门从 1× 涨满到上限要按多久') },
      { k: 'throttleDrop', label: t('松油回落'), min: 0.5, max: 3, step: 0.5, unit: 's', g: t('速度'),
        d: t('松开油门后掉速的快慢。读数＝超出巡航的那部分速度减半要几秒：调大 = 滑翔更久（缓缓减速），调小 = 一松手就回到巡航') },
      { k: 'glideMin', label: t('滑翔最低'), min: 0.35, max: 0.9, step: 0.05, unit: '×', g: t('速度'),
        d: t('右手双击「收翅」的最低倍率；中间还有两档，三档从巡航均分到这个值（默认 0.85 / 0.70 / 0.55）。双击逐档减速，最低档再双击一次就展翅回到巡航') },
      { k: 'boostMul', label: t('点鸟加速'), min: 0, max: 4, step: 0.1, unit: '×', g: t('速度'),
        d: t('点一下 / 按住鸟身那阵子的临时加速幅度') },
      // 总倍率：一圈秒数 = 64 ÷ 它，各环同比缩放，「长环快、短环慢」的关系不动。
      // 倍率本身太抽象，说明行里挂各环的现时速（见 lapInfo）。
      { k: 'lapScale', label: t('航线速度'), min: 0.5, max: 2, step: 0.05, unit: '×', g: t('速度'),
        fmt: (v) => `×${(+v).toFixed(2)}`,
        live: () => lapInfo(),
        d: t('各环一起缩放，长环仍快；改完立刻生效') },
      { k: 'bank', label: t('转向坡度'), min: 0.2, max: 1.2, step: 0.02, unit: 'rad', g: t('转向'),
        d: t('满舵时鸟身侧倾多少；倾得越多，转弯越像滑翔') },
      { k: 'yawRate', label: t('转向速率'), min: 0.3, max: 2.5, step: 0.05, unit: 'rad/s', g: t('转向'),
        d: t('满舵时每秒转多少。1.15 ≈ 5.5 秒转一整圈') },
      { k: 'hold', label: t('松手保持'), min: 0, max: 6, step: 0.5, unit: 's', g: t('转向'),
        d: t('松手后航向原样保持多久；0 = 立刻开始回正（会有磁吸感）') },
      { k: 'recover', label: t('回正强度'), min: 0.05, max: 1.5, step: 0.05, unit: '', g: t('转向'),
        // 读数换算成秒：滑杆存的是回正速率 λ 的加成（代码里 lam = 0.06 + recover·far），
        // 那个数没人看得懂；换成「偏航 900m 时把偏航拉回一半要几秒」就直观了。
        d: t('松手 2.5s 后，机头往航线拐回来的力度（只拐机头、不搬位置）。读数＝偏航到 900m 时把偏航拉回一半要几秒，往右拉更快；350m 以内几乎不动（固定 11.6s 半衰）') },
      { k: 'wingTurn', label: t('点翼转弯'), min: 0, max: 120, step: 2, unit: 'm', g: t('转向'),
        d: t('点一下翅膀那一次侧移的幅度；26m 以下巡航上就读不出来了') },
      { k: 'orbitRadius', label: t('盘旋半径'), min: 120, max: 1500, step: 20, unit: 'm', g: t('转向'),
        d: t('触屏「双手各点两下」自动绕一圈的半径：圆心在机头右侧，绕满 360° 回到航线。半径越大圈越大、也绕得越久；速度沿用当前空速') },
      { k: 'diveAngle', label: t('俯冲角度'), min: 4, max: 55, step: 1, unit: '°', g: t('俯冲'),
        d: t('机头压下去多少度，航迹就按这个角往下扎（两者是同一个数，不再各说各的）。掉高不单独设——它由角度和时长算出来') },
      { k: 'diveDur', label: t('俯冲时长'), min: 0.7, max: 8, step: 0.5, unit: 's', g: t('俯冲'),
        d: t('一次俯冲的真实秒数：前一半扎下去、后一半拉回来。角度不变，拉得越长掉得越深、冲得越远') },
      { k: 'diveBoost', label: t('俯冲提速'), min: 0, max: 3, step: 0.1, unit: '×', g: t('俯冲'),
        d: t('俯冲最深那一刻最多再快几倍。它同时管「视野张开」和「前冲距离」，是速度感的读数') },
      { k: 'landSpeed', label: t('降落速度'), min: 60, max: 400, step: 10, unit: ' m/s', g: t('起降'),
        d: t('进场航线按这个速度折算时长：调小 = 慢慢绕过去（镜头更长），调大 = 一头扎下来') },
      { k: 'takeoffSpeed', label: t('起飞速度'), min: 60, max: 400, step: 10, unit: ' m/s', g: t('起降'),
        d: t('起飞时长 ≈ 航程 ÷ (0.4 × 这个值)：默认 80 约 10 秒缓缓爬回航线，调大 = 蹿上去，调小 = 更慢') },
      { k: 'walkSpeed', label: t('走路速度'), min: 1.5, max: 20, step: 0.5, unit: ' m/s', g: t('走路'),
        d: t(`${MOBILE ? '落地后左指拖走多快（拖得越远越快，右手长按再 ×2）' : '落地后按方向键走多快（⇧ 快走 ×2）'}；起飞后不起作用。5 以下像散步，10 以上是快步跑`) },
      { k: 'walkRange', label: t('草地可走'), min: 10, max: 600, step: 25, unit: ' m', g: t('走路'),
        d: t('就地落脚后，以落点为圆心能走多远；走路速度调高时把它一起放大才跑得开。落在台面上走的是城堡院子里的环形空地（不受这一项管）') },
      { k: 'fovMin', label: t('最近变焦'), min: 2, max: 30, step: 1, unit: '°', g: t('镜头'),
        d: t(`${MOBILE ? '双指捏合' : '捏合 / 滚轮'}能拉到多近；数值是视角，越小越近`) },
      { k: 'fovMax', label: t('最广视角'), min: 55, max: 120, step: 2, unit: '°', g: t('镜头'),
        d: t('捏合 / 滚轮平时能撑到多广；加速时的额外张角见下一行') },
      { k: 'fovThr', label: t('加速张角'), min: 0, max: 40, step: 1, unit: '°', g: t('镜头'),
        d: t('满油门 / 点鸟加速时视野在基准上再张开多少，这是速度感的主要来源；0 = 不张开') },
      // 第一视角三根滑杆：眼位 = 骑手真实眼位 + 抬高 + 沿鸟背后撤，视野单独一档。
      // 只影响「第一视角」模式，跟随机位、自由视野都不读这三个数。
      { k: 'povFov', label: t('第一视角广角'), min: 50, max: 120, step: 2, unit: '°', g: t('镜头'),
        d: t('第一视角骑乘时的视野角度，和上面「最广视角」互不干扰。越大鸟头越小、世界越铺开；110° 以上画面边缘开始有鱼眼拉伸') },
      { k: 'povRise', label: t('第一视角高度'), min: 0, max: 4, step: 0.1, unit: ' m', g: t('镜头'),
        d: t('眼位在骑手头顶再抬高多少。抬高后鸟背和双翼更进画，鸟头往下移') },
      { k: 'povBack', label: t('第一视角后撤'), min: 0, max: 6, step: 0.1, unit: ' m', g: t('镜头'),
        d: t('眼位沿鸟背往后撤多少。撤得越远鸟头越小、越像「骑具在下方」；鞍垫在第一视角里本来就不画，撤多远都不会露出坐垫') },
      // 光圈按摄影的 f 值给：数字越小、孔越大、虚化越强。内部统一换算成
      // 1/N 的强度系数（薄透镜的弥散圆 ∝ 1/N），默认 f/2.8 就是之前那档 1×。
      { k: 'aperture', label: t('虚化光圈'), min: 1, max: 22, step: 0.6, unit: '', g: t('镜头'),
        fmt: (v) => `f/${(+v).toFixed(1)}`,
        d: t('跟随大鸟时背景虚化的强度，按光圈读数走：f/1 最虚（只剩鸟是实的），f/22 基本全清晰；默认 f/2.8。自由视野不受影响') },
      { k: 'lookBack', label: t('环顾归位'), min: 0, max: 6, step: 0.5, unit: 's', g: t('镜头'),
        d: t('拖动 / 双指环顾后停手多久，镜头开始自动转回设置页选的那个机位；0 = 不自动归位，只按 R 回正') },
      { k: 'lookBackDur', label: t('归位时长'), min: 0.5, max: 8, step: 0.5, unit: 's', g: t('镜头'),
        d: t('自动归位这段转场要花多久（按走到 95% 算）：调长像自然回眸，调短像松手弹回去。归位开关在上面那行') },
      { k: 'radius', label: t('飞行边界'), min: 600, max: 4600, step: 100, unit: 'm', g: t('范围'),
        d: t('离世界中心最远能飞多远。近山脚约 2600，默认 4000 可以翻过近山脊进山外的谷地；飞得进山体时鸟会被山托高，不会穿石头') },
      { k: 'ridgeClear', label: t('山体净空'), min: 5, max: 130, step: 5, unit: 'm', g: t('范围'),
        d: t('贴近近山时，鸟至少比山面高出多少米；调小能贴山脊飞，调大则更早被托起来') },
      { k: 'castleClear', label: t('建筑净空'), min: 4, max: 60, step: 2, unit: 'm', g: t('范围'),
        d: t('飞过城堡（主堡/角塔/城墙）时至少留多高；压到 4m 就是贴着塔尖掠过（鸟不会穿模，只是贴得近）') },
      { k: 'freeMaxY', label: t('机位最高'), min: 200, max: 10000, step: 100, unit: 'm', g: t('范围'),
        d: t('切到自由视野后，自由相机能升到多高。高空看云海时可以拉到几千；太大不会自动用，得自己推') },
      { k: 'freeMaxR', label: t('机位最远'), min: 500, max: 4800, step: 100, unit: 'm', g: t('范围'),
        d: t('切到自由视野后，自由相机能离世界中心多远。默认跟飞行边界同量级，飞过山脊后也能跟出去看谷地') },
      { k: 'edgeSoft', label: t('软边界'), min: 100, max: 900, step: 50, unit: 'm', g: t('范围'),
        d: t('离飞行边界还有多远开始减速。往外飞的速度逐米变慢，是「空气变稠」的提示；左右转向和沿边飞不受影响') },
      { k: 'edgeDrag', label: t('边界减速'), min: 0, max: 0.95, step: 0.05, unit: '×', g: t('范围'),
        d: t('顶到软边界最外圈时，往外飞的速度被削掉多少（0.85 = 只剩 15%）。只削外飞方向，横向不受影响') },
      { k: 'edgeTurn', label: t('边界导流'), min: 0, max: 0.8, step: 0.05, unit: 'rad/s', g: t('范围'),
        d: t('真顶到边界、且没按转向键时，沿山边带开的转向速度（1.2s 内渐入）。按着 A/D 时完全不接管') },
    ];
    // 手感页分三个子页，按「多久会去改一次」排：操控（最常用）在前，
    // 速度与落地、镜头与范围在后。滑杆自己的 g 只在页内做小标题，不兼任
    // 分页——一个参数到底属于哪一类，在这里按组统一映射，新增滑杆只写 g
    // 就够。速度组放「速度与落地」：油门 / 航线倍率 / 起降 / 走路都是同一类
    // 「多久走多远」的心智，留在操控页会让那页 18 根滑杆长得没法用。
    const TUNE_CATS = [
      { k: 'air', label: t('操控') },
      { k: 'ground', label: t('速度与落地') },
      { k: 'lens', label: t('镜头与范围') },
    ];
    const TUNE_CAT_OF = {
      [t('高度')]: 'air', [t('转向')]: 'air', [t('俯冲')]: 'air',
      [t('速度')]: 'ground', [t('走路')]: 'ground', [t('起降')]: 'ground',
      [t('镜头')]: 'lens', [t('范围')]: 'lens',
    };
    const TUNE_CAT_KEY = 'ghibli-ride.tune.cat';
    const TUNE_DEF = {
      liftUp: 230, liftClear: 55, castleCap: 260,
      throttleMax: 2.2, throttleHold: 1.6, boostMul: 1.7,
      // 「航线速度」总倍率：一圈秒数 = 64 ÷ 它。默认 1×（442 / 202 / 705 km/h）。
      lapScale: 1,
      // 松油回落半衰期（秒）：旧版写死 λ=3.2（半衰 0.22s），满油门一松手
      // 不到半秒就掉回巡航，读作「急刹」。默认 1.0s，滑翔感明显长一截。
      throttleDrop: 1.0,
      // 触屏收翅三档的最低倍率：双击逐档减速，每档之间缓动 0.6s；
      // 中间两档由它均分算出来，所以只存这一头。
      glideMin: 0.55,
      bank: 0.72, yawRate: 1.15, hold: 2.5, recover: 0.55, wingTurn: 34,
      // 双手双击彩蛋：以当前机头为切线、圆心在右侧，绕一整圈。
      orbitRadius: 300,
      diveAngle: 15, diveDur: 1.7, diveBoost: 0.55,
      fovMin: 8, fovMax: 88, fovBase: 50, fovThr: 16, aperture: 2.8,
      // 第一视角：骑手头顶再抬高 1.1m、沿鸟背后撤 2.2m、视野 100°。
      // 后撤会把鸟头压到两成屏高左右；鞍垫在 POV 下不画，所以退多远都不会露坐垫。
      povFov: 100, povRise: 1.1, povBack: 2.2,
      // 环顾回位：lookBack = 停手后等多久开始归位（0 = 关掉），
      // lookBackDur = 归位这段转场走 95% 要几秒（越长越像自然回眸）。
      lookBack: 2.0, lookBackDur: 2.0,
      radius: 4000, ridgeClear: 45, castleClear: 14, freeMaxY: 2600, freeMaxR: 7700,
      // 边界手感三件套：软区宽 450m、外飞速度最多削 85%、导流 0.3rad/s。
      // 旧版是「越界即灌 ±0.55rad/s + 推位置」：头朝山笔直飞时两侧对称，
      // 永远选同一侧——用户读作「莫名其妙自动往左拐」。
      edgeSoft: 450, edgeDrag: 0.85, edgeTurn: 0.3,
      // 起飞默认放慢到 80：140 时整段只有 2 秒上下，读起来是「瞬间腾空、
      // 镜头一下拉远」。慢一点才像一只大鸟真的把自己抬起来。
      landSpeed: 130, takeoffSpeed: 80,
      // 走路 4m/s 对一只翼展 22m 的鸟几乎看不出来在动，默认提到 6；⇧ ×2
      // walkRange：就地落脚后的草地活动半径（台面落地走的是院子环带，不受它管）。
      // 40 是「只够绕鸟转一圈」的旧默认，落地后一迈腿就撞隐形墙；默认放到 160。
      walkSpeed: 6, walkRange: 160,
      wheelLift: 0.25, fovBaseLock: 0,
      ambience: 0.55,
    };
    const TUNE_KEY = 'ghibli-ride.tuning.v2';
    const TUNE_OLD_KEY = 'ghibli-ride.tuning.v1';
    const TUNING = { ...TUNE_DEF };
    // 谷地的飞行区圆：主圆（0,0,radius）之外唯一多出来的区域。圆心与
    // world.js 的 VALLEY 同一个点；半径 1500 压着围谷山墙的净空锥内缘，
    // 贴边飞会沿山脊线——与主世界翻近山的体验一致。
    const BEYOND = { x: 5450, z: -650, r: 1500 };
    // 西侧秋谷的飞行区圆：与谷地对称的第二个圈外区域（丘顶白城堡 + 秋林）。
    // 圆心与 world.js 的 WEST 同一个点；半径 1450 同样压着西围山墙的净空
    // 锥内缘。
    const BEYOND_W = { x: -5410, z: 650, r: 1450 };
    // 北侧湖庄的飞行区圆：第三个圈外区域（湖心湖面 + 南岸庄园别墅群）。
    // 圆心与 world.js 的 COMO 同一个点；半径 1450 同样压着北围山墙的净空
    // 锥内缘。
    const BEYOND_C = { x: 550, z: -5560, r: 1450 };
    // 垭口门厅：主圆与谷圆之间唯一的官方通道。谷心距原点 5489、谷圆半径
    // 1500，两圆只在垭口方位有 ~11m 的切线交叠——窄到玩家根本找不到入口。
    // 门厅圆把垭口走廊撑开：内缘伸进主圆 120m，外缘接进谷圆 930m，
    // 玩家贴着主圆边界飞到垭口方位时自然滑进门厅、一路进谷。其余方位
    // 主圆照旧封死——「外圈飞不出去」只给山口开了唯一一扇门。
    // r=520 是平衡点：门厅圆对主圆的最大突出只有 51m（贴边飞行无感），
    // 再大突出上百米，再小通道内缘交叠不足。西侧门厅 GATE_W 同配方镜像。
    const GATE = (() => {
      const a = Math.atan2(BEYOND.z, BEYOND.x);   // 原点→谷心方位
      return { x: Math.cos(a) * 4400, z: Math.sin(a) * 4400, r: 520 };
    })();
    const GATE_W = (() => {
      const a = Math.atan2(BEYOND_W.z, BEYOND_W.x);   // 原点→西心方位
      return { x: Math.cos(a) * 4400, z: Math.sin(a) * 4400, r: 520 };
    })();
    const GATE_C = (() => {
      const a = Math.atan2(BEYOND_C.z, BEYOND_C.x);   // 原点→北心方位
      return { x: Math.cos(a) * 4400, z: Math.sin(a) * 4400, r: 520 };
    })();
    // 边界并集判定：返回「距最近一条圆边」的超出量 over（圆内为负）与该圆
    // 的外指法线。在任一圆内都不越界；出了所有圆按 over 最小的那条边拦——
    // 玩家永远被推回**离自己最近**的边界，而不是绕远的主圆。
    // valley/west 只是提示文案的分区标记：valley 系（谷地/西谷）说「山外」，
    // 主世界说「前面是群山」。
    const EDGE_CIRCLES = [
      { x: 0, z: 0, get r() { return TUNING.radius; } },
      { x: GATE.x, z: GATE.z, r: GATE.r },
      { x: BEYOND.x, z: BEYOND.z, r: BEYOND.r, valley: true },
      { x: GATE_W.x, z: GATE_W.z, r: GATE_W.r },
      { x: BEYOND_W.x, z: BEYOND_W.z, r: BEYOND_W.r, valley: true, west: true },
      { x: GATE_C.x, z: GATE_C.z, r: GATE_C.r },
      { x: BEYOND_C.x, z: BEYOND_C.z, r: BEYOND_C.r, valley: true, north: true },
    ];
    const edgeInfo = (x, z) => {
      let best = null;
      for (const circ of EDGE_CIRCLES) {
        const dx = x - circ.x, dz = z - circ.z;
        const rc = Math.hypot(dx, dz);
        const oc = rc - circ.r;
        if (!best || oc < best.over) {
          best = {
            over: oc,
            nx: rc > 1e-6 ? dx / rc : 1,
            nz: rc > 1e-6 ? dz / rc : 0,
            valley: !!circ.valley,
            west: !!circ.west,
            north: !!circ.north,
          };
        }
      }
      return best;
    };
    const tuningLoad = () => {
      try {
        // v1 的 aperture 存的是「倍率」（0~2.5，默认 1），v2 改存 f 值（默认 2.8）。
        // 直接照搬会把老用户的 1× 读成 f/1 —— 那是最大虚化，正好反了。
        // 按 1/N 的换算把倍率折回 f 值，0 倍（全清晰）折到发散端 f/22。
        const legacy = !localStorage.getItem(TUNE_KEY) && !!localStorage.getItem(TUNE_OLD_KEY);
        const raw = localStorage.getItem(TUNE_KEY) || localStorage.getItem(TUNE_OLD_KEY);
        if (!raw) return;
        const saved = JSON.parse(raw);
        // 只认已知键：手改过的 localStorage 不该把一个 undefined 塞进物理量
        for (const k of Object.keys(TUNE_DEF)) {
          if (typeof saved[k] === 'number' && Number.isFinite(saved[k])) TUNING[k] = saved[k];
        }
        // 草地可走半径的旧默认是 40：老存档里存的就是它，只改 TUNE_DEF 对老
        // 用户不生效（落地后还是「一迈腿就撞墙」）。40 正好是旧默认值，当作用户
        // 没选过，迁到新默认；真想要 40 的人再拖一下滑杆就回来了。
        if (saved.walkRange === 40) {
          TUNING.walkRange = TUNE_DEF.walkRange;
          tuningSave();
        }
        if (legacy) {
          const mul = Math.max(TUNING.aperture, 0);
          TUNING.aperture = mul > 0.04
            ? THREE.MathUtils.clamp(2.8 / mul, 1, 22)
            : 22;
          tuningSave();
        }
      } catch { /* 隐私模式/localStorage 禁用：用默认值就完了，不必打扰用户 */ }
    };
    const tuningSave = () => {
      try { localStorage.setItem(TUNE_KEY, JSON.stringify(TUNING)); } catch { }
    };
    tuningLoad();
    // 存档里可能存着非 1× 的航线速度：上面那几行是按基准 64 秒算的，
    // 这里把一圈秒数补正，顺带把 ?route 的偏移按真实 lapSec 重算一遍。
    lapSec = LAP_BASE / THREE.MathUtils.clamp(TUNING.lapScale, 0.5, 2);
    // `?u=` 只给 QA 定格用：临时把这条路线挪到环上别的位置取景，不改路线数据。
    // 和 `?vy` / `?vp` 一类，只在 `?shot&route=` 里生效，不落盘。
    if (qpRoute) {
      const qaU = qp.has('u') ? Number(qp.get('u')) : NaN;
      qaRouteOffset = flightTForU(Number.isFinite(qaU) ? qaU : qpRoute.u);
    }
    // 面板：内容挂在设置面板的「手感」页里。改一下 = 立刻生效 + 记住；
    // 重置 = 回到实测默认值。行是首次打开设置时建一次，之后只同步读数。
    let tuneBuilt = false;
    // 俯冲一段换算成人话：扎多陡、掉多少、往前冲多远。
    // **「掉高」不做滑杆**——和「前冲」一样，它 = 角度 × 速度 × 时间，是算出来的。
    // 旧版把掉高钉成滑杆（默认 34m），于是时长只管「同一个凹陷拉多慢」：
    // 8s 和 0.6s 掉的高度一模一样（实测都是 31m），时长读起来就是「没用」。
    // 现在角度不变、时长翻倍 → 掉高和前冲一起翻倍，时长才是真的「扎了更久」。
    // 前冲 ≈ 速度 × 时长 × (1 + 提速 × 0.5)：包络对 diveK 的积分正好是 0.5。
    const DIVE_SPLIT = 0.5;          // 前一半扎下去，后一半拉回来
    // 俯冲时的平均地面速度（提速包络的积分也是 0.5），逐帧和读数共用同一个数。
    const diveSpeed = () => lapSpeedBase() * (1 + TUNING.diveBoost * 0.5);
    const diveDropWanted = () => Math.tan(THREE.MathUtils.degToRad(TUNING.diveAngle))
      * diveSpeed() * TUNING.diveDur * DIVE_SPLIT;
    const diveInfo = () => t('这一段：下扎 {a}° · 掉 {d}m · 前冲约 {f}m', {
      a: TUNING.diveAngle.toFixed(0),
      d: diveDropWanted().toFixed(0),
      f: Math.round(lapSpeedBase() * TUNING.diveDur * (1 + TUNING.diveBoost * 0.5)),
    });
    const syncTuneRow = (row, spec) => {
      const v = TUNING[spec.k];
      row.input.value = String(v);
      // 回正强度显示成秒：λ 加成换算成「偏航 900m 时的半衰期」（ln2 / (0.06 + λ)）。
      if (spec.k === 'recover') {
        row.val.textContent = `${(Math.LN2 / (0.06 + v)).toFixed(1)}s`;
        return;
      }
      if (spec.fmt) {
        row.val.textContent = spec.fmt(v);
        return;
      }
      row.val.textContent = `${spec.k === 'throttleMax' || spec.k === 'boostMul' ? '×' : ''}${(+v).toFixed(spec.step < 0.1 ? 2 : spec.step < 1 ? 1 : 0)}${spec.k === 'throttleMax' || spec.k === 'boostMul' ? '' : spec.unit}`;
    };
    // 外部入口（右上角「设置」里的环境音量）也改同一份参数：只有一个数，
    // 两个面板各存一份早晚对不上。改完立刻同步手感面板那一行，并落盘。
    let tuneRows = {};
    const applyTune = (k, v) => {
      if (!(k in TUNE_DEF)) return;
      // 航线速度是唯一会动到时钟本身的参数。u = flightT / lapSec 的分子分母
      // 必须同时改：只换分母会让相位跳一下（0.5× ↔ 2× 是 4 倍），鸟瞬移。
      // 先按比例重标 flightT，位置纹丝不动，变的是「下一秒走多快」。
      if (k === 'lapScale') {
        const nextLap = LAP_BASE / THREE.MathUtils.clamp(+v || 1, 0.5, 2);
        const ratio = nextLap / lapSec;
        if (Number.isFinite(ratio) && ratio > 0) {
          flightT *= ratio;
          qaRouteOffset *= ratio;
        }
        lapSec = nextLap;
      }
      TUNING[k] = v;
      const rec = tuneRows[k];
      if (rec) syncTuneRow(rec, rec.spec);
      tuningSave();
    };
    window.__tuning = { TUNING, DEF: TUNE_DEF, get: (k) => TUNING[k], set: applyTune };
    const buildTuneInto = () => {
      if (tuneBuilt) return;
      const pane = document.getElementById('set-pane-tune');
      if (!pane) return;
      tuneBuilt = true;
      // 子页：三颗二级 tab，每页一个可滚的 body。滑杆只建一次，切页只改
      // hidden——重建会丢拖到一半的值，也会让页脚「重置/复制」跟着跳。
      const catBar = document.createElement('div');
      catBar.className = 'tune-cats';
      catBar.setAttribute('role', 'tablist');
      catBar.setAttribute('aria-label', t('手感分类'));
      const bodies = {};
      const catBtns = {};
      for (const c of TUNE_CATS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tune-cat';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-controls', `tune-cat-${c.k}`);
        b.textContent = c.label;
        b.addEventListener('click', () => setTuneCat(c.k));
        catBar.appendChild(b);
        catBtns[c.k] = b;
        const body = document.createElement('div');
        body.className = 'tune-body';
        body.id = `tune-cat-${c.k}`;
        body.dataset.cat = c.k;
        body.setAttribute('role', 'tabpanel');
        bodies[c.k] = body;
      }
      // 上次停在哪一页就还在那一页：常改的是「操控」，别每次都从别处翻
      let tuneCat = 'air';
      try {
        const saved = localStorage.getItem(TUNE_CAT_KEY);
        if (bodies[saved]) tuneCat = saved;
      } catch { /* 隐私模式：默认第一页 */ }
      const setTuneCat = (k) => {
        if (!bodies[k]) return;
        tuneCat = k;
        for (const key of Object.keys(bodies)) {
          bodies[key].hidden = key !== k;
          catBtns[key].classList.toggle('is-on', key === k);
          catBtns[key].setAttribute('aria-selected', String(key === k));
        }
        try { localStorage.setItem(TUNE_CAT_KEY, k); } catch { }
      };
      // 每根滑杆管什么，写在面板底部的一行里，而不是塞在标签后面：
      // 标签一长就换行，18 行面板会高到推不动。鼠标悬停和拖动时都更新。
      const note = document.createElement('div');
      note.className = 'tune-note';
      note.textContent = t('拖动任意滑杆，这里说明它在管什么');
      const rows = {};
      const lastG = {};
      for (const spec of TUNE_SPEC) {
        // 手机上没有景深这个 pass，光圈滑杆就是一根拖了没反应的假滑杆。
        if (spec.k === 'aperture' && MOBILE) continue;
        const cat = TUNE_CAT_OF[spec.g] || 'air';
        const body = bodies[cat];
        if (spec.g !== lastG[cat]) {
          const g = document.createElement('div');
          g.className = 'tune-grp';
          g.textContent = spec.g;
          body.appendChild(g);
          lastG[cat] = spec.g;
        }
        const row = document.createElement('label');
        row.className = 'tune-row';
        const k = document.createElement('span');
        k.className = 'tune-k';
        k.textContent = spec.label;
        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(spec.min); input.max = String(spec.max); input.step = String(spec.step);
        const val = document.createElement('span');
        val.className = 'tune-v';
        row.append(k, input, val);
        const rec = { input, val, spec };
        rows[spec.k] = rec;
        syncTuneRow(rec, spec);
        if (spec.d) row.title = spec.d;
        // 俯冲那一组的说明后面挂一行实时换算：三根滑杆是同一个动作的三个面，
        // 拖哪一根都要能一眼读出「这一下会掉多深、飞多远」。
        const showNote = () => {
          if (!spec.d) return;
          note.textContent = spec.d
            + (spec.g === t('俯冲') ? ' · ' + diveInfo() : '')
            + (spec.live ? ' · ' + spec.live() : '');
        };
        row.addEventListener('pointerenter', showNote);
        row.addEventListener('pointerdown', showNote);
        // 指针离开就把说明还成那句提示：鼠标已经指到别处了，底部还挂着
        // 上一行的说明，读起来就是「它到底在说哪一根」。
        row.addEventListener('pointerleave', () => {
          note.textContent = t('拖动任意滑杆，这里说明它在管什么');
        });
        input.addEventListener('input', () => {
          applyTune(spec.k, +input.value);
          showNote();
          // 声音跟着取值在滑杆上的位置走音阶，拖一条线像弹五声音阶
          window.__ambience?.tick?.({
            k: Math.round(((input.value - spec.min) / (spec.max - spec.min)) * 4),
          });
        });
        body.appendChild(row);
      }
      tuneRows = rows;
      const foot = document.createElement('div');
      foot.className = 'tune-foot';
      const bReset = document.createElement('button');
      bReset.type = 'button'; bReset.textContent = t('重置默认');
      bReset.addEventListener('click', () => {
        Object.assign(TUNING, TUNE_DEF);
        for (const [key, rec] of Object.entries(rows)) syncTuneRow(rec, TUNE_SPEC.find(x => x.k === key));
        tuningSave();
        toast(t('手感已重置'));
      });
      const bCopy = document.createElement('button');
      bCopy.type = 'button'; bCopy.textContent = t('复制参数');
      bCopy.addEventListener('click', async () => {
        const json = JSON.stringify(TUNING, null, 2);
        try {
          await navigator.clipboard.writeText(json);
          toast(t('参数已复制'));
        } catch {
          // 无 https / 无权限时的兜底：把 JSON 直接弹进提示里，至少能抄
          console.log(json); toast(t('复制失败，参数已打印到控制台'));
        }
      });
      foot.append(bReset, bCopy);
      pane.append(catBar, ...TUNE_CATS.map(c => bodies[c.k]), note, foot);
      setTuneCat(tuneCat);
    };
    // 建一次就够：设置面板里两个 tab 的切换只改 hidden，不重建 24 根滑杆
    buildTuneInto();


    // ── 起降 ────────────────────────────────────────────────────
    // 空中：鸟是航线的从属物，位姿由路径完全决定。
    // 落地：鸟第一次「属于这个场景」——站在起降架上、在小范围里踱步。
    // 三段过渡（降落 / 地面 / 起飞）只改鸟自己的位姿，绝不动航线：
    // 路径还是那条路径，落地只是让它暂时不作数。
    //
    // 两个时钟必须分开：
    //   world 时钟（t）—— 云影、涟漪、旗子、鸟群。落地时也要一直走，
    //                     否则整片天会跟着「暂停」，像按了空格键。
    //   flight 时钟（flightT）—— 只有它决定航线 u。落地期间冻结，
    //                     这样起飞时鸟回到的还是刚才离开那一段航线。
    let flightT = 0;
    let restPhase = 'air';      // 'air' | 'descend' | 'ground' | 'ascend'
    let restW = 0;              // 0 = 飞行，1 = 地面（机位基向用这个混合）
    let foldW = 0;              // 收翼进度：只在最后几米才合上，不是一路飘下来都收着
    let legW = 0;               // 伸腿进度：先伸腿，再触地
    let restK = 0;              // 当前过渡的进度
    let restDur = 1;
    // 过渡段的长按加速（0~1）。不能用 boost：那是「点鸟」的瞬时量，直接乘在
    // 进度上会让这一段镜头一帧跳 1+boostMul 倍；这里再平滑一次，0.3s 内提速、
    // 松手同样 0.3s 回到默认降落/起飞速度。
    let restBoost = 0;
    // 这段爬升是怎么来的：'ground' = 正常起飞，'descend' = 取消降落拉起来。
    // 决定了爬到一半再点按钮该怎么办（见 toggleRest）。
    let ascendOrigin = 'ground';
    // 换相位那一刻的收翼/伸腿进度。正常起降这两条曲线的起点是 0 / 1 的定值，
    // 但「取消降落拉起」「取消起飞落回去」都是从半空接的：收着的翅膀不能在
    // 换相那一帧突然张开（也不能突然合上），得从这个值接着走。
    let restFromFold = 0;
    let restFromLeg = 0;
    let restLen = 1;            // 当前走的那条过渡曲线有多长（米）
    let restWStart = 0;         // 起降那一刻的机位混合值，过渡从它接着走，不跳
    let groundT0 = 0;           // 触地时刻：机位用它做 0.8s 的摆正
    const _restFrom = new THREE.Vector3();
    const _restFwd = new THREE.Vector3();   // 进入当前相位那一刻的机头朝向
    const _restFromQ = new THREE.Quaternion();
    const _airPos = new THREE.Vector3();
    const _airQ = new THREE.Quaternion();
    const _padQ = new THREE.Quaternion();
    const _rp = new THREE.Vector3();
    const _rt = new THREE.Vector3();
    const _rt2 = new THREE.Vector3();
    const _gFwd = PERCH.fwd.clone();   // 落地机位的固定朝向：面朝主堡
    // 圈外落地的「主景点」：buildDropRoute 沿机头扫地形轮廓时记下的最高点
    // （丘顶城堡方向）。地面相机的看点随 restW 从主世界焦点滑向它——不然
    // _toCastle 偏置把视线拽向 6km 外的主世界，圈外落地城堡正好出画。
    let groundLook = null;
    const _gUp = new THREE.Vector3(0, 1, 0);
    const _gRight = new THREE.Vector3();
    // 追尾机位往城堡那侧偏的最大角度（17°）。城堡在正前方时偏置归零、
    // 侧对时最大——背景从「远山」换成「村庄」，又不至于把鸟挤出画心。
    const CAM_SIDE = 0.42;
    const _camFwd = new THREE.Vector3();
    const _camUp = new THREE.Vector3();
    const _camRight = new THREE.Vector3();
    const _walkV = new THREE.Vector3();
    // 鸟的本地 -Z 是机头方向。落地朝向 = 面朝主堡
    _padQ.setFromEuler(new THREE.Euler(0, Math.atan2(-PERCH.fwd.x, -PERCH.fwd.z), 0, 'YXZ'));
    const PAD_STAND = PERCH.stand;
    const PAD_POS = new THREE.Vector3(PERCH.pos.x, PAD_STAND, PERCH.pos.z);
    // ── 就地落地 ────────────────────────────────────────────────
    // 正常的 L 是「绕城堡一圈，落回院子里的起降架」——那是展示用的进场。
    // 鸟已经压到下降限位（远郊是 −300，城堡边是 −40）时再拉出去绕一圈
    // 就是折磨：这时按 L 直接在脚下落脚，站到地形上，走同一套 descend → ground。
    // 鸟不是只认起降架的，草地上也能站。
    let groundFree = false;                    // 本次落地是不是就地
    let groundYaw = 0;                         // 就地落地的站立朝向（本地 -Z = 机头）
    let groundBaseY = PAD_STAND;               // 脚底高度（机位高度闸的基准）
    const groundAnchor = new THREE.Vector3().copy(PAD_POS);
    // ── 落地后走路 ──────────────────────────────────────────────
    // 落地不是「停在原地摆姿势」：方向键接管鸟的移动，它自己走。没按键时仍走
    // 原来那段自动小碎步（台面椭圆 / 草地原地呼吸），截图路径的确定性不变。
    // 手动走路从第一次按键时的站位接住，之后按 dt 积分——不去追 t 的解析式，
    // 否则一松手鸟就会跳回「按时间它本该在的地方」。
    let groundManual = false;                  // 这一轮落地是否已经被方向键接管
    let groundWalkInit = false;                // 手动走路的起点是否已经接住
    let groundStride = 0;                      // 步态相位（只给腿摆动用）
    let groundStrideW = 0;                     // 步幅权重 0~1
    let groundWalkYaw = 0;                     // 走路时的机头朝向
    let groundStepT = 0;                       // 脚步节拍：距下一步的计时
    let groundStepFlip = 0;                    // 左右脚交替（音高微差）
    // 地面追尾机位的方位：null = 还没接上（每次进入 ground 复位，见 setRest）。
    // 停着时用固定机位 azG；玩家一走路它就绕到行走方向背后（见相机段）。
    let groundCamAz = null;
    // QA 把手：探针让步行态的人物原地转身（形象正面自检用）。站着不动时
    // groundCamAz 不追尾、机位不跟着转——人转过去了，镜头还看着他背后，
    // 正脸就进画了。getter 惰性返回拨杆函数：声明处挂上，访问时早已声明。
    Object.defineProperty(window, '__riderTurn', {
      get() {
        return (d) => {
          groundWalkYaw = Math.atan2(Math.sin(groundWalkYaw + (d * Math.PI) / 180),
            Math.cos(groundWalkYaw + (d * Math.PI) / 180));
          return Math.round(groundWalkYaw * 57.3);
        };
      },
    });
    // 自动走过去上鸟：玩家点了「上鸟」但站在 MOUNT_REACH 外时记下鸟的位置，
    // 走路积分接管方向，走到跟前自动完成（不用他自己挪过去）。
    let autoMountTarget = null;
    let autoMountPath = null;   // 路网 waypoint 序列(buildWalkPath 产物;null=直线模式)
    let autoMountIdx = 0;
    let autoCancelT = 0;                       // 玩家持续推方向键的时长（>0.35s 交还控制权）
    // 人在庄园房间里的权重 0~1：进出门口那一下机位从室外挂距收到室内，
    // 用这个权重渐入渐出，不硬切（见相机段的庄园室内机位）。
    let roomW = 0;
    const groundPos = new THREE.Vector3();     // 手动走路的脚底锚点
    // 跳转落地的可走半径覆盖：圈外地标（东湖村镇心、丘前草坡）离落点几百米，
    // TUNING.walkRange（默认 160m）的圆域把人挡在半路。beginLanding 的
    // inPlace 分支置 650；任何一次普通降落（台面/庭院）都复位回设置值。
    let walkRangeK = null;
    // ── 上鸟 / 下鸟 ────────────────────────────────────────────
    // 落地后人是能下来的：鸟原地停住，人接管上面这套走路积分（方向键/摇杆、
    // 边界、挡路物全都现成），相机跟着人走（见相机段的 _camFocus）。
    // 空中不给下：人没有飞行动画，摘下来只剩「往下掉」这一个结局。
    let mounted = true;
    let mountBtn = null;          // 「下鸟 / 上鸟」按钮，DOM 建好后接上（见 syncMountBtn）
    // 人站在地上时的根节点。rider 是整体搬进来的（围巾/裙摆的每帧更新都在
    // rider 自己的局部坐标里算，换爹不用改），上鸟时再挂回鸟背上。
    const walker = new THREE.Group();
    walker.visible = false;
    scene.add(walker);
    // 钢琴那幅是 CSS3D（压在画布上、不吃深度），人站到画前面会被「嵌进画里」。
    // 挂画可见时把走路的角色重画一遍，盖在 CSS3D 之上；第二个 WebGL 上下文
    // 按需创建，画布不出琴房就什么都不做。
    const walkerOverlay = createWalkerOverlay({
      scene, camera, renderer, walker,
      // 挂画可见（相机在琴房里）且人也在琴房里才叠 —— 人要是走到隔壁，
      // 叠层会把她的圆片画到墙上（叠层盖在所有 WebGL 之上，吃不到遮挡）
      visible: () => !!pianoRoom?.shown
        && world.estate?.roomAt(walker.position.x, walker.position.z)?.id === 'music',
    });
    afterFrames.push(walkerOverlay.render);
    const birdPark = new THREE.Vector3();   // 下鸟后鸟停在哪儿（只给它原地呼吸用）
    const birdParkQ = new THREE.Quaternion();   // 同上，姿态也要钉住
    // 从鸟的右侧下来。2.6m 会落在收起来的翅膀上（鸟身本体就有 3~4m 宽），
    // 4.4m 才踩到翅膀外的地面；仍远小于上鸟判定 7.5m，下鸟立刻 F 就能回去。
    const DISMOUNT_SIDE = 4.4;
    const MOUNT_REACH = 7.5;     // 走到这个距离内才能上鸟（翼展 22m，站到翼下就算）
    // 走路速度走手感参数（走路速度），不再写死常量：4m/s 对翼展 22m 的鸟
    // 太慢，默认 6，面板里 1.5~20 随便调；⇧ 仍然 ×2。
    // 台面是 20.8m×20.8m 的方板（半宽 10.4）：按**方板**判在不在台上，
    // 不用内切圆——圆半径只有 7.4 时，走出去那 3m 人还压在板上，
    // 脚下却已经按草地高度算，鸟会陷进木板里。
    const PAD_DECK_HALF = 10.3;
    // 台面落地后的可走范围是「城堡基座—城墙」之间的环形空地，一圈约 600m：
    // 走路速度拉到 20m/s 时，21m 的台面 0.4 秒就撞边（读起来像没走动），
    // 环形跑道上却能一直跑。
    // 外圈以前只到 114，是因为落地机位是「鸟外侧 24m」的固定挂距——鸟再往外
    // 相机就顶进城墙（占位环 r=[139,161]，描边壳更厚）。现在机位在地面相位
    // 遇墙会保持挂距绕到墙内侧（见相机段的贴墙扫描），鸟能走到 130，贴墙
    // 回头走的时候是镜头绕半步，而不是一堵隐形墙把你拦住。
    const YARD_WALK_IN = 76;                    // 城堡基座 r=74，再留 2m
    const YARD_WALK_OUT = 130;                  // 再往外机位收到贴脸也看不成，见上
    // 不能站的地方：水里、城堡体量上、院子里的井/马厩/草垛。
    const walkBlocked = (x, z) => {
      if (world.heightAt(x, z) < -1.2) return true;
      // 城堡顶/庄园建筑顶都算「脚下实体」。但庄园里的房间是空心的：庄园
      // 自己说这点能走（室内、门洞）就放过去，墙带仍由 estate.blocked 拦。
      // 读**步行口径**：净空圆柱的 r95/r85 比墙根大出几十米裸坡，读它会
      // 把人拦在离城墙几十米的半坡上——用户实拍「一堵隐形墙」。
      if (castleWalkAt(x, z) > -1e8) {
        const estate = world.estate;
        const open = estate?.contains(x, z, 0) && !estate.blocked(x, z);
        if (!open) return true;
      }
      // 庄园：建筑、院墙、挡土墙、井、水塔、棚架柱与长椅。落地后走到庄园
      // 跟前不该穿墙过去——院子里那几排树不算挡路（与堡内树同一口径）。
      if (world.estate?.blocked(x, z)) return true;
      for (const b of world.yardBlocks || []) {
        const dx = x - b[0], dz = z - b[1];
        if (dx * dx + dz * dz < b[2] * b[2]) return true;
      }
      return false;
    };
    // 撞墙兜底。分轴滑动只在「撞上去的那一帧」有效：正对墙推时两个轴
    // 分解都为 0，人会被钉在原地；另外人一旦踩进阻挡带边沿（庄园的墙带
    // 是墙厚 0.6 + 外沿 0.5，厚 1.1m），之后每一步的检查点都在带里，
    // 分轴也全部失败——两种读起来都是「有堵隐形墙」。
    // 兜底分两步：沿墙切向滑一步（记住上次方向，免得左右抖），
    // 切向也不通就沿八向找最近的能站点滚出去。
    // 撞墙兜底。分轴滑动只在「撞上去的那一帧」有效：正对墙推时两个轴分解
    // 都为 0，人会被钉在原地；踩进阻挡带边沿之后每一步都在带里，分轴也全
    // 失败——两种读起来都是「有堵隐形墙」。滑动本身（沿庄园轴、朝最近门洞）
    // 在 estate-data 里，纯函数、Node 可测；这里只兜底庄园之外的东西
    // （院外圆域、台面环带），四向都不通时按八向找最近的能站点。
    const wallSlide = (px0, pz0, dirX, dirZ, st) => {
      const s = world.estate?.slideAlongWalls?.(px0, pz0, dirX, dirZ, st);
      if (s && !walkBlocked(s.x, s.z)) return [s.x, s.z];
      for (const r of [0.06, 0.15, 0.35, 0.7]) {
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          const x = px0 + Math.cos(a) * r, z = pz0 + Math.sin(a) * r;
          if (!walkBlocked(x, z)) return [x, z];
        }
      }
      return [px0, pz0];
    };
    // ── 自动上鸟寻路(路网视线图)─────────────────────────────────
    // 直线朝鸟走(旧版)在庄园里=穿草坪/蹭墙卡花坛,「最短但很不自然」
    // (用户实锤)。庄园本身铺了路带(roads)和门洞(doors):把人、鸟、
    // 路带端点/中点、门外点连成视线图(两两每 2m 采样 walkBlocked),
    // Dijkstra 最短=沿路走的 waypoint 序列。节点 ~30 个,remount 时算
    // 一次(毫秒级)。视线直连可达时路径=直线(=旧版行为)。
    const buildWalkPath = (sx, sz, tx, tz) => {
      const est = world.estate;
      if (!est?.siteToWorld) return null;
      const nodes = [{ x: sx, z: sz }, { x: tx, z: tz }];
      for (const r of est.roads || []) {
        for (const [px, pz] of [[r.x0, r.y0], [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], [r.x1, r.y1]]) {
          const w = est.siteToWorld(px, pz);
          nodes.push({ x: w.x, z: w.z });
        }
      }
      for (const d of est.doors || []) {
        if (!d.outsideSite) continue;
        const w = est.siteToWorld(d.outsideSite[0], d.outsideSite[1]);
        nodes.push({ x: w.x, z: w.z });
      }
      const N = nodes.length;
      const clear = (a, b) => {
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        const steps = Math.max(2, Math.ceil(d / 2));
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          if (walkBlocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
        }
        return true;
      };
      const adj = Array.from({ length: N }, () => []);
      for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
          const d = Math.hypot(nodes[j].x - nodes[i].x, nodes[j].z - nodes[i].z);
          if (d > 70 || d < 0.5) continue;
          if (!clear(nodes[i], nodes[j])) continue;
          adj[i].push([j, d]); adj[j].push([i, d]);
        }
      }
      const dist = Array(N).fill(Infinity), prev = Array(N).fill(-1), done = Array(N).fill(false);
      dist[0] = 0;
      for (;;) {
        let u = -1;
        for (let i = 0; i < N; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
        if (u < 0 || dist[u] === Infinity) break;
        if (u === 1) break;
        done[u] = true;
        for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
      }
      if (dist[1] === Infinity) return null;
      const path = [];
      for (let v = 1; v !== -1; v = prev[v]) path.unshift({ x: nodes[v].x, z: nodes[v].z });
      return path;
    };
    const _walkF = new THREE.Vector3();
    const _walkR = new THREE.Vector3();
    const _walkDir = new THREE.Vector3();
    const _groundFwd = new THREE.Vector3().copy(PERCH.fwd);
    const _landQ = new THREE.Quaternion().copy(_padQ);
    // 地面高度取三层较高者：地形 / 山体 / 城堡顶。只查 heightAt 会落进山腰
    // 或主堡屋顶，落地那一下直接穿模。城堡层读**步行口径**（castleWalkAt）：
    // walkBlocked 放人进净空圆柱的环带后，这里若还读 r95 口径会把人顶到
    // 「屋顶高度」（300m 级）——两个口径必须一起换。
    const groundAt = (x, z) => Math.max(
      world.heightAt(x, z),
      ridgeAt(x, z),
      castleWalkAt(x, z),
    );
    // 人走的「地面」：进了庄园的房间，脚下是抬起来的室内地坪（台基顶），
    // 屋顶不能算——castleTopAt 在建筑轮廓内返回屋顶，照 groundAt 走人会被
    // 顶到屋面上。房间里返回地坪，房外照旧（庄园的建筑顶仍由 walkBlocked 挡）。
    const walkGroundAt = (x, z) => {
      const f = world.estate?.floorAt?.(x, z);
      return f == null ? groundAt(x, z) : f;
    };
    // ── 门口吸附 ──
    // 庄园的门只有 2.6~3.2m 宽，主宅的墙却有 52m 长、28m 进深：按住 W 直着
    // 走过去，九成会先撞在墙上，再被分轴滑动钉在原地——读起来就是「有堵
    // 隐形墙，进门出不去」。走到门轴附近时把横向偏移往门心收敛：偏移按
    // 距离衰减，收敛量按 dt 走，读作「脚下自然拐进门」。
    // 门轴 = 门外点指向建筑中心（DOORS 给了 outsideSite，建筑给了中心）。
    const DOOR_SNAP = (() => {
      const est = world.estate;
      if (!est?.doors || !est?.buildings) return [];
      const out = [];
      for (const d of est.doors) {
        const b = est.buildings.find((v) => v.id === d.building);
        if (!b || !d.outsideSite) continue;
        const o = d.outsideSite;
        let ax = b.x + b.w / 2 - o[0];
        let ay = b.y + b.d / 2 - o[1];
        const L = Math.hypot(ax, ay) || 1;
        out.push({ ox: o[0], oy: o[1], ax: ax / L, ay: ay / L });
      }
      return out;
    })();
    const doorSnap = (dt) => {
      const est = world.estate;
      if (!DOOR_SNAP.length || !est?.worldToSite) return;
      const q = est.worldToSite(groundPos.x, groundPos.z);
      let best = null;
      for (const m of DOOR_SNAP) {
        const rx = q.x - m.ox, ry = q.y - m.oy;
        const along = rx * m.ax + ry * m.ay;        // 沿门轴：>0 朝屋里
        const lat = -rx * m.ay + ry * m.ax;         // 横向偏移（带符号）
        const alat = Math.abs(lat);
        if (along < -3.4 || along > 4.2 || alat > 4.2) continue;
        // 门内的门口不算（屋里往门口走同样该被扶正），但别把人从厅中央拉走
        const w = (1 - alat / 4.2) * (1 - Math.max(0, Math.abs(along) - 2.4) / 2.2);
        if (w <= 0) continue;
        if (!best || w > best.w) best = { w, lat, m };
      }
      if (!best) return;
      const pull = Math.min(0.85, 7 * dt) * best.w;
      const dLat = -best.lat * pull;
      const sx = q.x + dLat * -best.m.ay;
      const sy = q.y + dLat * best.m.ax;
      const p0 = est.siteToWorld(q.x, q.y);
      const p1 = est.siteToWorld(sx, sy);
      groundPos.x += p1.x - p0.x;
      groundPos.z += p1.z - p0.z;
    };
    // 鸟的原点在腹下 1.6m：脚底踩到地面 = 原点抬高 1.62（与起降架同一口径）
    const STAND_OFF = 1.62;
    // 人在地上时镜头的看点离脚底的高度：1.74m 的人取 1.45（胸口偏上），
    // 之前按鸟的口径用 STAND_OFF=1.62，人缩到人形之后镜头就一直抬着头拍天空。
    const PERSON_EYE = 1.45;

    // 下鸟：人从鸟的右侧落到地面，鸟停在原地。
    // groundPos 一直用「鸟」的口径（脚底 + STAND_OFF），所以人的脚底 = groundPos.y − STAND_OFF，
    // 走路积分一行都不用改，只是每帧把结果写给 walker 而不是鸟。
    const syncMountBtn = () => {
      if (!mountBtn) return;
      // 空中根本没有「下鸟」这回事，按钮留在那儿只会让人一直点。
      mountBtn.hidden = restPhase !== 'ground';
      const lb = mountBtn.querySelector('.lbl');
      // 字面用「下鸟 / 上鸟」：和旁边的「降落 / 起飞」分开念，
      // 否则两行都读作起降动作，看着像同一件事的两颗按钮。
      if (lb) lb.textContent = mounted ? t('下鸟') : t('上鸟');
      mountBtn.setAttribute('aria-label', mounted ? t('从大鸟背上下来') : t('回到大鸟背上'));
      mountBtn.classList.toggle('is-away', !mounted);
    };
    // ── 上下鸟的过场 ──────────────────────────────────────────────
    // 不能让 rider 在「鸟背」和「地面」之间瞬移，得有爬下去/爬上来这一下。
    // 过场里 rider 临时挂到 scene 上按世界坐标走曲线（attach 保留世界变换），
    // 走完那一帧再挂到 walker / 鸟背上。缩放也在这个过程里换：骑姿 0.85
    // （22m 翼展的大鸟背上要这么大）→ 人形 0.45（1.74m，庄园的门才进得去）。
    const MOUNT_DUR = 1.05;
    let mountTween = null;                      // { t, up }
    // 按「起飞」时人还没上鸟：上鸟过场走完（或走到鸟身边再爬上去）再起飞。
    // 直接起飞会把鸟连鞍甩走、人留在原地——见 startTakeoff。
    let takeoffPending = false;
    const SADDLE_LOCAL = new THREE.Vector3(0, 0.92, -0.60);   // 骑坐原位（见建模块）
    const _mtA = new THREE.Vector3();           // 鞍座世界坐标
    const _mtB = new THREE.Vector3();           // 脚底世界坐标
    const _mtE = new THREE.Euler(0, 0, 0, 'YXZ');
    // 下：先横移出鸟身（h 走得快），再加速落到底（v 晚一步、带重力感）。
    // 上：同一条曲线倒放——先升到鞍座高度，最后一段把身体收进去。
    const mountPath = (p, up) => {
      const q = up ? 1 - p : p;
      return { h: _s01(q / 0.62), v: _s01((q - 0.20) / 0.80) };
    };
    const finishMount = (up) => {
      mountTween = null;
      if (up) {
        bird.add(rider);
        rider.position.copy(SADDLE_LOCAL);
        rider.rotation.set(0, 0, 0);
        rider.scale.setScalar(RIDE_SCALE);
        setRiderPose(0);
        // 第一视角上鸟：围巾起点就在眼位旁边，露出来就是一块糊屏的砖红布。
        if (scarfMesh) scarfMesh.visible = !povCam;
        walker.visible = false;
        mounted = true;
        // 走路积分交回鸟：位置以鸟为准，而且**算已接住**——置回 false 的话
        // 下一次按键会按「第一次走路」重新取起点（落点锚点或台面椭圆），
        // 鸟会瞬移回刚落地的地方。
        groundPos.copy(bird.position);
        groundWalkInit = true;
        groundStrideW = 0;
        groundCamAz = null;
        toast(t('上鸟 · 起飞吧'));
        // 玩家在过场里按过「起飞」：上完鸟立刻起。放到下一拍再切相位——
        // 这一帧还在走路积分里，同一帧切 ascend 会把两套积分混在一起。
        if (takeoffPending) {
          takeoffPending = false;
          setTimeout(() => { if (mounted && restPhase === 'ground') startTakeoff(); }, 0);
        }
      } else {
        walker.add(rider);
        rider.position.set(0, WALK_FEET, 0);
        rider.rotation.set(0, 0, 0);
        rider.scale.setScalar(WALK_SCALE);
        setRiderPose(1);
        mounted = false;
        groundCamAz = null;        // 机位重新接方位，别从鸟那边甩过来
        toast(t('下鸟 · 方向键走走 · F 上鸟'));
      }
      syncMountBtn();
    };
    const updateMountTween = (dt) => {
      const tw = mountTween;
      if (!tw) return;
      tw.t = Math.min(1, tw.t + dt / MOUNT_DUR);
      const { h, v } = mountPath(tw.t, tw.up);
      // 起点终点每帧重算：上鸟途中玩家还能走，终点得跟着人走。
      _mtA.copy(SADDLE_LOCAL);
      bird.localToWorld(_mtA);
      _mtB.set(walker.position.x, walker.position.y + WALK_FEET, walker.position.z);
      rider.position.set(
        _mtA.x + (_mtB.x - _mtA.x) * h,
        _mtA.y + (_mtB.y - _mtA.y) * v,
        _mtA.z + (_mtB.z - _mtA.z) * h,
      );
      // 落地那一下压一下再回弹：匀速落地读起来像电梯在下降
      const dip = Math.sin(THREE.MathUtils.clamp((tw.t - 0.82) / 0.18, 0, 1) * Math.PI);
      if (!tw.up) rider.position.y -= dip * 0.10;
      // 朝向：鞍座上是鸟的机头方向，地面上是人走的方向，按 h 混。
      _mtE.setFromQuaternion(bird.quaternion, 'YXZ');
      const yawB = walker.rotation.y;
      let dy = yawB - _mtE.y;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      rider.rotation.y = _mtE.y + dy * h;
      // 姿态与身高跟着横移走：踏出鸟身那一刻起就是站姿/人形（h=1 站姿、
      // h=0 骑姿），下鸟是 0→1、上鸟是 1→0，两头都对得上。
      const k = _s01(h);
      setRiderPose(k);
      rider.scale.setScalar(RIDE_SCALE + (WALK_SCALE - RIDE_SCALE) * k);
      if (tw.t >= 1) finishMount(tw.up);
    };
    const dismount = () => {
      autoMountTarget = null;
      autoMountPath = null;
      takeoffPending = false;     // 手动下鸟 = 取消「等上鸟再起飞」

      if (!mounted) return false;
      if (mountTween) return false;
      if (restPhase !== 'ground') { toast(t('先落地才能下鸟')); return false; }
      // 鸟停在当前站位：手动走路已经初始化过就沿用它，没初始化过
      // （刚落地的自动碎步）就用鸟此刻的位置接住。
      const yaw = groundWalkYaw || groundYaw || Math.atan2(-_gFwd.x, -_gFwd.z);
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);        // 本地 +X（鸟的右侧）
      walker.position.set(
        bird.position.x + rx * DISMOUNT_SIDE,
        bird.position.y - STAND_OFF,
        bird.position.z + rz * DISMOUNT_SIDE,
      );
      walker.rotation.set(0, yaw, 0);
      walker.visible = true;
      birdPark.copy(bird.position);
      birdParkQ.copy(bird.quaternion);
      // 人接着走：起点就是他脚踩的地方，别让他一按键就滑回鸟身边。
      groundPos.copy(walker.position);
      groundPos.y += STAND_OFF;
      groundWalkYaw = yaw;
      groundManual = true;
      groundWalkInit = true;
      groundStrideW = 0;
      // rider 先从鸟背上摘下来挂到 scene（世界变换不变），过场按世界坐标走。
      scene.attach(rider);
      // attach 内部的欧拉分解对 yaw≈±π 的姿态（庄园落地后人面朝鸟尾方向）
      // 会给出「翻转等价表示」x≈±π——四元数世界姿态不变，但后面转场只
      // 插值 rotation.y，残留的 x 经 setFromEuler 重合成会变成真·上下翻转
      // （实测庄园落点上鸟转场人整场倒挂）。归正为纯 yaw，过场从正姿起。
      _mtE.setFromQuaternion(rider.quaternion, 'YXZ');
      rider.rotation.set(0, _mtE.y, 0);
      rider.scale.setScalar(RIDE_SCALE);
      setRiderPose(0);
      if (scarfMesh) scarfMesh.visible = false;   // 见 scarfMesh 的注释
      mountTween = { t: 0, up: false };
      mounted = false;             // 逻辑上已经下鸟：相机、按钮、走路都按人算
      groundCamAz = null;
      syncMountBtn();
      return true;
    };
    const remount = () => {
      if (mounted) return false;
      if (mountTween) return false;
      if (restPhase !== 'ground') { toast(t('先落地才能上鸟')); return false; }
      // 判定用水平距离：鸟的原点在肚子里，人的根在脚底，差一截不影响「够不够近」。
      // 但「鸟在哪」必须读下鸟时钉住的站位：ground 相里飞行积分每帧先把
      // bird.position 写到巡航航线上，走路代码之后才钉回 birdPark——自动
      // 上鸟从走路积分里调到这里时，bird.position 是 1.7km 外的航线点
      // （实测目标被改写，人扭头往世界尽头走）。
      const home = (!mounted && restPhase === 'ground') ? birdPark : bird.position;
      const dx = walker.position.x - home.x;
      const dz = walker.position.z - home.z;
      if (Math.hypot(dx, dz) > MOUNT_REACH) {
        // 远的时候不再让他自己挪：他按下「上鸟」就是要上鸟。记下鸟的位置，
        // 走路积分接管方向（见 ground 相那段），走到 MOUNT_REACH 内自动完成。
        autoMountTarget = { x: home.x, z: home.z };
        autoMountPath = buildWalkPath(groundPos.x, groundPos.z, home.x, home.z);
        autoMountIdx = 0;
        if (!groundWalkInit) {
          groundWalkInit = true;
          groundPos.set(walker.position.x, walker.position.y + STAND_OFF, walker.position.z);
          groundPos.y = walkGroundAt(groundPos.x, groundPos.z) + STAND_OFF;
          groundWalkYaw = Math.atan2(-(autoMountTarget.x - groundPos.x),
            -(autoMountTarget.z - groundPos.z));
        }
        groundManual = true;
        toast(t('走过去上鸟 · {d}m', { d: Math.round(Math.hypot(dx, dz)) }));
        return true;
      }
      // 围巾等上鸟走完（finishMount）再露出来——人还在地上时它已经挂在
      // 鸟背上了，看着像一根红飘带浮在鞍座上方。
      scene.attach(rider);
      // 同 dismount：attach 的欧拉分解会把 ±π 翻转载进 rotation.x（庄园停姿
      // yaw≈π 必现），转场只插值 y，x 残留会让人整场倒挂——归正为纯 yaw。
      _mtE.setFromQuaternion(rider.quaternion, 'YXZ');
      rider.rotation.set(0, _mtE.y, 0);
      rider.scale.setScalar(WALK_SCALE);
      setRiderPose(1);
      mountTween = { t: 0, up: true };
      return true;
    };
    const toggleMount = () => { (mounted ? dismount() : remount()); };
    // 院墙内表面在 r≈145。机位在起飞段必须留在墙里头——墙的描边壳有 5m 厚，
    // 相机贴着墙飞过去就是满屏墨色（见相机段「起飞段不许把机位挂到院墙外」）。
    const YARD_R = 128;
    const _restE = new THREE.Euler(0, 0, 0, 'YXZ');
    const _s01 = (x) => { const c = THREE.MathUtils.clamp(x, 0, 1); return c * c * (3 - 2 * c); };

    // ── 第二个落点：庄园庭院 ──────────────────────────────────────
    // 院子 40×30（site x 35..75 / y 48..78），里面能停一只 21m 翼展的鸟的
    // 空地只剩中轴 (55,56) 这一块：井在 y=69、长椅 y=74、棚架 60..68×70..74、
    // 果树在 y=51 这条线上，十字路 y61..65 只是铺装不挡站位。
    // 朝向 = 面朝主宅（site −y），和进场方向一致：鸟是朝前落下的。
    //
    // 落点高度用院面 + STAND_OFF，和起降架同一口径；不设假台面，
    // 落地后走的是「就地落脚」那套（圆域行走 + walkBlocked），
    // 所以院子里的墙、井、长椅天然挡路，走出大门还能接着走。
    const ESTATE_PAD = (() => {
      const est = world.estate;
      if (!est?.siteToWorld) return null;
      const p = est.siteToWorld(55, 56);
      const c = est.siteToWorld(55, 77.5);          // 院子中心
      const fwd = new THREE.Vector3(p.x - c.x, 0, p.z - c.z).normalize();
      return {
        pos: new THREE.Vector3(p.x, est.groundY + STAND_OFF, p.z),
        stand: est.groundY + STAND_OFF,
        ground: est.groundY,
        fwd,
        center: new THREE.Vector3(c.x, 0, c.z),
      };
    })();

    // ── 进场/离场航线 ────────────────────────────────────────────
    // 旧版的降落是「当前位置 → 台面正上方 80m → 台面」的二次贝塞尔：
    // 位置走一条近似直线，姿态却一直保持到终点才转向。两个后果都被实测拍到了——
    // 一是**倒着退下去**（速度方向和机头不一致），二是**穿城堡**
    // （从城堡另一侧按降落，直线正好从主堡里穿过去）。
    //
    // 现在按真鸟的进场拆成三段，拼成一条按弧长采样的 CatmullRom：
    //   ① 先沿当前航向拉出去、同时爬到 SAFE_Y——转弯之前先脱离地面障碍；
    //   ② 绕城堡一段弧（半径收进 RING_R=175，始终在城墙 150 之外），一路降高；
    //   ③ 沿径向往庭院俯冲过墙，最后 15m 拉平落地。
    // 姿态一律取曲线切线，所以鸟永远朝着「它正在去的地方」。
    // 环绕半径。原来是 175（城墙外 25m），看起来够——但八座角塔从 r=150 往外
    // 长到 15m，塔顶离轴心只剩 12.4m，也就是环绕线离塔面只有 10m；翼展 22m，
    // 等于每绕过一座塔就用翼尖刮一次屋顶（k≈0.96 处实测净空 0.0）。
    // 205 给到：离塔面 40m、离塔顶（258）之上 30m，横向和纵向都不再是擦边。
    const RING_R = 205;   // 环绕半径：城墙外 55m
    const SAFE_Y = 300;   // 塔尖 270 之上、巡航 330 之下
    const PAD_R = Math.hypot(PERCH.pos.x, PERCH.pos.z);
    const _ux = PERCH.pos.x / PAD_R, _uz = PERCH.pos.z / PAD_R;  // 台面方位的单位径向（向外）
    const _rad = (r, y) => new THREE.Vector3(_ux * r, y, _uz * r);
    const _route = new THREE.CatmullRomCurve3([], false, 'catmullrom', 0.4);
    const _routePts = [];
    let _path = null;                     // 抹平之后的折线路径（起降都用它）
    const _airT = new THREE.Vector3();
    const _spA = new THREE.Vector3();
    const _spB = new THREE.Vector3();

    // 把 CatmullRom 采成 1m 折线、抹平、按弧长播放。
    //
    // 为什么不能直接拿三次样条飞：控制点里既有 1000m 外的环绕采样、又有 25m
    // 一档的俯冲点，样条在环绕转俯冲那个接缝上会拐一个 40°+ 的急弯。实测单帧
    // 鸟头转过 47°、机位被甩出去 30m（瞬时 1782m/s）——画面读起来是「抽一下」。
    // 移动平均把急弯摊到 80m 上：单帧航向变化 33°→5°，航迹长度和落点几乎不变
    // （2064→2006m，末点逐位相同），过墙高度还高了一点（207→208m）。
    // 两端不平滑：起点必须是鸟此刻的真实位置，终点必须正好是台面。
    const _smoothPath = (curve, winM, passes = 4) => {
      const L = curve.getLength();
      const n = Math.max(8, Math.ceil(L));          // 1m 一个点
      const P = [];
      for (let i = 0; i <= n; i++) P.push(curve.getPointAt(i / n, new THREE.Vector3()));
      const w = Math.max(2, Math.round(winM));
      let a = P;
      for (let pass = 0; pass < passes; pass++) {
        const b = a.map((p) => p.clone());
        for (let i = 0; i < a.length; i++) {
          // 端点权重从 0 渐入：头尾各 1.5w 个点逐渐参与平滑
          const k = Math.min(1, Math.min(i, a.length - 1 - i) / (w * 1.5));
          if (k <= 0) continue;
          let sx = 0, sy = 0, sz = 0;
          for (let j = -w; j <= w; j++) {
            const q = a[Math.min(a.length - 1, Math.max(0, i + j))];
            sx += q.x; sy += q.y; sz += q.z;
          }
          const inv = 1 / (w * 2 + 1);
          b[i].lerp(_spA.set(sx * inv, sy * inv, sz * inv), k);
        }
        a = b;
      }
      const cum = new Float64Array(a.length);
      for (let i = 1; i < a.length; i++) cum[i] = cum[i - 1] + a[i].distanceTo(a[i - 1]);
      const len = cum[cum.length - 1];
      const at = (s, out) => {
        const d = THREE.MathUtils.clamp(s, 0, 1) * len;
        let lo = 0, hi = a.length - 1;
        while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
        const f = (d - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
        return out.copy(a[lo]).lerp(a[hi], f);
      };
      return {
        len,
        at,
        // 切线用 0.6% 弧长的弦：折线的逐段方向是阶梯的，取弦等于再抹一次
        tangent: (s, out) => out.subVectors(at(s, _spA), at(Math.max(0, s - 0.006), _spB)).normalize(),
      };
    };

    // 进场：拉出 → 环绕 → 俯冲
    const buildLandRoute = () => {
      _routePts.length = 0;
      const cur = bird.position.clone();
      const head = _fwd.clone(); head.y = 0;
      if (head.lengthSq() < 1e-5) head.copy(PERCH.fwd).negate();
      head.normalize();
      _routePts.push(cur.clone());
      const p1 = cur.clone().addScaledVector(head, 130);
      p1.y = Math.max(cur.y, SAFE_Y);
      _routePts.push(p1);

      const r1 = Math.max(Math.hypot(p1.x, p1.z), RING_R + 55);
      const a1 = Math.atan2(p1.z, p1.x);
      const padA = Math.atan2(PERCH.pos.z, PERCH.pos.x);
      // 取方位角的较短一侧：绕半圈就够了，绕一整圈要多飞十几秒
      const dA = ((padA - a1 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const N = 6;
      for (let i = 1; i <= N; i++) {
        const s = i / N;
        const a = a1 + dA * s;
        // 半径前段收得快：从 1000m 外绕一整圈要飞十几秒，收进 300m 以内再讲构图
        const r = RING_R + (r1 - RING_R) * Math.pow(1 - s, 1.6);
        _routePts.push(new THREE.Vector3(
          Math.cos(a) * r,
          THREE.MathUtils.lerp(p1.y, 288, Math.pow(s, 0.75)),
          Math.sin(a) * r,
        ));
      }
      // 俯冲：从 r=205 沿径向进庭院，坡度约 53°——和原来同一角度，整体往外、
      // 往上挪了 30m，好处是过墙时的高度从 15m 净空变成 33m（雉堞顶 191），
      // 而且航线在塔尖（258）之上掠过，不再从塔与塔之间的低位钻进去。
      _routePts.push(_rad(186, 276), _rad(164, 246), _rad(143, 214), _rad(123, 180));
      _routePts.push(new THREE.Vector3(PAD_POS.x, PAD_STAND, PAD_POS.z));
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 40);
      return _path.len;
    };

    // 庄园进场：拉出 → 环绕庄园 → 沿院中轴俯冲进庭院。
    //
    // 和城堡那条同构，只有三处不同：
    //   ① 环绕中心是庄园中心（不是世界原点），半径 190——庄园半对角只有 95，
    //      这个距离一圈都在墙外，没有角塔那种要逐个量净空的建筑；
    //   ② 安全高度院面 +200（主宅屋脊才 +14.5），环绕段能把整座庄园读全；
    //   ③ 俯冲沿 site x=55 的中轴从下院方向进来。之所以不走落点「正面」
    //      （主宅一侧）：主宅占掉 y 6..34，从那边进场等于贴着屋顶擦过来再
    //      扎进 30m 深的院子，读起来是「砸下来」而不是「落下来」。
    //      从下院进来只要过一处真障碍：水塔 (66,110) 顶 +10.5，横向只差 11m，
    //      所以 r=45 那一点压在 +28（水塔上方 9m），过了塔才收到落点。
    const EST_ORBIT = 190;
    const EST_SAFE = ESTATE_PAD ? ESTATE_PAD.ground + 200 : 270;
    const buildEstateLandRoute = () => {
      const cur = bird.position.clone();
      const head = _fwd.clone(); head.y = 0;
      if (head.lengthSq() < 1e-5) head.copy(ESTATE_PAD.fwd).negate();
      head.normalize();
      _routePts.length = 0;
      _routePts.push(cur.clone());
      const p1 = cur.clone().addScaledVector(head, 130);
      p1.y = Math.max(cur.y, EST_SAFE);
      _routePts.push(p1);

      const C = ESTATE_PAD.center;
      const r1 = Math.max(Math.hypot(p1.x - C.x, p1.z - C.z), EST_ORBIT + 70);
      const a1 = Math.atan2(p1.z - C.z, p1.x - C.x);
      // 环绕收尾要落在「进场射线」的方位上：射线从庄园中心沿 −fwd 出去
      const padA = Math.atan2(-ESTATE_PAD.fwd.z, -ESTATE_PAD.fwd.x);
      const dA = ((padA - a1 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const N = 6;
      for (let i = 1; i <= N; i++) {
        const s = i / N;
        const a = a1 + dA * s;
        const r = EST_ORBIT + (r1 - EST_ORBIT) * Math.pow(1 - s, 1.6);
        _routePts.push(new THREE.Vector3(
          C.x + Math.cos(a) * r,
          THREE.MathUtils.lerp(p1.y, EST_SAFE + 12, Math.pow(s, 0.75)),
          C.z + Math.sin(a) * r,
        ));
      }
      // 俯冲段：r 是从庄园中心**沿进场射线**量出去的距离，
      // 落点正好在 r = 21.5（中心到下墙方向 77.5 − 落点 56）。
      const fw = ESTATE_PAD.fwd;
      const er = (r, y) => new THREE.Vector3(C.x - fw.x * r, y, C.z - fw.z * r);
      const G = ESTATE_PAD.ground;
      _routePts.push(
        er(150, G + 150), er(105, G + 115), er(72, G + 80),
        er(45, G + 28), er(30, G + 18),
      );
      _routePts.push(ESTATE_PAD.pos.clone());
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 40);
      return _path.len;
    };

    // 就地进场：从当前位置往下收，落点压在机头前一小段。
    // 为什么不落原地：纯垂直的末段切线是 (0,−1,0)，姿态基向量
    // `_right = fwd × up` 会退化成零向量，四元数直接算成 NaN。
    // 往前让 12~45m（按掉高定），末段倾斜 60°~70°，既安全又像鸟在收翅。
    const buildDropRoute = (at = null) => {
      const cur = bird.position.clone();
      const head = _fwd.clone(); head.y = 0;
      if (head.lengthSq() < 1e-5) head.copy(_groundFwd);
      // 「回到原位」(at):落点和机头都还原成升空前的——那块地面落过、
      // 干地校验过,直接用,不再弧扫。
      if (at) {
        head.set(at.fx, 0, at.fz);
        if (head.lengthSq() < 1e-3) { head.copy(_fwd); head.y = 0; }
      }
      head.normalize();
      const drop = Math.max(1, cur.y - groundAt(cur.x, cur.z));
      const ahead = THREE.MathUtils.clamp(drop * 0.45, 12, 45);
      let tx = at ? at.x : cur.x + head.x * ahead;
      let tz = at ? at.z : cur.z + head.z * ahead;
      // 机头前方是水面/建筑时沿左右弧扫干地：nearestRingPoint 的切线两侧
      // 本来就「任一侧合格」（canDrop 的 ||），落点搜索也得对称——不然
      // 机头正对湖面（北汀湖庄落地朝对岸主景）时直接翻进回机场分支。
      if (!at && (world.heightAt(tx, tz) < -1 || castleTopAt(tx, tz) >= -1e8)) {
        const baseYaw = Math.atan2(head.x, head.z);
        let found = false;
        for (const off of [0.7, -0.7, 1.4, -1.4, 2.1, -2.1, Math.PI]) {
          const hx = Math.sin(baseYaw + off), hz = Math.cos(baseYaw + off);
          const px = cur.x + hx * ahead, pz = cur.z + hz * ahead;
          if (world.heightAt(px, pz) >= -1 && castleTopAt(px, pz) < -1e8) {
            // 只挪落点不扭机头：扫描方向写回 head 会把站立朝向、gEl 采样、
            // 落地视线全部带偏（北汀湖庄实测机头被翻到 117° 背对湖和城堡，
            // 主景采样全扫内陆缓坡）——机头保持 face，湖景位照旧朝主景
            tx = px; tz = pz; found = true;
            break;
          }
        }
        if (!found) { tx = cur.x + head.x * ahead; tz = cur.z + head.z * ahead; }
      }
      const y0 = groundAt(tx, tz) + STAND_OFF;
      groundAnchor.set(tx, y0, tz);
      groundBaseY = y0;
      // 落地机位的仰角：沿机头方向扫前方地形/建筑轮廓，有丘或塔就把镜头
      // 抬起来——圈外白城堡在丘顶（落点仰看 ~25°），平视机位把主景挤在
      // 画框顶缘之外。_groundFwd 带 y 后 elG（asin(_gFwd.y)）自然非零，
      // 相机混合段的 0.38rad 上限照常兜底。
      let gEl = 0, lookX = 0, lookZ = 0, lookY = 0;
      // 圈外世界才有「丘顶主景」可言（主世界台面靠 castle bias + 落地抬升那套），
      // 用落点到世界原点的水平距离划界：圈外三个世界都在 4500m 开外
      const outer = Math.hypot(tx, tz) > 3000;
      if (outer) {
        // 800/1200 两档远样：北汀湖庄落点机头前方全是湖面（负仰角），
        // 真正的主景是 1200m 外的城堡丘——采样半径不够它永远不进构图
        for (const d of [120, 220, 340, 480, 800, 1200]) {
          const sx = tx + head.x * d, sz = tz + head.z * d;
          const peak = Math.max(world.heightAt(sx, sz), castleTopAt(sx, sz));
          const e = Math.atan2(peak - y0, d);
          if (e > gEl) { gEl = e; lookX = sx; lookZ = sz; lookY = peak; }
        }
        gEl = Math.min(gEl, 0.45);
      }
      // 主景点：机头前方轮廓最高点（圈外=丘顶城堡方向）。平原上 gEl=0 不设，
      // 地面相机看点照旧用主世界焦点。
      // y 取落点地面到峰值高度差的 45%：塔尖绝对高度是相对量陷阱——
      // 相机降到鸟上方 4m 后，绝对高度点会算出与采样时完全不同的仰角。
      groundLook = outer && gEl > 0.06
        ? { x: lookX, y: y0 + (lookY - y0) * 0.45, z: lookZ }
        : null;
      // QA/调试口：探针读落地决策的机头方位与仰角（orient-probe.mjs 用）
      window.__landDbg = {
        headAz: Math.round(Math.atan2(head.x, head.z) * 57.3),
        gEl: +gEl.toFixed(3),
        ahead: Math.round(ahead),
        drop: Math.round(drop),
      };
      // 站立朝向 = 落地那一刻的水平机头；地面段不再跟着走，免得原地打转
      groundYaw = Math.atan2(-head.x, -head.z);
      _landQ.setFromEuler(new THREE.Euler(0, groundYaw, 0, 'YXZ'));
      _groundFwd.set(head.x, gEl, head.z).normalize();
      _routePts.length = 0;
      _routePts.push(cur.clone());
      if (at) {
        // 回原位的水平行程可能有几百米（升空爬升漂出去的距离）：中间两点
        // 按比例摊在全程上，读作「斜着滑回去」；照搬就地落脚那两点（只前
        // 推 ahead/2 ≈ 20m）会变成「先垂直下坠再水平长滑」。
        _routePts.push(new THREE.Vector3(
          cur.x + (tx - cur.x) * 0.35, cur.y - drop * 0.5,
          cur.z + (tz - cur.z) * 0.35));
        _routePts.push(new THREE.Vector3(
          cur.x + (tx - cur.x) * 0.8, y0 + drop * 0.16,
          cur.z + (tz - cur.z) * 0.8));
      } else {
        _routePts.push(new THREE.Vector3(
          cur.x + head.x * ahead * 0.5, cur.y - drop * 0.45,
          cur.z + head.z * ahead * 0.5));
        _routePts.push(new THREE.Vector3(tx - head.x * 4, y0 + drop * 0.18, tz - head.z * 4));
      }
      _routePts.push(new THREE.Vector3(tx, y0, tz));
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 10);
      return _path.len;
    };

    // 取消起飞：从当前位置直接俯冲回台面。
    // 不能借 buildLandRoute（环绕城堡进场）——那条航线本来就是先把鸟拉到
    // 进场高度（288）再绕圈，从半空按「取消」等于看着它又飞了两秒才回落，
    // 读起来就是「取消之后继续起飞」。这里直接对准台面收下去：起飞是近乎
    // 垂直离开台面的，所以回程很短。
    // 末段必须带水平向前量：纯垂直的切线会让姿态基向量 `_right = fwd × up`
    // 退化成零向量（同 buildDropRoute 的坑）。
    const buildPadReturnRoute = () => {
      const cur = bird.position.clone();
      const drop = Math.max(1, cur.y - PAD_STAND);
      const dir = new THREE.Vector3(PAD_POS.x - cur.x, 0, PAD_POS.z - cur.z);
      const reach = dir.length();
      // 正上方起飞时水平方向为零：拿台面朝向的反向当进近方向
      if (reach < 0.5) dir.copy(PERCH.fwd).negate();
      dir.normalize();
      const lead = THREE.MathUtils.clamp(reach * 0.5, 2, 8);
      _routePts.length = 0;
      _routePts.push(cur.clone());
      _routePts.push(new THREE.Vector3(
        THREE.MathUtils.lerp(cur.x, PAD_POS.x, 0.5),
        cur.y - drop * 0.42,
        THREE.MathUtils.lerp(cur.z, PAD_POS.z, 0.5)));
      _routePts.push(new THREE.Vector3(
        PAD_POS.x - dir.x * lead,
        PAD_STAND + Math.max(4, drop * 0.16),
        PAD_POS.z - dir.z * lead));
      _routePts.push(PAD_POS.clone());
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 12);
      return _path.len;
    };

    // 起飞汇入点：不咬「离台面最近」那一点，而是沿航线再往前 160m。
    //
    // 最近点几乎就在台面正上方（水平只差 33m），航线经过那里时是**横穿院子**
    // 的——切线指向台面另一侧。原地汇入等于：垂直爬升时朝一个方向漂、到顶再
    // 掉头 180° 去对切线。实测旧版 t≈1.47s 航向从 -44° 一帧翻到 143°、位置
    // 倒退 8m，「拐来拐去」就是这里来的（旧版最后那个「沿航线反方向退 55m」
    // 的控制点把航线钩成了一个回环）。往前咬 160m，台面→汇入点的方向与切线
    // 只差 12°，蹿起来顺势压机头就并进去了，全程航向单调。
    const TAKEOFF_JOIN_M = 160;

    // 离场：垂直蹿起 → 压机头 → 顺着汇入切线并进航线
    //
    // 三条约束同时成立才不拐：
    //   ① 起跳段几乎竖直。台面在院墙里（r=105）、主堡塔尖 322，低空任何
    //      横向位移都等于从塔楼之间穿过去——前 17% 的水平行程吃掉 86% 的高度。
    //   ② 末段直接铺在汇入切线上。非闭合样条的末端切线由最后两点定，所以
    //      倒数第二点取「汇入点沿切线后退 50m」，末端切线天然等于 air 相位
    //      第一帧的朝向，交接不甩姿态。
    //   ③ 中间不许有第二个拐点：水平投影从「台面→汇入点」缓缓并到切线，
    //      只转 12°，是一条弧，不是 S。
    const buildTakeoffRoute = () => {
      _routePts.length = 0;
      const from = bird.position.clone();
      const E = _airPos;
      const T = new THREE.Vector3(_airT.x, 0, _airT.z);
      if (T.lengthSq() < 1e-6) T.set(-PERCH.fwd.x, 0, -PERCH.fwd.z);
      T.normalize();
      const dir = new THREE.Vector3(E.x - from.x, 0, E.z - from.z);
      if (dir.lengthSq() < 1) dir.copy(T);
      dir.normalize();
      const h = Math.max(60, E.y - from.y);
      _routePts.push(from.clone());

      // 台面在城堡内院（r≈105）：主堡占 |x|,|z|≲70、塔尖 322，而并线点在城堡
      // 正对面 675m 外。任何「朝并线方向直着爬」的 45° 都会从塔身里穿过去
      // ——旧版就是这么干的，只能先垂直拔到 330 再从塔尖上 5m 掠过。
      // 改成鸟的爬法：贴着内院半径**切向**爬升。等半径圆周上 45° 就是
      // 「转 1 弧度爬 R 米」，爬到院墙之上（SAFE_Y）再切出去并线——
      // 机头从离台面第一秒起就是 45°，不再有机头朝天那一段。
      const r0 = Math.hypot(from.x, from.z);
      const yTop = Math.min(E.y, Math.max(from.y + h * 0.5, SAFE_Y));
      if (r0 < 150 && from.y < yTop - 40) {
        const a0 = Math.atan2(from.z, from.x);
        // 逆时针切向 (−sin, cos) 与「台面→并线」同向才转这边，否则反过来
        const sgn = (-Math.sin(a0) * dir.x + Math.cos(a0) * dir.z) >= 0 ? 1 : -1;
        const R = Math.max(70, r0);
        const dA = Math.max(0, (yTop - from.y) / R);   // 45°：Δy = R·Δθ
        const N = Math.max(3, Math.ceil(dA / (Math.PI / 12)));
        for (let i = 1; i <= N; i++) {
          const s = i / N;
          const a = a0 + sgn * dA * s;
          _routePts.push(new THREE.Vector3(
            Math.cos(a) * R, from.y + (yTop - from.y) * s, Math.sin(a) * R));
        }
      } else {
        // 已经在墙外 / 半空（取消降落拉起）：直接按 45° 朝并线爬
        const dNeed = Math.max(0, Math.min(h, E.y - 1.0 - from.y));
        const steps = Math.max(1, Math.ceil(dNeed / 60));
        for (let i = 1; i <= steps; i++) {
          const d = (dNeed / steps) * i;
          _routePts.push(new THREE.Vector3(
            from.x + dir.x * d, from.y + d, from.z + dir.z * d));
        }
      }
      _routePts.push(new THREE.Vector3(E.x - T.x * 50, E.y - 1.0, E.z - T.z * 50));
      _routePts.push(E.clone());
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 24);
      return _path.len;
    };

    // 外圈世界「升空俯瞰」的拉起：没有航线可并，但也不能直着蹿——纯垂直
    // 路径的切线朝天，机头 90° 仰死，读作「被吊起来」（用户实测截图）。
    // 仰角弧：高度按 smoothstep 包络摊在 run 水平行程上——峰值仰角
    // atan(climb·1.5/run) ≈ 40°，起步/末段都接近平飞（起步从站姿顺接、
    // 末段交接 up 段不甩机头）。单峰缓变没有拐点：上一版三点折线在中点
    // 从 68° 急压到 16°，smoothpath 的移动平均在拐点处过冲，读作「顿挫
    // 一下才继续飞升」；弧线本身光滑，平均窗不再改变形状。
    const buildVerticalTakeoff = () => {
      _routePts.length = 0;
      const from = bird.position.clone();
      const head = _fwd.clone(); head.y = 0;
      if (head.lengthSq() < 1e-5) head.set(-PERCH.fwd.x, 0, -PERCH.fwd.z);
      if (head.lengthSq() < 1e-5) head.set(0, 0, 1);
      head.normalize();
      const run = 260, climb = 150, N = 12;
      _airPos.set(from.x + head.x * run, from.y + climb, from.z + head.z * run);
      _routePts.push(from.clone());
      for (let i = 1; i <= N; i++) {
        const s = i / N;
        const e = s * s * (3 - 2 * s);
        _routePts.push(new THREE.Vector3(
          from.x + head.x * run * s, from.y + climb * e, from.z + head.z * run * s));
      }
      _route.points = _routePts;
      _route.updateArcLengths();
      _path = _smoothPath(_route, 24);
      return _path.len;
    };

    const setRest = (phase, dur) => {
      restPhase = phase;
      restK = 0;
      restDur = dur;
      restBoost = 0;
      // 任何一次阶段切换都从平机身起步：升降抬头是「按住时才有」的姿态，
      // 别让上一次爬升的 40° 带进起飞/降落航线（那两段的姿态由航线切线管）。
      liftPitchEase = 0;
      // 驾驶位移在落地时归零：进场航线的起点就是「鸟此刻的位置」（含这段
      // 偏移），所以清零本身不产生位移；不归零的话它会一直挂着，起飞时
      // 再叠回去——飞机已经落过地了，那段侧偏不该还在。
      if (phase === 'descend') {
        driveOff.set(0, 0, 0); driveLift = 0; liftV = 0; liftRate = 0; liftPrevFrame = 0;
        liftBounce = 0; liftBounceV = 0; liftAtLim = false; liftPitchEase = 0;
        // 落地就展翅：收翅档位不该带进下一段飞行。
        glideGear = 0; glideK = 1;
      }
      restWStart = restW;
      restFromFold = foldW;
      restFromLeg = legW;
      // 每次落地/起飞换相位：地面追尾方位重新接住（进入 ground 时置空，
      // 相机段第一帧拿 azG 起步）。
      if (phase === 'ground' || phase === 'ascend') groundCamAz = null;
      _restFrom.copy(bird.position);
      _restFromQ.copy(bird.quaternion);
      _restFwd.copy(_fwd);
      if (landBtn) {
        // 图标和文字一起换：落地之后这颗按钮的动作变成「起飞」，
        // 只改文字不改箭头，读到的还是「往下落」
        // ground = 已落地、可以起飞；ascend = 正在起飞。两段都该显示向上的
        // 箭头和「起飞」——旧写法只认 ground，爬升途中图标和文字会退回「降落」。
        // 「取消降落 · 拉起回巡航」这一段虽然也走 ascend 相位，但它不是在起飞：
        // 按钮此刻按下去要干的是**重新降落**（见 reverseRest），所以图标得是
        // 「降落」、也不该高亮成正在进行中的起飞。
        const up = phase === 'ground' || (phase === 'ascend' && ascendOrigin === 'ground');
        landBtn.classList.toggle('is-takeoff', up);
        // 下降 / 爬升这两段过渡里按钮实心高亮 + 露出文字（「降落」/「起飞」）；
        // 落到 ground 就只剩起飞图标，不再挂着文字。触屏的显示规则见 index.html。
        landBtn.classList.toggle('is-busy', phase === 'descend' || (phase === 'ascend' && ascendOrigin === 'ground'));
        const lb = landBtn.querySelector('.lbl');
        // 两个字：按钮挪到右下角以后，和 i 图标同一行，长文案会把那颗圆图标挤走。
        // 「降落」已经说清了动作，「休息」是结果，不是这一个按钮在干的事。
        if (lb) lb.textContent = up ? t('起飞') : t('降落');
        landBtn.setAttribute('aria-label', up ? t('起飞') : t('降落'));
      }
      // 上下鸟按钮跟着相位走：只有 ground 才露出来
      syncMountBtn();
      // 翻书按钮同理：离地就不该再亮着（走路积分只在 ground 跑，相位一换
      // 就没人刷它了——这里补一刀，起飞瞬间按钮收掉）
      syncBookBtn();
      // 驾驶偏置不在相位切换时硬清零：正按着 A 去点降落的话，硬清零会让
      // 机位方位在**一帧**里从 azG+35° 跳回 azG。update 里 `!driving` 分支
      // 用 6/s 的斜坡收回，0.5 秒走完——那才是这一下该有的长度。
      // 配乐那一段在模块作用域，读不到这里的闭包变量——相位用事件递出去。
      // setRest 只在真正换相位时调（每帧不会重复），所以不会连发。
      window.dispatchEvent(new CustomEvent('ride:phase', { detail: phase }));
    };
    // 进场降落。从空中按降落和「起飞爬到一半反悔」共用这一条：两者的差别
    // 只有 toast 的那两个字，航线、落点判定、机位全部一样。
    const beginLanding = (label, target = 'castle', opts = {}) => {
      // 盘旋 / 飞天中按降落：先退出接管，再按当前位置做进场航线。
      if (orbit) endOrbit();
      endSkyRide();
      skyAfterTakeoff = false;   // 降落了，「升空俯瞰」不再挂账
      closeLandPanel?.();
      // 已经压到下降限位时，就地落脚，不再拉出去绕圈。
      // 判据是「最近 1.5s 内压到过限位」而不是当前高度：松手后 driveLift
      // 以 ~6/s 往回收，人从松手到按 L 早就把高度还回去了；只看当前帧
      // 等于这个功能只在「按住 Q 的同时按 L」才对，能用但不直觉。
      // 远郊的限位由 castleLim 给（不是 liftClear），所以也不能拿
      // clearance 当判据——那里压到底离地还有 80 多米，照样该就地落。
      const clear = bird.position.y - groundAt(bird.position.x, bird.position.z);
      // 玩家点名要落院子时不走「就地落脚」：那是「懒得飞回去」的捷径，
      // 和「我要去那座院子」是两件事。
      // inPlace：开场「去某地」用——人到目的地就该落脚，不等玩家先压一次限位。
      groundFree = !!opts.inPlace || (target === 'castle' && performance.now() - floorT < 1500);
      // 落地过程必须跟着鸟看，否则等于把它丢了；第一视角则一路保持
      refocusFollow();
      // 庄园：落点是固定的庭院空地，重走一遍就地落地那套地面逻辑
      // （圆域行走 / walkBlocked 认院墙与井），但锚点不按脚下草坡现算。
      if (target === 'estate' && ESTATE_PAD) {
        groundFree = true;
        walkRangeK = null;             // 院子走路走环带，不吃草地覆盖值
        groundBaseY = ESTATE_PAD.stand;
        groundAnchor.copy(ESTATE_PAD.pos);
        groundYaw = Math.atan2(-ESTATE_PAD.fwd.x, -ESTATE_PAD.fwd.z);
        _landQ.setFromEuler(new THREE.Euler(0, groundYaw, 0, 'YXZ'));
        _groundFwd.copy(ESTATE_PAD.fwd);
        _gFwd.copy(ESTATE_PAD.fwd);
        restW = 0;
        restLen = buildEstateLandRoute();
        setRest('descend', THREE.MathUtils.clamp(restLen / TUNING.landSpeed, 2.5, 20));
        toast(t('{label} · 环绕庄园进场', { label }));
        return;
      }
      if (target === 'estate') {
        // 没有庄园（世界构建失败）：退回城堡，别把按钮点成哑的。
        toast(t('这座世界没有庄园 · 落回起降架'));
      }
      if (groundFree) {
        restLen = buildDropRoute(opts.at || null);
        // 两种地方不落脚，回起降架走环绕进场：
        // ① 湖面/河面——heightAt 在水平面以下是湖盆（-40m），而 groundAt 被
        //    ridgeAt 的 0 兜到水面，真落下去就是「浮在水上」；
        // ② 城堡建筑上——castleTopAt 是**保守包围盒**的顶（主堡 322），
        //    实际屋顶是锥面/坡面，按包围盒顶站会悬在半空。
        const dry = world.heightAt(groundAnchor.x, groundAnchor.z) >= -1;
        const openGround = castleTopAt(groundAnchor.x, groundAnchor.z) < -1e8;
        if (dry && openGround) {
          // 落地机位顺着落点机头看：草地上的固定机位没有「面朝主堡」可言，
          // 用台面那套 _gFwd 会把镜头架到鸟的正侧/正后方之外。
          _gFwd.copy(_groundFwd);
          // 进场段是飞行机位：从「起飞爬到一半反悔」进来时，restW 还挂在
          // 地面那套上（爬到 40% 时是 0.3 上下），不清掉整段进场都会带着
          // 台面的仰角和挂距。
          restW = 0;
          // 跳转落地要「有过程」：玩家从几公里外传来、离地 100~300m，
          // 按 1.2~5s 的快落公式一两秒就砸到地上，读作「突然掉下来」。
          // inPlace（去某地）给 4.5~11s 的缓降——像盘旋收翅滑下去；
          // 玩家压限位按 L 的就地落脚保持快落（那是主动行为）。
          setRest('descend', opts.inPlace
            ? THREE.MathUtils.clamp(restLen / TUNING.landSpeed * 2.2, 4.5, 11)
            : THREE.MathUtils.clamp(restLen / Math.max(50, TUNING.landSpeed * 0.5), 1.2, 5));
          // 跳转落地的可走范围跟着地标走：落点离镇心/丘前几百米，
          // walkRange 默认 160m 的圆域会把人挡在半路（读作「隐形墙」）。
          if (opts.inPlace) walkRangeK = 650;
          toast(t('{label} · 就地落脚（离地 {c}m）', { label, c: Math.round(clear) }));
          return;
        }
        groundFree = false;
      }
      // 回机场：把上一轮就地落地留下的锚点/朝向复位，别把草地的坐标带进院子里
      walkRangeK = null;               // 台面/庭院走路走院子环带，可走半径回设置值
      groundLook = null;               // 看点同理：圈外的丘顶别带进主世界台面
      groundBaseY = PAD_STAND;
      groundAnchor.copy(PAD_POS);
      _landQ.copy(_padQ);
      _groundFwd.copy(PERCH.fwd);
      _gFwd.copy(PERCH.fwd);
      restLen = buildLandRoute();
      // 时长按航程给：在湖边按和贴着城堡按，不该是同一段 5 秒
      restW = 0;
      setRest('descend', THREE.MathUtils.clamp(restLen / TUNING.landSpeed, 2.5, 20));
      toast(t('{label} · 环绕城堡进场', { label }));
    };
    const startLand = () => {
      if (restPhase !== 'air') return;
      beginLanding(t('降落'));
    };
    const startTakeoff = () => {
      if (restPhase !== 'ground') return;
      // 人还在鸟背上才谈得上起飞。下鸟之后点「起飞」，鸟自己飞走、
      // 人被留在地上——那就不是「起飞」，是把人丢下了。
      // 而且**必须真的上完鸟**：上鸟过场只在地面相里推进（updateMountTween
      // 的调用点在走路分支），过场没走完就 setRest('ascend')，人会被冻在
      // 半路、mounted 一直是 false，鸟带着空鞍飞走。所以这里先记一笔
      // 「等上鸟」，过场（或自动走过去）完成时再起。
      if (!mounted) {
        if (mountTween) {
          // 正在**下鸟**途中按起飞（F 之后 1 秒内又按 T）：下鸟过场只会以
          // up=false 收尾，光记「等上鸟」永远等不到。把过场原地倒放成上鸟
          // ——mountPath 对 p 和 1-p 是对称的，人在半空的位置不会跳。
          if (!mountTween.up) mountTween = { t: 1 - mountTween.t, up: true };
          takeoffPending = true;
          return;
        }
        if (autoMountTarget) { takeoffPending = true; return; }
        if (!remount()) return;
        takeoffPending = true;
        return;
      }
      takeoffPending = false;
      // 快照升空前的落点（空中「回到原位」用）。_groundFwd 带 y（主景仰角），
      // 这里只取水平方向，落回时在 buildDropRoute 里归一。
      skyFromGround = {
        x: groundAnchor.x, z: groundAnchor.z,
        fx: _groundFwd.x, fz: _groundFwd.z,
      };
      // 「升空俯瞰」在外圈世界不并线：三条航线环都绕主世界（最远 2.6km），
      // 圈外世界（东谷/西谷/北湖庄，距原点 5.2km+）上空没有航线点——照搬
      // 回航线那套搜汇入点，最近点也在一两公里外的主世界环段上，鸟会先横跨
      // 拉向主世界、交接进飞天再折回脚下世界俯瞰（读作「拉到主世界再跑回来」）。
      // 目标点就地取头顶 200m，近乎垂直拉起；交接进 startSkyRide 后悬停圆心
      // 本来就按最近世界选，脚下世界直接到顶。
      if (skyAfterTakeoff && inOuterWorld()) {
        restLen = buildVerticalTakeoff();
        ascendOrigin = 'ground';
        // 0.55 档(主世界 0.4):仰角弧的路程比陡爬升长一截,同系数会拖到
        // 11s+;这里没有绕塔的顾虑,爬升读起来可以更利索。
        setRest('ascend', THREE.MathUtils.clamp(restLen / (TUNING.takeoffSpeed * 0.55), 5.5, 26));
        toast('起飞');
        return;
      }
      // 把航线时钟拨到「离落脚点最近」的那一段：起飞是往上飞回航线，
      // 不是倒着飞回几百米外它落地时的那一点。世界时钟不动，天不会跳。
      // 就地落地的落脚点在草地上，用 groundAnchor 才对得上。
      // 搜的是**当前那条混合环**：在远郊落地时可能正混在两条环之间，
      // 拿单条环去搜会得到几百米外的汇入点，起飞第一帧就被拽走。
      let bestD = Infinity, bestU = 0;
      for (let i = 0; i < 240; i++) {
        routePointAt(i / 240, _rp);
        // 用鸟**此刻**的位置而不是落脚锚点：落地后走过一段的话，
        // 起飞该从站的地方蹿起来，不是先退回原来的落点。
        const d = Math.hypot(_rp.x - bird.position.x, _rp.z - bird.position.z);
        if (d < bestD) { bestD = d; bestU = i / 240; }
      }
      // 汇入点 = 最近点再往前 160m（TAKEOFF_JOIN_M）。flightT 也跟着多走这
      // 一小段（160 / 环周长 ≈ 1.14s）：ascend 的终点和 air 相位第一帧必须
      // 是同一点、同一朝向，否则交接那一下鸟会被拽回去 160m。
      const adv = TAKEOFF_JOIN_M / routeLength();
      const uJ = (((bestU + adv) % 1) + 1) % 1;
      flightT = (((uJ - PHASE) % 1) + 1) % 1 * lapSec;
      const u0 = phaseU();
      routePointAt(u0, _airPos);
      routeTangentAt(u0, _airT);
      restLen = buildTakeoffRoute();
      // 时长 = 航程 / (0.4 × 起飞速度)。起飞航线本身是近乎竖直的 200m 爬升，
      // 按 1× 折算（旧版）默认 80 只有 4 秒：读作「一按 T 就蹿到高空」，
      // 和 E 键自己爬升的手感完全对不上。0.4 倍把默认压到 10 秒上下
      // （≈20m/s 爬升），设大了照样能快，只是默认先慢下来。
      // 下限 5.5s 保底：哪怕拉到最大值也不会一帧起飞。
      ascendOrigin = 'ground';
      setRest('ascend', THREE.MathUtils.clamp(restLen / (TUNING.takeoffSpeed * 0.4), 5.5, 26));
      toast('起飞');
    };
    // 取消降落 = 拉起回巡航。不沿进场航线倒着飞：那条航线此刻多半已经
    // 拐向庭院、机头朝下，倒放等于要求鸟一帧之内掉头 180°、机头从俯冲
    // 翻成仰飞，读起来是「被弹回去」。这里改走起飞那条路——从当前位置
    // 近乎垂直地拉起来、再并回航线切线，终点正好是落地开始时冻结的那个
    // 空中位姿（_airPos / _airT，flightT 没动过），交给 air 相位零跳变。
    // 爬升段沿用 ascend 相位：起步姿态用 slerp 从当下的俯冲姿态接住，
    // 不会一离手就扭机头。
    const startAbort = () => {
      if (restPhase !== 'descend') return;
      const u0 = phaseU();
      routePointAt(u0, _airPos);
      routeTangentAt(u0, _airT);
      restLen = buildTakeoffRoute();
      restW = 0;
      ascendOrigin = 'descend';
      // 比正常起飞快一档（0.5 vs 0.4）：取消是个「算了」的动作，读起来该
      // 比起飞利索。下限 4s / 上限 18s 同理。
      setRest('ascend', THREE.MathUtils.clamp(restLen / (TUNING.takeoffSpeed * 0.5), 4, 18));
      toast(t('取消降落 · 拉起回巡航'));
    };
    // 取消起飞 = 就地掉头落回台面。走专门的台面回收航线（见
    // buildPadReturnRoute），不借环绕进场——那条会先爬到 288 再绕圈，
    // 从半空看就是「取消了还在起飞」。
    const cancelTakeoff = () => {
      if (restPhase !== 'ascend' || ascendOrigin !== 'ground') return;
      if (orbit) endOrbit();
      refocusFollow();
      skyAfterTakeoff = false;   // 起飞都取消了,「升空俯瞰」跟着作废
      // 落点、朝向、地面机位全部按台面来，和进场航线的收尾一致。
      // groundFree 必须清掉：它表示「落在草地上」，会切到草地那套行走/机位，
      // 台面上按草地走会直接穿进台座。
      groundFree = false;
      groundBaseY = PAD_STAND;
      groundAnchor.copy(PAD_POS);
      _landQ.copy(_padQ);
      _groundFwd.copy(PERCH.fwd);
      _gFwd.copy(PERCH.fwd);
      restLen = buildPadReturnRoute();
      restW = 0;
      // 回程短（台面就在脚下 25~120m），按航程/120 会一秒扎到底；这里给一档
      // 固定的收降速度（60m/s），落起来是「收住」而不是「砸下来」。
      setRest('descend', THREE.MathUtils.clamp(restLen / 60, 1.5, 6));
      toast(t('取消起飞 · 落回台面'));
    };
    // 过渡中途按一下 = 给这一段掉头。三条过渡共用这一份，按钮 / 点画布 /
    // 点鸟 / L 键全都走它，免得四处各写一份、语义漂开。
    const reverseRest = () => {
      if (restPhase === 'descend') startAbort();
      else if (restPhase === 'ascend') {
        if (ascendOrigin === 'ground') cancelTakeoff();
        // 「取消降落 · 拉起回巡航」爬升途中再按：重新降落。这一段的按钮显示
        // 的就是「降落」（见 setRest），按下必须真的落，否则图标在骗人。
        else beginLanding(t('降落'));
      }
    };
    const toggleRest = () => {
      if (restPhase === 'air') startLand();
      else if (restPhase === 'ground') startTakeoff();
      else reverseRest();
    };
    // 「起飞到」面板的「升空俯瞰」：起飞爬升段照旧（回航线汇入点），交接进
    // 巡航的那一帧转投飞天——从汇入点继续拉升到最高空悬停，不进航线。
    let skyAfterTakeoff = false;
    // 升空前的落点（地面态起飞那一帧快照）：空中「降落到」面板的「回到原位」
    // 依据——忘了自己在哪个世界上空也不会选错，落回的一定是起飞前那块地面。
    // 机头朝向一起记：落回时站立朝向/主景构图按原落点复现。jumpToPlace 作废
    // 它（传送去别处后「原位」不再成立）。
    let skyFromGround = null;
    // ── 降落点选择 ──────────────────────────────────────────────
    // 只在「空中按降落」这一步需要选：落地/过渡中按钮是起飞/取消，
    // 直接走 toggleRest，不能弹个菜单把动作卡住。
    // 键盘 L 仍然直接落城堡——肌肉记忆里 L 就是「落下去」，选院子是
    // 按钮上的附加分支，不往键位上加修饰键。
    const landBtn = document.getElementById('land-btn');
    // 上下鸟：状态由 syncMountBtn 统一推（相位一变就调一次），
    // 这里只接一条点击。按键 F 在下面一并接（见 keydown）。
    mountBtn = document.getElementById('mount-btn');
    mountBtn?.addEventListener('click', () => { toggleMount(); });
    syncMountBtn();   // 首帧相位是 air：按钮该是藏着的
    // ── 琴房书桌 → popup-books 书房 ────────────────────────────
    // 桌上那本立体书（estate.js 建的）是入口：站到桌前（BOOK_DESK.reach
    // 内）浮出「翻开书」，点按钮或按 E 把 popup-books 书房装进全屏 iframe。
    // 走 ?sea 那种整页跳转的老路会把整个世界销毁重建，这里不跳——主世界
    // 渲染循环挂起（boot.js suspendLoop，WebGL 上下文保留），iframe 收起
    // 即恢复，人还站在书桌前。src 首次打开才赋值，之后一直保留：翻到一半
    // 合上书，再翻开还在那一页。
    const bookBtn = document.getElementById('book-btn');
    const bookOverlay = document.getElementById('book-overlay');
    const bookFrame = document.getElementById('book-frame');
    const BOOK_SPOT = (() => {
      const est = world.estate;
      if (!est?.siteToWorld) return null;
      const p = est.siteToWorld(BOOK_DESK.stand[0], BOOK_DESK.stand[1]);
      return { x: p.x, z: p.z, reachSq: BOOK_DESK.reach * BOOK_DESK.reach };
    })();
    const bookLoading = document.getElementById('book-loading');
    const bookLoadingTxt = bookLoading?.querySelector('.book-loading-txt') ?? null;
    let bookFrameReady = false;
    let bookSlowTimer = 0;
    let bookPollTimer = 0;
    let bookCapTimer = 0;
    // 撤占位不能只等 iframe 的 load：load 要等书房页里**所有**资源到齐
    // （那张页还会拉 CDN 字体），网络一慢就是十几秒——占位板反而成了挡在
    // 画面正中的一堵墙，用户读作「一直卡在请稍候」。三条信号谁先到算谁：
    //   ① 文档树出了 loading 态（书房已经在画了）
    //   ② load
    //   ③ 2.5s 硬上限：到点无论如何把画面交出来，宁可看它一帧帧长出来
    const markBookReady = () => {
      if (bookFrameReady) return;
      bookFrameReady = true;
      clearTimeout(bookSlowTimer);
      clearTimeout(bookPollTimer);
      clearTimeout(bookCapTimer);
      bookPollTimer = 0;
      bookCapTimer = 0;
      if (bookLoading) bookLoading.hidden = true;
    };
    // iframe 刚设 src 时 contentDocument 还是上一份 about:blank：它 readyState
    // 就是 complete、body 也在。早先只看这两条，占位在点开 120ms 后就被撤掉，
    // 剩下 iframe 自己的木色底，手机慢网下读作「卡在棕色背景里」。
    // 现在必须确认文档真的换成了书房页（URL 不是 about:）才算画上了。
    const bookDocLive = (d) => {
      if (!d || !d.body) return false;
      try {
        const url = d.URL || '';
        if (!url || url.startsWith('about:')) return false;
      } catch { return false; }
      return d.readyState !== 'loading';
    };
    const pollBookFrame = () => {
      bookPollTimer = 0;
      if (bookFrameReady) return;
      try {
        if (bookDocLive(bookFrame?.contentDocument)) { markBookReady(); return; }
      } catch { /* 跨域只能等 load */ }
      bookPollTimer = setTimeout(pollBookFrame, 120);
    };
    // 走到书桌前（按钮刚露出来）就把书房页预热掉：1.3MB 的单页 + 解析在手机上
    // 要好几秒，等点「翻开书」才开始拉，占位板就会一直顶在脸前。
    const preloadBook = () => {
      if (!bookFrame || bookFrame.getAttribute('src')) return;
      bookFrame.src = 'popup-books/index.html';
    };
    bookFrame?.addEventListener('load', () => {
      if (!bookFrame.getAttribute('src')) return;
      markBookReady();
    });
    let bookOpen = false;
    let bookBgmWasPlaying = false;
    let bookHideTimer = 0;
    const syncBookBtn = () => {
      if (!bookBtn || !BOOK_SPOT) return;
      const near = restPhase === 'ground'
        && (groundPos.x - BOOK_SPOT.x) ** 2 + (groundPos.z - BOOK_SPOT.z) ** 2
          < BOOK_SPOT.reachSq;
      bookBtn.hidden = bookOpen || !near;
      if (near && !bookOpen) preloadBook();
    };
    const openBook = () => {
      if (bookOpen || !bookOverlay || !BOOK_SPOT) return;
      bookOpen = true;
      bookBtn.hidden = true;
      // 配乐让位：popup-books 有自己的翻页声与环境音。记住打开前在不在放，
      // 合上书只把放着的接回来——用户主动关过配乐的不拉起。
      const bgm = document.getElementById('bgm');
      if (bgm && !bgm.paused) { bgm.pause(); bookBgmWasPlaying = true; }
      window.__demo?.suspendLoop('book');
      if (!bookFrame.getAttribute('src')) {
        bookFrame.src = 'popup-books/index.html';
      }
      // 首次打开要等一会儿才有第一帧：占位顶上去，别让用户对着黑屏。
      if (bookLoading) {
        bookLoading.hidden = bookFrameReady;
        clearTimeout(bookSlowTimer);
        if (!bookFrameReady) {
          if (bookLoadingTxt) bookLoadingTxt.textContent = t('正在翻开书…');
          bookSlowTimer = setTimeout(() => {
            if (!bookFrameReady && bookLoadingTxt) bookLoadingTxt.textContent = t('书房加载较慢，请稍候…');
          }, 4000);
          clearTimeout(bookPollTimer);
          bookPollTimer = setTimeout(pollBookFrame, 120);
          clearTimeout(bookCapTimer);
          // 硬上限只管「永远画不出来」这一种情况：正常解析完 (readyState 离开
          // loading) 就会先撤占位。2.5s 那档在手机上经常落在解析中途，撤掉后
          // 露的是 iframe 木色底——正是「棕色背景等好久」的来源。
          bookCapTimer = setTimeout(markBookReady, 8000);
        }
      }
      bookOverlay.hidden = false;
      requestAnimationFrame(() => bookOverlay.classList.add('is-open'));
    };
    const closeBook = () => {
      if (!bookOpen || !bookOverlay) return;
      bookOpen = false;
      bookOverlay.classList.remove('is-open');
      clearTimeout(bookHideTimer);
      clearTimeout(bookSlowTimer);
      clearTimeout(bookPollTimer);
      clearTimeout(bookCapTimer);
      bookHideTimer = setTimeout(() => { bookOverlay.hidden = true; }, 450);
      window.__demo?.resumeLoop('book');
      if (bookBgmWasPlaying) {
        bookBgmWasPlaying = false;
        // 这里的 play() 由 iframe 里的 postMessage 触发，不算本页的用户
        // 手势，被自动播放策略拦下就静默放弃——用户碰一下画面会恢复。
        document.getElementById('bgm')?.play?.()?.catch?.(() => {});
      }
    };
    bookBtn?.addEventListener('click', openBook);
    // popup-books 书房在 iframe 里点「✕ 回到琴房」时 postMessage 这个字符串
    addEventListener('message', (e) => {
      if (e.data === 'popup-books:exit') closeBook();
    });
    const landPanel = document.getElementById('land-panel');
    const closeLandPanel = () => {
      if (!landPanel || landPanel.hidden) return;
      landPanel.hidden = true;
      landBtn?.setAttribute('aria-expanded', 'false');
    };
    // 「取消降落 · 拉起回巡航」这段爬升里，按钮显示的就是「降落」（见 setRest），
    // 按下去本来就是「重新降」——它必须和巡航中一样先问落哪。旧版这里落进
    // `restPhase !== 'air'` 的 toggleRest 分支，reverseRest 直接
    // beginLanding('降落') 默认城堡：玩家选过庭院、取消一次，就再也看不到
    // 面板，一路默认落回城堡（实测「选庭院 → 取消 → 再按」复现）。
    const asksWhere = () => restPhase === 'air'
      || (restPhase === 'ascend' && ascendOrigin === 'descend');
    // 「起飞到」面板（地面态）的两个动作项：回航线 = 现状起飞；升空俯瞰 =
    // 起飞交接进巡航那一帧转投飞天。地标列表两态共用，地面语义是「起飞去」。
    const mkLandAct = (act, name, blurb) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'land-opt land-act';
      b.dataset.act = act;
      const txt = document.createElement('span');
      txt.className = 'land-txt';
      const nm = document.createElement('b');
      nm.textContent = name;
      const ds = document.createElement('span');
      ds.textContent = blurb;
      txt.append(nm, ds);
      b.append(txt);
      return b;
    };
    // 地面态动作组：「起飞到」的两个去向。空中态不显示（语义全在地面）。
    const landActs = landPanel ? document.createElement('div') : null;
    if (landActs) {
      landActs.className = 'land-acts';
      landActs.append(
        mkLandAct('route', t('回这条航线'), t('起飞并汇入巡游航线')),
        mkLandAct('sky', t('升空俯瞰'), t('起飞后拉到最高空悬停，随时接管')),
      );
    }
    // 空中态动作组：「回到原位」= 落回升空前的那块地面。忘了自己在哪个
    // 世界上空也不会选错——原位就是起飞前刚落过的地方。没从地面起飞过
    // （开场巡航 / 跳转过来）不显示。
    const landBack = landPanel ? document.createElement('div') : null;
    if (landBack) {
      landBack.className = 'land-acts';
      landBack.append(mkLandAct('back', t('回到原位'), t('落回起飞前的那块地面，肯定不会错')));
    }
    // 打开面板时按相位换标题 / 增删动作组：空中「降落到」，地面「起飞到」。
    const syncLandPanel = () => {
      if (!landPanel) return;
      const ground = restPhase === 'ground';
      const title = landPanel.querySelector('.help-head b');
      if (title) title.textContent = ground ? t('起飞到') : t('降落到');
      const head = landPanel.querySelector('.help-head');
      if (ground && landActs && !landActs.isConnected) {
        landPanel.insertBefore(landActs, head ? head.nextSibling : landPanel.firstChild);
      } else if (!ground && landActs?.isConnected) {
        landActs.remove();
      }
      const showBack = !ground && !!skyFromGround;
      if (showBack && landBack && !landBack.isConnected) {
        landPanel.insertBefore(landBack, head ? head.nextSibling : landPanel.firstChild);
      } else if (!showBack && landBack?.isConnected) {
        landBack.remove();
      }
    };
    landPanel?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pad], [data-place], [data-act]');
      if (!b) return;
      closeLandPanel();
      // 地面动作项：回航线 / 升空俯瞰
      if (b.dataset.act === 'route') { toggleRest(); return; }
      if (b.dataset.act === 'sky') { skyAfterTakeoff = true; toggleRest(); return; }
      // 空中动作项：回到原位（升空前的落点，机头朝向一并还原）
      if (b.dataset.act === 'back') {
        beginLanding(t('回到原位'), 'castle', { inPlace: true, at: skyFromGround });
        return;
      }
      // 地面点目的地 = 「起飞直接去」：复用 jumpToPlace 的传送 + 缓降，
      // pad（城堡/庄园）与地标同一套（castle/estate 也在 places 里）。
      if (restPhase === 'ground') {
        const p = places.find((x) => x.id === (b.dataset.place || b.dataset.pad));
        if (p) jumpToPlace(p);
        return;
      }
      if (!asksWhere()) return;
      // pad（城堡/庭院）走固定进场航线；其余地标跳到它的观赏环上就地落脚。
      if (b.dataset.place) {
        const p = places.find((x) => x.id === b.dataset.place);
        if (p) jumpToPlace(p);
        return;
      }
      beginLanding(t('降落'), b.dataset.pad);
    });
    landBtn?.addEventListener('click', () => {
      // 地面也弹面板（起飞到哪：回航线 / 升空 / 某个地标）；descend / ascend
      // 过渡中仍然直接 toggleRest（取消 / 反向），不能弹菜单把动作卡住。
      if (!asksWhere() && restPhase !== 'ground') { closeLandPanel(); toggleRest(); return; }
      if (!landPanel) { if (asksWhere()) startLand(); else toggleRest(); return; }
      syncLandPanel();
      landPanel.hidden = !landPanel.hidden;
      landBtn.setAttribute('aria-expanded', String(!landPanel.hidden));
    });
    // 点空白收菜单；落在画布上的那一下吞掉——不然关上菜单的同时
    // 点到了鸟身/翅膀，会顺手触发加速或转弯。
    let landSwallow = false;
    document.addEventListener('pointerdown', (e) => {
      if (!landPanel || landPanel.hidden) return;
      if (landPanel.contains(e.target) || landBtn?.contains(e.target)) return;
      closeLandPanel();
      if (e.target instanceof HTMLCanvasElement) {
        landSwallow = true;
        e.stopPropagation();
      }
    }, true);
    document.addEventListener('pointerup', (e) => {
      if (!landSwallow) return;
      landSwallow = false;
      e.stopPropagation();
    }, true);
    onKeydown(LAYER.land, (e) => {
      // 吃掉 Esc 再关：只收最上面这一层，设置/说明不该被一起带走
      if (e.code !== 'Escape' || !landPanel || landPanel.hidden) return;
      e.preventDefault();
      closeLandPanel();
    });
    // 滚轮 = 光学变焦（改 fov），不是推拉机位。
    // 追尾机位一动，构图、云层净空、城堡遮挡全都要重调；而 fov 只是把
    // 已经在画面里的东西放大——想看清地面的村镇和城堡，就该用长焦看过去。
    // 15~66 是「够用」不是「够尽」：长焦那头看到的是糊成一片的草地，
    // 广角那头还嫌不够把整片山谷装进来。放到 8~88——
    // 8 是能看清一个窗户/一只羊的望远镜档，88 的横向视场约 120°，
    // 只在这个 demo 的远景尺度下成立（近景会明显桶形拉伸）。
    let fovTarget = TUNING.fovBase;
    let fovNow = TUNING.fovBase;
    // 骑乘第一视角的广角权重 0→1，进出第一视角时平滑过渡，别让画面「啪」地撑开。
    let povWideW = 0;
    let dragging = false;
    let panning = false;
    let lastX = 0;
    let lastY = 0;
    const dom = renderer.domElement;
    dom.style.touchAction = 'none';

    // ── 自由机位的键盘/右键平移 ────────────────────────────────
    // 右键菜单必须吃掉：自由机位里右键是「平移」，不屏蔽的话一拖就弹菜单。
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    // ── 截图 / 录屏 ──────────────────────────────────────────────
    // 单按 P = 截一张画布 PNG；P P（280ms 内两下）= 开始 / 结束录屏。
    // 两件都只抓 canvas：HUD 是 DOM、画面在 WebGL 里，硬拼要么时刻开着
    // preserveDrawingBuffer，要么 html2canvas（WebGL 会 taint 画布），
    // 都不如「画面就是画面」干净。下载交给浏览器，默认落「下载」目录。
    const TAG = 'ghibli-ride';
    const stamp = () => {
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
        + `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    };
    let shotPending = false;
    let pTapTimer = 0;
    let recorder = null;
    let recChunks = [];
    let lastCapture = null;
    let lastRouteCapture = null;   // 路线成片：视频 / 海报帧留在内存里，供分享与补存
    let heroDataUrl = null;
    let heroSettled = false;       // 抓过一次就收手，失败也不再逐帧重试
    let heroAt = 0;                // 海报帧时间（毫秒；0 = 本次不抓）
    let recBase = null;            // 路线录制的固定文件名前缀；手动录屏为 null
    let recOpts = null;            // 本次录制的 { durationMs, heroAt, route, onDone }
    let recAutoTimer = 0;
    const dataUrlBlob = (url) => {
      const s = String(url);
      const comma = s.indexOf(',');
      if (comma < 0) return null;
      const mime = /^data:([^;]+)/.exec(s.slice(0, comma))?.[1] || 'image/png';
      const bin = atob(s.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    };
    // suffix 用来避开「同名下载被浏览器去重丢弃」：自动保存用 base.ext，
    // 结果卡里补存 / 分享兜底用 base-hero.ext、base-share.ext，落盘一定是新文件。
    const saveBlob = (blob, ext, base, suffix = '') => {
      const name = `${base || `${TAG}-${stamp()}`}${suffix}.${ext}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return name;
    };
    // 按钮主动保存走这一条：Chrome 桌面有 File System Access API 就弹保存框
    // （有框 = 一定有结果，也不会被「同一站点多次自动下载」拦）；Safari / 局域网
    // http 下没有就退回普通 a[download]。
    const saveBlobSmart = async (blob, ext, base, suffix = '') => {
      const name = `${base || `${TAG}-${stamp()}`}${suffix}.${ext}`;
      if (window.isSecureContext && typeof window.showSaveFilePicker === 'function') {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: name,
            types: [{ description: ext.toUpperCase(), accept: { [blob.type || 'application/octet-stream']: [`.${ext}`] } }],
          });
          const w = await handle.createWritable();
          await w.write(blob);
          await w.close();
          return name;
        } catch (err) {
          if (err?.name === 'AbortError') return null;   // 用户自己在保存框里取消
          console.warn('[save] picker', err);
        }
      }
      return saveBlob(blob, ext, base, suffix);
    };
    const grabPng = () => {
      shotPending = false;
      try {
        const url = dom.toDataURL('image/png');
        const name = `${TAG}-${stamp()}.png`;
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        lastCapture = { kind: 'png', name, bytes: Math.round(url.length * 0.75), at: Date.now() };
        toast(t('截图已保存 · {n}', { n: name }));
      } catch (err) {
        console.warn('[shot]', err);
        toast(t('截图失败'));
      }
    };
    // 路线成片的海报帧：到 hero 秒后在 render 之后的同一个任务里抓。
    // 和 P 截图同一条路径——晚一帧 drawing buffer 就被清空了。
    const grabHero = () => {
      if (heroSettled) return;
      // 失败一次就收手：toDataURL 是一整帧同步回读（4K 下约 10MB），
      // 每帧重试会把剩下的录制拖慢、刷满控制台。
      heroSettled = true;
      try { heroDataUrl = dom.toDataURL('image/png'); }
      catch (err) { console.warn('[hero]', err); }
    };
    afterRender = () => {
      if (recorder) recFrames++;
      if (shotPending) grabPng();
      if (recorder && heroAt > 0 && !heroSettled
          && performance.now() - recT0 >= heroAt) grabHero();
    };

    // 录屏期间把上屏分辨率钉住：治理器在录制那十几秒里会被「渲染 + 编码」的
    // 双重负载推着连续降档（iPhone 实测 3 → 2.5 → 2.1 → 1.8 → 1.5 四次降满
    // 并锁死），而 captureStream 抓的就是绘制缓冲本身——文件分辨率跟着掉到
    // 一半（实测 588×1042，原生该是 1176×2084）。录制是非交互的十几秒，
    // 宁可掉点帧也要文件清楚，所以钉在 min(DPR, 2) 并暂停治理器；录完还原。
    let recQualitySave = 0;
    const pinRecQuality = () => {
      const gov = window.__demo?.governor;
      recQualitySave = gov?.dpr || renderer.getPixelRatio();
      gov?.lock?.();
      const want = QUALITY_DPR;
      if (Math.abs(renderer.getPixelRatio() - want) > 1e-3) {
        renderer.setPixelRatio(want);
        renderer.__onPixelRatioChange?.();
      }
    };
    const unpinRecQuality = () => {
      if (!recQualitySave) return;
      const want = recQualitySave;
      recQualitySave = 0;
      if (Math.abs(renderer.getPixelRatio() - want) > 1e-3) {
        renderer.setPixelRatio(want);
        renderer.__onPixelRatioChange?.();
      }
      window.__demo?.governor?.unlock?.();
    };

    const startRec = (opts = {}) => {
      if (recorder) return false;
      if (!dom.captureStream || !window.MediaRecorder) { toast(t('这台设备不支持录屏')); return false; }
      // 必须在 captureStream 之前定分辨率：捕获流的分辨率在轨道建立时就定了
      pinRecQuality();
      let stream;
      // 请求 30 而不是 60：手机实际只渲染到 13~15fps，请求 60 只是让捕获
      // 通路多做一倍的无用帧读取（iOS 上每条捕获轨都要读回画布）。
      try { stream = dom.captureStream(30); } catch { toast(t('录屏不可用')); unpinRecQuality(); return false; }
      recOpts = opts;
      recBase = opts.base || null;
      heroDataUrl = null;
      heroSettled = false;
      heroAt = Math.max(0, Number(opts.heroAt) || 0) * 1000;
      lastRouteCapture = null;
      // 声音：画面轨只有 canvas 的像素。环境音走 __ambience 的 WebAudio 图，
      // BGM / 起降 cue 也接进那张图混成一条音轨（见 captureStream 的注释）。
      // 拿不到就静音录——不能因为声音失败把整个录屏挡下来。
      let hasAudio = false;
      let recStream = stream;
      try {
        const aStream = window.__ambience?.captureStream?.();
        const audioTracks = [...(aStream?.getAudioTracks?.() || [])];
        if (audioTracks.length) {
          hasAudio = true;
          // 不往 canvas 捕获流里 addTrack，而是新建一条流把画面轨和音轨一起
          // 喂给 MediaRecorder：Safari 对「捕获流事后补轨」不稳，常把后补的
          // 音轨当外来物丢掉，录出来就是无声视频。
          try {
            recStream = new MediaStream([...stream.getVideoTracks(), ...audioTracks]);
          } catch (err) {
            console.warn('[rec] combine tracks', err);
            for (const tr of audioTracks) stream.addTrack(tr);
            recStream = stream;
          }
        }
      } catch (err) { console.warn('[rec] audio', err); }
      // 优先 MP4（H.264）：Chrome 126+ 的 MediaRecorder 已经能直接封装 MP4，
      // 移动端相册/剪辑软件都认。带音轨时优先 AAC——MP4 里的 Opus 在
      // QuickTime / iOS 相册里打不开；AAC 不被支持时再退回不声明音频编码
      // （浏览器自己挑，一般是 Opus，仍能播），最后才是 webm。
      // 最佳分辨率 = canvas 的绘制缓冲原尺寸（captureStream 默认就是它，
      // 也就是 devicePixelRatio × 窗口）。码率按像素数给：0.12 bit/px/帧，
      // 1080p60 约 15Mbps，2× DPR 的 2560×1600 约 30Mbps；夹在 12~40Mbps。
      // 带声音时的顺序很关键：先试声明了音频编码的组合，再试**不带 codecs 的
      // `video/mp4`**——Safari 只认这一条，并且会自己封成 H.264 + AAC；如果按
      // 旧的顺序先落到「只有视频编码」的那几条，MediaRecorder 建出来就是纯
      // 视频，音轨被静默丢掉（手机录出来没有 BGM 的直接原因之一）。
      const mimes = hasAudio ? [
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
        'video/mp4;codecs=avc1.640028',
        'video/mp4;codecs=avc1',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ] : [
        'video/mp4;codecs=avc1.640028',
        'video/mp4;codecs=avc1',
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const w = dom.width || 1920, h = dom.height || 1080;
      const bps = Math.round(Math.min(40e6, Math.max(12e6, w * h * 60 * 0.12)));
      let mime = null;
      for (const m of mimes) {
        if (!window.MediaRecorder.isTypeSupported?.(m)) continue;
        try {
          recorder = new MediaRecorder(recStream, {
            mimeType: m, videoBitsPerSecond: bps, audioBitsPerSecond: 128000,
          });
          mime = m;
          break;
        } catch { /* 声明支持但真构造失败：换下一条 */ }
      }
      if (!mime) {
        // 一条都不声明也要录：让浏览器自己挑默认容器
        try { recorder = new MediaRecorder(recStream); } catch {
          recOpts = null; recBase = null; heroAt = 0;
          toast(t('录屏不可用')); unpinRecQuality(); return false;
        }
      }
      const isMp4 = (mime || recorder.mimeType || '').startsWith('video/mp4');
      recChunks = [];
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
      recorder.onstop = () => {
        const optsNow = recOpts;
        const baseNow = recBase;
        const heroNow = heroDataUrl;
        // 录制期间的平均渲染帧率：手机端成片只有十几帧时，这个数能立刻
        // 区分是渲染慢还是编码丢帧（画面上看不出来）。
        const secsNow = Math.max(0.001, (performance.now() - recT0) / 1000);
        recFps = Math.round(recFrames / secsNow);
        // try/finally 是解锁的保险：endRouteCapture 是唯一清 cineLock /
        // is-cine 的地方，保存路径里任何一次抛出都不能把它跳过——否则整页
        // 键盘被吞、路线卡全灰，只能刷新。
        try {
          const blob = new Blob(recChunks, { type: isMp4 ? 'video/mp4' : 'video/webm' });
          if (optsNow?.discard) return;   // 切后台作废：不落盘、不出结果卡
          if (blob.size > 0) {
            const name = saveBlob(blob, isMp4 ? 'mp4' : 'webm', baseNow);
            lastCapture = {
              kind: isMp4 ? 'mp4' : 'webm', name, bytes: blob.size, w, h,
              at: Date.now(), hero: null, fps: recFps,
            };
            if (baseNow) {
              lastRouteCapture = {
                videoBlob: blob, videoName: name,
                heroBlob: null, heroName: null,
                base: baseNow, route: optsNow?.route || null,
              };
            }
            if (heroNow) {
              const png = dataUrlBlob(heroNow);
              if (png) {
                const heroName = `${baseNow || `${TAG}-${stamp()}`}.png`;
                lastCapture.hero = { kind: 'png', name: heroName, bytes: png.size, at: Date.now() };
                if (lastRouteCapture) {
                  lastRouteCapture.heroBlob = png;
                  lastRouteCapture.heroName = heroName;
                }
                // 海报帧**不自动下载**：一次录屏连开两个下载会被 Chrome 的
                // 「多次自动下载」保护判定成异动，第二个静默丢弃（桌面实测：
                // 视频落了盘、PNG 没有）。改成结果卡里的「保存海报帧」按钮，
                // 有用户手势，下载一定能过。
              }
            }
            toast(optsNow?.route
              ? t('{name} · 成片已保存 · {wh} · {fps}fps', { name: optsNow.route.name, wh: `${w}×${h}`, fps: recFps })
              : t('录屏已保存 · {n} · {wh} · {fps}fps', { n: name, wh: `${w}×${h}`, fps: recFps }));
          } else toast(t('录屏为空'));
        } catch (err) {
          console.warn('[rec] onstop', err);
          toast(t('录屏保存失败'));
        } finally {
          // **只停画轨**：画轨是这次 captureStream(30) 现开的，停了不伤人；音轨
          // 是 __ambience 那张图里那条常驻的 MediaStreamAudioDestinationNode
          // 轨道——所有录制共用一个对象，第一段录完 stop() 就把它 ended 了，
          // 第二段再塞进 MediaRecorder 就是一条死轨：文件里没有声音。
          stream.getTracks().forEach((t) => { if (t.kind === 'video') t.stop(); });
          unpinRecQuality();
          recorder = null; recChunks = [];
          clearTimeout(recAutoTimer); recAutoTimer = 0;
          recOpts = null; recBase = null; heroAt = 0; heroDataUrl = null;
          recSync();
          if (!optsNow?.discard) optsNow?.onDone?.(lastCapture, lastRouteCapture);
        }
      };
      recorder.start(1000);
      // 开录就把挡画面的面板收起来：不管入口是「开始录屏」按钮还是键盘 P P，
      // 录的都是画布，面板留在上面等于把设置页录进成片。路线录制在
      // startRouteCapture 里先收过一次，这里是同一个动作的第二道保险。
      window.__settings?.toggle?.(false);
      {
        const cp = document.getElementById('climate-panel');
        if (cp) cp.hidden = true;
        document.getElementById('climate-btn')?.setAttribute('aria-expanded', 'false');
      }
      recT0 = performance.now();
      recFrames = 0; recFps = 0;
      recTick();
      clearInterval(recTimer);
      recTimer = setInterval(recTick, 500);
      recSync();
      if (opts.durationMs > 0) {
        clearTimeout(recAutoTimer);
        recAutoTimer = setTimeout(() => stopRec(), opts.durationMs);
      }
      const res = `${w}×${h}`;
      toast(opts.route
        ? t('{name} · 录制中 {wh} · {dur} 秒后自动结束', { name: opts.route.name, wh: res, dur: routeDur(opts.route) })
        : t('录屏开始 {wh} · {fmt}{audio} · 点右上红方块结束', { wh: res, fmt: isMp4 ? 'MP4' : 'WebM', audio: hasAudio ? t(' · 含声音') : '' }));
      return true;
    };
    const stopRec = () => {
      clearTimeout(recAutoTimer); recAutoTimer = 0;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    };

    // 录屏常驻条：录到第几秒 + 一颗红方块。键盘 P P 和按钮走同一个 stopRec，
    // 状态只有一个来源（recorder），条只是在旁边照出一个影子。
    const recBar = document.getElementById('rec-bar');
    const recClock = document.getElementById('rec-clock');
    let recT0 = 0, recTimer = 0;
    // 录制期间实际渲染了多少帧：成片存完把它算成 fps 报出来。
    // 手机录出来只有十几帧时，这个数字是唯一能区分「渲染慢」和「编码慢」的线索。
    let recFrames = 0, recFps = 0;
    const recSync = () => {
      const on = !!recorder;
      recBar.hidden = !on;
      if (!on) { clearInterval(recTimer); recTimer = 0; }
      window.dispatchEvent(new CustomEvent('ride:capture', { detail: { recording: on } }));
    };
    const recTick = () => {
      const s = Math.max(0, Math.floor((performance.now() - recT0) / 1000));
      recClock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    document.getElementById('rec-stop')?.addEventListener('click', () => stopRec());

    // ── 精选路线成片 ────────────────────────────────────────────
    // 点击路线 = 瞬移到「起点前 3 秒」→ 倒计时 → 对准起点开录一条成片。
    // 倒计时与录制期间 cineLock 关闭所有驾驶 / 视角输入，保证成片可复现。
    let cineLock = false;
    let cine = null;   // { route, phase: 'countdown'|'recording', t0, saved, timer }
    // 成片钉死 1× 航线速度：进片场前记下用户的倍率，收工按比例把 flightT
    // 搬回去。0 表示没钉（不在成片里）。
    let cineLapPinned = 0;

    const cineOverlay = document.getElementById('cine-overlay');
    const cineCount = document.getElementById('cine-count');
    const cineName = document.getElementById('cine-name');
    const cineBlurb = document.getElementById('cine-blurb');
    const capResult = document.getElementById('cap-result');
    const capResultTitle = document.getElementById('cap-result-title');
    const capResultMeta = document.getElementById('cap-result-meta');
    const capResultNote = document.getElementById('cap-result-note');
    const capShareBtn = document.getElementById('cap-share');
    const capSaveHeroBtn = document.getElementById('cap-save-hero');
    const capResultClose = document.getElementById('cap-result-close');

    // 瞬移到任意环的任意弧长位置。所有会影响「下一帧鸟在哪」的驾驶状态都清零；
    // 起降 / 盘旋 / 换圈过渡一并终止，避免录制中突然被旧状态接管。
    const enterAirAt = (u, ring) => {
      if (orbit) endOrbit();
      endSkyRide();
      if (restPhase !== 'air') setRest('air', 1);
      restW = 0; foldW = 0; legW = 0; restK = 1; restBoost = 0;
      groundFree = false; groundBaseY = PAD_STAND;
      groundLook = null;               // 换圈/跳转重摆：上一处的看点不带进新航线
      groundAnchor.copy(PAD_POS);
      _landQ.copy(_padQ);
      _groundFwd.copy(PERCH.fwd);
      _gFwd.copy(PERCH.fwd);
      routeRing = ring; routeTarget = ring; routeW = 0;
      routeMorphing = false; routeMorphT = 1; routePending = -1;
      routePickArmed = false;
      flightT = flightTForU(u);
      // 录制期间禁止自动换圈：把「本段结束」推到一千万圈之后。
      routeLegEnd = flightT / lapSec + 1e6;
      driveOff.set(0, 0, 0);
      driveYaw = 0; driveLift = 0; liftV = 0; liftRate = 0; liftPrevFrame = 0;
      liftBounce = 0; liftBounceV = 0; liftAtLim = false; liftPitchEase = 0;
      bankNow = 0; boost = 0; boostHold = false;
      steer = 0; steerV = 0; turnAge = 9; turnDir = 0;
      wheelSteer = 0; touchSteer = 0; touchLift = 0;
      holdLift = 0; holdThr = 0; thrWheel = 0; autoLandT = 0;
      // 油门也要归位：driveThr 同时缩放航线时钟（dtw）和视野，带着上一段的
      // 2 倍油门录，整段会多飞出一大截，hero 帧和构图全都对不上。
      driveThr = 1; thrTopShown = false;
      glideGear = 0; glideK = 1; diveAge = 99; diveK = 0;
      terrLift = 0; terrLiftV = 0;
      speedMps = lapSpeed();
      keys.clear();
    };

    // 当前画幅：录制 / 截图都按它挑横屏还是竖屏那套机位。
    const currentAspect = () => camera.aspect || (innerWidth / Math.max(1, innerHeight));

    const applyRouteLook = (route) => {
      setFollow(true);
      // 机位预设只写内存，不落盘：截图不该悄悄改掉用户的「视角」设置。
      const view = viewFor(route, currentAspect());
      viewYaw = wrapPi(view.yaw);
      viewYawOff = 0;
      viewPitch = view.pitch;
      lastLookMs = -1e9;
      fovTarget = view.fov || TUNING.fovBase;
      fovNow = fovTarget;
      if (route.climate) {
        for (const dim of ['season', 'weather', 'light']) {
          try {
            window.__climate?.set?.(dim, route.climate[dim], { instant: true, silent: true });
          } catch (err) { console.warn('[route] climate', err); }
        }
      }
    };

    // 开场「沿航线 / 去某地」的摆位：只摆环位、机位与气候，不录制、不写盘、
    // 不碰 lastCapture。和 ?route / 录制路线共用 enterAirAt + applyRouteLook，
    // 三者对「同一位置的同一帧」的理解不会各说各的。
    // 入参可以是完整路线，也可以是开场卡那种只带 id 的摘要（intro.js 只拿
    // 得到 UI 用的字段）——后者回查 routeById，别拿 undefined 去索引 rings。
    const jumpToRoute = (route) => {
      const full = route?.ring == null ? routeById(route?.id) : route;
      if (!full) return false;
      const v = viewFor(full, currentAspect());
      enterAirAt(v.u, full.ring);
      applyRouteLook(full);
      return true;
    };
    // 「去某地」不能只是摆个环位接着巡航：到了就该落下。先在环上挑一个能站人
    // 的采样点（水面 / 城堡屋顶不行），再走就地进场；挑不到这样的点时才退回
    // 原逻辑（只摆位），至少镜头朝向还是对的。
    const jumpToPlace = (place) => {
      // 传送去别处后「原位」不再成立：空中「回到原位」跟着作废。
      skyFromGround = null;
      const dryOpen = (x, z) => world.heightAt(x, z) >= -1 && castleTopAt(x, z) < -1e8;
      const canDrop = (x, z, tx, tz) => {
        if (!dryOpen(x, z)) return false;
        // 就地进场会沿机头往前压 12~45m；切线前后各看 32m，至少一侧能站人。
        const l = Math.hypot(tx, tz) || 1;
        const ax = (tx / l) * 32, az = (tz / l) * 32;
        return dryOpen(x + ax, z + az) || dryOpen(x - ax, z - az);
      };
      const hit = nearestRingPoint(rings, place.x, place.z, canDrop)
        || nearestRingPoint(rings, place.x, place.z);
      if (!hit) return false;
      // routePointAt 采样的是 u + routePhaseOff；开场时偏移为 0，但当前中途
      // 调用时要抵消掉，落点才是地标旁边那一点。
      const u = (((hit.u - routePhaseOff) % 1) + 1) % 1;
      enterAirAt(u, hit.ring);
      // beginLanding 会拿 bird.position / _fwd 现算进场航线，而 enterAirAt 只改
      // 航线时钟、鸟要到下一帧才挪过去。这里先按最终相位把鸟同步摆到环上
      // （和 animate 里那套采样同一份 routePointAt / routeTangentAt），否则
      // 就地进场会从上一处位置起算，等于把刚传送的鸟又拽回去。
      const uNow = phaseU();
      routePointAt(uNow, _airPos);
      routeTangentAt(uNow, _t0);
      bird.position.copy(_airPos);
      // 机头改朝地标（不再沿环切线）：就地进场顺着机头往前压落点，朝地标
      // 飞等于落点更贴近主景；落地那一下 groundYaw = 机头（见 buildDropRoute），
      // 站定后停机位就在鸟的正后方——镜头里鸟在前景、城堡/小镇/湖在中景，
      // 「到了就看到最好看的」。巡游切线只在 hover 分支有意义。
      _fwd.set((place.face?.x ?? place.x) - bird.position.x, 0,
        (place.face?.z ?? place.z) - bird.position.z);
      if (_fwd.lengthSq() < 1e-4) _fwd.copy(_t0).normalize();
      _fwd.normalize();
      // 镜头是绕鸟转的：机头已朝地标，视线偏航归零（正后方机位）。
      applyRouteLook({ yaw: 0, pitch: 0 });
      // 观赏位（hover）：湖面/深谷这类不能落脚的地方，送到上空沿环巡游就
      // 是「到访」——鸟继续绕圈，玩家随时按键接管。不触发降落。
      if (place.hover) return true;
      // 地面直达（「起飞到」面板）：restW 归零再进场。setRest('descend') 会把
      // restWStart 记成当时的 restW——地面态它是 1（落地机位满格），不归零的
      // 话整段进场都按「落地机位」摆镜头，起飞该有的空中机位全没了。
      if (restPhase === 'ground') restW = 0;
      // 庄园有固定庭院落点，走它自己的进场；其余就地落脚。
      if (place.id === 'estate') beginLanding(t('降落'), 'estate');
      else beginLanding(t('降落'), 'castle', { inPlace: true });
      return true;
    };

    const showCineOverlay = (route) => {
      if (!cineOverlay) return;
      const k = document.getElementById('cine-k');
      if (k) k.textContent = t('{d} 秒成片 · 准备中', { d: routeDur(route) });
      cineName.textContent = route.name;
      cineBlurb.textContent = route.blurb;
      cineCount.textContent = String(CINE_PRE_SEC);
      cineOverlay.hidden = false;
    };
    const hideCineOverlay = () => { if (cineOverlay) cineOverlay.hidden = true; };

    const showCaptureResult = () => {
      const cap = lastCapture;
      const rc = lastRouteCapture;
      if (!capResult || !cap || !rc) return;
      capResult.hidden = false;
      capResultTitle.textContent = rc.route ? t('{name} · 成片已保存', { name: rc.route.name }) : t('录屏已保存');
      const parts = [`${cap.w}×${cap.h}`, `${(cap.bytes / 1048576).toFixed(1)} MB`];
      if (cap.hero) parts.push(t('含海报帧'));
      capResultMeta.textContent = parts.join(' · ');
      capResultNote.textContent = rc.heroBlob
        ? t('视频已存到下载目录：{n} · 海报帧点「保存海报帧」另存', { n: rc.videoName })
        : t('视频已存到下载目录：{n} · 未拍到海报帧（提前结束）', { n: rc.videoName });
      if (capShareBtn) {
        // 桌面浏览器没有文件分享面板（canShare({files}) 为 false），
        // 留着按钮只会是「点了没反应」，干脆不显示。
        capShareBtn.hidden = !rc.videoBlob || !canShareFiles();
      }
      if (capSaveHeroBtn) capSaveHeroBtn.hidden = !rc.heroBlob;
    };

    // 桌面 Chrome / Firefox 没有文件分享面板：navigator.share 存在，但只要
    // 带 files 就抛 NotSupportedError，canShare({files}) 直接 false。
    // 探一次能力，决定结果卡上的按钮叫「分享」还是「重新下载成片」。
    const canShareFiles = () => {
      if (typeof navigator?.share !== 'function') return false;
      if (typeof navigator.canShare !== 'function') return false;
      try {
        const probe = new File([new Blob(['x'], { type: 'image/png' })], 'probe.png', { type: 'image/png' });
        return navigator.canShare({ files: [probe] });
      } catch { return false; }
    };

    // 补存 / 分享兜底会重复点，后缀带序号：第二次是 -share2 / -hero2，
    // 否则同名下载又被浏览器去重丢掉，还是「点了没反应」。
    let shareSaveSeq = 0;
    let heroSaveSeq = 0;
    const seqSuffix = (tag, n) => `-${tag}${n > 1 ? n : ''}`;

    // 不能分享时至少让点下去有结果：换个后缀重新落盘，浏览器不会当成重复下载。
    const saveRouteFallback = (rc) => {
      if (!rc?.videoBlob) return;
      const ext = (rc.videoBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
      let name = '';
      try { name = saveBlob(rc.videoBlob, ext, rc.base, seqSuffix('share', ++shareSaveSeq)); }
      catch (err) { console.warn('[share] save', err); }
      toast(name
        ? t('这个浏览器没有文件分享面板，成片已另存为 {n}', { n: name })
        : t('成片已在下载目录'));
    };

    const shareRouteCapture = async () => {
      const rc = lastRouteCapture;
      if (!rc?.videoBlob) { toast(t('还没有可分享的成片')); return; }
      if (!canShareFiles()) { saveRouteFallback(rc); return; }
      let files = [];
      try {
        files.push(new File([rc.videoBlob], rc.videoName,
          { type: rc.videoBlob.type || 'video/mp4' }));
        if (rc.heroBlob) {
          files.push(new File([rc.heroBlob], rc.heroName, { type: 'image/png' }));
        }
      } catch (err) {
        console.warn('[share] files', err);
        files = [];
      }
      const title = rc.route?.name || TAG;
      const text = rc.route ? `${rc.route.name} · ${rc.route.blurb}` : title;
      try {
        if (files.length) {
          const data = { files, title, text };
          // 双文件不被支持时退成只分享视频
          if (!navigator.canShare || navigator.canShare(data)) {
            await navigator.share(data);
          } else {
            await navigator.share({ files: [files[0]], title, text });
          }
          return;
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;   // 用户自己取消了分享面板
        console.warn('[share]', err);
      }
      saveRouteFallback(rc);
    };

    const restoreRouteLook = (saved) => {
      if (!saved) return;
      viewYaw = saved.yaw;
      viewYawOff = 0;
      viewPitch = 0;
      // 录制强制回到跟随视角；如果用户进来时是自由视野，把机位、朝向和
      // 变焦一起还回去，否则「录一段」等于悄悄没收了他摆好的相机。
      if (saved.follow === false) {
        setFollow(false);
        freePos.copy(saved.freePos);
        freeYaw = saved.freeYaw;
        freePitch = saved.freePitch;
        fovTarget = saved.fovTarget;
        fovNow = saved.fovNow;
      }
      for (const dim of ['season', 'weather', 'light']) {
        try {
          window.__climate?.set?.(dim, saved.climate[dim], { instant: true, silent: true });
        } catch (err) { console.warn('[route] restore climate', err); }
      }
    };

    // 录制期间 routeLegEnd 被推到 1e6 圈之后（禁止自动换圈）。解锁时按正常
    // 换圈节奏重新武装，否则这条会话剩下的时间里鸟永远只绕同一条环。
    const rearmRouteLeg = () => { routeLegEnd = flightT / lapSec + nextRouteSpan(); };

    // 解锁之后必须再广播一次：recorder.onstop 里的 recSync() 发生在 cineLock
    // 还是 true 的时候，设置页据此把路线卡全部禁用；不补这一下，录完一次
    // 再进设置，八张卡永远是灰的。
    const endRouteCapture = () => {
      hideCineOverlay();
      document.body.classList.remove('is-cine');
      cineLock = false;
      if (cine) restoreRouteLook(cine.saved);
      cine = null;
      unclipLapAfterCine();
      rearmRouteLeg();
      showCaptureResult();
      recSync();
    };

    const cancelRouteCapture = (silent = false) => {
      if (!cine) return;
      clearInterval(cine.timer);
      hideCineOverlay();
      document.body.classList.remove('is-cine');
      cineLock = false;
      restoreRouteLook(cine.saved);
      const wasRecording = cine.phase === 'recording';
      cine = null;
      unclipLapAfterCine();
      rearmRouteLeg();
      if (wasRecording && recorder) {
        // silent 来自「切后台自动取消」：录到一半的帧要作废，别在下载目录里
        // 留下一个和 toast 说法矛盾的文件（onstop 里按 discard 直接丢）。
        if (silent && recOpts) recOpts.discard = true;
        stopRec();
      } else if (!silent) toast(t('已取消路线录制'));
      recSync();
    };

    const cineCountdown = () => {
      if (!cine || cine.phase !== 'countdown') return;
      const left = CINE_PRE_SEC - (performance.now() - cine.t0) / 1000;
      if (left <= 0) { beginRouteRecording(); return; }
      if (cineCount) cineCount.textContent = String(Math.max(1, Math.ceil(left)));
    };

    // 成片钉死 1×：倍率滑杆只影响自由飞行，不该让「同一条路线」录出两种
    // 构图。改 lapSec 必须同步按比例重标 flightT，否则 u = flightT / lapSec
    // 会跳变、鸟瞬移——和 applyTune 里那条铁律是同一件事。
    const pinLapForCine = () => {
      unclipLapAfterCine();
      cineLapPinned = lapSec || LAP_BASE;
      if (lapSec !== LAP_BASE) {
        const ratio = LAP_BASE / lapSec;
        flightT *= ratio; qaRouteOffset *= ratio;
        lapSec = LAP_BASE;
      }
    };
    const unclipLapAfterCine = () => {
      if (!cineLapPinned) return;
      const back = cineLapPinned;
      cineLapPinned = 0;
      if (lapSec !== back) {
        const ratio = back / lapSec;
        flightT *= ratio; qaRouteOffset *= ratio;
        lapSec = back;
      }
    };

    const beginRouteRecording = () => {
      if (!cine || cine.phase !== 'countdown') return;
      clearInterval(cine.timer);
      const route = cine.route;
      // 精确对齐：倒计时期间掉帧会让 flightT 落后一小截，录制第一帧必须是 u0。
      flightT = flightTForU(Number.isFinite(cine.u0) ? cine.u0 : route.u);
      routeLegEnd = flightT / lapSec + 1e6;
      driveOff.set(0, 0, 0);
      driveYaw = 0; driveLift = 0; bankNow = 0; boost = 0; liftPitchEase = 0;
      cine.phase = 'recording';
      hideCineOverlay();
      const base = `${TAG}-${stamp()}-${route.id}`;
      const ok = startRec({
        base,
        durationMs: Math.round(routeDur(route) * 1000),
        heroAt: route.hero,
        route,
        onDone: endRouteCapture,
      });
      if (!ok) cancelRouteCapture(true);
    };

    const startRouteCapture = (id) => {
      const route = routeById(id);
      if (!route) return false;
      if (recorder || cine) { toast(t('正在录制，先等这一段结束')); return false; }
      if (!dom.captureStream || !window.MediaRecorder) {
        toast(t('这台设备不支持录屏，无法录制路线'));
        return false;
      }
      if (document.visibilityState !== 'visible') {
        toast(t('页面不在前台，先切回来再录'));
        return false;
      }
      // 收起设置与气候面板：倒计时开始就不该有面板挡在画面前。
      window.__settings?.toggle?.(false);
      const cp = document.getElementById('climate-panel');
      if (cp) cp.hidden = true;
      document.getElementById('climate-btn')?.setAttribute('aria-expanded', 'false');

      const saved = {
        yaw: viewYaw,
        climate: { ...climate.combo },
        follow: followCam,
        freePos: freePos.clone(),
        freeYaw,
        freePitch,
        fovTarget,
        fovNow,
      };
      // 先清掉待发的 P 截图：280ms 的单击判定可能正好在倒计时里落地，
      // 那张 PNG 会顶掉成片的 lastCapture（结果卡上尺寸变成 undefined）。
      if (pTapTimer) { clearTimeout(pTapTimer); pTapTimer = 0; }
      shotPending = false;
      pinLapForCine();
      const view = viewFor(route, currentAspect());
      const u0 = view.u;
      const uPre = ((((u0 - CINE_PRE_SEC / lapSec) % 1) + 1) % 1);
      enterAirAt(uPre, route.ring);
      applyRouteLook(route);
      cine = {
        route,
        phase: 'countdown',
        // 起手环位在点击时就定下：倒计时里转屏幕也不会换一套 u，否则
        // 预滚已经按旧 u 飞过，开录再瞬移一次。
        u0,
        t0: performance.now(),
        saved,
        timer: 0,
      };
      cineLock = true;
      document.body.classList.add('is-cine');
      showCineOverlay(route);
      cine.timer = setInterval(cineCountdown, 80);
      cineCountdown();
      return true;
    };

    document.getElementById('cine-cancel')?.addEventListener('click', () => {
      if (cine?.phase === 'countdown') cancelRouteCapture();
      else if (recorder) stopRec();
    });
    document.getElementById('cap-result-close')?.addEventListener('click', () => {
      if (capResult) capResult.hidden = true;
    });
    document.getElementById('cap-save-hero')?.addEventListener('click', async () => {
      const rc = lastRouteCapture;
      if (!rc?.heroBlob) { toast(t('这一段没有海报帧（提前结束了）')); return; }
      try {
        const name = await saveBlobSmart(rc.heroBlob, 'png', rc.base, seqSuffix('hero', ++heroSaveSeq));
        if (name) toast(t('海报帧已保存 · {n}', { n: name }));
      } catch (err) {
        console.warn('[hero] save', err);
        toast(t('海报帧保存失败'));
      }
    });
    document.getElementById('cap-share')?.addEventListener('click', () => {
      shareRouteCapture();
    });

    // 切后台就取消：rAF 停摆会录出黑帧或半截航线，不如直接作废。
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden' || !cine) return;
      cancelRouteCapture(true);
      toast(t('页面切到后台，路线录制已取消'));
    });

    // 电影锁：录制/倒计时期间吞掉所有游戏键。浏览器组合键放行，免得连
    // Cmd+R 都被吃掉；Esc 是唯一的出口（取消倒计时 / 提前结束录制）。
    onKeydown(LAYER.cineLock, (e) => {
      if (!cineLock) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        if (cine?.phase === 'recording') stopRec();
        else cancelRouteCapture();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });

    // QA 把手：headless 里读最后一笔产物和录制状态，不必翻下载目录
    window.__capture = {
      shot: () => { shotPending = true; },
      start: () => startRec(),
      stop: stopRec,
      route: startRouteCapture,
      cancel: () => cancelRouteCapture(),
      get recording() { return !!recorder; },
      get locked() { return cineLock; },
      get routeState() { return cine ? { id: cine.route.id, phase: cine.phase } : null; },
      get last() { return lastCapture; },
      get lastRoute() { return lastRouteCapture; },
    };

    // 截图 P / 配乐 M：产物入口，独立一层
    onKeydown(LAYER.capture, (e) => {
      if (e.code === 'KeyP' && !e.repeat) {
        // 双击窗口 280ms：第一下先不截，第二下到了就当成「PP」。
        // 录屏中第一下也只是待命，280ms 内没有再按就照常截一张。
        if (pTapTimer) {
          clearTimeout(pTapTimer);
          pTapTimer = 0;
          if (recorder) stopRec(); else startRec();
        } else {
          pTapTimer = setTimeout(() => {
            pTapTimer = 0;
            if (!cineLock) shotPending = true;   // 落进倒计时/录制里就作废
          }, 280);
        }
        return;
      }
      // M = 配乐开关。直接点那颗按钮，不复刻一份状态——两份「开没开」早晚会打架
      // （按钮的实心/打叉、aria-pressed、呼吸提示全挂在它自己的状态上）。
      // 键盘事件本身算用户手势，play() 不会被自动播放策略拦。
      if (e.code === 'KeyM' && !e.repeat) {
        // 走自定义事件而不是 btn.click()：合成 click 拿不到「用户手势」，
        // 而且按下键的那一刻窗口上的手势监听会**同时**去起播一次，
        // 一次按键变成「开 + 关」两个动作（实测配乐会闪一下再关掉）。
        window.dispatchEvent(new Event('ride:bgm-toggle'));
        return;
      }
    });

    // 驾驶键：L/T/F/E/I/O/R/空格/方向键。和上面的截图键拆成两层——前者是
    // 「飞」的手感，后者是产物入口，本来就不该共用一个优先级。
    onKeydown(LAYER.drive, (e) => {
      // 起降拆成两个键：L 只降落、T 只起飞。一个键来回切，读起来永远是
      // 「我按的是降落还是起飞」——按钮上写着什么全看当前相位，记不住。
      // （右上那颗按钮仍然是切换，因为它自己会换图标和文字。）
      // L 跟右上那颗按钮同义：空中 = 降落，降落 / 起飞途中 = 给这一段掉头
      // （见 reverseRest；L 只管下降这一侧，所以 air/ground 都走 startLand）。
      if (e.code === 'KeyL' && !e.repeat) {
        if (restPhase === 'descend' || restPhase === 'ascend') reverseRest();
        else startLand();
        return;
      }
      if (e.code === 'KeyT' && !e.repeat) { startTakeoff(); return; }
      // F = 上鸟 / 下鸟。选 F 是因为起降那排全被占了（L/T/I/O/R/M/P），
      // 而 F 在「fly」上正好记得住；单手驾驶时左手够得到。
      if (e.code === 'KeyF' && !e.repeat) { toggleMount(); return; }
      // E = 翻书。只在「翻开书」按钮亮着（站在琴房书桌前）时响应——别处按
      // E 不给任何反应：书桌不在视野里时弹提示反而打断飞翔。
      if (e.code === 'KeyE' && !e.repeat && bookBtn && !bookBtn.hidden) {
        openBook();
        return;
      }
      // 视角两键：I = 跟随大鸟（收回默认取景，也退出第一视角），
      // O = 自由视野（就地脱离）
      if (e.code === 'KeyI' && !e.repeat) {
        if (!followCam || povCam) { setFollow(true); toast(t('跟随镜头 · 大鸟视角')); }
        return;
      }
      if (e.code === 'KeyO' && !e.repeat) { enterFree(); return; }
      // R = 视角复位：变焦回基准、绕鸟的角度（拖拽/双指攒出来的 yaw/pitch）归零。
      // 在自由视野里就先跟回——「默认视角」本来就不可能在自由机位上成立。
      if (e.code === 'KeyR' && !e.repeat) {
        if (!followCam) setFollow(true);
        fovTarget = TUNING.fovBase;
        // 只清临时偏移，不动设置里选的预设角：预设只能从设置页改。
        viewYawOff = 0;
        viewPitch = 0;
        toast(t('视角复位 · 基准变焦'));
        return;
      }
      // 空格 = 往前俯冲一拍（包络见 update 里的 DIVE_DUR）。
      // 它以前是 'up' 的别名：按一下高度只动 2m，唯一看得见的是 liftV
      // 喂给视线的那点俯仰——读出来就是「画面莫名抖一下」。
      // 空格默认还会「按下焦点按钮」，hud 上的配乐/起降键都可能被误触，吃掉。
      if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        // 自由视野不再「先跟回」：镜头是你自己摆好的观察位，按驾驶键不该把它
        // 拽走。鸟照常俯冲，镜头留在原地看它钻下去。
        if (restPhase === 'air') diveAge = 0;
        return;
      }
      const a = KEYMAP[e.code];
      if (!a) return;
      // 驾驶键在自由视野里开的是**镜头**（见 update 的自由机位那一支）：
      // 跟不跟随是**看**的选择，按驾驶键不该把镜头拽回鸟身上——早先这里会先
      // setFollow(true)，用户读作「我按一下就把镜头弄丢了」。
      // 方向键默认会滚页面，本页只要这几下
      if (e.code.startsWith('Arrow')) e.preventDefault();
      keys.add(a);
    });
    addEventListener('keyup', (e) => {
      const a = KEYMAP[e.code];
      if (a) keys.delete(a);
    });
    // 切走标签页再回来时按键状态会一直「按着」——一回来就自己往前飞
    addEventListener('blur', () => keys.clear());
    // 自由机位的朝向基向量：拖拽环顾和平移共用，省得两处各算一遍
    const _q = new THREE.Quaternion();
    const _panR = new THREE.Vector3();
    const _panU = new THREE.Vector3();
    const _panF = new THREE.Vector3();   // 视线正前方（相机 -Z），⌥ 平移用它
    const _panE = new THREE.Euler(0, 0, 0, 'YXZ');
    const freeBasis = () => {
      _panE.set(freePitch, freeYaw, 0, 'YXZ');
      _q.setFromEuler(_panE);
      _panR.set(1, 0, 0).applyQuaternion(_q);
      _panU.set(0, 1, 0).applyQuaternion(_q);
      _panF.set(0, 0, -1).applyQuaternion(_q);
    };

    // ── 点选：点鸟加速、点左翼左飞、点右翼右飞 ──────────────────
    // 交互只动「飞行时钟」和「横向偏移」两项，绝不改路径本身：
    // 路径是整条镜头的构图地基，动它就是重做一版片子。
    let elapsed = 0;          // 交互时钟；截图路径下直接等于 t
    let boost = 0;            // 0~1，点鸟后衰减，乘在时钟速度上
    let boostHold = false;    // 手指/鼠标一直按在鸟身上：boost 每帧补满（手机没有 W 键）
    let thrTopShown = false;  // 「油门到顶」那条读数只弹一次，松手才复位
    // 俯冲包络的**真实**计时（秒）。不能用 elapsed：它被油门和提速按比例放大，
    // 滑杆写 8s、满油门时只有 3.6s——「时长没用」的一半原因就是这把尺子。
    let diveAge = 99;
    let diveK = 0;            // 0~1，俯冲强度：低头 + 掉高 + 提速 + 视线压
    // 半程扎下去、半程拉回来，全长在 TUNING.diveDur（默认 1.7s）
    let steer = 0;            // 横向偏移（m，+ 为右）
    let steerV = 0;           // 偏移速度（qa 观测用）
    let turnDir = 0;          // 上一次点的是哪边翅膀：-1 左 / +1 右
    let turnAge = 9;          // 距那次点击过了多久（秒）
    // ── 手动驾驶（跟随视野下的 WASD / 方向键 / QE）───────────────
    // 四个都是**偏置**，不是新航线：航线是整条镜头的构图地基，改它就是重做
    // 一版片子。所以不是「自由飞行」，而是「从航线上偏开再回来」。
    // 但「回来」必须是**飞行员那种回来**，不是磁铁：松手之后先原样飞一段，
    // 隔几秒才慢慢把机头掰回航线方向，而不是一松手就被拽回去。
    let driveYaw = 0;         // 航向偏角（rad，+ = 右转）；到 ±π 折返，按住就是绕圈
    let turnIdle = 99;        // 距上一次转向输入的秒数（松手后多久才开始回正）
    let edgeShown = false;    // 「到头了」只弹一次，退回内圈才重新武装
    let edgeSoftShown = false; // 「前面是群山 · 开始减速」同理，两段提示各弹一次
    let valleyShown = false;  // 首次进谷的提示，一次就够——谷本身就是奖励
    let westShown = false;    // 首次进西侧秋谷的提示，同上
    let northShown = false;   // 首次进北侧湖庄的提示，同上
    let edgeContact = 0;      // 贴着硬边的时间（秒）：导流按它渐入，别一碰就抢杆
    const edgeTrace = { enter: 0, turn: 0, skipYaw: 0, shown: 0, r: 0, kYaw: 0, dt: 0 };
    const _edgeT = new THREE.Vector3();
    const _aimV = new THREE.Vector3();
    // 驾驶位移存**世界坐标**，不存「航线系下的 lat/fwd 两个标量」。
    // 旧写法每秒把同一段偏移重新投影到转过一个角的新坐标系上：航线切线
    // 自转 ~0.1rad/s，200m 偏移就凭空多出 20m/s 的侧向速度，2000m 就是 200m/s。
    // 读出来正是「机头朝左、人却横着飘」——也就是「像平移」。
    const driveOff = new THREE.Vector3();
    let driveLat = 0;         // driveOff 在机身右向量上的投影（相机视线偏置用）
    let driveFwd = 0;         // driveOff 在航线水平切向上的投影（同上）
    let driveLift = 0;        // 高度偏移（m，+ = 上升）
    let driveThr = 1;         // 油门倍率
    let driveLatV = 0;        // 横向速度（m/s，视线偏置用）
    let liftV = 0;            // 键盘那一路的升降速度（m/s，用来积分 driveLift）
    // 视线的升降读数：**实际**高度变化率（m/s，平滑过）。键盘和触控板共用。
    // 不能用 liftV 当读数——触控板那条路是按增量改高度的，根本没有「速度」这个量。
    // 量的是「两帧之间」的高度差，不是积分块内部的差：触控板的增量是在 wheel
    // 事件里直接写进 driveLift 的，进 update 之前就已经写好了，块内量恒为 0。
    let liftRate = 0;
    let liftPrevFrame = 0;
    let liftBounce = 0;       // 撞上限位时的回弹位移（m，纯视觉，不写进 driveLift）
    let liftBounceV = 0;
    let liftAtLim = false;    // 已经在限位上（回弹只在「刚撞上」那一下触发）
    // Q/E 升降时的机头俯仰（rad，+ = 抬头）：由实测升降速率算出来再平滑。
    // 没有这一道，按住 E 就是一架**水平机身**整体上浮——读作「电梯」而不是
    // 「鸟在爬升」。注意它只改姿态，不改位移：升降的横移仍然接近 0。
    let liftPitchEase = 0;
    // 山体净空（m，只会把鸟往上抬）。它和 driveLift 是**两本账**：
    // driveLift 是玩家按出来的高度，这个是被山逼出来的高度。飞离山体后
    // 自己慢慢掉下来——所以它不能写进 driveLift，否则一离开山就整个人挂着。
    let terrLift = 0;
    let terrLiftV = 0;
    // 空速（m/s）。只给环境音与调试读数用：风声的音量和亮度跟着它走，
    // 不然「飞得越快越有风」这件事在声音里完全没有体现。
    let speedMps = 0;
    // 这一帧俯冲最多能扎多深。掉高上限放到 240m 之后，低空俯冲会一头扎进
    // 地里——余量按当前离地高度算，每帧刷新。
    let diveRoom = 200;
    // 追尾机位的「航迹方位」平滑值。航线切线的水平方位在起飞段会跳
    // （竖直段里这个向量几乎没方向），所以只对它限速，手动机头偏角另算——
    // 平滑整个方位会让按键转向跟着拖泥带水。
    let camAzS = null;
    let camAzSnap = false;   // 收天交接：下一帧直接把追尾方位对齐巡航，不绕圈
    // 按住时长：升降速率 / 油门的「越按越快」从这两根计时器来。
    // （转向不再用它——见下面的 bank-to-turn）
    let holdLift = 0, holdThr = 0;
    let thrWheel = 0;         // 触控板油门增量（松手后指数滑回巡航）
    // 触控板升降没有 liftV 这一层：高度是按增量直接改 driveLift 的（手指推多快、
    // 高度变多快，停手就停在那儿），速度读数由**实测的**高度变化率给出（liftRate）。
    // 旧版给它编了一个 wheelLiftV 同时喂视线和物理，等于把一次滑动放大了两个数量级。
    let wheelSteer = 0;       // 触控板转向增量（模拟 kYaw，停手 0.2s 停转）
    // 当前压坡度（rad，+ = 左翼下沉）。转向的**主状态**，不是航向角的副产物：
    // 输入 → 目标坡度 → 坡度限速收敛 → 偏航角速度由坡度导出 → 航向再积分。
    // 这样「按多久转多少」是一条连续曲线，没有「按住 1.2s 速率从 2.2 跳到
    // 3.6rad/s」的分级跃变——旧版一按就是 126°/s，点 0.1s 偏 13°，读起来
    // 是「咚咚咚」而不是压坡度滑翔。现在满坡 66°/s，掉头 2.7s，短按 0.2s
    // 只偏 ~8°，是修正不是甩尾。
    let bankNow = 0;
    // 航线的「振翅起伏」：每帧由飞行段写入（见 8235 的 sin(t·1.55)×0.9），
    // 第一视角用它做减震——鸟在身下起伏，眼位只跟四分之一。
    let flightBobY = 0;
    // 第一视角自己的压坡状态：只跟鸟坡度的 35%，且慢半拍（见 POV 相机块）。
    let povRollS = 0;
    // 满坡度与偏航角速度在 TUNING.bank / TUNING.yawRate（默认 0.72rad≈41°、1.15rad/s）
    // 边界用**世界半径**，不是「离航线的偏移」：航线本身最近 76m、最远 2170m，
    // 同样一段偏移在航线内外侧换算成世界距离差好几倍，边界会变成一条波浪线。
    // 近山从 r=3000 起，2500 正好飞到山脚，又不至于扎进山体。
    // 世界边界半径在 TUNING.radius（默认 2500m）
    // 爬升上限（m）。旧版 150：再高相机就顶到 580 那层高空积云的底面。
    // 云层跟着一起抬到 700（见 cloudSpecs），这里才放得到 230——
    // 鸟 y 到 616、机位 630，离云底还有 50m。
    // 飞升上限在 TUNING.liftUp（默认 230m）
    // 下降上限。旧版只有「离城堡多远」一项（40 → 170）。现在三项取小：
    //   ① 塔尖净空：城堡头顶只给 40m（塔尖 270、航线 332）；
    //   ② 地形净空：离开城堡后按脚下高度算，永远留 55m（翼展 22m + 余量）；
    //   ③ 硬顶 320，别让人一路扎到山脚镇子的屋顶上。
    // 实测：城堡边只能到 40m，飞出外圈最低到 −300（鸟 y≈83、地形 28，净空 55）；
    // 底下是坡地时这条线自动跟着山脊抬，不用另写规则。
    let downLim = 40;
    // 上一次「压到下降限位」的时刻（performance 时钟）。按 L 时用它判「就地落脚」：
    // 松手后 driveLift 会以 ~6/s 往回收，人从松手到按 L 往往已经过了一小会儿，
    // 只看当前帧的高度会读成「中途按的」，又拉出去绕 20 秒。
    let floorT = -1e9;
    let autoLandT = 0;            // 「贴近地面 + 最慢」持续了多久（秒），满 0.7 自动降落
    let downX = 0, downY = 0, downT = 0, lastHover = 0;
    const ray = new THREE.Raycaster();
    const _ndc = new THREE.Vector2();
    const _hit = new THREE.Vector3();
    // 命中判定收成「屏幕坐标 → 部位」，事件只是皮。
    // QA 要验证点击，必须能在页面里直接问「这个像素下面是哪一块」。
    //
    // 两级判定：
    //   1) 真·射线求交——点在鸟身上，按局部 x 分部位；
    //   2) 像素宽容——鸟在画面上只有一两百像素，翼尖更是几像素宽。
    //      想点翅膀却点到天空，等于被扔进自由视角，这是「点了没反应（或更糟，
    //      视角飞了）」的主要来源。第二级把三个部位的包围球投到屏幕上，
    //      按**膨胀后的像素半径**补判一次。
    //
    // 半径从投影量出来（不是写死像素）：长焦推近时鸟在画面里变大，
    // 容差也跟着变大，但**相对**这块肉不变——所以不会出现「放大之后半个屏都算鸟」。
    // 三个球的位置和半径是照着三段几何量的：躯干半宽 2.1、翼根 1.15、翼尖 8.1。
    const PART_BALL = [
      ['body', 0, 0.15, -0.4, 3.5, 1.55],
      ['left', -5.2, 0.8, 0.2, 4.4, 1.32],
      ['right', 5.2, 0.8, 0.2, 4.4, 1.32],
    ];
    const _p0 = new THREE.Vector3();
    const _p1 = new THREE.Vector3();
    const hitRay = (clientX, clientY) => {
      const rect = dom.getBoundingClientRect();
      const px = clientX - rect.left, py = clientY - rect.top;
      _ndc.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
      ray.setFromCamera(_ndc, camera);
      const hits = ray.intersectObject(bird, true);
      if (hits.length) {
        // 按**局部坐标**分部位，不按谁先被命中：两翼的根都钻进躯干底下，
        // 命中顺序会把鸟的正中间判成翅膀——「点鸟加速」可点的只剩一条缝。
        // 量过包围盒：躯干 |x| ≤ 2.1，翼根到 |x| ≈ 2，翼尖到 11。取 3 当分界。
        _hit.copy(hits[0].point);
        bird.worldToLocal(_hit);
        if (Math.abs(_hit.x) < 3.0) return 'body';
        return _hit.x < 0 ? 'left' : 'right';
      }
      let best = null, bestScore = Infinity;
      for (let i = 0; i < PART_BALL.length; i++) {
        const [name, lx, ly, lz, r, inflate] = PART_BALL[i];
        _p0.set(lx, ly, lz).applyMatrix4(bird.matrixWorld).project(camera);
        if (_p0.z > 1) continue;                     // 在相机背后
        const sx = (_p0.x * 0.5 + 0.5) * rect.width;
        const sy = (-_p0.y * 0.5 + 0.5) * rect.height;
        _p1.set(lx + r, ly, lz).applyMatrix4(bird.matrixWorld).project(camera);
        const rp = Math.hypot((_p1.x - _p0.x) * 0.5 * rect.width,
          (_p1.y - _p0.y) * 0.5 * rect.height);
        const lim = Math.max(30, rp * inflate);
        const d = Math.hypot(px - sx, py - sy);
        if (d < lim && d / lim < bestScore) { bestScore = d / lim; best = name; }
      }
      return best;
    };
    const hitPart = (e) => hitRay(e.clientX, e.clientY);

    // 机位切换只在按下的那一下解释一次：常驻文字会把画面读成说明书。
    const modeEl = document.querySelector('.hud-mode');
    let modeTimer = 0;
    const toast = (msg) => {
      if (!modeEl) return;
      modeEl.textContent = msg;
      modeEl.classList.add('show');
      clearTimeout(modeTimer);
      modeTimer = setTimeout(() => modeEl.classList.remove('show'), 2200);
    };

    // ── 气候面板 ────────────────────────────────────────────────
    // SEASON_LABEL / WEATHER_LABEL / LIGHT_LABEL 从 capture-routes.js 共用：
    // 气候胶囊、toast 和路线卡角标必须是同一份文案，改一处不能漏另一处。
    const WEATHER_ICON = { clear: '☀', overcast: '☁', rain: '☂', snow: '❄' };

    const cliBtn = document.getElementById('climate-btn');
    const cliPanel = document.getElementById('climate-panel');
    const cliLabel = document.getElementById('climate-label');

    function refreshClimateUI() {
      const c = climate.combo;
      cliLabel.textContent = `${WEATHER_ICON[c.weather]} ${SEASON_LABEL[c.season]} · `
        + `${WEATHER_LABEL[c.weather]} · ${LIGHT_LABEL[c.light]}`;
      for (const b of cliPanel.querySelectorAll('button[data-dim]')) {
        const dim = b.dataset.dim, v = b.dataset.value;
        // 隐藏而不是禁用：雨雪下「黄金时刻」不成立，点不到比点下去无效更诚实
        const allowed = dim === 'season' ? true
          : dim === 'weather' ? ALLOWED_WEATHER[c.season].includes(v)
            : ALLOWED_LIGHT[c.weather].includes(v);
        b.hidden = !allowed;
        b.setAttribute('aria-pressed', String(c[dim] === v));
      }
    }

    function setClimate(dim, value, { instant = false, silent = false } = {}) {
      const before = { ...climate.combo };
      // ?shot 下必须瞬时：截图是 t 的纯函数，2.5s 过渡会让每张图停在半路。
      // 精选路线预滚同理——倒计时只有 3 秒，不能把气候过渡录进成片。
      climate.set(dim, value, { instant: isCapture || instant });
      refreshClimateUI();
      const after = climate.combo;
      if (!silent && (before.season !== after.season || before.weather !== after.weather
          || before.light !== after.light)) {
        toast(`${SEASON_LABEL[after.season]} · ${WEATHER_LABEL[after.weather]} · ${LIGHT_LABEL[after.light]}`);
      }
    }

    cliBtn?.addEventListener('click', () => {
      const open = cliPanel.hidden;
      cliPanel.hidden = !open;
      cliBtn.setAttribute('aria-expanded', String(open));
      // 设置面板和气候面板同时开会互盖（一上一下，但窄屏会碰到）
      if (open) {
        document.getElementById('sound-panel')?.setAttribute('hidden', '');
        const sb = document.getElementById('settings-btn');
        sb?.setAttribute('aria-expanded', 'false');
        sb?.classList.remove('is-active');
      }
    });
    // Esc 收气候面板。以前这张卡片只认「点空白」，和设置/说明的收法不一致；
    // 现在统一进键盘链，谁在最上层谁关。
    onKeydown(LAYER.climatePanel, (e) => {
      if (e.code !== 'Escape' || cliPanel.hidden) return;
      e.preventDefault();
      cliPanel.hidden = true;
      cliBtn?.setAttribute('aria-expanded', 'false');
    });
    // 点面板外面收起：触屏没有「移开就关」，不收就永远挡着画面。
    // 落在画布上的那一下吞掉，别顺手加速/转弯（同设置面板的做法）。
    let cliSwallow = false;
    document.addEventListener('pointerdown', (e) => {
      if (cliPanel.hidden) return;
      if (cliBtn?.contains(e.target) || cliPanel.contains(e.target)) return;
      cliPanel.hidden = true;
      cliBtn?.setAttribute('aria-expanded', 'false');
      if (e.target instanceof HTMLCanvasElement) {
        cliSwallow = true;
        e.stopPropagation();
      }
    }, true);
    document.addEventListener('pointerup', (e) => {
      if (!cliSwallow) return;
      cliSwallow = false;
      e.stopPropagation();
    }, true);
    cliPanel?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dim]');
      if (b) setClimate(b.dataset.dim, b.dataset.value);
    });
    refreshClimateUI();

    // Digit5/6 与调试句柄 __climate.cycle 共用这一份循环逻辑。
    // 当前值不在合法表里（URL 直开了表外天气）时 indexOf 为 −1，
    // (i + 1) % len 正好落到首项——不会切出表，也不需要单独的兜底分支。
    function cycleClimate(dim) {
      const c = climate.combo;
      const list = dim === 'weather' ? ALLOWED_WEATHER[c.season]
        : dim === 'light' ? ALLOWED_LIGHT[c.weather] : null;
      if (!list) return;
      const cur = dim === 'weather' ? c.weather : c.light;
      setClimate(dim, list[(list.indexOf(cur) + 1) % list.length]);
    }

    // 数字键：1-4 换季，5 循环天气，6 循环光照。和驾驶键完全分开，
    // 不进主键盘表——那张表是飞行手感，不该被预设污染。
    onKeydown(LAYER.climate, (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // 按住不放会连发：一次长按刷满屏 toast，还来回切季节
      if (e.repeat) return;
      if (e.code === 'Digit1') setClimate('season', 'spring');
      else if (e.code === 'Digit2') setClimate('season', 'summer');
      else if (e.code === 'Digit3') setClimate('season', 'autumn');
      else if (e.code === 'Digit4') setClimate('season', 'winter');
      else if (e.code === 'Digit5') cycleClimate('weather');
      else if (e.code === 'Digit6') cycleClimate('light');
    });

    // 右上角常驻三态按钮「跟随 → 第一视角 → 自由」：这是视角切换的唯一图形
    // 入口，点图面不再切换（tap 想加速/转弯时太容易碰到空白，一下就把跟随丢了）。
    const followBtn = document.getElementById('follow-btn');
    const followLbl = document.getElementById('follow-lbl');
    const syncFollowBtn = () => {
      if (!followBtn) return;
      const mode = followCam ? (povCam ? 'pov' : 'follow') : 'free';
      followBtn.setAttribute('aria-pressed', String(mode !== 'free'));
      // 图标跟模式走：跟随 = 锁定准星，第一视角 = 眼睛，自由 = 四向移动
      followBtn.classList.toggle('is-free', mode === 'free');
      followBtn.classList.toggle('is-pov', mode === 'pov');
      followBtn.setAttribute('aria-label', mode === 'follow'
        ? t('视角：跟随大鸟（点按切到第一视角）')
        : mode === 'pov'
          ? t('视角：第一视角（点按切到自由视野）')
          : t('视角：自由视野（点按回到跟随）'));
      if (followLbl) followLbl.textContent = mode === 'pov' ? t('第一视角') : mode === 'follow' ? t('跟随') : t('自由');
      // 第一视角的相机就在头骨里：整具身体不画（头组、手臂全挂在 rider 下）。
      // 只裁 near 不够：前臂/掌心离眼位只有 0.7，near=0.5 会把球面切出一个
      // 能透视地形的空心环（低头实测）；回头时躯干那根筒 + 项链会糊满下半屏，
      // 读成「眼前一堵奶油色编织墙」。
      // 鸟的脖子/头留着：第一视角要能看见自己的坐骑（参考图那种「脖子在前方
      // 升起、头在顶上」），否则像在空气里飞。
      rider.visible = mode !== 'pov';
      // 围巾挂在 bird 上不走 rider（见 scarfMesh），整身隐藏盖不住它：
      // 起点就在骑手颈后 = 眼位旁边，一块 4 米长的砖红飘带会糊满右半屏。
      // 下鸟时本来也是隐藏的，所以这里统一成「在鸟背上且不是第一视角」。
      if (scarfMesh) scarfMesh.visible = mounted && mode !== 'pov';
      // 鞍垫同理挂在 bird 上：眼位就在骑手头顶，低头/侧看时红垫子会摊在下沿，
      // 人自己那具身体又不画，读成「飘在鸟屁股后面」。POV 下整组收掉。
      for (const m of saddleParts) m.visible = mode !== 'pov';
      // 设置面板正开着「视角」页时，I / O 键或右上按钮改模式也要跟着点亮；
      // 只靠打开面板时同步的话，键盘一切换面板就停在旧档上（实测）。
      window.__settings?.syncView?.();
    };
    const setFollow = (on) => {
      // 跟回 = 收回默认取景。自由视野里捏合/滚轮留下的 fov 会一直带着，
      // 跟回时要么贴脸要么像航拍远景——那一下的构图必须是「最好看的那一档」。
      // 只在真正切回来的那一次复位；跟随中自己捏合变焦不受影响。
      if (on && !followCam) fovTarget = TUNING.fovBase;
      followCam = on;
      // 跟随 / 自由都是「退出第一视角」：进入第一视角由 setPov 单独再点亮。
      // 录制路线、I 键回大鸟、设置页选机位都走这里，不用每处记得清标志。
      povCam = false;
      // 回到跟随 = 把相机还给鸟。调试盘旋 / 飞天挂在它前面，必须先退掉。
      if (on) { endDebugOrbit(); endSkyRide(); }
      syncFollowBtn();
    };
    const setPov = (on) => {
      if (on) {
        // 第一视角是跟随的一种：自由视野要先收回鸟身上，再换眼睛。
        if (!followCam) setFollow(true);
        povCam = true;
        // 姿态低通从当前姿态起步，别带着上次退出的旧值飘回来。
        povPoseReset = true;
        // 进来先看正前方：预设公转角不适用，拖拽攒的临时偏移也清掉。
        viewYawOff = 0;
        viewPitch = 0;
        // 第一视角里点图面不再给加速/转弯（见 pointerup 的 povCam 门），
        // 所以提示得把「怎么转向」一起说清楚，否则点两下没反应像是坏了。
        toast(matchMedia('(hover: none) and (pointer: coarse)').matches
          ? t('第一视角 · 拖拽环顾 · 左手拖转向')
          : t('第一视角 · 拖拽环顾 · A/D 转向'));
      } else {
        povCam = false;
      }
      syncFollowBtn();
    };
    // 起降时把镜头收回鸟身上的那个分支：**不能顺手把第一视角踢掉**。
    // 视角是用户自己选的，落地 / 起飞全程都该保持（用户点名要求），
    // 而 setFollow(true) 的标志位语义就是「退出第一视角」。
    // 这里只借它的「收回机位 + 退掉调试盘旋 / 飞天」，povCam 原样恢复。
    const refocusFollow = () => {
      const keepPov = povCam;
      setFollow(true);
      if (keepPov) { povCam = true; syncFollowBtn(); }
    };
    // 脱离跟随 = 机位就地冻结，之后的拖动变成环顾。右上按钮和按 O 走同一条路：
    // 不把相机钉到一个固定锚点上转——鸟飞走之后那锚点就是一块天，
    // 而「站在原地扭头看」既符合直觉，也永远不会转到地形里。
    const enterFree = () => {
      // 从调试盘旋切自由视野：就地冻结在当时那个机位，继续环绕就成了
      // 「自由视野被抢走了」。
      endDebugOrbit();
      endSkyRide();
      if (!followCam) return;
      setFollow(false);
      freePos.copy(camera.position);
      freeR0 = Math.hypot(freePos.x, freePos.z);
      keys.clear();
      _euler.setFromQuaternion(camera.quaternion, 'YXZ');
      freeYaw = _euler.y;
      freePitch = _euler.x;
      // 提示和「跟随镜头 · 大鸟视角」同颗粒度：触屏上没有 WASD/QE，
      // 只留一句「能拖拽环顾」，桌面才带键盘那两个字母。
      toast(matchMedia('(hover: none) and (pointer: coarse)').matches
        ? t('自由视野 · 拖拽环顾')
        : t('自由视野 · 拖拽环顾 · WASD 前后左右 · QE 升降 · I 回大鸟'));
    };
    followBtn?.addEventListener('click', () => {
      if (!followCam) {
        setFollow(true);
        toast(t('跟随镜头 · 大鸟视角'));
      } else if (!povCam) {
        setPov(true);
      } else {
        enterFree();
      }
    });
    syncFollowBtn();
    // 设置页「视角」那页的入口：和 I / O / R / 跟回按钮走同一套函数，
    // 不另存一份「当前用哪种视角」——两份状态早晚会打架。
    addEventListener('ride:view', (e) => {
      const d = e.detail || {};
      if (typeof d.yaw === 'number') {
        setFollow(true);
        // 设置页是预设角的**唯一**写入口：写预设、落盘、清掉临时偏移。
        viewYaw = wrapPi(d.yaw);
        viewYawOff = 0;
        viewPitch = 0;
        saveViewPreset();
        return;
      }
      if (d.mode === 'free') enterFree();
      else if (d.mode === 'pov') setPov(true);
      else if (d.mode === 'follow') setFollow(true);
    });

    // ── 触屏手势（V3：只用拇指，不做同手多指）─────────────────────
    // 左手竖拖 = 升降、横拖 = 侧翼；右手拖 = 视角、右手长按 = 鼓翼加速、
    // 右手双击 = 收翅逐档减速；双手各单击 = 俯冲、各双击 = 盘旋一圈。
    // 桌面鼠标完全走原来的分支，这里只接管 pointerType === 'touch'。
    const touchPts = new Map();   // pointerId → 这根手指的状态
    let steerPid = null;          // 正在操舵的左手手指
    let lookPid = null;           // 正在转视野的右手手指
    let touchSteer = 0;           // 模拟舵量 -1..1（横）
    let touchLift = 0;            // 模拟升降 -1..1（竖）
    let walkFastHold = false;     // 落地后右手长按 = 快走（键盘上是 ⇧）
    let pinchState = null;        // 双指捏合：{ d0, dPrev, active }
    let lastTap = null;           // 等判定的单击：{ hand, t, part, timer }
    let lastDualAt = -1e9;        // 上一组「双手单击」完成的时间
    let dualTimer = 0;            // 俯冲的仲裁延时（留 220ms 看是不是要变盘旋）
    let glideGear = 0;            // 0 = 展翅巡航；1..3 = 逐档收翅
    let glideK = 1;               // 当前生效的收翅倍率（缓动后的值）
    let orbit = null;             // 盘旋彩蛋的状态；null = 不在盘旋
    // ── 飞天（调试视角）────────────────────────────────────────
    // 从盘旋那一组按钮进去：极速拉升到最高空、在地图中央俯瞰全图，再点
    // 一次收天回到飞天前的位置。位置由 skyRide 接管、航线时钟冻结，所以
    // 取消时把状态交还回去，鸟就落回原来那一格航线上（见 update 那段）。
    // 高度贴着天空球：球的半径 3000，机位（鸟 + camUp）必须压在它里面，
    // 否则整屏背景只剩空色。俯视半径 ≈ tan(46°) × 2880 ≈ 3.0km，
    // 五条环（最外 huge r≈2.65km）与环绕的群山正好收成一圈。
    const SKY = {
      cx: 0, cz: 100, y: 2800,   // 悬停点：地图中央上空
      upSec: 2.6, downSec: 7,    // 上去极速、下来给足 7s（镜头跟得上、看得清）
      fov: 92, camUp: 78,        // 俯视半径 ≈ tan(46°)×2878 ≈ 3.0km，装得下五环与群山
      // 悬停时机位相对鸟往**南** 32m：正下看时屏幕上方 = −Z（北），鸟就落到
      // 画心上方约 20%，不压住地图正中的城堡；南侧这个方向是有讲究的——
      // 升/降段镜头要斜着看鸟（看得见仰头/俯冲），只有相机在鸟南侧时
      // 「天空朝上」与「画面上 = 北」才同时成立，转场不会翻 180°。
      off: 32,
      back: 48, backUp: 10,      // 升/降段：镜头挂鸟侧后方 48m、高 10m（≈巡航 40/14，进出不跳）
      upPitch: 0.80,             // 冲天：中段最大 46° 仰角
      downPitch: 0.62,           // 俯冲：中段最大 36° 低头
    };
    let skyRide = null;           // { phase:'up'|'hold'|'down', t:0..1, from:Vector3, yaw }
    let skyZoom = 0;              // fov 混合系数（0 = 巡航视角，1 = 飞天广角）
    let skyOut = 0;               // 收天交接：1 = 相机还在俯视机位，0 = 完全交还巡航机位
    let skyOffK = 0;              // 悬停机位侧移系数（0 = 跟鸟正下，1 = 往北让出画心）
    let shaftsHidden = false;     // 光柱是否已被飞天收掉（避免每帧遍历）
    const TOUCH_DEAD = 12;        // 手指死区（px，横向转向）
    const TOUCH_FULL = 90;        // 推到这个距离就是满舵
    // 升降单独一套：竖向拇指的行程本来就短（屏幕只有这么高），再按 90px
    // 算满舵，推一大半还只有三成爬升率——读到的就是「飞升不跟手」。
    const TOUCH_DEAD_LIFT = 6;
    const TOUCH_FULL_LIFT = 52;
    const TAP_MOVE = 7;           // 超过这个位移就算拖动，不算点击
    const TAP_MS = 250;           // 单击最长按住时间
    const LP_MS = 350;            // 右手长按判定
    const LP_MOVE = 10;           // 判定窗口内挪出这个距离就直接改判成转视野
    const LP_CANCEL = 30;         // 已在鼓翼时，手指漂到这个距离才算「我要转视野」
    const TAP_DELAY = 260;        // 单击等「双击 / 双手」判定的窗口
    const DUAL_MS = 260;          // 两只手两下之间的最大间隔
    const DUAL2_MS = 420;         // 第一组双手单击到第二组的最大间隔
    const TAP2_MS = 340;          // 右手双击的最大间隔
    const _orbitH = new THREE.Vector3();
    const _orbitT = new THREE.Vector3();
    const touchHand = (x) => (x < innerWidth / 2 ? 'L' : 'R');

    // 收翅档位：0 = 1.00，三档均分到设置里的「滑翔最低」。
    // 只存最低那一头，中间两档算出来——改最低值时三档一起跟着走。
    const glideGears = () => {
      const lo = THREE.MathUtils.clamp(TUNING.glideMin, 0.3, 1);
      return [1, 1 - (1 - lo) / 3, 1 - (1 - lo) * 2 / 3, lo];
    };
    const setGlideGear = (g) => {
      glideGear = ((g % 4) + 4) % 4;
      const k = glideGears()[glideGear];
      // 屏幕上没有速度表，这一下只能靠音高和一行字读出来。
      window.__ambience?.ui?.(glideGear ? 'toggle-off' : 'toggle-on');
      toast(glideGear
        ? t('收翅滑翔 · 第 {g} 档（×{k}）', { g: glideGear, k: k.toFixed(2) })
        : t('展翅巡航 · ×1.00'));
    };

    // ── 盘旋彩蛋 ────────────────────────────────────────────────
    // 以当前机头为切线、圆心在右侧，位置直接写世界系绕圆周走；
    // 机头沿切线、固定 35° 压坡（右转 = 右翼下沉 = rotateZ 取负）。
    // 速度沿用当前空速，所以半径越大绕得越久；一圈满了再反解回
    // 「航线 + 驾驶偏移」，交接那一帧不跳。
    // ── 飞天 ───────────────────────────────────────────────────
    // 只从空中起：地面的起飞航线是编排好的，中途插一段垂直拉升起不到作用。
    // 与盘旋互斥（位置由谁接管只能有一个），开的时候先把盘旋收掉。
    // 鸟此刻在不在外圈世界（东谷/西谷/北湖庄）：它们距原点 5.2km 起，
    // 主世界全部环 + 湖都在 2.6km 内，2500 一刀分清。外圈没有航线可并
    // （见 startTakeoff 的升空俯瞰分支），收天也不能交还航线。
    const inOuterWorld = () => Math.hypot(bird.position.x, bird.position.z) > 2500;

    const startSkyRide = (noRing = false) => {
      if (restPhase !== 'air' || skyRide) return false;
      if (orbit) endOrbit();
      endDebugOrbit();
      // 悬停中心跟着所在世界走：圈外世界（东谷/西谷/北湖庄）离主世界 5km，
      // 固定悬停在地图中央俯瞰的是主世界，脚下的谷完全在画面外——
      // 「每个世界都能飞天」指的就是这个。取离鸟最近的世界圆心。
      let cx = SKY.cx, cz = SKY.cz;
      let best = Infinity;
      const centers = [
        { x: SKY.cx, z: SKY.cz },
        { x: BEYOND.x, z: BEYOND.z },
        { x: BEYOND_W.x, z: BEYOND_W.z },
        { x: BEYOND_C.x, z: BEYOND_C.z },
      ];
      for (const c of centers) {
        const d = (bird.position.x - c.x) ** 2 + (bird.position.z - c.z) ** 2;
        if (d < best) { best = d; cx = c.x; cz = c.z; }
      }
      skyRide = {
        phase: 'up', t: 0,
        from: bird.position.clone(),
        cx, cz,
        // 起飞没并过线（外圈世界升空俯瞰）：收天交还时没有「原来那一格
        // 航线」可回，改走就地缓降（见交还点）。
        noRing,
        // 进飞天那一刻相机的实际相对偏移：up 前 35% 从这里滑到挂点，
        // 否则第一帧机位会从「巡航后侧 43m」直接跳到「侧后 49m」。
        enterRel: camera.position.clone().sub(bird.position),
        // 机头朝悬停中心：俯视时鸟背在画面正中，朝向就是「地图的上方」
        yaw: Math.atan2(cx - bird.position.x, cz - bird.position.z),
      };
      toast(t('飞天 · 拉升到最高空'));
      return true;
    };
    // 收天：不是立刻复位，先走 down 那一段插值回 from（位置从天空滑回原来
    // 那一格），到 t=0 才交还航线。重复调用（降落/切视野）时忽略。
    const endSkyRide = () => {
      if (!skyRide || skyRide.phase === 'down') return;
      skyRide.phase = 'down';
      // 悬停段相机固定在中心、鸟可能已经不在正中：收天从**当前位置**起算，
      // 否则第一帧会从中心瞬移到别处再往回走。
      skyRide.downFrom = bird.position.clone();
      // 落点方位：悬停时机头朝地图中心，落点却在背后——不转身就是倒着落。
      // down 段 yaw 从 holdYaw 平滑转到它（见 update 的姿态那段）。
      skyRide.downYaw = Math.atan2(
        skyRide.from.x - bird.position.x, skyRide.from.z - bird.position.z);
      skyRide.t = 1;
      toast(t('收天 · 回到原位'));
    };

    const startOrbit = () => {
      if (restPhase !== 'air' || orbit) return false;
      _orbitH.copy(_dirV); _orbitH.y = 0;
      if (_orbitH.lengthSq() < 1e-6) _orbitH.copy(_t0);
      if (_orbitH.lengthSq() < 1e-6) _orbitH.set(1, 0, 0);
      _orbitH.normalize();
      const R = THREE.MathUtils.clamp(TUNING.orbitRadius, 120, 1500);
      const v = THREE.MathUtils.clamp(speedMps > 5 ? speedMps : 120, 70, 190);
      orbit = {
        a0: Math.atan2(_orbitH.z, _orbitH.x),
        a: 0,
        age: 0,
        R,
        cx: bird.position.x - _orbitH.z * R,
        cz: bird.position.z + _orbitH.x * R,
        y: bird.position.y,
        v,
        w: v / R,                  // rad/s：半径越大转得越慢
      };
      orbit.a = orbit.a0;
      // 彩蛋也要有个「开始了」的回执，不然点完不知道发生了什么。
      window.__ambience?.ui?.('open');
      toast(t('盘旋一周 · 半径 {r}m', { r: Math.round(R) }));
      return true;
    };
    const endOrbit = () => {
      if (!orbit) return;
      const u = phaseU();
      routePointAt(u, _p);
      routeTangentAt(u, _t0);
      _orbitT.set(Math.cos(orbit.a), 0, Math.sin(orbit.a));
      // 交接：世界位置反解成航线偏移 + 高度偏移 + 机头偏角。
      // steer 归零（点翼侧移也在这里退役），免得下一帧再叠一次。
      driveOff.set(bird.position.x - _p.x, 0, bird.position.z - _p.z);
      driveLift = bird.position.y - _p.y;
      steer = 0;
      const cross = _t0.z * _orbitT.x - _t0.x * _orbitT.z;
      const dot = _t0.x * _orbitT.x + _t0.z * _orbitT.z;
      driveYaw = -Math.atan2(cross, dot);
      turnIdle = 0;
      routePickArmed = true;
      diveAge = 99;
      orbit = null;
      toast(t('盘旋结束 · 回到航线'));
    };

    // ── 单击 / 双击 / 双手的仲裁 ────────────────────────────────
    // 触屏的单击不能立刻生效：它可能是双击（收翅）或双手单击（俯冲）的第一下。
    // 统一等 TAP_DELAY，判定窗口过了再执行；被后一下吃掉时不执行。
    const clearTap = (tap) => {
      if (!tap) return;
      if (tap.timer) { clearTimeout(tap.timer); tap.timer = 0; }
      if (lastTap === tap) lastTap = null;
    };
    const applyTapAction = (tap) => {
      if (restPhase !== 'air') {
        // 地面点一下 = 起飞；降落 / 起飞途中点一下 = 给这一段掉头（和右上那颗
        // 按钮同一套语义，见 reverseRest）。
        if (restPhase === 'ground') startTakeoff();
        else reverseRest();
        return;
      }
      // 第一视角不认点身体/点翼，理由同鼠标那一路（pointerup）：眼位在鸟体
      // 内，全屏都命中躯干，点一下就是一次加速或一次拐弯。触屏的双击收翅、
      // 双手俯冲这些「不按部位分」的手势不受影响（在 commitTap 里先判掉）。
      if (!followCam || povCam || !tap.part) return;
      if (tap.part === 'body') boost = 1;
      else { turnDir = tap.part === 'left' ? -1 : 1; turnAge = 0; }
    };
    const commitTap = (tap) => {
      // 右手双击 = 收翅逐档减速 / 最低档再双击展翅。两下都不再当单击。
      // 只在空中成立：落地时双击鸟身仍然应该是「叫它起飞」。
      if (restPhase === 'air' && lastTap && lastTap.hand === 'R' && tap.hand === 'R'
          && tap.t - lastTap.t <= TAP2_MS) {
        const first = lastTap;
        clearTap(first);
        clearTap(tap);
        setGlideGear(glideGear + 1);
        return;
      }
      // 双手各点一下 = 俯冲；再叠一组 = 盘旋（把上一记俯冲撤掉）。
      if (restPhase === 'air' && lastTap && lastTap.hand !== tap.hand
          && tap.t - lastTap.t <= DUAL_MS) {
        const first = lastTap;
        clearTap(first);
        clearTap(tap);
        if (tap.t - lastDualAt <= DUAL2_MS) {
          lastDualAt = -1e9;
          if (dualTimer) { clearTimeout(dualTimer); dualTimer = 0; }
          if (!startOrbit()) diveAge = 0;
        } else {
          lastDualAt = tap.t;
          // 220ms 仲裁：第二组双手单击紧接着来时，这一记俯冲要能撤掉。
          if (dualTimer) clearTimeout(dualTimer);
          dualTimer = setTimeout(() => {
            dualTimer = 0;
            if (restPhase === 'air') diveAge = 0;
          }, 220);
        }
        return;
      }
      // 普通单击：等一个判定窗口再执行（右手双击 / 双手单击都会在这之前吃掉它）。
      lastTap = tap;
      tap.timer = setTimeout(() => {
        tap.timer = 0;
        if (lastTap === tap) lastTap = null;
        applyTapAction(tap);
      }, TAP_DELAY);
    };

    // ── 触屏按下 / 移动 / 抬起 ──────────────────────────────────
    const endTouchPt = (pt) => {
      if (!pt) return;
      if (pt.lpTimer) { clearTimeout(pt.lpTimer); pt.lpTimer = 0; }
      if (pt.look && lookPid === pt.id) { lookPid = null; dragging = false; }
      if (pt.steer && steerPid === pt.id) { steerPid = null; touchSteer = 0; touchLift = 0; }
      if (pt.lp) { pt.lp = false; boostHold = false; walkFastHold = false; }
    };
    const handleTouchDown = (e) => {
      const hand = touchHand(e.clientX);
      const pt = {
        id: e.pointerId, hand, x0: e.clientX, y0: e.clientY,
        x: e.clientX, y: e.clientY, moved: 0,
        t0: performance.now(), lp: false, lpTimer: 0, look: false, steer: false, wasPinch: false,
      };
      touchPts.set(e.pointerId, pt);
      dom.setPointerCapture?.(e.pointerId);
      // 同手双指 = 捏合变焦（该手的主控暂停）；两手各一指 = 各自独立。
      // 左手转向和右手视角/长按加速必须能同时进行：第二根手指落下不能把
      // 第一根手指的操舵/长按状态清掉，否则就是「右手一碰，左手就断」。
      if (touchPts.size === 2) {
        const [a, b] = [...touchPts.values()];
        if (a.hand === b.hand) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          pinchState = { d0: d, dPrev: d, active: false, ids: [a.id, b.id] };
          endTouchPt(a); endTouchPt(b);
          return;
        }
      }
      if (restPhase !== 'air') {
        // 落地后没有 WASD：左拇指就是虚拟摇杆（前推走前、右推走右），右手
        // 转视野 + 长按快走；点一下鸟或图面 = 起飞（T 键的触屏替身，见
        // applyTapAction）。降落 / 起飞这两段过渡里左手不接管，右手照旧
        // 能转视野，**也照旧能长按快进这一段**（松手回默认速度，不是取消）。
        if (restPhase !== 'ground') {
          if (hand === 'R' && lookPid === null) {
            dragging = true; lookPid = e.pointerId; pt.look = true;
            lastX = e.clientX; lastY = e.clientY;
            const lpPhase = restPhase;
            pt.lpTimer = setTimeout(() => {
              pt.lpTimer = 0;
              if (!touchPts.has(pt.id) || pt.moved > LP_MOVE || pinchState?.active) return;
              pt.lp = true; pt.lpX = pt.x; pt.lpY = pt.y;
              boostHold = true;
              window.__ambience?.ui?.('tap');
              toast(lpPhase === 'descend' ? t('加速降落') : t('加速起飞'));
            }, LP_MS);
          }
          return;
        }
        if (hand === 'L') {
          if (steerPid !== null) return;
          steerPid = e.pointerId; pt.steer = true;
          touchSteer = 0; touchLift = 0;
          return;
        }
        if (lookPid !== null) return;
        dragging = true; lookPid = e.pointerId; pt.look = true;
        lastX = e.clientX; lastY = e.clientY;
        pt.lpTimer = setTimeout(() => {
          pt.lpTimer = 0;
          if (!touchPts.has(pt.id) || pt.moved > LP_MOVE || pinchState?.active) return;
          pt.lp = true; pt.lpX = pt.x; pt.lpY = pt.y;
          walkFastHold = true;
          window.__ambience?.ui?.('tap');
          toast(t('快走'));
        }, LP_MS);
        return;
      }
      if (hand === 'L') {
        // 这只手已有手指在操舵：第二根不抢主控，只参与同手捏合。
        if (steerPid !== null) return;
        steerPid = e.pointerId; pt.steer = true;
        touchSteer = 0; touchLift = 0;
        return;
      }
      // 右手先当「可能是视角拖动 / 长按加速」：静止 350ms 就鼓翼。
      // 已有右手手指在控视野时，第二根不抢。
      if (lookPid !== null) return;
      dragging = true; lookPid = e.pointerId; pt.look = true;
      lastX = e.clientX; lastY = e.clientY;
      pt.lpTimer = setTimeout(() => {
        pt.lpTimer = 0;
        // 只有真捏合才取消长按；两指共屏本身不算（异手双指不建 pinchState）。
        if (!touchPts.has(pt.id) || pt.moved > LP_MOVE || pinchState?.active) return;
        pt.lp = true;
        // 以「鼓翼成立的这一刻」为锚点：350ms 判定期里已经漂掉的几个像素
        // 不该继续算在取消预算里。
        pt.lpX = pt.x; pt.lpY = pt.y;
        boostHold = true;
        window.__ambience?.ui?.('tap');
        toast(t('鼓翼加速'));
      }, LP_MS);
    };
    const handleTouchMove = (e) => {
      const pt = touchPts.get(e.pointerId);
      if (!pt) return;
      const px = pt.x, py = pt.y;
      pt.x = e.clientX; pt.y = e.clientY;
      pt.moved = Math.max(pt.moved, Math.hypot(e.clientX - pt.x0, e.clientY - pt.y0));
      // 同手双指：捏合变焦。位移超过 10px 才启用，免得把两次单击误判成捏合。
      // 只处理真正参与捏合的那两根手指——异手双指不建 pinchState，第三根
      // 手指落下也不该被这里的 return 吞掉。
      if (pinchState && pinchState.ids.includes(pt.id)) {
        const a = touchPts.get(pinchState.ids[0]);
        const b = touchPts.get(pinchState.ids[1]);
        if (!a || !b) { pinchState = null; }
        else {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (!pinchState.active && Math.abs(d - pinchState.d0) > 10) {
            pinchState.active = true;
            // 这两根手指都参与过捏合：抬起时都不能再算单击。
            a.wasPinch = true; b.wasPinch = true;
          }
          if (pinchState.active) {
            // 和滚轮 / 触控板捏合同一个通道：按比例缩放，单帧钳制。
            const k = THREE.MathUtils.clamp(d / Math.max(1, pinchState.dPrev), 0.9, 1.1);
            fovTarget = THREE.MathUtils.clamp(fovTarget / k, TUNING.fovMin, TUNING.fovMax);
            pinchState.dPrev = d;
          }
          return;
        }
      }
      // 鼓翼期间这根手指冻结视角：拇指按在屏幕上本来就会漂，漂一像素就转一点
      // 镜头，读起来就是「边加速边抖」。松手或漂够 LP_CANCEL 后自动接回。
      if (pt.look && lookPid === pt.id && dragging && !pt.lp) {
        const pg = panGain();
        if (followCam) {
          // 触屏读作「拖视线」：右滑 = 向右看，上滑 = 抬头。桌面的鼠标拖拽
          // 是「抓着世界拖」（符号相反），两种输入本来就该有各自的直觉。
          viewYawOff += (e.clientX - px) * 0.005 * pg;
          if (viewYawOff > Math.PI) viewYawOff -= Math.PI * 2;
          else if (viewYawOff < -Math.PI) viewYawOff += Math.PI * 2;
          viewPitch = THREE.MathUtils.clamp(viewPitch + (e.clientY - py) * 0.004 * pg, -0.6, 0.9);
          lastLookMs = performance.now();
        } else {
          freeYaw -= (e.clientX - px) * 0.004 * pg;
          if (freeYaw > Math.PI) freeYaw -= Math.PI * 2;
          else if (freeYaw < -Math.PI) freeYaw += Math.PI * 2;
          freePitch = THREE.MathUtils.clamp(freePitch - (e.clientY - py) * 0.004 * pg, -1.28, 1.28);
        }
      }
      if (pt.steer && steerPid === pt.id) {
        // 模拟量：死区 12px，推到 90px 满舵。松手回平，高度停住。
        const axis = (v, dead = TOUCH_DEAD, full = TOUCH_FULL) => Math.sign(v)
          * THREE.MathUtils.clamp((Math.abs(v) - dead) / (full - dead), 0, 1);
        touchSteer = axis(e.clientX - pt.x0);
        // 拇指上推 = 爬升。竖向用更短的满舵行程（见 TOUCH_FULL_LIFT）
        touchLift = -axis(e.clientY - pt.y0, TOUCH_DEAD_LIFT, TOUCH_FULL_LIFT);
      }
      // 判定窗口内挪出 10px：这次按下改成转视野；已经在鼓翼了则只认「漂够 30px」
      // 才取消——按住保持最高速是这个手势的主用途，不能被几毫米的手抖打断。
      if (pt.lpTimer && pt.moved > LP_MOVE) { clearTimeout(pt.lpTimer); pt.lpTimer = 0; }
      if (pt.lp && Math.hypot(pt.x - pt.lpX, pt.y - pt.lpY) > LP_CANCEL) {
        pt.lp = false; boostHold = false; walkFastHold = false;
      }
    };
    // QA 探针：长按鼓翼是个多条件手势，光看 boost 数值分不清「没起效」和
    // 「起效了又被漂移取消」。这里把手势的内部状态摊开给 headless 验收用。
    window.__touch = () => [...touchPts.values()].map((p) => ({
      id: p.id, hand: p.hand, look: p.look, steer: p.steer, lp: p.lp,
      moved: +p.moved.toFixed(1),
      drift: p.lpX == null ? null : +Math.hypot(p.x - p.lpX, p.y - p.lpY).toFixed(1),
    }));
    window.__boostHold = () => boostHold;
    const handleTouchUp = (e) => {
      const pt = touchPts.get(e.pointerId);
      if (!pt) return;
      const held = performance.now() - pt.t0;
      const wasPinch = !!pinchState && pinchState.active;
      const isTap = !wasPinch && !pt.wasPinch && !pt.lp && pt.moved <= TAP_MOVE && held <= TAP_MS;
      const part = isTap ? hitPart(e) : null;
      endTouchPt(pt);
      touchPts.delete(e.pointerId);
      if (touchPts.size < 2) pinchState = null;
      if (isTap) commitTap({ hand: pt.hand, t: performance.now(), part, timer: 0 });
    };

    // 起播手势整段吞掉：pointerdown 记一笔，pointerup 跟着丢掉这次「点击」，
    // 别让它读到 hitPart=null 就 enterFree()。只吞一次。
    let wakeSwallow = false;
    dom.addEventListener('pointerdown', (e) => {
      if (audioWakeGate) {
        audioWakeGate = false;
        wakeSwallow = true;
        return;
      }
      // 任何一下新触碰/点击都退出盘旋（彩蛋不锁人）
      if (orbit) endOrbit();
      if (e.pointerType === 'touch') { handleTouchDown(e); return; }
      dragging = true;
      panning = e.button === 2;
      lastX = e.clientX;
      lastY = e.clientY;
      downX = e.clientX;
      downY = e.clientY;
      downT = performance.now();
      dom.setPointerCapture?.(e.pointerId);
      // 按住鸟身 = 持续加速。手机上只有「点一下鸟」这一个 2.2 秒的冲量，
      // 而键盘有 W 可以按到 2.2 倍——这就是「手机上感觉飞不动」的差距。
      // 只认「按在鸟身上」：按空白是脱离、按翼是转弯，都不该飙车。
      // 起降过渡里也认（restPhase !== 'ground'）：长按 = 这一段快进，
      // 松手回到默认的降落 / 起飞速度，见 update 里的 restBoost。
      // 第一视角巡航段不认：眼位在鸟体内，射线从里面打到背壳的内壁，屏幕上
      // **任何一点**都算命中躯干（探针实测 15×9 网格全 B）。不挡掉的话，
      // 每次想拖拽环顾都先触发一次加速冲量，读作「画面晃来晃去」。
      // 但起降过渡（descend / ascend）例外：那一段「按住 = 快进」是玩家要的
      // 手感，画面本来就在动，没有「环顾被加速带歪」这回事——第一视角玩家
      // 降落时按住没反应，读起来就是「加速按钮坏了」。
      // 起降过渡里**不用点准**：这一段是在看一段固定航线，屏幕上任何一处
      // 按住都该是快进。原来跟随模式还要求射线命中鸟身、且必须 followCam，
      // 实感就是「降落时按住加速没反应」——鸟在画框里只有巴掌大，点歪一点
      // 就什么都不发生；自由视野里更是永远不成立。
      const restMove = restPhase === 'descend' || restPhase === 'ascend';
      boostHold = e.button === 0 && restPhase !== 'ground'
        && (restMove || (followCam && !povCam && !!hitPart(e)));
    });
    // 转视野的灵敏度跟着当前 fov 走。视野窄的时候画面里装的是很小一段角度，
    // 同样的摆幅在屏幕上就放大成好几倍——fov 8° 的一帧只有 fov 50° 的六分之一，
    // 于是「轻推一下」读起来就是猛甩。按 camera.fov / fovBase 缩放，
    // 和右键平移同一条规矩（那边早就是 `camera.fov / TUNING.fovBase`）。
    // 只降不升：广角端乘 1.0，手感一点不动；下限 0.22 免得长焦到手推不动的程度。
    // 注意取的是 camera.fov（含加速/俯冲的临时加宽），它才是眼睛实际看到的视野。
    const panGain = () => THREE.MathUtils.clamp(camera.fov / TUNING.fovBase, 0.22, 1);
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') { handleTouchMove(e); return; }
      if (!dragging) {
        // 悬停在鸟身上给一个手形：不然没人知道这东西是能点的。
        // 90ms 节流——每帧对整只鸟做一次射线求交太浪费。
        const now = performance.now();
        if (now - lastHover > 90) {
          lastHover = now;
          // 第一视角不给手形：整屏都命中躯干，手形会一直挂着，等于告诉人
          // 「哪里都能点」——而这正是上面刚关掉的那套（点一下加速/拐弯）。
          dom.style.cursor = !povCam && hitPart(e) ? 'pointer' : '';
        }
        return;
      }
      if (followCam) {
        // yaw 不设上限：默认机位在鸟的正后方，想「正着看鸟」要绕到 180°，
        // 夹在 ±86° 就永远差四分之一圈。绕满一圈也不会穿帮——机位是绕鸟转的球面。
        const pg = panGain();
        viewYawOff -= (e.clientX - lastX) * 0.005 * pg;
        if (viewYawOff > Math.PI) viewYawOff -= Math.PI * 2;
        else if (viewYawOff < -Math.PI) viewYawOff += Math.PI * 2;
        viewPitch = THREE.MathUtils.clamp(viewPitch - (e.clientY - lastY) * 0.004 * pg, -0.6, 0.9);
        lastLookMs = performance.now();
      } else if (panning) {
        // 右键拖 = 平移：沿屏幕的右/上两个轴推机位，走多少像素就挪多少米。
        // 比例按 fov 缩放——长焦下同样的手速该走更短的路，否则一拖就飞过头。
        freeBasis();
        const k = 0.85 * (camera.fov / TUNING.fovBase);
        freePos.addScaledVector(_panR, -(e.clientX - lastX) * k);
        freePos.addScaledVector(_panU, (e.clientY - lastY) * k);
      } else if (e.altKey) {
        // ⌥ + 拖 = 在空间里自己走：上下拖前后（沿视线），左右拖横移。
        // 符号按「推的方向就是走的方向」——和 ⌘+双指的升降/转向同一套，
        // 别和右键的「抓着世界拖」混了：平移是挪画面，这个是挪自己。
        freeBasis();
        const k = 1.6 * (camera.fov / TUNING.fovBase);
        freePos.addScaledVector(_panF, -(e.clientY - lastY) * k);
        freePos.addScaledVector(_panR, (e.clientX - lastX) * k);
      } else {
        // 自由视野：拖的是视线。pitch 夹到 ±74°——不贴到 ±90°，
        // 那里 YXZ 欧拉角走极端，画面会翻。
        const pg = panGain();
        freeYaw -= (e.clientX - lastX) * 0.004 * pg;
        if (freeYaw > Math.PI) freeYaw -= Math.PI * 2;
        else if (freeYaw < -Math.PI) freeYaw += Math.PI * 2;
        freePitch = THREE.MathUtils.clamp(freePitch - (e.clientY - lastY) * 0.004 * pg, -1.28, 1.28);
      }
      lastX = e.clientX;
      lastY = e.clientY;
      // 手指一挪出点位容差，这次按压就变成「环顾」而不是「按住加速」。
      // 起降过渡里不撤：这一段没有「环顾误触加速」的顾虑，而按住一两秒
      // 手抖 8px 是常态——原来这一行会把快进悄悄清掉，读作「按了没反应」。
      const restMoveNow = restPhase === 'descend' || restPhase === 'ascend';
      if (!restMoveNow && Math.hypot(e.clientX - downX, e.clientY - downY) > 7) boostHold = false;
    });
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      // ⌥ + 双指/滚轮 = 自由视野里在空间里走：上下推沿视线前后，左右推横移。
      // 只在自由视野里接管——跟随视角的机位挂在鸟身上，搬它没有意义。
      // 符号和拖拽那一路一致（推的方向 = 走的方向）。
      if (!followCam && e.altKey) {
        freeBasis();
        const k = 1.6 * (camera.fov / TUNING.fovBase);
        freePos.addScaledVector(_panF, e.deltaY * k);
        freePos.addScaledVector(_panR, e.deltaX * k);
        return;
      }
      // ⌘ + 双指上下滑 = 升降，和 Q/E 同一路（driving 的门槛也一样）。
      // 一次滑动会连发几十个小 delta，所以按**增量**改高度：手指停住，
      // 高度就停在那儿，不会像按住键那样自己往上爬。
      // 方向按**手指往哪推**定：上推 = 上升/加速，右推 = 右转。
      // 之前按「自然滚动 deltaY 为负」推过符号，实测在用户的触控板设置下正好相反——
      // 三个轴一起翻，保持同一套「推的方向就是动作的方向」。
      if (e.metaKey) {
        // 自由视野里 ⌘+双指照样驾驶，但不搬镜头——和键盘走同一条规矩。
        // 之前的门槛是 `followCam && ...`，自由视野下整段被跳过，
        // 触控板用户读作「按什么都不动」。
        if (restPhase === 'air') {
          if (e.shiftKey) {
            // ⌘+⇧+双指上下 = 油门加减（W/S 的触控板版，范围由面板的油门上限决定）
            thrWheel = THREE.MathUtils.clamp(
              thrWheel + e.deltaY * 0.004, -(TUNING.throttleMax - 1), TUNING.throttleMax - 1);
          } else {
            driveLift = THREE.MathUtils.clamp(
              driveLift + e.deltaY * TUNING.wheelLift, -downLim, TUNING.liftUp);
            if (downLim > 1 && -driveLift >= downLim) floorT = performance.now();
            // ⌘+双指左右 = 转向（A/D 的触控板版）
            wheelSteer = THREE.MathUtils.clamp(wheelSteer - e.deltaX * 0.004, -1, 1);
          }
        }
        return;
      }
      // 触控板分成两种手势，判据是事件形状，不去猜设备：
      //   捏合 → Chrome 发的是**带 ctrlKey 的 wheel**（Safari 也一样），
      //   双指滑动 → 不带 ctrlKey，且 delta 是小数（2.3 这种），横轴常有值。
      //   鼠标滚轮 → 横轴恒 0、delta 是整数格（100/120 的倍数）。
      // 所以：捏合和鼠标滚轮继续变焦，双指滑动改成转视野——
      // 双指不用按住就转，比拖拽省事，这也是用户要的那条。
      const mouseWheel = e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50;
      if (e.ctrlKey || mouseWheel) {
        // 按比例而不是按步长：50→56→62 和 18→24→30 的「手感」才一致。
        // 捏合一次会连发几十个小 delta，按**增量**缩放、单步钳 0.22，
        // 免得一格滚轮（delta 120）就把 fov 甩到底。
        // 鼠标滚轮沿用原来的「一格 0.13」按符号步进，手感不动；
        // 捏合才是连续的，只能按增量走。
        const step = mouseWheel
          ? Math.sign(e.deltaY) * 0.13
          : THREE.MathUtils.clamp(e.deltaY * 0.012, -0.22, 0.22);
        fovTarget = THREE.MathUtils.clamp(fovTarget * Math.exp(step), TUNING.fovMin, TUNING.fovMax);
        return;
      }
      // 双指滑动的旋转**和指针拖拽同一套符号**：macOS 默认的「自然滚动」下，
      // 手指往下推 → deltaY 为负，而指针往下拖 → clientY 增大，两者是同一个
      // 「往外推」的动作，所以这里用 `+=` 才和拖拽手感一致（用 `−` 的话
      // 双指和拖拽方向正好相反，一上手就是别扭的）。关掉自然滚动的人会得到
      // 反向的手感——这件事没有可靠判据，只能选默认值。
      // 步长 0.0022 rad/delta：横扫 300~400 的 delta 约转 45°（在 fovBase 下）。
      // 长焦端再乘 panGain()，否则收近以后双指轻轻一带就是满屏横移。
      const pg = panGain();
      if (followCam) {
        viewYawOff += e.deltaX * 0.0022 * pg;
        if (viewYawOff > Math.PI) viewYawOff -= Math.PI * 2;
        else if (viewYawOff < -Math.PI) viewYawOff += Math.PI * 2;
        viewPitch = THREE.MathUtils.clamp(viewPitch + e.deltaY * 0.0018 * pg, -0.6, 0.9);
        lastLookMs = performance.now();
      } else {
        freeYaw += e.deltaX * 0.0022 * pg;
        if (freeYaw > Math.PI) freeYaw -= Math.PI * 2;
        else if (freeYaw < -Math.PI) freeYaw += Math.PI * 2;
        freePitch = THREE.MathUtils.clamp(freePitch + e.deltaY * 0.0018 * pg, -1.28, 1.28);
      }
    }, { passive: false });
    dom.addEventListener('pointerup', (e) => {
      // 这一下是给配乐放行的，不是操作：连「点空白 / 点鸟」都不算
      if (wakeSwallow) { wakeSwallow = false; return; }
      if (e.pointerType === 'touch') { handleTouchUp(e); return; }
      dragging = false;
      boostHold = false;
      panning = false;
      dom.style.cursor = '';
      // 拖过就不算点：地图类交互里「甩一下」太容易被误判成点击
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 7) return;
      if (performance.now() - downT > 450) return;
      // 右键永远不是「点击」：那是平移手势的起点
      if (e.button === 2) return;
      // 狗舍角的泰迪狗与它的粮盆水盆：单击狗 = 随机把戏 + 汪汪 + 心心，
      // 单击碗 = 走去吃/喝。判在点鸟之前，命中即吃掉这次点击（狗在庄园
      // 墙角，鸟同像素重叠的概率远小于「玩家就在狗跟前」）。
      if (world.estate?.poodlePick) {
        const rect = dom.getBoundingClientRect();
        _ndc.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        ray.setFromCamera(_ndc, camera);
        if (world.estate.poodlePick(ray)) return;
      }
      const part = hitPart(e);
      // 点空白不再进自由视野（2026-11-16 用户裁决：单击图面不切换视角）。
      // 视角只由右上「跟随 / 自由」按钮、I / O 键和设置页的视角入口改。
      if (!part) return;
      // 落地时点鸟 = 叫它起飞；降落 / 起飞途中点鸟 = 取消这一段（和触屏的
      // applyTapAction 同一套）。加速/侧飞只对空中的鸟有意义。
      if (restPhase !== 'air') {
        if (restPhase === 'ground') startTakeoff();
        else reverseRest();
        return;
      }
      // 自由视野里点鸟也不切回跟随：同一个手势不该既改视角又给加速
      if (!followCam) return;
      // 第一视角不认「点身体/点翼」：眼位在鸟体内，射线从里侧打到背壳，
      // 屏幕任意一处都命中躯干（实测全屏 B、左下角 L）——想拖视线就一定先
      // 点中「自己」，于是点一下加一次速、点左下拐一次弯，读作翼控灵敏度
      // 失控。第一视角的转向留给 A/D 与触屏左手拖（同键盘半边）。
      if (povCam) return;
      if (part === 'body') boost = 1;            // 点身体：加速
      else {                                     // 点翼：压坡转弯（左右各一边）
        turnDir = part === 'left' ? -1 : 1;
        turnAge = 0;                             // 重按 = 重新开始这一段转弯
      }
    });
    dom.addEventListener('pointercancel', (e) => {
      wakeSwallow = false;
      dragging = false;
      boostHold = false;
      panning = false;
      dom.style.cursor = '';
      if (e.pointerType === 'touch') {
        const pt = touchPts.get(e.pointerId);
        if (pt) { endTouchPt(pt); touchPts.delete(e.pointerId); }
        if (touchPts.size < 2) pinchState = null;
      }
    });

    // 巡航选圈：三件事，顺序不能反——先按玩家松手的位置接环，再按圈数换环，
    // 最后才让 routeW 朝目标平滑过去。
    function stepRoute(u, dt, driving, kYaw) {
      const lapPos = flightT / lapSec;
      // ① 松手接环：握过舵就重新武装。松手并稳定 hold 秒后，按「离哪条环
      //    最近（全环取最近点）」加权随机接环——在很远的地方松手，大概率接大圈继续
      //    绕；在湖边松手就接湖圈。飞出去多远直接变成「接下来绕哪一圈」的
      //    倾向，而不是飞出去再被拽回原来那条线。
      if (!ringLock && kYaw) routePickArmed = true;
      else if (!ringLock && driving && routePickArmed && turnIdle > TUNING.hold) {
        routePickArmed = false;
        const pick = pickRingByRadius();
        // 过渡中先把选择存着：插值到一半没有「从中间换目标」的合法起点，
        // 强行换会让鸟横着跳一段。等这段走完立刻接上。
        if (routeMorphing) routePending = pick;
        else if (pick !== routeRing) startRingMorph(pick);
        routeLegEnd = lapPos + nextRouteSpan();
      }
      // ② 随机圈数：每 1~3 圈换到其它任意一条。
      //    首段只有 0.10~0.35 圈（6~22 秒）：开场要是先绕满一整圈，
      //    读起来仍然是一条固定航线——换圈要早一点发生，人才看得见「它在挑路」。
      if (ringLock) {
        // 锁定期间不换圈：routeLegEnd 停在远处，解锁时（setRingAuto）重新起算
      } else if (routeLegEnd < 0) routeLegEnd = lapPos + routeRng.range(0.10, 0.35);
      else if (!kYaw && turnIdle > TUNING.hold && lapPos >= routeLegEnd) {
        if (routeMorphing) routePending = pickOtherRing();
        else startRingMorph(pickOtherRing());
        routeLegEnd = lapPos + nextRouteSpan();
      }
      // ③ 过渡：时长按两环间距算（见 startRingMorph）、两端导数为零的
      //    smoothstep。横向漂移的峰值 ≈ 1.5×环距/时长（环距 500m、时长 20s
      //    时 ~37m/s），加速度很小——读起来是「压坡度改航向」，不是「被横着
      //    推过去」。收尾时把 routeRing 挪到 routeTarget，下一段从这里开始。
      if (routeMorphing) {
        routeMorphT = Math.min(1, routeMorphT + dt / routeMorphSec);
        const e = routeMorphT * routeMorphT * (3 - 2 * routeMorphT);
        routeW = e;
        if (routeMorphT >= 1) {
          routeRing = routeTarget;
          // 相位跟着交接到目标环上：不交接的话下一帧 routePointAt 会按
          // u+0 采样，位置当场跳一个「相位差 × 周长」的距离
          routePhaseOff = morphToOff;
          routeW = 0;
          routeMorphing = false;
          // 交接完立刻把倍率还给 1：巡航不该一直挂着赶路速度
          routeMorphSpeedK = 1;
          // 手动指定圈时给一句到达确认：过渡有十几秒，起点的「飞往 X」早
          // 就淡了，没有这句分不清「已经在 X 上」和「还在慢慢飘」。
          if (routeMorphFast) toast(`已接入 ${ringShort[RING_SPECS[routeRing].key]}`);
          routeMorphFast = false;
          const pend = routePending, pendFast = routePendingFast;
          routePending = -1;
          routePendingFast = false;
          if (pend >= 0 && pend !== routeRing) startRingMorph(pend, pendFast);
        }
      }
    }

    // ── 接地影 ──────────────────────────────────────────────────
    // 太阳那张 4096 阴影图摊到 2600m 是 0.63m/texel：鸟身 7m 只占 11 个 texel，
    // 落到地上的影子是一团四米宽的糊斑，「脚踩实了没有」和「离地多高」两件事
    // 都读不出来；而且阴影相机钉在城堡上（±1300m），飞出覆盖范围连糊斑都没了。
    // 补一张跟着鸟走的软椭圆：影子顺着太阳方向偏出去、随高度淡出变大。
    // 贴地时是一个有核心的实影（「落点」），飞高时摊成一片淡影（「高度读数」）。
    //
    // 混合用普通 alpha，颜色烘在贴图里。**别用 MultiplyBlending**——这条 HDR
    // 管线里它不按乘法走，整片直接把画面刷成白块（坐垫 AO 那段踩过一次，这里
    // 又复现：正片叠底版的 avg=(214,204,189)，比木台面还亮）。强度只调 opacity。
    const BLOB = {
      strength: 0.62,   // 贴地时的最大不透明度
      fadeAlt: 70,      // 超过这个离地高度就完全消失
      grow: 1.9,        // fadeAlt 处放大到几倍（影子的半影随高度变宽）
      lift: 0.09,       // 离地抬升，避开与地形/水面的 z-fighting
      maxPush: 9,       // 顺太阳方向偏出去的上限（m），别让影子飘出鸟身边
    };
    const blobTex = (() => {
      const S = 128;
      const c = document.createElement('canvas'); c.width = c.height = S;
      const g = c.getContext('2d');
      const img = g.createImageData(S, S);
      // 影子不是黑的：天空的蓝紫反光会落进去，往冷紫偏
      const [tr, tg, tb] = [42, 47, 68];
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const dx = (x + 0.5) / S * 2 - 1, dy = (y + 0.5) / S * 2 - 1;
          const r = Math.hypot(dx, dy);
          // 芯（贴地那一下的实心落点）+ 外圈软收（半影）
          const core = 1 - THREE.MathUtils.smoothstep(r, 0.16, 0.50);
          const halo = 1 - THREE.MathUtils.smoothstep(r, 0.28, 1.0);
          const a = r < 1 ? Math.min(1, core * 0.85 + halo * 0.55) : 0;
          const i = (y * S + x) * 4;
          img.data[i] = tr; img.data[i + 1] = tg; img.data[i + 2] = tb;
          img.data[i + 3] = Math.round(a * 255);
        }
      }
      g.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; // 画布里的颜色就是 sRGB
      return tex;
    })();
    const blobMat = new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    blobMat.opacity = 0;
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), blobMat);
    blob.name = 'contactShadow';
    blob.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
    blob.frustumCulled = false;   // 位置每帧改，交给这里判断不如直接画
    blob.renderOrder = 3;
    blob.visible = false;
    scene.add(blob);
    // 按机身包围盒定尺寸：模型改了不用回来改常数（翼展不算进去，只取机身）
    const _blobBB = new THREE.Box3().setFromObject(bird);
    const _blobSize = _blobBB.getSize(new THREE.Vector3());
    const BLOB_LEN = THREE.MathUtils.clamp(_blobSize.z * 0.62, 4.0, 9.0);
    const BLOB_WID = THREE.MathUtils.clamp(_blobSize.z * 0.34, 2.6, 5.5);
    const _blobFwd = new THREE.Vector3();
    const _bounceTarget = new THREE.Color();
    const _bounceCur = new THREE.Color(0.20, 0.26, 0.14);
    function updateContactShadow(dt = 0) {
      const bx = bird.position.x, bz = bird.position.z;

      // 地面反射色：脚下这一片的反照率，喂给主角材质的下半球补光。
      // 湖岸、城堡基座这类边界上会是一次跳变，用指数平滑压掉；
      // 截图路径 dt=0 必须直接落位——同一个 t 得永远出同一张图。
      world.bounceAt(bx, bz, _bounceTarget);
      if (dt > 0) _bounceCur.lerp(_bounceTarget, 1 - Math.exp(-2.2 * dt));
      else _bounceCur.copy(_bounceTarget);
      backRim.uBounce.value.set(_bounceCur.r, _bounceCur.g, _bounceCur.b);

      _blobFwd.set(0, 0, -1).applyQuaternion(bird.quaternion);
      const hx = _blobFwd.x, hz = _blobFwd.z;
      const hl = Math.hypot(hx, hz) || 1;
      const ex = hx / hl, ez = hz / hl;           // 机身长轴（水平投影）
      const nx = -ez, nz = ex;                    // 横轴

      // 影子落在哪：地形/山体/城堡顶里最高的一层，但**不能高过鸟脚**。
      // 栖息时反过来认鸟脚——heightAt 里没有那块起降木台面（它是独立的小平台），
      // 只查地形的话影子会掉到台面下面 1.4m 去，从相机这边完全看不见。
      const feetY = bird.position.y - STAND_OFF;
      const perched = restPhase === 'ground';
      // 起降架是独立小方板，不在 heightAt / groundAt 里；起飞抬脚的瞬间鸟还在
      // 台面上方，影子得继续贴着台面，否则会先掉到板下 1.4m 去（判定同走路那段）
      const onDeck = Math.max(Math.abs(bx - PAD_POS.x), Math.abs(bz - PAD_POS.z)) <= PAD_DECK_HALF;
      const surf = (x, z) => {
        if (perched) return feetY;
        // 水面：heightAt 在水下是湖盆（-40m 级），水皮固定在 y=0
        const g = world.heightAt(x, z) < -2
          ? Math.min(Math.max(0, groundAt(x, z)), feetY)
          : Math.min(groundAt(x, z), feetY);
        // PAD_STAND 是鸟**原点**的高度（落地时 bird.position.y 直接取它），
        // 台面板顶要减掉腹下那段 STAND_OFF
        if (onDeck) return Math.max(g, Math.min(PAD_STAND - STAND_OFF, feetY));
        return g;
      };
      const wet = world.heightAt(bx, bz) < -2 && groundAt(bx, bz) < 0.5;
      // 椭圆有大小，逐点取最高：只查中心的话，斜坡上会有一半埋进地形
      const half = BLOB_LEN * 0.5;
      let top = surf(bx, bz);
      for (let i = 0; i < 4; i++) {
        const s = i === 0 ? 1 : i === 1 ? -1 : 0;
        const t = i === 2 ? 1 : i === 3 ? -1 : 0;
        const px = bx + ex * half * s + nx * half * 0.6 * t;
        const pz = bz + ez * half * s + nz * half * 0.6 * t;
        const h = surf(px, pz);
        if (h > top) top = h;
      }

      // 离地高度：鸟原点在腹下 1.62m，脚底才是「贴地」
      const alt = Math.max(0, bird.position.y - STAND_OFF - top);
      const k = THREE.MathUtils.clamp(1 - alt / BLOB.fadeAlt, 0, 1);
      if (k <= 0.001) { blob.visible = false; return; }
      blob.visible = true;

      // 半影随高度摊开，同时整体变淡——真实的软阴影就是这么过渡的
      const grow = 1 + (BLOB.grow - 1) * (1 - k);
      const sx = BLOB_LEN * grow, sz = BLOB_WID * grow;
      blob.scale.set(sx, sz, 1);
      blob.rotation.y = Math.atan2(-ez, ex);

      // 影子顺着太阳方向偏出去。高度 h 的点，影子落在 h/tan(仰角) 处；
      // sunDir 指向太阳（单位向量），所以水平分量取负、再除以 y（=sin 仰角）。
      // 高度用**机身**而不是脚底：贴地时脚底 h=0，影子会整个被鸟身压住，
      // 只剩「看不见」；按机身高度算，日落前仰角 20° 时能偏出两三米——
      // 再多就和脚脱节了，读成「鸟浮着、地上另有一块黑」，所以只取 0.55 份。
      // 飞高以后按物理会偏到几十上百米去（早就淡成一片了），这里封顶，
      // 让影子始终留在鸟身边，读起来还是「它的影子」。
      const hUp = alt + STAND_OFF * 0.55;
      const sunH = Math.max(0.22, Math.hypot(sunDir.x, sunDir.z) || 0.22);
      const push = Math.min(hUp / Math.max(0.14, sunDir.y), BLOB.maxPush);
      const ox = -sunDir.x / sunH * push, oz = -sunDir.z / sunH * push;
      blob.position.set(bx + ox, top + (wet ? 0.12 : BLOB.lift), bz + oz);

      blobMat.opacity = BLOB.strength * k * k * (wet ? 0.7 : 1);
    }

    function update(t, dt = 0) {
      // 转向键读数提到函数级：后面「世界半径边界」的导流要用它决定接不接管，
      // 而它原本是驾驶分支里的 const——边界块在分支外，读不到会 ReferenceError。
      let kYaw = 0;
      // 阴影图按节拍刷新（autoUpdate 已在建场景时关掉）。截图必须逐帧都刷：
      // 出片是「状态 = t 的纯函数」，不能带着上一帧的影子。
      if (SHADOW_EVERY > 1) {
        const r2 = bird.position.x * bird.position.x + bird.position.z * bird.position.z;
        if (shadowFarGate) {
          if (shadowNear && r2 > 1500 * 1500) {
            shadowNear = false; shadowEvery = SHADOW_FAR_EVERY; shadowTick = 0;
          } else if (!shadowNear && r2 < 1200 * 1200) {
            shadowNear = true; shadowEvery = SHADOW_EVERY; shadowTick = 0;
          }
        }
        // 遥测要读这两个数（见 src/lib/perf-telemetry.js）：真机日志里
        // 直接看得到「这一窗是 3 帧一刷还是 12 帧一刷、当时飞在半径多少」。
        const perf = window.__perf;
        if (perf) { perf.shadowEvery = shadowEvery; perf.birdR = Math.round(Math.sqrt(r2)); }
        renderer.shadowMap.needsUpdate = isCapture || (shadowTick++ % shadowEvery) === 0;
      }
      // 起降/落地段的速度由航线独占，这里只给环境音一个「慢下来了」的近似值；
      // 空中每帧由下面的 vDrv 覆盖。
      if (restPhase !== 'air') speedMps = lapSpeedBase() * 0.22;
      // 交互时钟：点鸟之后 dt 被放大，路径 u 就跟着走得快——
      // 「飞得更快」不靠改曲线，只靠改喂给曲线的时间。
      // 截图路径（dt=0）必须是「状态 = t 的纯函数」，所以那时不做累积，
      // 直接把时钟对齐到 t，并且不推进弹簧。
      if (dt > 0) {
        boost = boostHold ? 1 : Math.max(0, boost - dt * 0.45);
        // ── 手动驾驶 ─────────────────────────────────────────────
        // 只在空中、且**跟着鸟看**时生效：起降过渡整段由航线独占。
        // 自由视野里同一套键改成开镜头（见下面机位那一支）——「自由视野」
        // 本来就是「我下来自己看」，键该跟着镜头走；鸟交给自动驾驶接着飞。
        // 不满足条件时目标一律回 0（离开时有个 0.5s 斜坡，不是瞬移）。
        const driving = restPhase === 'air' && followCam;
        // 上一帧的鸟位（这一帧的位置在下面才写）：决定下探能到多低
        {
          const rNow = Math.hypot(bird.position.x, bird.position.z);
          // 地形高度要按**航线高度**算，不能按当前高度：已经降下去之后
          // 再用当前位置求「离地多高」，限位会跟着自己往下收，越降越窄。
          const pathY = bird.position.y - driveLift - terrLift;
          // 地面高度取「地形 / 山体 / 建筑」三层的较高者：heightAt 里既没有山
          // 也没有城堡——只查它的话，俯冲到山腰会以为下面是空的，一路扎进去；
          // 掠过主堡时更糟：主堡屋顶 322，地形才 152，俯冲限位形同虚设。
          const g = Math.max(
            world.heightAt(bird.position.x, bird.position.z),
            ridgeAt(bird.position.x, bird.position.z),
            castleTopAt(bird.position.x, bird.position.z),
          );
          const castleLim = 40 + TUNING.castleCap * _s01((rNow - 320) / 480);
          const airLim = pathY - (g + TUNING.liftClear);
          downLim = THREE.MathUtils.clamp(Math.min(castleLim, airLim), 0, TUNING.castleCap + 60);
          diveRoom = Math.max(0, airLim);
        }
        // 飞天悬停里鸟位/机头由彩蛋独占（见「飞天」段）：舵量必须一起掐掉。
        // 漏了这一路（kLift 和触屏都有 !skyRide，键盘没有）就会在悬停里悄悄
        // 攒 driveOff / driveYaw，收天交还航线那一帧带着几百米偏移瞬移。
        const kYawKeys = driving && !skyRide
          ? (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0) : 0;
        // 手势转向是**增量**：一次双指横扫连发几十个小 delta，累成一个 −1~1 的
        // 模拟量，停手 ~0.2s 归零；和键盘共用 kYaw 这一条通道，手感同一套。
        wheelSteer *= Math.exp(-5 * dt);
        if (Math.abs(wheelSteer) < 1e-3) wheelSteer = 0;
        // 左手拇指的模拟舵量走同一条 kYaw：横拖进侧翼、竖拖进升降。
        // 盘旋期间左手让位——彩蛋自己管航向，但右手视角照旧。
        // 赋值给函数级 kYaw（不是 const 新声明）：边界导流要用同一个读数。
        kYaw = THREE.MathUtils.clamp(
          kYawKeys + (skyRide ? 0 : wheelSteer)
            + (driving && !orbit && !skyRide ? touchSteer : 0), -1, 1);
        const kLift = driving && !orbit && !skyRide
          ? THREE.MathUtils.clamp(
            (keys.has('up') ? 1 : 0) - (keys.has('down') ? 1 : 0) + touchLift, -1, 1)
          : 0;
        const kThr = driving ? (keys.has('fwd') ? 1 : 0) - (keys.has('back') ? 1 : 0) : 0;
        // 「按住时长」计时器：升降 / 油门都是**累积**的——点一下只动一点，
        // 按住不放越飞越快，这才读得出「我在操纵」。
        // 触屏的 kLift 是模拟量（0.05 也算「按着」），死区外才累积越按越快。
        holdLift = Math.abs(kLift) > 0.03 ? Math.min(holdLift + dt, 1.6) : 0;
        holdThr = kThr > 0 ? Math.min(holdThr + dt, 3.0) : 0;
        // bank-to-turn：右转 = 右翼下沉 = bank 取负。
        // 坡度以 λ5.5 收敛（0.2s 压进去），偏航角速度 = -bank/BANK × 满坡速率。
        // 松手后坡度会在 0.2s 内回平，但**航向不立刻回正**（λ0.18 ≈ 15s 半衰）：
        // 飞机松开杆是继续朝那个方向飞，不是被绳子拽回航线。λ2.8 的旧写法
        // 0.4s 就把机头拧回去了，这就是「像平移、不像滑翔」的第二个来源。
        bankNow += (-kYaw * TUNING.bank - bankNow) * (1 - Math.exp(-5.5 * dt));
        driveYaw += (-bankNow / TUNING.bank) * TUNING.yawRate * dt;
        // 松手后的回正：旧的 λ0.18（半衰 3.9s）读起来是「被吸回轨道」——
        // 实测松手 1.2s 航向 69°、8s 后只剩 18.7°，机头整个减速段都在自己
        // 往航线方向拧。真实飞机松杆是保持航向，所以现在分三段：先保持，
        // 再把机头指向航线飞回去（见下面的 aim）。
        if (kYaw) turnIdle = 0;
        else if (turnIdle < 99) turnIdle += dt;
        if (!kYaw) {
          // 松手后航向归你：2.5s 内一动不动（这段是「松手就吸附回去」的解药）。
          // 之后的目标航向**不是 0，而是「指向航线」**：机头转回去、飞回去，
          // 而不是把位置横着拽回去。位置回拉上限只有 10m/s（4° 侧滑），
          // 光靠它收敛 800m 要一分半——那段时间读起来就是「被扔在外面」。
          // 回正力道按离航线多远给：350m 以内 λ0.06（半衰 11.5s，读不出来），
          // 900m 以上 λ0.61（半衰 1.1s，明确把你领回来）。
          const offNow = driveOff.length();
          const far = _s01((offNow - 350) / 550);
          if (driving) {
            if (turnIdle > TUNING.hold) {
              let aim = 0;
              if (offNow > 30) {
                _aimV.copy(driveOff).multiplyScalar(-1); _aimV.y = 0; _aimV.normalize();
                // dir = R(−yaw)·t̂，所以让 dir 指向 _aimV 需要 yaw = −angle(t̂→aim)
                const angFrom = Math.atan2(_t0.z * _aimV.x - _t0.x * _aimV.z,
                                           _t0.x * _aimV.x + _t0.z * _aimV.z);
                // 上限 17°：再小回程要 40s，再大就是硬拐回航线
                aim = THREE.MathUtils.clamp(-angFrom, -0.30, 0.30);
              }
              const lam = 0.06 + TUNING.recover * far;
              driveYaw += (aim - driveYaw) * (1 - Math.exp(-lam * dt));
            }
          } else {
            driveYaw -= driveYaw * (1 - Math.exp(-3.0 * dt));
          }
        }
        // 航向是**绕一圈的量**，不夹在 ±π：夹住的话按住 2.7s 就到头，
        // 「一直按住就一直转」变成「转满 180° 就卡住」。折返到 (−π,π] 之后
        // 按住不放就是真的在空中绕圈。
        if (driveYaw > Math.PI) driveYaw -= Math.PI * 2;
        else if (driveYaw < -Math.PI) driveYaw += Math.PI * 2;
        // 升降：按住按**速度**积分（50 → 150 m/s 爬升、50 → 120 下降），
        // 上限随离城堡的距离放开（见 downLim）。
        // **松手就停在当前高度**——高度是「设定值」，和航向同一类量；
        // 旧版松手用 -driveLift×1.7 的弹簧回位（0.6s 掉回巡航高度），
        // 读起来是「刚爬上去就被拽回来」。只有脱离驾驶/落地才回零位。
        if (kLift) {
          // 累计到满速的时长 1.4s → 1.0s → 0.6s：手机上拇指只能顶一小段，
          // 「推着不动」才是常态，等一秒半才读出「越按越快」太慢。
          // 基座 50 → 90 m/s、满速 150 → 320 m/s：从巡航高度爬到 2000m 上限
          // 由 25s 级降到 6~8s 级；下降 260 m/s 略慢于爬升，俯冲留一点控制感。
          liftV = kLift * (kLift > 0 ? 90 + 230 * _s01(holdLift / 0.6)
                                     : 90 + 170 * _s01(holdLift / 0.6));
        } else if (restPhase === 'air') {
          // 判据用「在飞」而不是「在驾驶」：中途切到自由机位再跟回来，
          // 高度不该被悄悄收回巡航。
          // 触控板那一路不在这里积分——它在 wheel 事件里按增量直接改 driveLift。
          liftV = 0;
        } else {
          liftV = -driveLift * 6;
        }
        {
          const next = driveLift + liftV * dt;
          const cl = THREE.MathUtils.clamp(next, -downLim, TUNING.liftUp);
          if (downLim > 1 && next < -downLim) floorT = performance.now();
          const hit = cl !== next;
          // 顶到限位：给一个反向的位移脉冲，由下面的阻尼弹簧收回。
          // 硬 clamp 的体感是「凭空被一堵墙挡住」，回弹才读得出「到头了」。
          // 只在「刚撞上」那一下弹（liftAtLim 记忆）：按住不放时每帧都 hit，
          // 但不会连弹；松手再按一次，会再弹一下——那正是「已经到顶了」的回应。
          if (hit) {
            if (!liftAtLim) liftBounceV = liftV > 0 ? -34 : 34;
            liftAtLim = true;
          } else liftAtLim = false;
          if (hit) liftV = 0;              // 撞到上下限就不再给视线读数
          driveLift = cl;
          // 视线读数取**实测**高度变化率：两帧之间高度差了多少（键盘的积分、
          // 触控板在 wheel 事件里写的那一笔，都算在里面）。平滑 ~70ms。
          liftRate += ((driveLift - liftPrevFrame) / Math.max(dt, 1e-4) - liftRate)
            * (1 - Math.exp(-14 * dt));
          liftPrevFrame = driveLift;
        }
        // 触屏没有 L 键：**贴着最低高度 + 收翅已到最低档**，两者同时保持 0.7s
        // 就自动进场。缺一不可——单是飞得低不算（贴着谷底巡航很常见），单是
        // 慢也不算（低速滑翔还想继续看风景）。降落之后点一下图面就起飞。
        if (restPhase === 'air' && followCam) {
          const atFloor = downLim > 1 && performance.now() - floorT < 220;
          if (atFloor && glideGear >= 3) {
            autoLandT += dt;
            if (autoLandT > 0.7) { autoLandT = 0; startLand(); }
          } else if (autoLandT) autoLandT = 0;
        } else autoLandT = 0;

        // 回弹弹簧：ω≈12 rad/s、ζ≈0.46 —— 弹出去一次、晃两下，0.5s 收干净
        liftBounceV += (-liftBounce * 150 - liftBounceV * 11) * dt;
        liftBounce += liftBounceV * dt;
        // 油门：按住累积到 2.2 倍（约 3s 到顶），松手 0.3s 回落；
        // S 只刹到 0.4，**不倒退**——鸟倒着飞就是视频倒放。
        // 到顶时间 3s → 1.6s：原本 goal 自己走一条 3s 的 smoothstep、实际值
        // 再追一次，两层平滑叠起来，按下去前一秒半几乎读不出在加速。
        // 触控板油门：⌘+⇧+双指上下 直接给倍率，松手后 ~3s 滑回巡航。
        // 它和键盘走同一条 thrGoal，所以面板里的「油门上限」对两者都成立。
        thrWheel *= Math.exp(-0.7 * dt);
        if (Math.abs(thrWheel) < 1e-3) thrWheel = 0;
        const thrKbd = kThr > 0 ? 1 + (TUNING.throttleMax - 1) * _s01(holdThr / TUNING.throttleHold)
                     : kThr < 0 ? 0.4 : 1;
        const thrGoal = THREE.MathUtils.clamp(thrKbd + thrWheel, 0.4, TUNING.throttleMax);
        // 松油回落的速率由手感参数给（半衰期换算成 λ）：加速那一路保持 9.0，
        // 松开后按「松油回落」慢慢滑，不再写死 3.2 那种急刹手感。
        const thrLam = (kThr || thrWheel)
          ? 9.0
          : Math.LN2 / Math.max(0.1, TUNING.throttleDrop);
        driveThr += (thrGoal - driveThr) * (1 - Math.exp(-thrLam * dt));
        // 到顶给一次读数：屏幕上没有速度表，加速的唯一线索是地景流速——
        // 高空那点流速差读不出来，用户只能怀疑「按了半天没反应」。
        if ((kThr > 0 || thrWheel > 0.02) && driveThr >= TUNING.throttleMax - 0.03) {
          if (!thrTopShown) { thrTopShown = true; toast(t('油门到顶 · ×{k}', { k: (+TUNING.throttleMax).toFixed(1) })); }
        } else if (!kThr && Math.abs(thrWheel) < 0.02) thrTopShown = false;
        // 时钟先走，再把**这一帧**的航线切线取出来给位移用。
        // 顺序很重要：位移积分和鸟的姿态必须用同一个切线。用上一帧的切线
        // 时，转弯最急的那一段（掠过主堡，R≈76m）切线的每帧转动就有 1.7°，
        // 航迹会比机头多转这么多——实测滑角峰到 7°，读起来还是「横着飘」。
        // 空格俯冲的包络：前 50% 扎下去，后 50% 拉回来。
        // 吃真实秒（dt 累加），不吃 elapsed——后者被油门/提速按比例放大，
        // 滑杆上的「秒」就不是墙上的秒。它仍然只吃时间、不攒别的状态。
        {
          diveAge += dt;
          // 俯冲不受「自由视野」限制：空格是给**鸟**的指令，镜头自己看不看是另一回事。
          const dA = restPhase === 'air' ? diveAge / TUNING.diveDur : 9;
          diveK = dA > 0 && dA < 1
            ? (dA < DIVE_SPLIT
              ? _s01(dA / DIVE_SPLIT)
              : 1 - _s01((dA - DIVE_SPLIT) / (1 - DIVE_SPLIT)))
            : 0;
        }
        // 收翅滑翔：右手双击逐档减速，档与档之间 ~0.6s 缓动——不是一口气掉下去。
        // 它乘在油门和 boost 之外：哪怕正鼓着翼，收翅这一档也照样把速度压下来。
        glideK += (glideGears()[glideGear] - glideK) * (1 - Math.exp(-4.0 * dt));
        // 成片速度曲线：录制期间每条路线有自己的节奏（湖面压慢、大圈压平）。
        // 只乘在**航线时钟与地速**上——世界时钟 elapsed 仍按真实秒走，云影、
        // 镜头缓动、羽翼摆动都不该跟着片子快慢变。
        const cineK = cine && cine.phase === 'recording'
          ? speedAt(cine.route, (performance.now() - recT0) / 1000) : 1;
        const dtw = dt * (1 + boost * TUNING.boostMul) * driveThr * glideK
          * (1 + TUNING.diveBoost * diveK);
        routeClockK = dt > 1e-6 ? dtw / dt : 1;
        elapsed += dtw;
        t = elapsed;
        // 航线时钟只在空中走：落地期间冻结，起飞时鸟回到的还是刚才那段航线。
        // 世界时钟（t）不停——云影和旗子跟着一起冻住的话，整片天像按了空格键。
        // 盘旋期间也冻结：位置由彩蛋接管，航线不该在下面偷偷往前走。
        // routeMorphSpeedK 只在这段过渡里 ≠1：点环赶路时航线时钟和地速一起
        // ×2，过渡时长已同除该倍率，所以弧长/漂移/侧滑全不变。
        // 注意它**不进** routeClockK——那是判据用的基础倍率，再乘一次会双重计数。
        if (restPhase === 'air' && !orbit && !skyRide) flightT += dtw * cineK * routeMorphSpeedK;
        const uNow = phaseU();
        // 先在各环里决定这一帧走哪条（或混到哪），再取切线：位移积分、
        // 机头、姿态必须用的是**同一帧、同一条混合环**的切线。
        stepRoute(uNow, dt, driving, kYaw);
        routeTangentAt(uNow, _t0);
        // 位移由**世界航向**积分：总速度 = v·dir，dir = 航线切线绕 Y 转 θ。
        // 偏移量的变化率就是 v·(dir − 切线)——机头和实际速度方向严格一致，
        // 不再有「机头转了但身体横着走」的割裂。
        // θ=0 偏移不动（贴着航线飞）；θ=90° 整份速度横着走；θ=180° 真的掉头。
        // 速度用航线自己的地面速度（含 boost 与油门），不是常数 140：
        // 两路速度不一致时，合速度方向就不是 dir，机头又和航迹分家了。
        const vDrv = lapSpeed() * (1 + boost * TUNING.boostMul) * driveThr * glideK
          * (1 + TUNING.diveBoost * diveK) * cineK * routeMorphSpeedK;
        speedMps = vDrv;
        _dirV.copy(_t0).normalize().applyAxisAngle(_up, -driveYaw);
        // t̂ 绕 Y 转θ 的 y 分量不变，所以 dir−t̂ 天然是水平的，不会给
        // driveOff 带来竖直分量（有的话会直接顶进 bird.position.y）。
        _offV.copy(_dirV).addScaledVector(_t0, -1).multiplyScalar(vDrv);
        // 软边界：离边界 edgeSoft 米内，**往外飞**的位移逐米削到只剩 edgeDrag 的余量。
        // 读数是「空气变稠、推不动了」，而不是被谁掰方向：沿边/转向都不受影响，
        // 沿航线时钟那一段另算（见下面那段逆风）。位置还是上一帧的（本帧的
        // bird.position 要到下面才组装），正好是「离边界多远」的实时读数。
        if (dt > 0 && TUNING.edgeSoft > 0 && TUNING.edgeDrag > 0) {
          const soft = Math.min(TUNING.edgeSoft, TUNING.radius * 0.35);
          // 边界是「主圆 + 谷地圆」的并集（edgeInfo 取最近的那条圆边），
          // 软区的读数按超出量算：over 从 -soft 走到 0，减速从 0 渐到满。
          const ePrev = edgeInfo(bird.position.x, bird.position.z);
          const kEdge = _s01(1 + ePrev.over / soft);
          if (kEdge > 0) {
            _offV.multiplyScalar(1 - TUNING.edgeDrag * kEdge);
            // 航线时钟那 140m/s 不经过 driveOff，上面的乘法削不到它；顺着航线的
            // 外飞分量得单独顶回来。不顶的话「减速」最多只有 15%（实测越界曲线
            // 几乎没变），玩家在软区里读不到「空气变稠」。只反外指方向：沿边飞、
            // 掉头回去都不受影响。
            const vTanOut = Math.max(0, _t0.x * ePrev.nx + _t0.z * ePrev.nz) * vDrv;
            if (vTanOut > 0) {
              _offV.x -= ePrev.nx * vTanOut * kEdge * TUNING.edgeDrag;
              _offV.z -= ePrev.nz * vTanOut * kEdge * TUNING.edgeDrag;
            }
          }
        }
        // 飞天段整段冻结：鸟位由彩蛋覆盖（见「飞天」段），这里再积分就是
        // 白攒——收天交还航线时（down 的 t 回到 0、位置正好是入口那一格）
        // 一帧走出去几百米。注释里那条「driveOff 一帧没动过」靠这一句成立。
        if (!skyRide) driveOff.addScaledVector(_offV, dt);
        // 回航线：只在**松手**时接管，而且很轻（2%/s，上限 10m/s）。
        // 旧版是 20%/s、上限 160m/s，而且按住时还留 30%——那就是「被绳子拽」
        // 的体感：还没飞出去就被拉回来了，所以怎么拐都像在轨道上横移。
        // 上限 10m/s 也是给「机头-航迹夹角」留的：回拉是横着走的，18m/s 叠在
        // 140m/s 上就是 7° 的侧滑，读起来又是「平移」。10m/s = 4°。
        {
          const offLen = driveOff.length();
          if (!kYaw && !skyRide && offLen > 1) {
            const pull = Math.min(offLen * 0.02, 10) * dt;
            driveOff.multiplyScalar(Math.max(0, 1 - pull / offLen));
          }
        }
        // 点翼侧飞：一次点击给一段**有始有终**的压坡转弯，不是一次冲量。
        // 冲量的峰值偏移只有 4m、压坡 2.5°——在 110m/s 的巡航上看不出来，
        // 这就是「点右翼没反应」的真身。改成 2.8s 的包络：
        //   0~0.45s 压进去，0.45~1.95s 保持，1.95~2.8s 回正。
        // 保持段的幅度是面板上的「点翼转弯」（默认 34m）并配 0.34rad 压坡，
        // 读起来才是「拐了一下」而不是「抖了一下」。
        // 默认 34 而不是 26：巡航 140m/s，26m 的横移折成航向只有 ~4°，画面里挪不满一个
        // 翼展；34m ≈ 5°，加上压坡和机头偏转才够看一眼就认出「往那边走了」。
        turnAge += dt;
        const env = turnAge < 0.45 ? turnAge / 0.45
          : turnAge < 1.95 ? 1
            : Math.max(0, 1 - (turnAge - 1.95) / 0.85);
        const steerGoal = turnDir * TUNING.wingTurn * env;
        const prevSteer = steer;
        steer += (steerGoal - steer) * (1 - Math.exp(-8 * dt));
        steerV = (steer - prevSteer) / dt;
      } else {
        elapsed = t;
        // 截图路径：两个时钟对齐，状态仍是 t 的纯函数。带 ?route 时 t 从
        // 路线起点算起，加固定偏移落到该路线的弧段上；航线时钟要过一遍
        // 速度曲线的积分，定格帧才和实际录制落在同一格。
        flightT = qaRouteOffset + (qpRoute ? flightSecAt(qpRoute, t) : t);
      }

      // 云影与水面涟漪共用同一个时钟。必须是 t 而不是 performance.now()，
      // 否则 ?shot&t=N 出来的每一帧都不一样。
      world.uniforms.uTime.value = t;
      // 主角位置喂给草坪「拨草」：heroTick 同时推进拖尾缓冲——走过
      // 的痕迹停留 ~2s 缓慢弹回，不是瞬时消失
      world.heroTick(bird.position, dt);
      // 狗舍角的泰迪狗：呼吸/摇尾/耳拂，时间轴与主世界 uTime 同源
      if (world.estate) world.estate.poodleTick?.(t, dt);
      // 驱动的插值时钟也吃 dt：截图路径 dt=0 时参数原地不动，
      // URL 组合已经直接进了构造函数，所以首帧就是目标帧。
      applyClimate(climate.update(dt));
      // 云的季节缩放跟着 dt 缓动；截图路径 dt=0 直接跳过（首帧已 snap）
      updateClouds(dt);
      // 粒子同样吃 t：位置是闭式解，与 dt 无关，截图路径 dt=0 也照样在动（按 t）。
      fx.update(t, climate.params);
      skyMat.uniforms.uTime.value = t;
      world.uniforms.uDebugClass.value = window.__climateDebug === 'class' ? 1 : 0;

      // 变焦做指数平滑：滚一格是一小步，连滚才走远。
      // dt=0 是截图路径（状态必须是 t 的纯函数），这时不动 fov。
      if (dt > 0) {
        // 加速时把 fov 顶开 2.6°：视野一撑，速度感就有了，
        // 比加风线便宜，也不会把平涂画面弄脏。
        fovNow += (fovTarget - fovNow) * (1 - Math.exp(-9 * dt));
        // 加速的视野读数：点鸟（boost）和按住 W/↑（driveThr）走同一条通道。
        // 2.4° 实测读不出来（50 → 52.9，得拿尺子量），放到 7° 才有「视野被拉开」
        // 的那一下：满油门 50 → 58.4。这是屏幕上唯一不会骗人的速度线索——
        // 高度 300m 以上，地景流速本身就看不出来。
        // 俯冲再叠 4.5°：一次俯冲是「扎下去」，视野要跟着张开。
        // 速度读数封顶 +16°：油门上限放到 ×4 之后 (thr−1)×7 会顶到 +21°，
        // 广角一过 70° 边缘就拉成鱼眼，速度感变成畸变感。
        // 这个 16° 现在做成滑杆「加速张角」（fovThr）：斜率按同一个比例缩放，
        // 所以把 16 改成 24 只是把整条曲线拉高，涨满的时机（油门几倍）不变。
        // 俯冲那 4.5° 不跟着缩——它是俯冲的形状，不是油门的速度读数。
        const fovK = TUNING.fovThr / 16;
        // 飞天视角：50° 只装得下中心一小块，高空要广角才能把五环和群山
        // 一起收进来。和加速张角走同一条通道，只是目标从巡航值换成 SKY.fov。
        skyZoom += ((skyRide ? 1 : 0) - skyZoom) * (1 - Math.exp(-(skyRide ? 4 : 2.2) * dt));
        // 骑乘第一视角的广角：单独一条权重，切换视角时跟 fov 同速过渡。
        povWideW += ((povCam && mounted ? 1 : 0) - povWideW) * (1 - Math.exp(-9 * dt));
        // 上限跟着广角权重走：走路/跟随时还是滑杆的 fovMax（加速张角不能顶破它），
        // 骑乘第一视角才把顶子抬到「第一视角广角」那一档（povFov 可以比 fovMax 宽）。
        const fovCap = THREE.MathUtils.lerp(TUNING.fovMax, Math.max(TUNING.fovMax, TUNING.povFov), povWideW);
        camera.fov = Math.min(THREE.MathUtils.lerp(fovNow
          + Math.max(boost * 5.0 * fovK, Math.min((driveThr - 1) * 7.0 * fovK, TUNING.fovThr))
          + diveK * 4.5, SKY.fov, skyZoom)
          + povWideW * (TUNING.povFov - TUNING.fovBase), fovCap);
        camera.updateProjectionMatrix();
      }
      const u = phaseU();
      // 采样走**当前混合环**：routeW=0 时就是当前那条环自己，过渡中两条环的
      // 位置和高度一起逐点挪过去，没有「跳轨」这一下。
      routePointAt(u, _p);
      routeTangentAt(u, _t0);
      routeTangentAt((u + 0.004) % 1, _t1);

      _fwd.copy(_t0).normalize();
      // 换圈期间机头跟着**真实位移**走，不跟切线。
      // 位置是按「同一个 u 比例」在两条环上逐点插值的，两条环的形状不同，
      // 插值点除了沿轨前进，还会以 ẇ·(pB−pA) 的速度横向漂移——实测换圈
      // 中段与 85m/s 的沿轨速度同一量级（见 startRingMorph 的对齐说明）。
      // 切线只描述「沿轨」那一半，机头若只看切线，画面就是**横着平移**
      // （修完倒飞之后实测最差仍偏 59°）。改成用相邻两帧的航线位移当朝向，
      // 构造上就等于速度方向，倒飞和横着飞一起没了。
      // 但「位移」是量出来的，边界那两帧会放大路径上的小折角：换圈起止处
      // 实测航向单帧转了 11°~15°（切线段是解析的、看不出来），直接跟就是
      // 机头「抽」一下。所以再过一道 40ms 低通——时间常数比换圈时长（十几秒）
      // 小两个数量级，中段那点本来就平滑的转向几乎不滞后。
      // 上下两个界：极小值防 dt→0 时 normalize 出 NaN，上限拦相位跳变/落地
      // 传送这类「位移不是飞行」的帧（那是几百米一帧）。取 900m/s 而不是巡航
      // 速度：换圈时位移一半是横向漂移，两环离得远时峰值能到 440m/s，
      // 用 400 卡会把中段几帧整个丢掉，机头等它恢复时「抽」一下（实测
      // 城堡圈→超大圈单帧转 22°）。
      if (routeTarget !== routeRing && _havePrevRouteP && dt > 0) {
        _noseD.copy(_p).sub(_prevRouteP);
        const dLen = _noseD.length();
        if (dLen > 1e-3 && dLen < 900 * dt) {
          _noseD.divideScalar(dLen);
          if (_noseSmoothOk) _noseSmooth.lerp(_noseD, 1 - Math.exp(-25 * dt)).normalize();
          else { _noseSmooth.copy(_noseD); _noseSmoothOk = true; }
          _fwd.copy(_noseSmooth);
        }
      } else {
        // 出换圈就丢掉这一份历史，下一段第一次换圈重新起算（否则接上的是
        // 几十秒前那一段的朝向）
        _noseSmoothOk = false;
      }
      _prevRouteP.copy(_p);
      _havePrevRouteP = true;
      _right.crossVectors(_fwd, _up).normalize();
      _upv.crossVectors(_right, _fwd).normalize();

      // ── 鸟 ──
      _m.makeBasis(_right, _upv, _fwd.clone().negate());
      bird.quaternion.setFromRotationMatrix(_m);

      // 换圈中坡度改由**真实航向**驱动，不再只看切线。
      // 位置是按同一个 u 比例在两条环上插值的，位移 = 沿轨 + 横向漂移，切线
      // 里只有沿轨那一半。实测城堡圈→大圈整段坡度恒在 -0.40rad（-22.9°）不动，
      // 而真实航向先右摆到 -84° 再回摆 50°——坡向和真实转向对不上，画面就是
      // 「平着横着平移」（正是用户报的横向飞）。航向变化率带过来，坡才跟着弯。
      // 让位多少由下面的侧滑角决定：换圈起止处机头与切线重合，切线坡自动收回。
      let bankNose = 0;
      if (dt > 0 && routeTarget !== routeRing) {
        // 水平航向（atan2(x,z)，正 = 绕 +Y 正转，和下面 turn 同号规则）
        const hdgNow = Math.atan2(_fwd.x, _fwd.z);
        if (_noseHdgOk) {
          // 逐帧航向有 ±10° 的抖动（位移是量出来的），直接喂坡度就是抖翅；
          // 0.25s 低通只削抖，换圈十几秒的转向几乎不滞后
          _noseYaw += (wrapPi(hdgNow - _noseHdg) / dt - _noseYaw) * (1 - Math.exp(-4 * dt));
        }
        _noseHdg = hdgNow;
        _noseHdgOk = true;
        // 1.6：22°/s（0.38rad/s）的转向给 0.61→夹到 0.60（34°），和真实
        // 转弯半径读起来对得上；换圈中段航向拉直时自然回落
        bankNose = THREE.MathUtils.clamp(_noseYaw * 1.6, -0.60, 0.60);
      } else {
        // 出换圈就丢掉历史，下一段第一次换圈重新起算
        _noseHdgOk = false;
        _noseYaw = 0;
      }
      // 切线坡度该让多少位给真实航向坡度，由**侧滑角**（机头与切线的水平
      // 夹角）决定：沿轨飞时夹角≈0，切线坡完全成立；换圈时横向漂移把机头
      // 推开几十度，切线坡就整个是错的。4° 起、18° 满，两端自动回升，
      // 不依赖 routeMorphT，也不会在换圈起止处跳。
      let bankMix = 0;
      {
        const fl = Math.hypot(_fwd.x, _fwd.z), tl = Math.hypot(_t0.x, _t0.z);
        if (fl > 1e-4 && tl > 1e-4) {
          const cosCrab = THREE.MathUtils.clamp((_fwd.x * _t0.x + _fwd.z * _t0.z) / (fl * tl), -1, 1);
          bankMix = THREE.MathUtils.smoothstep(Math.acos(cosCrab), 0.07, 0.32);
        }
      }

      // 转弯侧倾：水平面内的转向速度
      const turn = _t0.z * _t1.x - _t0.x * _t1.z;
      // 侧滑要压坡：向右滑 = 右翼下沉 = rotateZ 取负（与转弯同号规则相反）。
      // 航线压坡和侧飞压坡必须**各自先饱和、再相加**。旧版是一起塞进
      // clamp(turn*90 - steer*0.019, -0.6, 0.6)：巡航段实测 |turn| 中位数
      // 0.0153，×90 = 1.38rad，早就顶死在 0.6 上限，steer 那 ±0.49 加进去
      // 等于没加——整圈鸟都是一个恒定的 34° 坡，「点右翼不往右滑」的真身
      // 就是这个，不是点击没接上（steer 实测确实到了 ±26）。
      // 现在：航线给 0~0.40（23°），侧飞再叠 ±0.40（23°），合计限 0.78（45°）。
      // 再进一步：二者**同向相加、反向相消**。巡航整圈都在压坡，遇上反向
      // 的点击时 0.40 抵 0.40 正好抵消到水平（实测 3.9°）——读起来还是
      // 「点了没反应」。所以点击期间把航线压坡按系数退让（最多退到 25%），
      // 让侧飞那一路始终占主导：反向时净剩 0.30（17°）仍朝点击方向，同向时 0.50。
      let bankPath = THREE.MathUtils.clamp(turn * 34, -0.40, 0.40);
      // 侧滑越大，切线坡度让得越多
      if (bankMix > 0) bankPath = bankPath * (1 - bankMix) + bankNose * bankMix;
      // 但目标坡本身会**翻面**：换圈起步一秒内侧滑角就冲到 30°+，目标从
      // +23° 直接翻到 -34°，不限速就是「身子甩一下」。按 1.6rad/s（92°/s）
      // 滚过去，59° 的翻面约 0.64s 到位——就是一次正常的压坡动作。
      // 只限航线坡度这一路，手动 steer / 点翼的 bankNow 保持即时响应。
      if (dt > 0) {
        const maxRoll = 1.6 * dt;
        if (Number.isNaN(_bankPathShown)) _bankPathShown = bankPath;
        else _bankPathShown += THREE.MathUtils.clamp(bankPath - _bankPathShown, -maxRoll, maxRoll);
      } else {
        _bankPathShown = bankPath;
      }
      bankPath = _bankPathShown;
      // 手动转向和点翅膀是**同一件事的两种驱动**：都写「横向 + 转向」，
      // 所以让位系数也共用——任一路在动，航线自带的压坡就退到 25%。
      const steerW = Math.max(Math.abs(steer) / 34, Math.min(1, Math.abs(bankNow) / TUNING.bank));
      // 压坡直接用 bankNow：它就是驱动航向的那个状态，画面里的坡和转弯
      // 严格同步（旧版用 -sin(θ)×0.85，θ 是角度的积分，坡度比转弯慢半拍，
      // 而且 θ=180° 时坡自动收平，掉头过程中读完像「卡住了」）。
      const bank = bankPath * (1 - 0.75 * steerW) - steer * 0.0118 + bankNow;
      // **先偏航、再压坡**，顺序不能反。
      // rotateZ 会把机身的局部 Y 轴一起压歪 41°，之后再做 rotateY，转轴是
      // 那根歪掉的轴——水平面里只转得出 θ·cos(坡) 的角度。实测 θ=45° 时机头
      // 只转了 39°，而航迹是真的 45°：机头指向和实际去向差 6°，读起来就是
      // 侧着平移。先偏航（转轴还是竖直的）再压坡，机头才和航迹对得上。
      bird.rotateY(-steer * 0.008 - driveYaw);
      bird.rotateZ(THREE.MathUtils.clamp(bank, -0.85, 0.85));
      // 俯冲：机头压下去的角度**就是**面板上的俯冲角度（rotateX 正 = 抬头，
      // 和落地那段的 0.32 同号规则）。掉高也是按同一个 tan(角度) 算的，
      // 所以机头和航迹不会各说各的——旧版机头钉死 20°、时长拉长后航迹只有 3°，
      // 读起来是「20° 的姿势在平飞」，时长那一根滑杆自然就「没用」了。
      // 满油门再压 5°：提速时鸟自己会低头收成一条流线，这是「快了」的剪影读数。
      const thrK = THREE.MathUtils.clamp((driveThr - 1) / 1.2, 0, 1);
      const divePitch = THREE.MathUtils.degToRad(TUNING.diveAngle);
      // 升降抬头 / 压头：Q/E（含触控板增量）改的是高度，姿态得跟着走——
      // 否则按住 E 是一架**水平机身**整体上浮，读作电梯而不是「鸟在爬」。
      // 物理上就是速度方向抬了多少：atan2(升降速率, 前进速度)。前进速度给
      // 60m/s 下限，低速时读数不炸；上限 +40° / −34°，再陡就该收翅了。
      // 用实测速率 liftRate 而不是 liftV：触控板那条路没有速度这个量。
      // 不按真实航迹倾角算到顶（满速爬升 320m/s 对 140m/s 前进速度有 65°）：
      // 那是航模不是鸟。40° 的机头配陡航迹，才是「扑腾着往上拔」的剪影。
      {
        const vF = Math.max(60, Math.abs(speedMps));
        const wantPitch = THREE.MathUtils.clamp(Math.atan2(liftRate, vF), -0.60, 0.70);
        if (dt > 0) liftPitchEase += (wantPitch - liftPitchEase) * (1 - Math.exp(-8 * dt));
        else liftPitchEase = wantPitch;   // 截图路径：状态 = t 的纯函数
      }
      bird.rotateX(Math.sin(t * 1.6) * 0.05 - divePitch * diveK - 0.09 * thrK + liftPitchEase);

      bird.position.copy(_p);
      // 俯冲同时往下扎：光低头不掉高，读起来是「贴着航线磕了个头」。
      // 掉高 = tan(俯冲角度) × 俯冲速度 × 扎下去那半程的秒数，见 diveDropWanted。
      // liftBounce 是撞上下限那一下的回弹，只动位置不动 driveLift——
      // 限位本身还是硬的，回弹只是「撞上了」的读数。
      // 掉高按 diveRoom 收：贴着谷地/城堡按空格会一头扎进地里，余量这一帧就有。
      flightBobY = Math.sin(t * 1.55) * 0.9;
      bird.position.y += flightBobY + driveLift + liftBounce
        - Math.min(diveDropWanted(), diveRoom) * diveK;
      // 点翼侧飞：那 34m 是贴着机身的，跟着航线系的 right 轴走。
      // （手动驾驶的位移不走这里——它存在世界坐标里，见 driveOff。）
      _lat.copy(_right).multiplyScalar(steer);
      bird.position.add(_lat);
      // 驾驶位移是**世界坐标**的，直接加，不再按航线系投影
      bird.position.add(driveOff);
      _fwdH.set(_t0.x, 0, _t0.z);
      if (_fwdH.lengthSq() > 1e-6) _fwdH.normalize(); else _fwdH.set(0, 0, 0);
      // 相机与 QA 读的两个标量：偏移在机身右向 / 航线切向上的投影。
      // 只是读数，位置本身已经由 driveOff 决定了。
      driveLat = driveOff.dot(_right);
      driveFwd = driveOff.dot(_fwdH);
      driveLatV = _offV.dot(_right);

      // ── 盘旋（彩蛋）：双手各点两下 ───────────────────────────
      // 位置直接写在世界系里绕固定圆心走，机头沿切线、固定 35° 压坡；
      // 一圈走完 endOrbit() 把「航线 + 驾驶偏移」反解回去，交接不跳。
      if (orbit && dt > 0) {
        orbit.age += dt;
        orbit.a = orbit.a0 + orbit.w * orbit.age;
        // 越界保护：半径设得大、当前位置又贴边时，圈可能画到山外。
        // 位置照走，边界/净空那两段在后面接着管，所以不会穿山。
        bird.position.set(
          orbit.cx + Math.sin(orbit.a) * orbit.R,
          orbit.y,
          orbit.cz - Math.cos(orbit.a) * orbit.R,
        );
        _orbitT.set(Math.cos(orbit.a), 0, Math.sin(orbit.a));
        _fwd.copy(_orbitT);
        _right.crossVectors(_fwd, _up).normalize();
        _upv.crossVectors(_right, _fwd).normalize();
        _m.makeBasis(_right, _upv, _fwd.clone().negate());
        bird.quaternion.setFromRotationMatrix(_m);
        // 右转 = 右翼下沉 = rotateZ 取负（和 bank 的符号规则一致）
        bird.rotateZ(-0.62);
        speedMps = orbit.v;
        if (orbit.age * orbit.w >= Math.PI * 2) endOrbit();
      }

      // ── 飞天：位置与姿态由这里接管 ─────────────────────────────
      // 和盘旋同一层：航线位置已经在上面组装完了，这里整段覆盖掉。航线时钟
      // 在飞行段冻结（见 !skyRide 那一处），driveOff / driveLift 一帧没动过，
      // 所以 down 走完把 skyRide 交还时，鸟正好落回原来那一格航线上。
      if (skyRide && dt > 0) {
        const dir = skyRide.phase === 'up' ? 1 : skyRide.phase === 'down' ? -1 : 0;
        // 上去要「极速」（2.6s），下来要「跟得上」：同样 2459m 落到 341 只给
        // 2.6s = 946m/s，镜头在 150m 上方的正下视角里几乎只剩糊掉的地面。
        // down 单独 7s（≈350m/s），和 up 的观感分档。
        const sec = skyRide.phase === 'down' ? SKY.downSec : SKY.upSec;
        skyRide.t = THREE.MathUtils.clamp(skyRide.t + dir * dt / sec, 0, 1);
        if (skyRide.phase === 'up' && skyRide.t >= 1) skyRide.phase = 'hold';
      }
      if (skyRide) {
        // 两端导数为零的 smoothstep：起手不弹、收尾不磕
        const e = skyRide.t * skyRide.t * (3 - 2 * skyRide.t);
        const sx = skyRide.phase === 'down' ? skyRide.downFrom.x : skyRide.cx;
        const sy = skyRide.phase === 'down' ? skyRide.downFrom.y : SKY.y;
        const sz = skyRide.phase === 'down' ? skyRide.downFrom.z : skyRide.cz;
        bird.position.set(
          skyRide.from.x + (sx - skyRide.from.x) * e,
          skyRide.from.y + (sy - skyRide.from.y) * e,
          skyRide.from.z + (sz - skyRide.from.z) * e,
        );
        // 姿态：up 段仰头冲天、down 段低头俯冲。角度取 sin(πe)——中段最大、
        // 两端归零，起手不会突然抬头、顶点和触地前也都已回平，和 hold 的
        // 平飞、交还航线后的巡航姿态都连续。
        const tiltDir = skyRide.phase === 'up' ? 1 : skyRide.phase === 'down' ? -1 : 0;
        const tiltMax = skyRide.phase === 'down' ? SKY.downPitch : SKY.upPitch;
        const pitch = tiltDir * tiltMax * Math.sin(Math.PI * e);
        // 机头方位：hold 朝地图中心；down 段平滑转向落点（转身放在前半程，
        // 落地的最后一段已经是朝着落点低头扎下去）。
        let yawF = skyRide.yaw;
        if (skyRide.phase === 'down' && skyRide.downYaw != null) {
          let dY = skyRide.downYaw - skyRide.yaw;
          dY = Math.atan2(Math.sin(dY), Math.cos(dY));
          const w = 1 - skyRide.t;
          yawF += dY * (w * w * (3 - 2 * w));
        }
        skyRide.yawNow = yawF;
        const cp = Math.cos(pitch);
        _fwd.set(Math.sin(yawF) * cp, Math.sin(pitch), Math.cos(yawF) * cp);
        _right.crossVectors(_fwd, _up).normalize();
        _upv.crossVectors(_right, _fwd).normalize();
        _m.makeBasis(_right, _upv, _fwd.clone().negate());
        bird.quaternion.setFromRotationMatrix(_m);
        // 悬停段也显示：机位抬到 150m 后鸟只占画面 7% 高，落在中心，
        // 城堡在中心偏右 11%——不再互相遮挡，人和鸟就是这个视角的主体。
        bird.visible = true;
        speedMps = 0;                 // 悬停：速度读数、加速张角都归零
        if (skyRide.phase === 'down' && skyRide.t <= 0) {
          // 交接起点用上一帧的实际机位偏移：down 末镜头挂在鸟侧后方，
          // 方向随 yawF 走，不能拿「正上方」近似，否则混合第一帧会跳。
          skyExitRel.copy(camera.position).sub(bird.position);
          skyExitHeld = true;
          camAzSnap = true;
          const noRing = skyRide.noRing;
          skyRide = null;
          // 外圈世界升空俯瞰没并过线（起飞没碰航线时钟）：交还航线等于把
          // 鸟瞬移到一两公里外的主世界环上。「回到原位」改走就地缓降，
          // 落回起飞前的原位。悬停中已经按了降落/切视野的（相位不是 air）
          // 只交还，不重开一段。
          if (noRing && restPhase === 'air') beginLanding(t('收天'), 'castle', { inPlace: true });
        }
      }
      // 光柱是**远景**现象（见构造那段注释）：从正上方俯视时它们变成满屏
      // 斜白条，把整张地图切成几块。飞天悬停段收掉，收天途中就放回来。
      {
        // 侧移从 up 结束才开始渐入：上升段相机跟鸟正下（鸟在画心），
        // 悬停/下降段往北让出 62m，鸟落到画心下方、中心城堡露出来。
        const offGoal = skyRide && (skyRide.phase !== 'up' || skyRide.t > 0.55) ? 1 : 0;
        if (dt > 0) skyOffK += (offGoal - skyOffK) * (1 - Math.exp(-3 * dt));
        else skyOffK = offGoal;
        if (skyRide) skyOut = 1;
        else if (dt > 0) {
          skyOut += (0 - skyOut) * (1 - Math.exp(-2.2 * dt));
          if (skyOut < 2e-3) skyOut = 0;
        }
        const hideShaft = !!skyRide;   // 飞天全段（含 down）：俯视/下降时光柱是斜白条
        if (hideShaft !== shaftsHidden) {
          shaftsHidden = hideShaft;
          for (const m of shaftMeshes) m.visible = !hideShaft;
        }
      }

      // 世界半径边界，三段式：
      //   ① 软区（radius − edgeSoft 以内）：上一帧的外飞位移已被削 → 减速 + 提示；
      //   ② 硬边（r > radius）：推位置（越推越狠，读作软墙），**不抢玩家的转向键**；
      //   ③ 导流：只有没按转向键时，才在 1.2s 内渐入地把机头沿边带开。
      // 旧版越界就每帧往 driveYaw 里灌 ±0.55rad/s：头朝山笔直飞时左右完全对称，
      // 选边永远倒向同一侧，读起来就是「莫名其妙自己往左拐」，而且一起手就是满舵。
      if (dt > 0) {
        // 边界是「主圆 + 谷地圆」的并集：n/nz/over 全部取最近那条圆边。
        // 谷地那条边的文案单独一套——「群山」在谷里指的是围谷山墙。
        const e = edgeInfo(bird.position.x, bird.position.z);
        const soft = Math.min(TUNING.edgeSoft, TUNING.radius * 0.35);
        if (soft > 0 && e.over > -soft) {
          if (!edgeSoftShown) {
            edgeSoftShown = true;
            toast(e.valley ? t('谷外是更高的山 · 开始减速') : t('前面是群山 · 开始减速'));
          }
        } else if (edgeSoftShown && e.over < -soft - 150) {
          edgeSoftShown = false;               // 退回内圈才重新武装，贴边不反复弹
        }
        if (e.over > 0) {
          const over = e.over;
          edgeTrace.enter++; edgeTrace.r = +(Math.hypot(bird.position.x, bird.position.z)).toFixed(1); edgeTrace.kYaw = kYaw; edgeTrace.dt = +dt.toFixed(3);
          edgeContact += dt;
          // 回推只留「贴住」的量：越往外推得越狠，但每帧都吃 dt，是连续的力
          const back = Math.min(over, (6 + over) * dt);
          bird.position.x -= e.nx * back;
          bird.position.z -= e.nz * back;
          // 修正量写回世界偏移——只改这一帧的位置，下一帧又会从旧偏移重建出去
          driveOff.x -= e.nx * back;
          driveOff.z -= e.nz * back;
          // 导流：玩家按着 A/D 就一点都不管——操控权永远在玩家手里
          if (!kYaw && TUNING.edgeTurn > 0) {
            // 选转向：把当前速度方向试转 +0.1rad，哪边外指分量更小就往哪边转
            _edgeT.copy(_dirV).applyAxisAngle(_up, 0.1);
            const out0 = _dirV.x * e.nx + _dirV.z * e.nz;
            const out1 = _edgeT.x * e.nx + _edgeT.z * e.nz;
            const ramp = Math.min(1, edgeContact / 1.2);
            driveYaw += (out1 < out0 ? -1 : 1) * TUNING.edgeTurn * ramp * dt;
            turnIdle = 0;                      // 这是「被边界带着转」，不算闲置
            edgeTrace.turn++;
          } else {
            edgeTrace.skipYaw++;
          }
          if (!edgeShown) {
            edgeShown = true; edgeTrace.shown++;
            toast(e.valley ? (e.west ? t('到头了 · 秋谷外是更高的山')
                            : e.north ? t('到头了 · 湖庄外是更高的山')
                            : t('到头了 · 谷外是更高的山'))
                           : t('到头了 · 前面是群山'));
          }
        } else {
          edgeContact = 0;
          if (edgeShown && e.over < -220) {
            edgeShown = false;                 // 退回内圈才重新武装，贴着边界不反复弹
          }
        }
        // 进谷提示：首次深入谷地（越过高墙、看见湖与小镇）时报一次；
        // 西侧秋谷同理——越过西墙、望见丘顶白城堡时报一次。
        if (!valleyShown && Math.hypot(bird.position.x - BEYOND.x, bird.position.z - BEYOND.z) < 1350) {
          valleyShown = true;
          toast(t('翻过山脊 · 东湖村'));
        }
        if (!westShown && Math.hypot(bird.position.x - BEYOND_W.x, bird.position.z - BEYOND_W.z) < 1300) {
          westShown = true;
          toast(t('翻过山脊 · 茜色谷的白城堡'));
        }
        // 北侧湖庄：越过北墙、隔湖望见庄园别墅时报一次。
        if (!northShown && Math.hypot(bird.position.x - BEYOND_C.x, bird.position.z - BEYOND_C.z) < 1300) {
          northShown = true;
          toast(t('翻过山脊 · 北汀湖庄'));
        }
      }

      // ── 净空：山体 / 地形 / 城堡 ───────────────────────────────
      // 飞行边界放开到 3km 之后，航线会切进近山，而近山是独立的网格——
      // heightAt 里查不到它，「离地限位」那一套完全不管用。城堡同理：主堡屋顶
      // 322m，地形才 152m，落到「地形净空」上等于没有。三层各取一份余量，
      // 谁高听谁的，最后把鸟抬到最上面那层 + 余量。
      // 往上快、往下慢：抬起来是气流托着，落回去是滑翔，而不是一秒掉四百米。
      // 硬钳（直接把 y 设成山高）读起来是撞天花板，不做。
      //
      // 地形和城堡只在 air 相位套：起降是编排好的航线，台面就在院内、城墙内侧，
      // 按「地形 + 15m」抬会把降落顶回去。山体那一层照旧全程有效——降落航线
      // 是从当前位置现做的，也可能跨过山脚。
      {
        const px = bird.position.x, pz = bird.position.z;
        // 「这一列有多高的实体」：山体 / 地形 / 建筑三层取高 + 各自余量。
        // 前瞻和本帧都走这一个口径，别再各写一份。
        const needAt = (x, z) => {
          let n = ridgeAt(x, z) + TUNING.ridgeClear;
          if (restPhase === 'air') {
            n = Math.max(n,
              world.heightAt(x, z) + GROUND_CLEAR,
              castleTopAt(x, z) + TUNING.castleClear);
          }
          return n;
        };
        const needNow = needAt(px, pz);   // 本帧脚下这一列的真实需求（兜底只用它）
        let need = needNow;
        // 前瞻：抬升斜坡按 λ2.6 收敛，95% 要 ~1.2s；而快档换圈的地速能到
        // 600m/s——等脚底下出现屋顶再抬头，0.2s 已经飞进墙里了（实测从城堡圈
        // 点庭院圈，净空 −29m，直接从主堡穿过去）。所以按**本帧实际航向**
        // 往前看 1.2s 的路，取沿途最高的净空需求。这是所有障碍的通用前置，
        // 山脊、庄园、城堡走同一条路，不是给谁特判。
        // 速度用外层 speedMps（本帧已由驾驶段写完）；vDrv 是那个 if 块里的
        // 局部量，这里够不着。
        const spd = Math.max(speedMps, 1);
        for (let i = 1; i <= 4; i++) {
          const ahead = spd * 0.3 * i;
          need = Math.max(need, needAt(px + _dirV.x * ahead, pz + _dirV.z * ahead));
        }
        const want = Math.max(0, need - bird.position.y);
        if (dt > 0) {
          const lam = want > terrLift ? 2.6 : 0.9;
          const prev = terrLift;
          terrLift += (want - terrLift) * (1 - Math.exp(-lam * dt));
          terrLiftV = (terrLift - prev) / dt;
        } else {
          terrLift = want;      // 截图路径：状态必须仍然是 t 的纯函数
          terrLiftV = 0;
        }
        // 兜底：真低于净空了（轮廓突变、掉帧、瞬移）就直接托住。
        // 穿模一次都不允许——宁可这一帧被气流顶一下，也不许从墙里穿过去。
        //
        // **兜底只看当前列 needNow，不看前瞻 need**。前瞻是 4 个点抽样，
        // 在 220m/s 下探到 67~268m 外——那一带的山脊一旦被采样命中，need
        // 一帧能从 261 跳到 337。拿它兜底等于「远处有山就把自己瞬移到山顶」：
        // 实测 terrLift 0.5 → 75.7m/帧、鸟身单帧升 75m，同一帧 terrLiftV
        // 冲到数千 m/s，下面的抬头项被顶满 0.26rad——第一视角里就是整幅
        // 画面「噌」地抖一下（用户报的「积攒一会抖一下」，15° 级）。
        // 提前量本来就靠上面 λ2.6 的指数斜坡（95% ≈1.2s，正好是前瞻窗），
        // 前瞻命中的那一刻不需要瞬移，只要开始往上爬。兜底只管真穿模。
        if (restPhase === 'air') {
          const deficit = bird.position.y + terrLift - needNow;
          if (deficit < 0) {
            terrLift -= deficit;
            terrLiftV = Math.max(terrLiftV, 0);
          }
        }
        bird.position.y += terrLift;
        // 被山托着爬升时抬一点机头。只位移不抬头，读起来是坐电梯。
        // 抬头角走一次低通（时间常数 ~0.12s）：terrLiftV 是逐帧位移的导数，
        // want 一突变就能冲到几百 m/s，直接 ×0.006 就是单帧 14.9°（0.26rad
        // 上限）——第一视角下整幅画面抽一下。参考 pov-ride-world：那边没有
        // 任何一处把导数直接映射成相机/载具角度，yaw/lean/FOV 全是
        // 「目标 + Math.min(1, dt*k) 低通」，这里补上同一道。
        const climbWant = terrLiftV > 0.5 ? Math.min(0.26, terrLiftV * 0.006) : 0;
        if (dt > 0) {
          climbPitch += (climbWant - climbPitch) * (1 - Math.exp(-8 * dt));
        } else {
          climbPitch = climbWant;   // 截图路径：状态必须仍是 t 的纯函数
        }
        if (climbPitch > 1e-4) bird.rotateX(climbPitch);
      }

      // ── 起降 ──────────────────────────────────────────────────
      // 这里先记下这一帧的「空中位姿」：起飞的终点就是它。
      // flightT 在落地期间冻结，所以它是个常量，不会在过渡中漂。
      _airPos.copy(bird.position);
      _airQ.copy(bird.quaternion);
      restW = 0;
      if (dt > 0 && (restPhase === 'descend' || restPhase === 'ascend')) {
        // 长按加速这一段：进度按倍率走，松手 ~0.3s 滑回默认速度（restBoost
        // 平滑回 0），不是一下松开就顿住。用平滑值而不是 boost 本身——
        // boost 是「点鸟」那个瞬时量，直接乘会让镜头一帧跳 1+boostMul 倍。
        // 键盘前推（W / ↑）同义：起降过渡里方向键本来没有驾驶语义，玩家
        // 想催快就是按住 W / 上箭头；之前这一段只认鼠标按住和触屏长按，
        // 键按到松手都没反应（用户实感：「方向盘上的向上箭头和 W 没效果」）。
        const restThr = boostHold || keys.has('fwd');
        restBoost += ((restThr ? 1 : 0) - restBoost) * (1 - Math.exp(-6 * dt));
        restK = Math.min(1, restK + (dt / restDur) * (1 + restBoost * TUNING.boostMul));
        // 环境音读的空速：这一段就是曲线自己的速度（含加速），不写死巡航值。
        speedMps = (restLen / Math.max(restDur, 1e-3)) * (1 + restBoost * TUNING.boostMul);
      }
      if (restPhase === 'descend') {
        // 过渡期间位置由航线接管：侧飞偏移要同时从鸟和机位上退掉，
        // 不然机位还带着一段 stale 的横移，画面会歪着落下来
        _lat.set(0, 0, 0); steer = 0;
        const s = restK;                       // 曲线按弧长采样 = 匀速，落地才稳
        _path.at(s, _rp);
        _path.tangent(s, _rt);
        _path.tangent(Math.min(1, s + 0.012), _rt2);
        bird.position.copy(_rp);
        // 朝向取切线。旧版是「位置走直线、姿态 slerp 到终点朝向」，
        // 速度方向和机头差着 180°，读出来就是倒着退下去。
        _fwd.copy(_rt).normalize();
        _right.crossVectors(_fwd, _up).normalize();
        _upv.crossVectors(_right, _fwd).normalize();
        _m.makeBasis(_right, _upv, _fwd.clone().negate());
        bird.quaternion.setFromRotationMatrix(_m);
        // 压坡：与巡航段同一套「切线叉乘」判据，只是系数按环绕半径重新标定——
        // 环绕一圈的曲率只有掠过城堡时的十分之一，用 90 会一路压满。
        const turnR = _rt.z * _rt2.x - _rt.x * _rt2.z;
        bird.rotateZ(THREE.MathUtils.clamp(turnR * 14, -0.45, 0.45));
        // 拉平：最后 15% 抬头，触地时已经是 18° 仰角
        bird.rotateX(_s01((s - 0.85) / 0.15) * 0.32);
        // 最后 6% 把姿态并回「站定」那个朝向，触地不跳。
        // _landQ 在两种落脚方式下都指向本次的站位朝向（默认 = 台面朝向）。
        if (s > 0.94) bird.quaternion.slerp(_landQ, _s01((s - 0.94) / 0.06));
        // 机位不在进场途中切基向。它要一直跟着鸟的机头，直到触地那一刻——
        // 在离地 100m 处就把「落地机位」的固定朝向混进来，等于换了一台
        // 卡在城墙内侧、对着主堡的摄影机：塔楼会横切画面，鸟跟城堡糊在一起。
        // 触地之后再花 0.8s 把机位摆正（下面 ground 分支），那才是它该出现的时候。
        restW = restWStart;
        // 进场曲线自己只管「最后几米伸腿收翼」；从起飞段接进来时可能已经
        // 收了一半，上半截再留一条从 restFrom* 衰减的路，换相那帧不跳。
        legW = Math.max(restFromLeg * (1 - _s01(s / 0.08)), _s01((s - 0.80) / 0.13));
        foldW = Math.max(restFromFold * (1 - _s01(s / 0.10)), _s01((s - 0.93) / 0.07));
        if (restK >= 1) {
          groundT0 = t;
          // 每次落地重新接：上一轮走过哪、机头朝哪，都不带进这一次。
          groundManual = false; groundWalkInit = false;
          groundStride = 0; groundStrideW = 0;
          // 机位方位也一样：groundCamAz 挂着上一处地面（主世界台面/院子）
          // 的罗盘方位，圈外落地时它能把镜头钉在偏离机头 97~149° 的方向上
          //（城堡正好出画）。置 null 让 10350 按本次 azG 重新接。
          groundCamAz = null;
          setRest('ground', 1);
          // 手机上只有左手摇杆：说「方向键」等于没说，还让人去找键盘
          toast(MOBILE
            ? t('休息中 · 左指拖走路 · 点它叫它起飞')
            : t('休息中 · 方向键走路 · 点它叫它起飞'));
        }
      } else if (restPhase === 'ground') {
        // 落地相机的基向是「架好的摄影机」：不跟鸟的朝向走，永远对着主堡。
        // 但**第一帧必须接住俯冲末段的朝向**——空气段每帧都会把 _fwd 改回航线
        // 切线，这里要是直接写 _gFwd，俯冲时的向下分量（45°）会在触地一帧内
        // 被抹平，机位跳十米。用进入 ground 那一刻记下的 _restFwd 起步，
        // 剩下的 5° 由 restW 的 1.5s 斜坡慢慢并到 _gFwd。
        _fwd.copy(_restFwd);
        _right.crossVectors(_fwd, _gUp).normalize();
        _upv.crossVectors(_right, _fwd).normalize();
        // 小范围散步：台面上一个极慢的椭圆环，机头朝切线。
        // 半径 5×3.4 刚好在落地圈里，走多久都掉不下台面。
        // 没按键时它必须是 t 的纯函数——落地状态下截图也得是确定的一帧。
        // 圆弧用 2.5s 渐入：触地那一刻鸟正好在台心，直接套椭圆会瞬移三米。
        const er = _s01((t - groundT0) / 2.5);
        // 方向键 = 走路。第一次按下的那一帧从当前站位接住（自动碎步走到哪
        // 就从哪起步），此后按 dt 积分；松手停在原地，不会再跳回椭圆上。
        // 键盘给 ±1；左拇指的摇杆给模拟量（竖 = 前后、横 = 左右），两路相加再夹住。
        // 自由视野不吃：同一套键在自由机位那支开的是**镜头**，人鸟钉在原地
        // 呼吸——「自由视角只控制我自己的观察空间」，不该顺带拖着地上的人鸟走。
        const mv = followCam ? THREE.MathUtils.clamp(
          (keys.has('fwd') ? 1 : 0) - (keys.has('back') ? 1 : 0) + touchLift, -1, 1) : 0;
        const ms = followCam ? THREE.MathUtils.clamp(
          (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0) + touchSteer, -1, 1) : 0;
        if ((mv || ms) && !groundWalkInit) {
          groundWalkInit = true;
          // 起点要取「上一帧站的位置」，不能读 bird.position：飞行块的积分每帧
          // 先跑一遍、把鸟写到航线上，到这儿读到的其实是几百米外的航线点
          // （旧版靠台面 7.4m 的硬钳把这个错点拉回来，所以一直没暴露）。
          // 没按键时两个分支的站位都是解析式：台面是小椭圆，草坡钉在落点。
          if (groundFree) {
            groundPos.copy(groundAnchor);
          } else {
            const w0 = t * 0.24;
            groundPos.set(PAD_POS.x + Math.cos(w0) * 4.2 * er, PAD_STAND,
              PAD_POS.z + Math.sin(w0) * 2.9 * er);
          }
          groundWalkYaw = groundFree ? groundYaw : Math.atan2(-_gFwd.x, -_gFwd.z);
        }
        if ((mv || ms) && groundWalkInit) groundManual = true;
        // 第一视角走路：A/D（和左拇指横推）是**转身**——这游戏里飞行也是
        // A/D 转向，走路按左右却只横移，读起来是脚下抹油（用户实感：
        // 「左右不扭头了，偏成平移」）。直接改机头朝向，相机 = 身体 +
        // 环顾偏移，于是视线跟着转过去；转身速率按 dt 积分，跟按住时长成正比。
        // 放在 groundWalkInit 之后：第一帧的朝向已经在上面接住了，别被覆盖。
        if (povCam && ms && dt > 0) {
          groundWalkYaw -= ms * POV_WALK_TURN * dt;   // +ms = 右转，yaw 减小
          groundWalkYaw = Math.atan2(Math.sin(groundWalkYaw), Math.cos(groundWalkYaw));
        }
        if (groundManual) {
          // 走路方向按**玩家看到的画面**定：W 往屏幕里走，D 往屏幕右走。
          // 台面机位不是严格沿 _gFwd 摆的（还有侧挂 8m 和 restW 斜坡），
          // 用 _gFwd 当「前」时实测 W 和屏幕中轴差 25°——按方向键走斜线。
          // 取相机的前向水平分量；相机基本不随走路转向，不会形成反馈。
          camera.getWorldDirection(_walkF);
          _walkF.y = 0;
          if (_walkF.lengthSq() < 1e-6) _walkF.set(_gFwd.x, 0, _gFwd.z);
          _walkF.normalize();
          _walkR.crossVectors(_walkF, _gUp).normalize();
          // 第一视角的左右已经在上面的转身里花掉了：这里再横移一次就是
          // 「一边转一边侧滑」。只留下前后。
          _walkDir.set(0, 0, 0).addScaledVector(_walkF, mv)
            .addScaledVector(_walkR, povCam ? 0 : ms);
          let moving = _walkDir.lengthSq() > 1e-6;
          if (moving) _walkDir.normalize();
          // 点「上鸟」但站得远：这里接管方向直接朝鸟走，到位自动完成上鸟
          // （写入端见 remount）。玩家一推方向键超过 0.35s 就交还控制权——
          // 遥控不能跟玩家抢摇杆；target 清了之后这段整体不再跑。
          let autoActive = false;
          if (autoMountTarget) {
            if (mv || ms) autoCancelT += dt; else autoCancelT = 0;
            if (autoCancelT > 0.35) {
              autoMountTarget = null;
              takeoffPending = false;   // 玩家自己接管了走路：排队中的起飞一起取消
              toast(t('已取消上鸟'));
            } else {
              // 跟随 waypoint(路网路径),最后一段=鸟本身;直线模式
              // path=null 目标恒为鸟。中间点 1.4m 内切换,最后段近即完成。
              let tgx = autoMountTarget.x, tgz = autoMountTarget.z, lastSeg = true;
              if (autoMountPath && autoMountIdx < autoMountPath.length - 1) {
                const wp = autoMountPath[autoMountIdx];
                if (Math.hypot(wp.x - groundPos.x, wp.z - groundPos.z) < 1.4) autoMountIdx++;
                const cur = autoMountPath[Math.min(autoMountIdx, autoMountPath.length - 1)];
                tgx = cur.x; tgz = cur.z;
                lastSeg = false;
              }
              const adx = tgx - groundPos.x;
              const adz = tgz - groundPos.z;
              const ad = Math.hypot(adx, adz);
              if (lastSeg && ad <= MOUNT_REACH * 0.85) {
                autoMountTarget = null;
                autoMountPath = null;
                moving = false;
                remount();
              } else if (ad > 0.2) {
                _walkDir.set(adx / ad, 0, adz / ad);
                moving = true;
                autoActive = true;
              } else {
                moving = false;   // waypoint 切换窗(1.4m 内):原地等一帧再取新点
              }
            }
          }
          if (dt > 0) {
            // 摇杆只推一半就走一半：方向被 normalize 掉了，速度得自己按幅度算
            const mag = autoActive ? 1 : Math.min(1, Math.hypot(mv, ms));
            const spd = TUNING.walkSpeed * mag
              * ((keys.has('fast') || walkFastHold) ? 2 : 1);
            const px0 = groundPos.x, pz0 = groundPos.z;
            if (moving) {
              groundPos.addScaledVector(_walkDir, spd * dt);
              if (groundFree) doorSnap(dt);
              let wantYaw = Math.atan2(-_walkDir.x, -_walkDir.z);
              // 第一视角：身体朝向跟**视线**走，不跟运动方向。
              // 跟运动方向是个正反馈：走路方向本来就取相机前方（_walkF），
              // 而相机朝向 = 身体朝向 + 环顾偏移；身体一转 → 相机跟着转 →
              // 走路方向又跟着转 → 再转。实测一记 60px 拖拽之后视角在 2 秒里
              // 自己又转掉 158° 还停不下来（98°→−60°），读作「稍微一按就
              // 扭头晃得厉害」。跟视线就收敛：身体去追相机，追到为止，相机
              // 方向不动。按 S 后退时视线不动，身体自然不翻，旧那圈 120°
              // 死区也就不用要了。
              if (povCam) wantYaw = groundWalkYaw + viewYawOff;
              let dyaw = wantYaw - groundWalkYaw;
              dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
              const yawPrev = groundWalkYaw;
              groundWalkYaw += dyaw * (1 - Math.exp(-7 * dt));
              // 身体替玩家转过去的那部分，从环顾偏移里扣掉：相机朝向 =
              // 身体 + 偏移，扣掉之后这一帧的相机**一动不动**，动的只有身体。
              // 不扣就是上面那个正反馈的另一半——身体转了，画面跟着一起转。
              if (povCam) {
                viewYawOff -= groundWalkYaw - yawPrev;
                if (viewYawOff > Math.PI) viewYawOff -= Math.PI * 2;
                else if (viewYawOff < -Math.PI) viewYawOff += Math.PI * 2;
              }
              groundStride += spd * dt * 1.4;
              groundStrideW = Math.min(1, groundStrideW + dt * 4);
            } else {
              groundStrideW = Math.max(0, groundStrideW - dt * 4);
            }
            // 边界与地面。
            // ① 就地落脚：以落点为圆心的活动圈（手感页「草地可走」），
            //    水里和城堡上不能站。
            // ② 台面落地：走出木板就下到院子里，可走范围是城堡基座与城墙
            //    之间的环形空地（见 YARD_WALK_IN/OUT）。超界只夹半径、不动
            //    角度——切向的分量照样走，贴着环带边缘推 W 会沿边滑行，
            //    而不是钉在原地。
            // 高度每帧按地面重取：草坡上走会自然高高低低，不会踩进土里。
            // 撞到挡路物（水里/城堡墩/井）时按单轴拆开再试一次：整步回退会
            // 「整个人钉住」，贴着塔楼墩推 S 明明还有切向可以去。这是
            // 平台跳跃游戏最常见的分轴滑动。
            if (groundFree) {
              const dx = groundPos.x - groundAnchor.x, dz = groundPos.z - groundAnchor.z;
              const d = Math.hypot(dx, dz);
              const walkLim = walkRangeK ?? TUNING.walkRange;
              if (d > walkLim) {
                groundPos.x = groundAnchor.x + (dx / d) * walkLim;
                groundPos.z = groundAnchor.z + (dz / d) * walkLim;
              }
              if (walkBlocked(groundPos.x, groundPos.z)) {
                const h = wallSlide(px0, pz0, _walkDir.x, _walkDir.z, spd * dt);
                groundPos.x = h[0]; groundPos.z = h[1];
              }
              // 上台基/进门是一级 0.6~0.8m 的台阶：一步跨过去会「弹」一下，
              // 差得多的按指数靠近（读成抬脚），坡地那种小起伏照旧直接贴。
              const yG = walkGroundAt(groundPos.x, groundPos.z) + STAND_OFF;
              if (Math.abs(yG - groundPos.y) > 0.3) {
                groundPos.y += (yG - groundPos.y) * (1 - Math.exp(-14 * dt));
                if (Math.abs(yG - groundPos.y) < 0.02) groundPos.y = yG;
              } else groundPos.y = yG;
              groundBaseY = groundPos.y;
            } else {
              let rr = Math.hypot(groundPos.x, groundPos.z);
              let rrC = THREE.MathUtils.clamp(rr, YARD_WALK_IN, YARD_WALK_OUT);
              if (rrC !== rr) {
                groundPos.x *= rrC / rr;
                groundPos.z *= rrC / rr;
              }
              if (walkBlocked(groundPos.x, groundPos.z)) {
                const h = wallSlide(px0, pz0, _walkDir.x, _walkDir.z, spd * dt);
                groundPos.x = h[0]; groundPos.z = h[1];
                rr = Math.hypot(groundPos.x, groundPos.z);
                rrC = THREE.MathUtils.clamp(rr, YARD_WALK_IN, YARD_WALK_OUT);
                if (rrC !== rr) {
                  groundPos.x *= rrC / rr;
                  groundPos.z *= rrC / rr;
                }
              }
              const onPad = Math.max(Math.abs(groundPos.x - PAD_POS.x),
                Math.abs(groundPos.z - PAD_POS.z)) <= PAD_DECK_HALF;
              // 上下台面有 1.35m 落差：直接切换高度是瞬移，按指数靠近
              // 让它读成「跨了一步」。λ=12 大约 0.25s 到位。
              const yWant = onPad ? PAD_STAND
                : walkGroundAt(groundPos.x, groundPos.z) + STAND_OFF;
              groundPos.y += (yWant - groundPos.y) * (1 - Math.exp(-12 * dt));
              if (Math.abs(yWant - groundPos.y) < 0.02) groundPos.y = yWant;
              groundBaseY = groundPos.y;
            }
            // 脚步：按**实际走过的距离**起步——顶着墙推 W 不动，就没有脚步。
            // 步频跟速度走但做了钳制：20m/s 时 0.32s 一步，不会变成一串蜂鸣。
            const stepD = Math.hypot(groundPos.x - px0, groundPos.z - pz0);
            const stepGap = THREE.MathUtils.clamp(0.95 - spd * 0.045, 0.32, 0.95);
            if (stepD > 0.02) {
              groundStepT += dt;
              if (groundStepT >= stepGap) {
                groundStepT = 0;
                groundStepFlip ^= 1;
                const onDeck = Math.max(Math.abs(groundPos.x - PAD_POS.x),
                  Math.abs(groundPos.z - PAD_POS.z)) <= PAD_DECK_HALF;
                window.__ambience?.step?.({
                  side: groundStepFlip ? 1 : -1,
                  k: Math.min(1, 0.4 + spd / 14),
                  wood: onDeck,
                });
              }
            } else {
              groundStepT = stepGap;   // 站住：下一步一迈腿就响
            }
            syncBookBtn();             // 站定/走动都要刷：按钮跟着「人在不在桌前」走
          }
          // 呼吸 bob：abs(sin) 在过零处速度不连续（坠-弹），16cm 幅度站
          // 草地上读成「海浪颠簸」。平滑正弦 + 5cm 才是站着喘气；走路
          // 的 stride 起伏保留（那是步伐，不是呼吸）
          const bob = (Math.sin(t * 2.1) * 0.5 + 0.5) * 0.05 * er
            + Math.abs(Math.sin(groundStride)) * 0.1 * groundStrideW;
          // 下鸟之后这套积分驱动的是人：鸟停在原地只保留自己的呼吸，
          // 人走在 groundPos 上——人的根在脚底，所以比 groundPos 低一个 STAND_OFF。
          // 人的手脚没有骨骼，走路的「在动」靠上下颠（0.6 倍鸟的幅度，
          // 两米高的人颠 10cm 已经很明显）。
          if (mounted) {
            bird.position.copy(groundPos);
            bird.position.y += bob;
          } else {
            walker.position.set(groundPos.x, groundPos.y - STAND_OFF + bob * 0.6, groundPos.z);
            walker.rotation.y = groundWalkYaw;
            // 鸟必须每帧钉回下鸟时那个位置：飞行块的积分每帧都先跑一遍，
            // 会把 bird.position 写到航线上（实测不钉就瞬移 776m 到航线点，
            // 顺便把「走近再上鸟」的距离判定一起废掉）。
            bird.position.set(birdPark.x,
              birdPark.y + (Math.sin(t * 2.1) * 0.5 + 0.5) * 0.05 * er, birdPark.z);
            // 姿态同理：飞行块每帧按航线摆机头，不钉住的话鸟会在原地
            // 慢慢转到「航线朝向」，看起来像它在等人。
            bird.quaternion.copy(birdParkQ);
            // 上下鸟的过场：rider 挂在世界坐标里走曲线，这期间不能让
            // 走路摆动去改它的手脚（会跟「踏出去」的姿态打架）。
            if (mountTween) updateMountTween(dt);
            else setRiderWalk(groundStride, groundStrideW);
          }
          _restE.set(0.05, groundWalkYaw, Math.sin(t * 0.9) * 0.03);
        } else if (groundFree) {
          // 就地落脚不散步：山是斜的，4.2×2.9 的椭圆一步就踩进土里。
          // 钉在落点上原地呼吸，朝向保持落地机头。
          bird.position.set(groundAnchor.x,
            groundAnchor.y + (Math.sin(t * 2.1) * 0.5 + 0.5) * 0.05 * er, groundAnchor.z);
          _restE.set(0.05, groundYaw, Math.sin(t * 0.9) * 0.03);
        } else {
          const w = t * 0.24;
          const wx = Math.cos(w) * 4.2 * er, wz = Math.sin(w) * 2.9 * er;
          bird.position.set(PAD_POS.x + wx,
            PAD_STAND + (Math.sin(t * 2.1) * 0.5 + 0.5) * 0.05 * er, PAD_POS.z + wz);
          // 本地 -Z 是机头：朝向取速度方向，它才像在「走」而不是在原地转
          _walkV.set(-Math.sin(w) * 4.2, 0, Math.cos(w) * 2.9).normalize();
          _restE.set(0.05, Math.atan2(-_walkV.x, -_walkV.z), Math.sin(t * 0.9) * 0.03);
        }
        // 人在地上走的时候，鸟是停着的：不能再按走路朝向转它，
        // 否则「人往哪走，鸟就在原地跟着转到哪」。
        if (mounted) bird.quaternion.setFromEuler(_restE);
        restW = _s01((t - groundT0) / 1.5);
        legW = 1; foldW = 1;
      } else if (restPhase === 'ascend') {
        _lat.set(0, 0, 0); steer = 0;
        // 起步 soft-in：前 18% 用二次曲线把速度从 0 拉到匀速，之后线性。
        // s 仍是弧长采样，只是「一离台面就满速直上」变成「先把自己抬起来，
        // 再稳步爬」；镜头随 s 走的几段斜坡也一起变柔。
        const RAMP = 0.18;
        const s = restK < RAMP
          ? (restK * restK / (2 * RAMP)) / (1 - RAMP / 2)
          : (restK - RAMP / 2) / (1 - RAMP / 2);
        _path.at(s, _rp);
        _path.tangent(Math.min(1, s + 0.012), _rt);
        _path.tangent(Math.min(1, s + 0.024), _rt2);
        bird.position.copy(_rp);
        _fwd.copy(_rt).normalize();
        _right.crossVectors(_fwd, _up);
        // 起飞第一段几乎是垂直的，叉乘会退化——用台面朝向兜底
        if (_right.lengthSq() < 1e-4) _right.crossVectors(_gFwd, _gUp);
        _right.normalize();
        _upv.crossVectors(_right, _fwd).normalize();
        _m.makeBasis(_right, _upv, _fwd.clone().negate());
        bird.quaternion.setFromRotationMatrix(_m);
        const turnR = _rt.z * _rt2.x - _rt.x * _rt2.z;
        bird.rotateZ(THREE.MathUtils.clamp(turnR * 14, -0.45, 0.45));
        // 起步的 30% 并回「站在台面上」的姿态：不然一离地机头就跳 180°
        if (s < 0.30) bird.quaternion.slerp(_restFromQ, _s01(1 - s / 0.30));
        // 机位从「落地那套 24m 挂距」拉回空中 40m 的速度跟着全程走：
        // 0.35 时前三分之一就拉完，画面读作「镜头猛拉远」；0.55 摊到
        // 一半航程上，鸟的上升和镜头的后退是同一件事。
        restW = THREE.MathUtils.lerp(restWStart, 0, _s01(s / 0.55));
        // 起点用换相那一刻的实际进度：正常起飞是 1（台面上收着翼伸着腿），
        // 取消降落拉起来的时候是 0（翅膀本来就张着）。
        legW = restFromLeg * (1 - _s01(s / 0.10));
        foldW = restFromFold * (1 - _s01(s / 0.14));
        if (restK >= 1) {
          setRest('air', 1);
          restW = 0; legW = 0; foldW = 0;
          // 「升空俯瞰」在交接这一帧转投飞天：此刻在航线汇入点上空，
          // startSkyRide 从这里继续拉到最高空悬停（悬停中心按最近世界圆心）。
          // 外圈世界起飞没并线（见 startTakeoff），记进 noRing——收天没有
          // 航线可回，交还时改走就地缓降。
          if (skyAfterTakeoff) { skyAfterTakeoff = false; startSkyRide(inOuterWorld()); }
          // 离地了就清掉就地落地那一套：下一次降落重新判定落点，
          // 别把上一处草地的坐标和机位朝向带进巡航。
          groundFree = false;
          groundBaseY = PAD_STAND;
          groundAnchor.copy(PAD_POS);
          _landQ.copy(_padQ);
          _groundFwd.copy(PERCH.fwd);
          _gFwd.copy(PERCH.fwd);
        }
      }

      // ── 翅膀 ──
      // 振幅压到 0.38：再大翼面会立起来，把身体和骑手整个挡住。
      // 相位让 t=4 落在大致展平的姿态上——那是主镜头的构图。
      // 基线抬到 0.26（≈15°上反角）：完全展平时追尾机位只看得到一片平板，
      // 上反角让两翼从背后读成 V 形，身体和骑手才不会全被翼面盖住。
      // 进场/离场不能一直按巡航的振幅扇：滑翔时翼几乎不动（贴着一片平板滑下来），
      // 触地前那两秒才猛扇几下刹车。频率不动、只动振幅——改频率会让相位跳一下。
      let flapMod = 1;
      if (restPhase === 'descend') flapMod = THREE.MathUtils.lerp(0.22, 1.3, _s01((restK - 0.74) / 0.14));
      else if (restPhase === 'ascend') flapMod = THREE.MathUtils.lerp(1.3, 0.9, _s01(restK / 0.35));
      const flap = Math.sin(t * 3.1) * 0.38 * flapMod + 0.26;
      const fold = Math.cos(t * 3.1) * 0.09;
      // 落地收翼。三个参数各管一件事，缺一个都不像：
      //   rotation.y（后掠）——翼尖指向尾巴，不然两片 7m 板会像伞一样撑在身侧；
      //   rotation.z（下沉）——翼面垂下来贴在身侧，不是平摊在台面上；
      //   rotation.x（扭转）——把翼面转成斜面，收起来的翅膀是「一叠」不是「一张」。
      // 后掠不能给到 73°：两翼会在尾巴上合拢成一张桌子，把身体和腿全挡在下面。
      // 比例放到 0.72——真实的收翼是折在腕关节上的，全长的一半才是露在外面的那截。
      const rk = foldW;
      const breath = Math.sin(t * 1.7) * 0.025;
      // 收翼的终点是「贴在背侧」不是「摊在地上」：早先 z 给 −0.25（往下垂），
      // 翼尖落到膝下、两片翼面横铺开，从后侧看身体被翼面盖住一半（用户截图
      // 「降落时翅膀被遮盖」）。现在 z 反过来往上抬（右 +0.55 / 左 −0.55），
      // 翼面沿体侧立起来收进背线；后掠收到 0.86，翼尖不会在尾巴上合拢成桌子。
      wingR.rotation.x = 0.35 * rk;
      wingR.rotation.y = THREE.MathUtils.lerp(-0.14 + fold, -0.86, rk);
      wingR.rotation.z = THREE.MathUtils.lerp(flap, 0.55 + breath, rk);
      wingL.rotation.x = 0.35 * rk;
      wingL.rotation.y = THREE.MathUtils.lerp(0.14 - fold, 0.86, rk);
      wingL.rotation.z = THREE.MathUtils.lerp(-flap, -0.55 - breath, rk);
      const ws = THREE.MathUtils.lerp(1, 0.62, rk);
      wingR.scale.setScalar(ws);
      wingL.scale.set(-ws, ws, ws);
      // 腿：飞行时收在腹下（1.05 ≈ 水平后收），落地撑直。
      // 少了这一下，鸟会像「站在两根不存在的柱子上」。
      // 伸腿比收翼早：鸟是先把脚递到前面去迎地面，再折翅膀。
      if (legW > 0.001) {
        // 地面手动走路时两腿交替前后摆：没有这一下，4m/s 的位移配的是
        // 两条钉死的腿，读起来像在冰面上滑。权重 groundStrideW 跟着起停淡入淡出。
        const stride = groundStrideW > 0.001 ? Math.sin(groundStride) * 0.3 * groundStrideW : 0;
        for (let i = 0; i < birdLegs.length; i++) {
          birdLegs[i].rotation.x = THREE.MathUtils.lerp(1.05, 0.10, legW)
            + (i % 2 ? -stride : stride);
        }
      } else if (birdLegs.length) {
        birdLegs[0].rotation.x = 1.05;
        birdLegs[1].rotation.x = 1.05;
      }

      // ── 鸟头 ──
      // 慢速左右张望：主镜头下 t=4 约 0.9rad，喙正好侧向剪影
      if (headPivot) headPivot.rotation.y = 0.55 + Math.sin(t * 0.42) * 0.34;
      if (headPivot) headPivot.rotation.z = Math.sin(t * 0.31 + 1.1) * 0.07;

      // ── 骑手 ──
      updateScarf(t);
      updateSkirtHem(t);
      if (hairStrandsRef) {
        // 马尾是挂在耳后的两束，风一吹主要往两侧甩——只动 rotation.x
        // 会变成两条前后点头的虫子。
        for (const h of hairStrandsRef) {
          // 摆动加在 mount 的局部欧拉角上（默认 0），基线由四元数定死
          h.mesh.rotation.z = Math.sin(t * 4.6 + h.phase) * 0.16;
          h.mesh.rotation.x = -Math.sin(t * 3.7 + h.phase * 1.4) * 0.09;
        }
      }

      // ── 鸟群扇翅 ──
      for (const b of flockBirds) {
        const f = Math.sin(t * 6.2 + b.phase) * 0.85;
        const sy = Math.sin(f) * 0.55;
        for (let i = 0; i < b.pos.count; i++) b.pos.setY(i, b.oy[i] + b.ax[i] * sy);
        b.pos.needsUpdate = true;
      }

      // ── 风车 ──
      for (let i = 0; i < windmills.length; i++) {
        windmills[i].rotation.z = -t * (i ? 0.42 : 0.58);
      }

      // ── 旗 ──
      for (const f of flags) {
        f.mesh.rotation.y = Math.sin(t * 2.1 + f.phase) * 0.28;
        f.mesh.rotation.z = Math.sin(t * 3.0 + f.phase) * 0.10;
        f.mesh.position.y = f.base.y + Math.sin(t * 2.6 + f.phase) * 0.25 * f.s;
      }
      // 起降架的三角旗：频率比城头那几面快一点，才算「空地上的风」
      PERCH.flag.rotation.y = Math.sin(t * 1.9) * 0.42;
      PERCH.flag.rotation.z = Math.sin(t * 2.7 + 0.6) * 0.12;

      // ── 相机 ──
      // 挂在鸟的正后方。这条路成立的前提是航线本身「朝城堡飞」——
      // 相机与切线平行，所以只有航线指向城堡时，城堡才落在鸟的背后。
      // 略向右 3 个单位错开正中，得到 3/4 后侧视角，翼面和身体不会互相重叠。
      if (skyRide) {
        // 飞天：俯视半径 ≈ tan(fov/2) × 机位高度，92° + 2950m 正好把 r≈3km
        // 的五环和环绕的群山收成一圈。三阶段统一「鸟正上方 camUp 米」：
        // hold 时鸟钉在 SKY 中心，所以跟鸟就是钉中心；up/down 同距跟随，
        // 鸟永远在画心，收天全程看得见它一路落下去。
        // 用 rotation 而不是 lookAt：正下看时视线与默认 up 平行，lookAt 退化。
        // 绕 X 转 −90° 让屏幕上方对应 −Z（北），和总览俯视图同一口径。
        // 离开地面/回到地面时镜头挂在鸟侧后方 42m —— 正下看只能看到鸟背，
        // 仰头冲天、低头俯冲这两个姿态全被压扁成轮廓；挂到侧后方才读得出来。
        // 升到顶/刚开始收天这一段再滑到正上方做俯视全图。k 是「俯视程度」，
        // 和鸟位置共用同一条 smoothstep，两个方向的截图路径都是 t 的纯函数。
        const e = skyRide.t * skyRide.t * (3 - 2 * skyRide.t);
        // up 段用 e³：前 2/3 挂在鸟后上方平视——鸟仰头朝天的姿态、背后整片
        // 天空才是「冲天」；早点升到正上方就只剩俯视地图了。末段才快拉到
        // 正上方接住 hold。down 段反过来用 e：先看全图，再随俯冲跟下来。
        const k = skyRide.phase === 'hold' ? 1 : (skyRide.phase === 'up' ? e * e * e : e);
        const yawF = skyRide.yawNow != null ? skyRide.yawNow : skyRide.yaw;
        const back = SKY.back * (1 - k);
        const high = SKY.backUp + (SKY.camUp - SKY.backUp) * k;
        camera.position.set(
          bird.position.x - Math.sin(yawF) * back,
          bird.position.y + high,
          bird.position.z - Math.cos(yawF) * back + SKY.off * skyOffK,
        );
        if (skyRide.phase === 'up' && skyRide.enterRel) {
          const w = 1 - _s01(e / 0.35);
          if (w > 1e-3) {
            _skyFrom.copy(bird.position).add(skyRide.enterRel);
            camera.position.lerp(_skyFrom, w);
          }
        }
        // 视线：k=0 看鸟（侧后方追随），k=1 看鸟下方 200m 的地面（正下俯视），
        // 用 k² 让下压集中在后段。这里写 YXZ 欧拉而不是 lookAt：正下看时
        // lookAt 与默认 up 平行会退化，而且欧拉写死的「画面上 = 北」全段一致，
        // 从俯视切到斜视、再切回巡航时画面不会翻 180°。
        _skyLook.set(bird.position.x, bird.position.y - 200 * k * k, bird.position.z);
        _skyDir.copy(_skyLook).sub(camera.position).normalize();
        camera.rotation.set(
          Math.asin(THREE.MathUtils.clamp(_skyDir.y, -1, 1)),
          Math.atan2(-_skyDir.x, -_skyDir.z), 0, 'YXZ');
      } else if (debugOrbit) {
        // 调试盘旋：圆心固定，相机按固定角速度绕圈，视线永远落在圆心上方
        // 的看点上。dt=0（截图路径）不推进，画面仍是 t 的纯函数。
        if (dt > 0) debugOrbit.a += dt * debugOrbit.speed;
        camera.position.set(
          debugOrbit.cx + Math.cos(debugOrbit.a) * debugOrbit.r,
          debugOrbit.y,
          debugOrbit.cz + Math.sin(debugOrbit.a) * debugOrbit.r,
        );
        camera.lookAt(debugOrbit.lookX, debugOrbit.lookY, debugOrbit.lookZ);
      } else if (followCam) {
        // 镜头主体：默认是鸟。下鸟之后换成站在地上的人——用 +STAND_OFF 把
        // 人的脚底抬到「鸟原点」那个高度口径，机位的高度和挂距一套参数
        // 原样复用，不用为人在另调一套构图。
        _camFocus.copy(bird.position);
        if (!mounted && restPhase === 'ground') {
          if (mountTween) {
            // 过场中 rider 正在鞍座和地面之间移动：直接取它的世界位置，
            // 镜头跟着人一路下来，不会在半空中从鸟身上硬切到落点。
            rider.getWorldPosition(_camTmp);
            _camTmp.y += PERSON_EYE - WALK_FEET;
            _camFocus.copy(_camTmp);
          } else {
            _camFocus.set(walker.position.x, walker.position.y + PERSON_EYE, walker.position.z);
          }
        }
        // 机位基：空中沿航线（与原来逐像素一致），落地切到「固定朝向」。
        // 鸟在院子里会转圈，相机要是跟着它的机头转，画面就成了绕着鸟公转；
        // 落地之后该是「一架架好的摄影机」，只跟位置不跟朝向。
        _gRight.crossVectors(_gFwd, _gUp).normalize();
        // 方位角**跟航向走**（追尾机位），只往城堡那侧偏 17°。
        // 早先为了让城堡常驻画框，机位锁在「城堡→鸟」径向——代价是机位
        // 一直在侧着看，读者看不到「鸟往哪飞」，画面背景常常只剩远山。
        // 现在改回追尾：视线顺着鸟的机头，背景就是它要飞进去的地方。
        // 三条纪律不能丢：
        //   ① 起飞第一段航线近乎竖直，切线水平分量只剩 0.57，方位角是噪声
        //      （曾实测交班单帧机位横移 34m）。所以按水平分量长度在
        //      azG（地面罗盘方位）与航向之间混：hl < 0.45 纯 azG。
        //   ② 机头偏角要算进去——driveYaw 已经让鸟转身，机位不跟就等于
        //      鸟横着飞，掉头时更会变成「镜头看着它飞远」。
        //   ③ 侧偏用 sin(差角)：城堡在正前/正后时偏置归零，侧对时最大。
        //      这样既能把村庄带进画框，又不会在城堡绕到背后时突然翻边。
        // 仰角仍按 restW 在「航线切线」与「台面朝向」之间混，只钳上侧 22°：
        // 再陡的爬升也不会把机位甩到鸟正下方，下侧不钳，俯冲段的机位形状
        // （diveW 摊平）保持原样。
        const azG = Math.atan2(-_gFwd.x, -_gFwd.z);
        const elF = Math.asin(THREE.MathUtils.clamp(_fwd.y, -1, 1));
        const elG = Math.asin(THREE.MathUtils.clamp(_gFwd.y, -1, 1));
        const el = Math.min(elF + (elG - elF) * restW, 0.38);  // 0.38rad ≈ 22°
        // 地面：停着时是架好的固定机位（方位 azG，不跟鸟的机头转——鸟在台面
        // 上会自己转圈，跟航向就成了绕着鸟公转）；但只要玩家自己在走，镜头
        // 就该绕到行走方向背后——「固定后方跟随」要的是追尾，不是把相机钉死
        // 在一个罗盘方位上。停下后停在当前方位，不弹回 azG（弹回去像被拽一把）。
        const groundW = restPhase === 'ground' ? 1 : 0;
        if (groundW && groundStrideW > 0.05) {
          if (groundCamAz === null) groundCamAz = azG;
          // 追尾要追的是**屏幕中轴**，不是机位方位。原来按「侧挂 16m /
          // 挂距 24m → 偏 34°」推常数偏角，只对台面那套机位成立：人一进
          // 屋，房间把挂距压到 7m 上下，偏角立刻对不上，追尾永远差一截，
          // 而走路方向是按相机前向算的——闭环把偏差一直续上，镜头在屋里
          // 原地打转、人也跟着满屋乱窜，读作「进屋就走不出去」。
          // 改成直接用上一帧实拍的前向做误差：屏幕中轴该对准行走方向，
          // 偏差多大就补多大，任何挂距/侧挂配置下都自洽。
          const fwdAz = Math.atan2(_walkF.x, _walkF.z);
          const wantAz = Math.atan2(_walkDir.x, _walkDir.z);
          let dW = wantAz - fwdAz;
          dW = Math.atan2(Math.sin(dW), Math.cos(dW));
          // 差角超过 ~100°（按 S 倒退）不追：镜头留在原地看它朝自己走来，
          // 比甩 180° 自然。限速 1.4rad/s → 压着 A/D 走出来的是一道弧，
          // 不是原地打转（移动方向按相机算，追尾会把这个偏差一直续上）。
          const chase = 1 - _s01((Math.abs(dW) - 1.7) / 0.5);
          const step = THREE.MathUtils.clamp(
            dW * (1 - Math.exp(-4 * dt)) * chase, -1.4 * dt, 1.4 * dt);
          groundCamAz += step;
        }
        const hl = Math.hypot(_fwd.x, _fwd.z);
        // 再来一道**高度闸**：鸟还在院墙里时（起降台到塔尖有 55m），机位必须
        // 留在 azG 那一侧——院里的鸟被塔楼挡住，镜头跟着航向转过去就是
        // 「看着一座城堡、鸟没了」。高过塔尖之后才允许并到航向。
        const hw = (1 - groundW) * _s01((hl - 0.45) / 0.30)
          * _s01((bird.position.y - groundBaseY) / 55);
        // 航迹方位（不含机头偏角）：起飞段的切线方位会在 hl 门限附近一帧翻
        // 110°，实测机位瞬移 71m。所以这一项**只给它限速平滑**，手动机头偏角
        // 不参与平滑（否则按键转向会拖泥带水）。
        let dH = Math.atan2(-_fwd.x, -_fwd.z) - azG;
        dH = Math.atan2(Math.sin(dH), Math.cos(dH));
        // 地面这一支用追尾方位（没接过就是固定机位 azG）；空中照旧 azG+航迹。
        const azGround = groundW ? (groundCamAz === null ? azG : groundCamAz) : azG;
        const azBaseGoal = azGround + dH * hw;
        if (dt <= 0 || camAzS === null || camAzSnap) {
          // 收天时鸟刚转身朝落点，交还后机头又回到航线切线——方位差着近
          // 180°，按 149°/s 平滑过去，镜头会绕着鸟扫半圈、中途贴到 14m。
          // 交接这一刻直接对齐，剩下的位置差由 skyOut 混合直线滑完。
          camAzSnap = false;
          camAzS = azBaseGoal;          // 截图路径：方位必须是 t 的纯函数
        } else {
          const d = Math.atan2(Math.sin(azBaseGoal - camAzS), Math.cos(azBaseGoal - camAzS));
          const step = THREE.MathUtils.clamp(
            d * (1 - Math.exp(-9 * dt)), -2.6 * dt, 2.6 * dt);  // ≤149°/s
          camAzS += step;
        }
        // 机头偏角按 hw 加权：起飞竖直段机位还钉在 azG 上，转头不该带着它甩
        let az = camAzS - (driveYaw + steer * 0.008) * hw;
        {
          // 侧偏朝城堡：dC 是「城堡方向」相对机位方位的差角
          let dC = Math.atan2(bird.position.x, bird.position.z) - az;
          dC = Math.atan2(Math.sin(dC), Math.cos(dC));
          az += CAM_SIDE * Math.sin(dC) * (1 - groundW) * (1 - restW);
        }
        const ce = Math.cos(el);
        _camFwd.set(-Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce);
        _camUp.copy(_up).lerp(_gUp, restW).normalize();
        // 必须正交化：机位 = 鸟 − camFwd·back + camUp·high，up 只要带一丝沿视线的
        // 分量，就会被 back 一起放大。俯冲时视线下压 45°，世界 up 与视线夹角 135°，
        // 14m 的 up 里有 10m 顺着视线往后——挂距实测 51m；而俯冲末段 `diveW>0`
        // 那段又把 _camUp 重算出垂直版本，于是 `restK` 一过 0.84，机位一帧收回 13m。
        // 那不是「俯冲的强调」，是一帧瞬移。
        _camRight.crossVectors(_camFwd, _camUp).normalize();
        _camUp.crossVectors(_camRight, _camFwd).normalize();
        // 落地后机位收短并压低：庭院只有 100m 见方，40m 的后退位快贴到城墙了；
        // 高度也不能照搬——14m 高看下去全是台面，主堡和天空全被挤出画框。
        //
        // 最后那 16% 的俯冲段要单独处理，两件事：
        //   1) 方向摊平——切线是 45° 往下的，机位照着切线挂就等于挂到城墙
        //      雉堞的高度上，塔顶横切画面。只保留方位角（往哪个方向进院子），
        //      仰角自己定，摄影机不跟着扎下去；
        //   2) 退 18m、升 10m——从「贴着塔顶」拉到「越过矮墙看整个庭院」。
        // 触地之后再花 1.5s 把机位收回来（ground 分支的 restW 斜坡）。
        // 触地之后 diveW 不能立刻归零：它在俯冲末段已经推到 1（机位退了 18m、
        // 升了 10m），而 restW 要 1.5s 才爬到 1——中间这一帧机位会瞬间掉 20m。
        // 让它和 restW 用同一条斜坡收，交接就是连续的。
        const diveW = restPhase === 'descend'
          ? _s01((restK - 0.84) / 0.16)
          : restPhase === 'ground' ? 1 - _s01((t - groundT0) / 1.5) : 0;
        if (diveW > 0) {
          _camFwd.y *= (1 - 0.85 * diveW);
          _camFwd.normalize();
          _camUp.crossVectors(_camRight, _camFwd).normalize();
        }
        // 触地前把「俯冲加长」和那 40m 后退**一起**收回。
        // 之前只收 diveW、40m 一直挂到 restW 爬到 1 才收到 24：可鸟停在台面
        // 上时它离城堡轴心只有 104m，机位在它外侧 40m 就是 r=144~153——
        // 城墙正好在 r≈150、高 152~191，落地后那一秒画面整屏是墙的背面
        // （实测 cam r=153.0 / y=190.6，雉堞顶 191，一条暗缝是墙板拼缝）。
        // 现在用 tuck 在最后 12% 航程把机位收到落地位形：鸟 r=150 那一帧
        // 机位在 r≈183、y≈217（城墙外侧、雉堞顶之上），进院子后才落到 r=128。
        // 只有 descend/ground 用 tuck：air 和 ascend 必须保持原来的 40−16·restW，
        // 否则巡航那 40m 的挂距、起飞那段由近到远的拉开全被它压成 24。
        const tuck = restPhase === 'ground' ? 1
          : restPhase === 'descend' ? _s01((restK - 0.88) / 0.12) : 0;
        // 加速时挂距拉长 7m：速度翻倍如果只在「地面跑得更快」上体现，
        // 坐着看只有背景变糊；机位退后一点点，画面里能读到「被甩在后面」。
        //
        // 起飞段单独按**爬升高度**拉挂距（24m → 40m），不用 restW：
        // restW 在航程 55% 就退完了，鸟才爬到一半、镜头已经退到底，
        // 读作「镜头把鸟甩开了」。按高度走，镜头是跟着鸟一起慢慢抬起来的，
        // 爬到 220m 才回到巡航那 40m，交接处数值连续。
        const backLift = restPhase === 'ascend'
          ? 24 + 16 * Math.max(
            _s01((bird.position.y - groundBaseY) / 220),
            // 矮处起飞（山脊/草地，爬升只有几十米）靠高度永远走不到 40：
            // 末段再按进度补一道，交接那一帧才不会从 26 跳回 40。
            _s01((restK - 0.55) / 0.45))
          : 40 - 16 * restW;
        const back = THREE.MathUtils.lerp(
          backLift + 18 * diveW + 7 * Math.max(0, driveThr - 1), 24, tuck);
        const high = restPhase === 'ground'
          // 圈外主景落地（groundLook）机位压到鸟上方 4m：8m 挂高把鸟压到
          // 俯角 17°，仰起的视线中心必然把它甩出画框下缘
          ? (groundLook ? 14 - 10 * restW : 14 - 6 * restW)
          : THREE.MathUtils.lerp(14 - 6 * restW + 10 * diveW, 14, tuck);
        // 画幅补偿：three 的 fov 是**竖直**的，横屏 16:9 与竖屏 0.85 的水平
        // 视角差 1.7 倍。实测同一只鸟（翼展 22m）在横屏占画宽 20%，竖屏就占
        // 34%——背景只剩两条边，「往前飞」没有可参照的地景窗口，读出来是
        // 「飞不动」。按画幅整体后退（back/high/side 同比缩，构图不变只是站远）。
        // 横屏 aspect ≥ 1.35 时 frameK = 1，桌面端构图一点不动。
        const frameK = THREE.MathUtils.clamp(1.35 / Math.min(camera.aspect || 1.78, 1.35), 1, 1.62);
        // 人在地上时整套挂距按 footK 缩：24m 挂距是给翼展 22m 的鸟定的。
        // 人形 1.74m 取 7.2m（0.30）——人在画幅里约占 1/4，门廊和院子还能带进画面。
        // 上下鸟的过场里从鸟的尺度平滑收到人的尺度，不在中途硬切。
        const personK = (!mounted && restPhase === 'ground')
          ? (mountTween ? _s01(mountTween.up ? 1 - mountTween.t : mountTween.t) : 1)
          : 0;
        const footK = 1 - 0.70 * personK;
        _camGoal
          .copy(_camFocus)
          .addScaledVector(_camFwd, -back * frameK * footK)
          .addScaledVector(_camUp, high * frameK * footK)
          .addScaledVector(_camRight, (8.0 + 8.0 * restW) * frameK * footK);

        // 手持感：两个不同周期的微小抖动，比单正弦更像呼吸。
        // 人在地上时跟着 footK 一起缩：11m 的机位配 0.55m 的抖动，
        // 人这个尺度上读成镜头在晃。
        _camGoal.x += (Math.sin(t * 0.63) * 0.55 + Math.sin(t * 1.47) * 0.22) * footK;
        _camGoal.y += Math.sin(t * 0.91 + 1.3) * 0.42 * footK;

        // 用户偏移：绕鸟做 yaw/pitch（默认视角已经不错，这里只是微调）
        // 停手 `lookBack` 秒后慢慢转回预设角：环顾是「临时看一眼」，
        // 不是改机位——不然松手后预设一直亮着、画面却停在别处。
        // 拖拽中（手指没抬）不衰减；`dt === 0` 的截图路径完全跳过，
        // 保证 ?shot&t=N 的确定性一点不受墙上时钟影响。
        if (dt > 0 && !dragging && TUNING.lookBack > 0 &&
          performance.now() - lastLookMs > TUNING.lookBack * 1000) {
          // λ 由「归位时长」换算：走到 95% 约 3τ，τ = 1/λ ⇒ λ = 3 / 时长。
          // 2s 对应 λ≈1.5，和原来写死的 1.6 基本一档；调长更像自然回眸。
          const k = 1 - Math.exp(-(3 / Math.max(0.2, TUNING.lookBackDur)) * dt);
          viewYawOff -= viewYawOff * k;
          viewPitch -= viewPitch * k;
          if (Math.abs(viewYawOff) < 2e-3) viewYawOff = 0;
          if (Math.abs(viewPitch) < 2e-3) viewPitch = 0;
        }
        _camGoal.sub(_camFocus);
        _camGoal.applyAxisAngle(_up, viewYaw + viewYawOff);
        _camGoal.applyAxisAngle(_right, viewPitch);
        _camGoal.add(_camFocus);

        // 侧滑时相机只跟 35%：鸟在画框里偏出去一点，侧飞才读得出来；
        // 全跟等于没发生，一点不跟又会把鸟甩出画面。
        // **只补点击这一路**：驾驶的横移不能补。机位是从 bird.position 推出来的，
        // 鸟已经带着 driveLat 走了，再补就等于让镜头额外侧移 90m——机位挂在鸟
        // 侧后方 45°、挂距从 42m 拉到 56m，鸟在画面里一下缩掉三分之一。
        _camGoal.addScaledVector(_right, steer * 0.35 * (1 - restW));

        // ── 地面：机位不许进院墙 / 不许埋进实体 ───────────────────
        // 院墙占位环 r=[139,161]（描边壳再往外一点），墙顶 191；八座角塔的
        // 占位圆还往院内伸到 r≈126。地面机位挂在鸟外侧 24m、侧挂 16m，鸟贴
        // 内圈走、贴外圈回头、或者走到角塔墩旁边，机位就被推进墙里——整屏
        // 墨紫，或者被下面的实体收法一路收进鸟身上（实测距离塌到 8m）。
        // 收法：**保持挂距、绕着鸟换方位**。理想机位不合法时，沿「以鸟为
        // 圆心、水平挂距 L 为半径」的圆左右各扫（2.5° 一步，最多 ±150°），
        // 找第一个既不进墙带、也不埋进实体的角——镜头绕半步看，比缩成特写
        // 或者糊屏好。理想位置本来就合法时一个像素都不动（默认构图不变）。
        // 墙带判据按鸟在哪一侧：鸟在院内 → 机位必须 r≤137；在墙外 → r≥178
        // （角塔占位最远到 174）。只在 ground 相位做：descend 有 tuck、
        // ascend 有专门的院墙收法。
        // 人站在地上 = 这套机位是给「人」的：判断机位埋没埋进实体时，脚下的
        // 高度口径必须换成 walkGroundAt（室内地坪），不能是 groundAt（含屋顶）。
        // 用 groundAt 的话，人走进主宅后「理想机位」有一半落在屋顶轮廓里，
        // 墙扫描把镜头绕着人甩到房子外面，房间夹取又把它拉回来——两套规则
        // 每帧拉锯，镜头在屋里三个机位之间乱跳（实测 fwd 在
        // (0.68,0.70)/(-0.89,0.41)/(-0.13,-0.96) 之间翻转），人也跟着乱走。
        const personNow = !mounted && restPhase === 'ground' && !mountTween;
        if (groundW) {
          const bx = _camFocus.x, bz = _camFocus.z;
          const br = Math.hypot(bx, bz);
          const dx = _camGoal.x - bx, dz = _camGoal.z - bz;
          const L = Math.hypot(dx, dz);
          const cy = _camGoal.y;
          // okAt 返回 [x, y, z]：y 是「允许的机位高度」。圈外丘坡落地的理想
          // 挂点常在上坡里（后方 24m + 抬高 8m 不够越过坡面）——原地抬到
          // 坡面上方保住方位与挂距，视线/构图才不歪；抬 30m 都出不来才算
          // 埋死（主世界城堡墙带，墙顶 191），那种才轮到绕圆扫方位。
          const okAt = (ang) => {
            const x = bx + Math.sin(ang) * L, z = bz + Math.cos(ang) * L;
            const r = Math.hypot(x, z);
            if (br < 136 ? r > 137 : r < 178) return null;
            const g = (personNow ? walkGroundAt(x, z) : groundAt(x, z)) + 1.6;
            const y = Math.max(cy, g);
            if (y - _camFocus.y >= 30) return null;
            return [x, y, z];
          };
          const want = Math.atan2(dx, dz);
          const wantHit = L > 0.5 ? okAt(want) : null;
          if (wantHit) {
            _camGoal.y = wantHit[1];      // 方位没动，只把埋进坡里的 y 抬出来
          } else if (L > 0.5) {
            let hit = null;
            for (let k = 1; k <= 60 && !hit; k++) {
              for (const s of [1, -1]) {
                const p = okAt(want + s * k * (Math.PI / 72));
                if (p) { hit = p; break; }
              }
            }
            if (hit) { _camGoal.x = hit[0]; _camGoal.y = hit[1]; _camGoal.z = hit[2]; }
          }
        }

        // ── 起飞段不许把机位挂到院墙外 ────────────────────────────
        // 鸟的起飞航线是往外走的（r 105→126），机位又是「鸟 + 24~40m 外推」，
        // 两下一加正好抵到院墙。实测 y≈178 那一帧相机离墙只剩 0.57m——而墙的
        // 描边是「反面渲染 + 放大 3.5%」的壳（150m 的环就是 5m 厚一层），相机
        // 一进这层壳，整屏就是墨紫，这就是「起飞蓝屏、卡顿闪烁」。
        // 收法：起飞段把「超出院子的那截半径」压到 12%，爬到塔尖之上
        // （y 240→285）再整个放开；压缩量按 restK 渐入，起飞第一帧不位移。
        if (restPhase === 'ascend' && !inOuterWorld()) {
          // 圈外世界不收:院墙(150)是主世界台面的坐标,外圈世界距原点
          // 5.2km+,整台收法会把机位从 4870 一把拽到 716——读作「起飞镜头
          // 先飞到主世界再跑回来」。外圈升空俯瞰是原地垂直拉起,机位本就
          // 贴着鸟,没有墙可穿。
          const rad = Math.hypot(_camGoal.x, _camGoal.z);
          if (rad > YARD_R) {
            const open = _s01((_camGoal.y - 240) / 45);
            const sq = _s01(restK / 0.12) * (1 - open);
            const rT = rad + (YARD_R + (rad - YARD_R) * 0.12 - rad) * sq;
            _camGoal.x *= rT / rad;
            _camGoal.z *= rT / rad;
          }
        }

        // ── 机位不许埋进实体 ────────────────────────────────────
        // 就地落脚可能落在院墙根或塔楼边：机位按「鸟后方 24m」外推正好
        // 推进墙里，整屏是描边壳的墨紫（实测落在 r≈130 时相机 r=152.6，
        // 墙在 150±5）。起飞那一路有专门的院墙收法，这一路只能通用处理：
        // 机位低于脚下实体（地形/山/建筑，groundAt 已合并三层）就沿
        // 「鸟→机位」连线二分收回来，收到出实体为止。
        // 室内换成 walkGroundAt（地坪而不是屋顶），否则人一进主宅就成了
        // 「机位在屋顶下 12m」——这一路会一路收到底。
        const camGround = personNow ? walkGroundAt : groundAt;
        if (_camGoal.y < camGround(_camGoal.x, _camGoal.z) + 1.2) {
          // **抬高优先于收短/绕圆**：圈外丘坡落地时，机位挂在鸟后方的上坡里，
          // 后面的绕圆扫描（墙带那套）会把它绕到侧向低地——机位一挪方位，
          // lookAt 视线跟着歪 90°，主景（丘顶城堡）正好出画。先试原地抬到
          // 坡面上方 1.6m：方位与挂距都保住，构图不歪。抬升超过 30m 说明
          // 是陡崖/高墙（主世界城堡墙带，墙顶 191），那种维持原绕圆/二分。
          const gLift = camGround(_camGoal.x, _camGoal.z) + 1.6;
          if (gLift - _camFocus.y < 30) {
            _camGoal.y = gLift;
          } else {
          // lo 从 0 起：鸟站的地方一定不在实体里（walkBlocked 保证的），
          // 拿 0.12 当起点会在「墙就在鸟背后 1m」时整个二分都落在实体里，
          // 最后收到 0.12——机位贴到鸟身上，整屏是鸟自己的描边墨紫。
          let lo = 0, hi = 1;
          for (let i = 0; i < 7; i++) {
            const m = (lo + hi) * 0.5;
            const x = _camFocus.x + (_camGoal.x - _camFocus.x) * m;
            const y = _camFocus.y + (_camGoal.y - _camFocus.y) * m;
            const z = _camFocus.z + (_camGoal.z - _camFocus.z) * m;
            if (y < camGround(x, z) + 1.2) hi = m; else lo = m;
          }
          _camGoal.sub(_camFocus).multiplyScalar(lo).add(_camFocus);
          }
        }
        // ── 庄园房间：机位跟着人进出屋子 ──────────────────────────
        // 主宅 1F、琴房、游戏厅、工坊现在都是空心的（四片墙 + 门洞），人能
        // 走进去。两件事：
        //   ① 人在屋外时，机位不许落进任何建筑轮廓——贴着房子回头走，
        //      7.2m 挂距正好把镜头塞进墙里，整屏是墙的内表面。沿
        //      「看点→机位」二分收到轮廓边上。
        //   ② 人在屋里时反过来：沿同一条线收到室内矩形（离墙 0.3m）与
        //      天花板（扣 0.35m）以下，挂距不够就自然缩短；最小留 1.2m，
        //      免得贴到人身上。
        // 进出门口按 roomW 渐入渐出（λ=7，约 0.14s）。
        // 只在「人站在地上」这套机位里做：飞过庄园上空时 focus 的 x/z 也在
        // 房间里，不挡住就会把飞行机位一起收掉。
        const est = world.estate;
        const room = (personNow && est?.roomAt)
          ? est.roomAt(_camFocus.x, _camFocus.z) : null;
        roomW += ((room ? 1 : 0) - roomW) * (1 - Math.exp(-7 * dt));
        if (roomW < 1e-3) roomW = 0;
        // 室内灯跟着人走：挂到「头顶偏高」的位置，屋里四壁和顶梁都在照亮范围里。
        // 位置用最后待过的房间，roomW 淡出时灯还留在原地，不会突然跳回原点。
        if (room) {
          roomLamp.position.set(_camFocus.x,
            Math.min(room.ceil - 1.0, room.floor + 2.2), _camFocus.z);
        }
        // 12 时灯离头顶只有半米，白衣服会直接爆成一片白（实测后背 255,250,216）；
        // 7 是在主宅和琴房各拍过对照的档位，屋里照样暖亮、衣服留得住细节。
        roomLamp.intensity = 7 * roomW;
        if (room && roomW > 1e-3) {
          const p0 = est.worldToSite(_camFocus.x, _camFocus.z);
          const p1 = est.worldToSite(_camGoal.x, _camGoal.z);
          let s = 1;
          // 线段从室内出发，c1 出界时算出撞边的那一点；c0 已在区间内。
          const cap = (a0, a1, c0, c1) => {
            if (Math.abs(c1 - c0) < 1e-6) return;
            const t = (THREE.MathUtils.clamp(c1, a0, a1) - c0) / (c1 - c0);
            if (t < s) s = t;
          };
          cap(room.x0 + 0.3, room.x1 - 0.3, p0.x, p1.x);
          cap(room.y0 + 0.3, room.y1 - 0.3, p0.y, p1.y);
          cap(room.floor + 1.0, room.ceil - 0.35, _camFocus.y, _camGoal.y);
          s = THREE.MathUtils.clamp(s, 0, 1);
          if (s < 1) s *= 0.94;
          const seg = _camGoal.distanceTo(_camFocus);
          if (seg > 1e-3) s = Math.max(s, Math.min(1, 1.2 / seg));
          _camClamp.copy(_camFocus).lerp(_camGoal, s);
          _camGoal.lerp(_camClamp, roomW);
        } else if (personNow && est?.floorAt
          && est.floorAt(_camFocus.x, _camFocus.z) == null
          && est.floorAt(_camGoal.x, _camGoal.z) != null) {
          let lo = 0, hi = 1;
          for (let i = 0; i < 7; i++) {
            const m = (lo + hi) * 0.5;
            const x = _camFocus.x + (_camGoal.x - _camFocus.x) * m;
            const z = _camFocus.z + (_camGoal.z - _camFocus.z) * m;
            if (est.floorAt(x, z) != null) hi = m; else lo = m;
          }
          _camGoal.sub(_camFocus).multiplyScalar(lo * 0.94).add(_camFocus);
        }

        // ── 人在地上时，机位不许钻进鸟里 ──────────────────────────
        // 鸟还停在原地、翼展 22m：人绕着它走一圈，机位就会从翅膀里穿过去
        // （实测 dCamBird=2.7，整屏是翅膀内侧的羽毛）。把停着的鸟当成一根
        // 竖着的圆柱，机位水平落进半径 5.5m 就沿「鸟→机位」推到柱面上；
        // 方向退化（正好在轴上）时用「鸟→人」的反方向兜底。
        if (footK < 1) {
          const dx = _camGoal.x - birdPark.x, dz = _camGoal.z - birdPark.z;
          const dh = Math.hypot(dx, dz);
          if (dh < 5.5) {
            let ux = dh > 0.4 ? dx / dh : 0, uz = dh > 0.4 ? dz / dh : 0;
            if (dh <= 0.4) {
              const wx = walker.position.x - birdPark.x, wz = walker.position.z - birdPark.z;
              const wl = Math.hypot(wx, wz);
              if (wl > 0.4) { ux = -wx / wl; uz = -wz / wl; } else { ux = 1; uz = 0; }
            }
            _camGoal.x = birdPark.x + ux * 5.5;
            _camGoal.z = birdPark.z + uz * 5.5;
          }
        }

        // 看点不能用「鸟与城堡在世界坐标里按比例插值」——两者相距四百多米，
        // 插值 5% 就是二十多米的位移，在三十米外的相机上等于几十度的视角跳变，
        // 鸟会直接被甩出画面。改成**两个归一化方向的线性混合**，偏移量是角度。
        // 城堡离得远时才往它那边偏一点（远看要把城堡留在画面里）；
        // 掠到城堡跟前就收掉偏置，否则相机会向下压、鸟被顶到画面顶端。
        // 看点用鸟的真实位置（不减掉上下浮动）：它该在画框里轻轻起伏，
        // 把 bob 也跟住等于把它熨平。
        _toBird.copy(_camFocus).sub(_camGoal).normalize();
        // 看点：圈外落地后从主世界焦点滑向本地的主景（groundLook，
        // buildDropRoute 记录的丘顶方向）——restW 0.25→0.75 渐入，
        // descend 期照旧用主世界焦点，触地摆正那段平滑转过去。
        const gw = groundLook ? _s01((restW - 0.25) / 0.5) : 0;
        _toCastle.subVectors(CASTLE_FOCUS, _camGoal);
        if (gw > 0) {
          _toCastle.x += (groundLook.x - CASTLE_FOCUS.x) * gw;
          _toCastle.y += (groundLook.y - CASTLE_FOCUS.y) * gw;
          _toCastle.z += (groundLook.z - CASTLE_FOCUS.z) * gw;
        }
        _toCastle.normalize();
        const dCastle = Math.hypot(_camFocus.x, _camFocus.z);
        const bias = 12 * THREE.MathUtils.clamp((dCastle - 260) / 380, 0, 1);
        _look.copy(_camGoal).addScaledVector(_toBird, 100).addScaledVector(_toCastle, bias);
        _look.y -= 2.0;
        // 圈外落地：看点直接滑向主景（groundLook = buildDropRoute 记的丘顶
        // 方向）。只靠上面 12 单位的 castle bias，在 340m 外抬不动 pitch，
        // 城堡会被近处坡线整个挡住；把看点钉到主景上，前景鸟、中景草坡、
        // 远景城堡同框。gw 与上面 _toCastle 的渐入共用一条 restW 斜坡。
        if (gw > 0 && groundLook) {
          _look.x += (groundLook.x - _look.x) * gw;
          _look.y += (groundLook.y - _look.y) * gw;
          _look.z += (groundLook.z - _look.z) * gw;
        }
        // 侧飞时视线往弯内偏 ≤6°：机位被城堡锁住、鸟又钉在正中，
        // 横移在画面上就只剩压坡一条线。偏这么一点，鸟会滑到画框一侧，
        // 「往哪边飞」才读得出来。符号实测：绕 +Y 正转 = 视线偏左 = 鸟偏右。
        const lookW = THREE.MathUtils.clamp(driveLatV / 140, -1, 1);
        if (Math.abs(lookW) > 1e-3) {
          _toBird.copy(_look).sub(_camGoal).normalize();
          _toBird.applyAxisAngle(_up, lookW * 0.13);
          _look.copy(_camGoal).addScaledVector(_toBird, 100);
        }
        // 升降同样要读数：机位硬挂在鸟身上，爬升时鸟在画面里一动不动，
        // 只有地面往下滑——远处 300m 高空那点位移读不出来。视线往上避开
        // 一点，鸟就升到画框上方、地平线沉下去，「在爬」一眼可见。
        // 读数用实测速率（liftRate），键盘和触控板才是同一套手感。
        const liftLook = THREE.MathUtils.clamp(liftRate / 220, -1, 1);
        if (Math.abs(liftLook) > 1e-3) {
          _toBird.copy(_look).sub(_camGoal).normalize();
          _toBird.applyAxisAngle(_right, -liftLook * 0.09);
          _look.copy(_camGoal).addScaledVector(_toBird, 100);
        }
        // 俯冲：视线跟着往下压 0.12rad（7°）。机位本身不跟——视线一压，
        // 地面就在画框里铺开、「要扎下去了」有了方向；机身抬头低头
        // 单独靠 bird.rotateX，两者分开才不像镜头被人推了一把。
        if (diveK > 1e-3) {
          _toBird.copy(_look).sub(_camGoal).normalize();
          _toBird.applyAxisAngle(_right, -diveK * 0.18);
          _look.copy(_camGoal).addScaledVector(_toBird, 100);
        }
        // 落地时把视点抬一点：站在台面上的鸟只有画面下三分之一，
        // 抬 7m 让它陪着主堡和天空一起入画
        // 抬视点同样是给「落地那只 22m 的鸟」定的：人在地上时按同一比例缩，
        // 否则镜头一直仰着看人头顶上方 12m 的天空，人被压到画框最下沿。
        _look.y += 12.0 * restW * footK * (1 - gw);

        // ── 抬头一拍 ────────────────────────────────────────────
        // 整圈只有一次：镜头抬到接近水平，太阳和云隙光扇才真正进画。
        // 不抬的时候太阳永远在画外 42~49°——天空 shader 的光扇再好也只是
        // 画面边缘的一小条。抬起来这一拍，鸟落到画框下沿、天光占上半屏，
        // 是这条片子里唯一的「大场面」。
        //
        // 用**环形高斯**而不是正弦：正弦段的两端有拐点，镜头会在进出时抖一下；
        // 高斯进出都是零斜率。宽度按环长算（sigma 0.045 ≈ 2.9 秒），
        // 峰位对齐太阳最正的那一段（u≈0.886，t≈48）。
        // 落地时 u 是冻结的，这个高斯会停在某个非零值上不动——乘 (1-restW) 关掉它，
        // 否则落地期间镜头会一直歪着一个固定的角度。
        const liftW = ((((u - 0.886) % 1) + 1.5) % 1) - 0.5;
        const lift = 0.24 * Math.exp(-(liftW * liftW) / (2 * 0.045 * 0.045)) * (1 - restW);
        if (lift > 1e-4) {
          _toBird.copy(_look).sub(_camGoal).normalize();
          _toBird.applyAxisAngle(_right, lift);   // 绕机体右轴「抬头」（符号实测：+ 才是抬头）
          _look.copy(_camGoal).addScaledVector(_toBird, 100);
        }

        if (povCam) {
          // 第一视角：眼位取 rider 的世界变换（人在鸟背上时自带俯仰/压坡，
          // 下鸟走路时只有航向）。quaternion 直接由 rider 姿态拼，
          // 不用 lookAt——压坡时的地平线倾斜是全画幅的，lookAt 会把滚转吃掉。
          // 上面的 _camGoal 照算不误：切回跟随时视角从当前位置接上，不跳。
          rider.updateWorldMatrix(true, false);
          _povEye.copy(POV_EYE_LOCAL);
          if (mounted) {
            // 抬高 / 后撤两根滑杆（设置页「镜头」）：跟随机位永远从真实眼位出发，
            // 不会因为调第一视角把机位也挪了。
            _povEye.x += POV_EYE_SIDE;
            _povEye.y += TUNING.povRise;
            _povEye.z += TUNING.povBack;
          }
          rider.localToWorld(_povEye);
          // 振翅起伏的减震：鸟在身下 ±0.9m 地浮，眼位全收就是每 4 秒一次的
          // 整幅画面升降（航线段才有这个 bob，落地/过场不扣）。
          if (mounted && restPhase === 'air') {
            _povEye.y -= flightBobY * (1 - POV_BOB_KEEP);
          }
          // 地面上（走路 / 站着）：眼位竖直补一道低通。脚下地面是逐帧贴采样点
          // 的（高差 0.3m 以内直接贴），再叠步幅起伏，相机原样抄下去就是整幅
          // 画面上下抖——实测相机竖直二阶差分 p50 37.8、跟随机位 3.1，12 倍。
          // **只滤竖直**：水平位移是玩家真在走，滤了就是拖影。
          if (!mounted || restPhase === 'ground') {
            if (dt > 0 && !povPoseReset) {
              povEyeYS += (_povEye.y - povEyeYS) * (1 - Math.exp(-POV_WALK_Y_RATE * dt));
            } else {
              povEyeYS = _povEye.y;   // 截图路径 / 刚切进来：直接到位
            }
            _povEye.y = povEyeYS;
          }
          camera.position.copy(_povEye);
          rider.getWorldQuaternion(_povQ);
          if (mounted) {
            // 拆 yaw/pitch/roll 重建姿态，做「骑手平衡」：roll 只留 35% 再慢拍
            // 跟随，pitch 原样（俯冲/爬升要跟着机头）。yaw 原样——眼睛要看
            // 飞行方向。低头/转头那些临时偏移在这之后叠，不受减震影响。
            _povEuler.setFromQuaternion(_povQ, 'YXZ');
            const targetRoll = _povEuler.z * POV_ROLL_KEEP;
            if (dt > 0 && !povPoseReset) {
              povRollS += (targetRoll - povRollS) * (1 - Math.exp(-POV_ROLL_RATE * dt));
            } else {
              povRollS = targetRoll;   // 截图路径 / 刚切进来：直接到位
            }
            _povEuler.z = povRollS;
            _povQ.setFromEuler(_povEuler);
          }
          // 整姿低通：航线切线是 512 点线性插值的，采样边界上的折点逐帧落到
          // 画面上。见 POV_POSE_RATE 的说明。dt=0 的截图路径直接到位，
          // 状态仍然是 t 的纯函数。角度差得远（刚切进来 / 换环瞬移）就对齐，
          // 不带着上一段姿态慢慢飘。
          if (dt > 0 && _povPoseRate > 0 && !povPoseReset) {
            if (_povQSm.angleTo(_povQ) > 0.8) _povQSm.copy(_povQ);
            else _povQSm.slerp(_povQ, 1 - Math.exp(-_povPoseRate * dt));
            _povQ.copy(_povQSm);
          } else {
            _povQSm.copy(_povQ);   // 截图路径 / 刚切进来：直接到位
          }
          povPoseReset = false;
          // 环顾只叠临时偏移：设置页那些「跟随机位」预设是绕鸟的公转角，
          // 在第一视角里没有意义，切进来必须是正前方。
          // 符号与跟随模式同一套：拖右 = 往左看，拖下 = 往下看。
          _povQYaw.setFromAxisAngle(_povYawAxis, viewYawOff);
          _povQPitch.setFromAxisAngle(_povPitchAxis, viewPitch);
          camera.quaternion.copy(_povQ).multiply(_povQYaw).multiply(_povQPitch);
        } else {
          camera.position.copy(_camGoal);
          if (skyOut > 2e-3) {
            // 收天交接：相机从「鸟正上方 150m 垂直向下看」滑回巡航机位，
            // 视线同步从正下转到鸟前方。不混合的话 down 走完那一帧机位
            // 从 150m 高直接砸到鸟背后 40m，读作被甩了一把。
            _skyFrom.copy(bird.position);
            if (skyExitHeld) _skyFrom.add(skyExitRel);
            else _skyFrom.y += SKY.camUp;
            _skyLook.set(bird.position.x, bird.position.y, bird.position.z);
            camera.position.lerp(_skyFrom, skyOut);
            _look.lerp(_skyLook, skyOut);
          }
          camera.lookAt(_look);
        }
      } else {
        // 自由视野：拖拽环顾，**驾驶键开镜头**——WASD 前后左右、QE 升降、Shift 加速。
        // 和开鸟是同一套手，不用再记「⌥ + 拖拽」：脱离跟随本来就是「我下来自己看」，
        // 键该跟着镜头走；鸟交给自动驾驶接着飞。⌥ + 拖拽 / 右键拖仍然可用（旧习惯）。
        if (dt > 0) {
          const mv = keys.has('fwd') - keys.has('back');
          const ms = keys.has('right') - keys.has('left');
          const mu = keys.has('up') - keys.has('down');
          if (mv || ms) {
            freeBasis();
            const sp = (keys.has('fast') ? 3.2 : 1) * 55 * dt;
            if (mv) freePos.addScaledVector(_panF, mv * sp);
            if (ms) freePos.addScaledVector(_panR, ms * sp);
          }
          if (mu) {
            // 升降单独长按加速：恒定的 55m/s 从巡航高度按到 6800 要近两分钟，
            // 读起来就是「按了没反应、到顶了」。同方向按住 2.5s 内速度平滑
            // 抬到 8 倍（440m/s），Shift 再 ×3.2；松开或换方向从 55 重新起算。
            freeLiftHold = mu === freeLiftDir ? freeLiftHold + dt : 0;
            freeLiftDir = mu;
            const r = Math.min(1, freeLiftHold / 2.5);
            const ramp = r * r * (3 - 2 * r);   // smoothstep：起步不突兀
            const sp = (keys.has('fast') ? 3.2 : 1) * 55 * (1 + 7 * ramp) * dt;
            freePos.y += mu * sp;
          } else {
            freeLiftHold = 0;
            freeLiftDir = 0;
          }
          // 钳制：钻到地形下面会看到一片空洞，飞出世界半径会看到边界。
          // y 下限是**脚下实体 + 1.5m**（地形 / 近山 / 建筑步行口径，水面兜底
          // 到海拔 1m）——旧版固定 freeMinY=90 是主世界海拔的数：圈外世界
          // 地面 20~150m，切自由视野瞬间镜头被顶到 90m 悬空，贴地推杆直接
          // 埋进丘体（画面全是地形内壁的灰绿斜面，用户实拍「卡这里动不了」）。
          // 余量取 1.5 不取 2：落地跟随机位贴地 1.6m，下限若是 +2，切过来
          // 第一帧就被顶起 0.4m——「切自由必须零突变」，切换瞬间一格都不能跳。
          // 最远半径同理：滑杆最大 4800，圈外世界 5200+ 起步——钳制圈
          // 小于切入半径时每帧都把镜头往回拽。取 max(滑杆, 切入半径)：
          // 调大即时生效，调小也不会把人拽死。
          freePos.y = THREE.MathUtils.clamp(freePos.y, Math.max(
            world.heightAt(freePos.x, freePos.z),
            ridgeAt(freePos.x, freePos.z),
            castleWalkAt(freePos.x, freePos.z),
            1,
          ) + 1.5, TUNING.freeMaxY);
          const fr = Math.hypot(freePos.x, freePos.z);
          const maxR = Math.max(TUNING.freeMaxR, freeR0);
          if (fr > maxR) {
            freePos.x *= maxR / fr;
            freePos.z *= maxR / fr;
          }
        }
        camera.position.copy(freePos);
        camera.rotation.set(freePitch, freeYaw, 0, 'YXZ');
      }

      // 自由机位能升到几千米：远裁剪面跟着相机高度放宽，否则地面先被裁掉，
      // 画面里剩一块圆形地面漂在天空球的云海色里——那道硬边一眼是穿帮。
      // 平时仍是 4200，只有升高才放宽，近景的深度精度不受影响。
      const farWant = Math.min(30000, Math.max(4200, camera.position.y * 2.0 + 1200));
      if (Math.abs(camera.far - farWant) > farWant * 0.02) {
        camera.far = farWant;
        camera.updateProjectionMatrix();
      }

      // ── 院子草高空撤绘 ──
      // 两个判据都是「整片草在这帧不可能被看见」，任一成立就关掉对象，
      // 这个 draw call 直接从提交列表里消失（几十万实例 × 4 顶点不再进
      // 顶点着色器）。判定参数全在 yardGrass.bound 里，与着色器同源。
      //   1) 圆盘最近距离 > far：着色器已经把每根草塌成退化三角形
      //   2) 相机高于最高草根 > cullAbove：着色器的高度带（120~200 那条
      //      在 yardGrass 里）此时也已经把每根草收成零高，撤掉零变化
      if (yardGrass) {
        const b = yardGrass.bound;
        const dh = Math.hypot(camera.position.x - b.x, camera.position.z - b.z);
        const dv = Math.max(0, camera.position.y - b.topY);
        yardGrass.mesh.visible =
          Math.hypot(Math.max(0, dh - b.r), dv) <= b.far && dv <= b.cullAbove;
      }

      // ── 景深 ──
      // 焦点锁鸟（主体永远清楚）。但滚轮拉长焦看地面时要收光圈：
      // 「放大看清村镇和城堡」是这条片子的硬需求，长焦下还压一档虚化，
      // 远处建筑就永远是一团糊——观察权和电影感在这里选观察权。
      if (ctx.pipeline) {
        const dp = ctx.pipeline.dofPass;
        if (skyRide) {
          // 飞天是「看全图」：地面在正下方近 3km，光圈收到几乎全清晰，
          // 不然整张地图被 CoC 糊成一块色斑。
          ctx.pipeline.setFocus(Math.max(4, camera.position.y));
          if (dp) ctx.pipeline.setAperture(3.6e-6 * 0.12);
        } else if (debugOrbit) {
          // 盘旋是「看房子」：焦点落在圆心的看点上，光圈收到几乎全清晰
          // （同自由视野）——房子正好在焦平面，其余也该看清。
          ctx.pipeline.setFocus(Math.max(4, Math.hypot(
            camera.position.x - debugOrbit.lookX,
            camera.position.y - debugOrbit.lookY,
            camera.position.z - debugOrbit.lookZ,
          )));
          if (dp) ctx.pipeline.setAperture(3.6e-6 * 0.12);
        } else if (povCam) {
          // 第一视角里没有「被拍的主体」：眼睛离鸟头/鸟背都是几米，
          // 按跟随那套焦点会把整片远山虚掉。焦点推远、光圈收到几乎全清晰，
          // 和自由视野同一档——看风景优先。
          ctx.pipeline.setFocus(300);
          if (dp) ctx.pipeline.setAperture(3.6e-6 * 0.12);
        } else if (followCam) {
          ctx.pipeline.setFocus(Math.max(4, camera.position.distanceTo(bird.position)));
          if (dp) {
            const zoomIn = THREE.MathUtils.clamp((TUNING.fovBase - camera.fov) / 22, 0, 1);
            // 用户可调的光圈按 f 值存：强度 ∝ 1/N（薄透镜的弥散圆），
            // 除以默认的 f/2.8 归到「1 = 标定档」。f/1 → 2.8 倍，f/22 → 0.13 倍。
            // 乘在这里而不是改管线配置——滑杆一动下一帧就生效，不用重建 pass。
            const fStop = THREE.MathUtils.clamp(TUNING.aperture ?? 2.8, 1, 22);
            ctx.pipeline.setAperture(3.6e-6 * (1 - zoomIn * 0.9) * (2.8 / fStop));
          }
        } else {
          // 自由视野里没有「主体」，焦点概念失效：焦点推远 + 光圈收到几乎全清晰，
          // 把「站在空中观察」这个用途做实。
          ctx.pipeline.setFocus(300);
          if (dp) ctx.pipeline.setAperture(3.6e-6 * 0.12);
        }
      }

      // ── 体积光强度 ──
      // 逆光才看得见光柱：镜头越接近「朝着太阳看」，散射越强。
      // 但不做全有全无——顺光时留三成，光柱是空气里的水汽，不是灯。
      camera.getWorldDirection(_shaftDir);
      const align = THREE.MathUtils.smoothstep(_shaftDir.dot(sunDir), -0.25, 0.62);
      for (let i = 0; i < shafts.length; i++) {
        shafts[i].uniforms.uAlign.value = 0.55 + 0.45 * align;
        shafts[i].uniforms.uTime.value = t;
      }

      // 接地影跟着的是「鸟的最终位置」，必须放在所有写 bird.position 的段之后
      updateContactShadow(dt);

      // 太阳跟着城堡（阴影相机要覆盖固定目标），但方向固定
      sun.target.position.set(0, 150, 0);
      sun.target.updateMatrixWorld();
      // 灯位必须每帧跟着 sunDir 重算：换光照（HUD / URL）时只改颜色和强度、
      // 不改灯位的话，漫反射与阴影仍指着旧太阳，画面会「金光照着午后的影子」。
      // 位置 = 方向 × 1400 + 固定抬升，围着城堡转。
      sun.position.copy(sunDir).multiplyScalar(1400).add(_SUN_OFFSET);
    }

    // ── 释放 ────────────────────────────────────────────────────
    function dispose() {
      if (ringBtnTimer) { clearInterval(ringBtnTimer); ringBtnTimer = 0; }
      const seenGeo = new Set();
      const seenMat = new Set();
      scene.traverse((o) => {
        if (o.geometry && !seenGeo.has(o.geometry)) {
          seenGeo.add(o.geometry);
          o.geometry.dispose();
        }
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) {
          if (seenMat.has(m)) continue;
          seenMat.add(m);
          m.dispose();
        }
      });
      RAMP.dispose();
      RAMP_M.dispose();
      skyMat.dispose();
      fx.dispose();
    }

    // bird 交给截图工具：人小得像指甲盖，验收脸只能把相机怼到跟前看。
    // hitRay / state 同理，是给 QA 验交互用的，主流程不读。
    // 画面设置里「院子草」的开关把手。设置面板那段在 build 闭包之外（只认
    // window），所以真正的建 / 拆挂在这里：开启时现场构建并接回主循环的
    // 高空撤绘判定（yardGrass 这个 let 就是判定读的那一个）。
    // `?nograss` 是排查用的强制关，优先级高于这个开关——真机单变量对照时
    // 不该被一次误点打开。
    window.__gfx = {
      // 读「想要什么」而不是「已经建好了没」：草现在晚首帧约 1.5s 才建，
      // 按 !!yardGrass 读会让这段窗口里的面板显示成「关」。
      get grass() { return DIAG.grass && GFX.grass; },
      setGrass(on) {
        // `?nograss` 在场上时这个开关不落地：连设置都不改，免得排查完回到
        // 正常链接才发现草被自己点开了（或者反过来怎么点都不出来）。
        if (!DIAG.grass) return !!yardGrass;
        GFX.grass = !!on;
        try { localStorage.setItem(GFX_KEY, JSON.stringify(GFX)); } catch { }
        if (GFX.grass) {
          if (!yardGrass) yardGrass = world.ensureYardGrass();
        } else {
          world.dropYardGrass();
          yardGrass = null;
        }
        return !!yardGrass;
      },
    };
    // ── 选圈调试入口（挂在性能角标里）────────────────────────────
    // 五条环：城堡草地圈 / 湖圈 / 大圈 / 庭院圈 / 超大圈。真机上地址栏加不了 `?ring=N`，
    // 而「钉在指定那条环上比帧率」只能靠现场点一下。走的是和随机游走
    // 完全同一条 startRingMorph —— 相位对齐、14~45s 平滑过渡、过渡中再点
    // 就排队（routePending），全部沿用。
    let ringBtnTimer = 0;
    const pickRingUI = (i) => {
      const to = THREE.MathUtils.clamp(Math.round(i), 0, RING_COUNT - 1);
      // 点了就锁：调试时「钉在这条环上」才成立，否则随机游走走完 1~3 圈
      // 就自己换走了。锁到再点「自动」为止（stepRoute ①② 都跳过）。
      ringLock = true;
      const name = ringShort[RING_SPECS[to].key];
      if (routeMorphing) {
        // 正在换圈时又点了另一条：排队，并说清楚现在排着谁
        routePending = to;
        routePendingFast = true;
        toast(`飞往 ${name} · 这一段换完就转`);
      } else if (to !== routeRing) {
        // 指定去某条环是「赶路」不是「游荡」：走快档（见 startRingMorph），
        // 起点就说清楚要几秒，不然十几秒的过渡看起来就是没反应
        startRingMorph(to, true);
        toast(`飞往 ${name} · 约 ${Math.max(1, Math.round(routeMorphSec))}s`);
      } else {
        toast(`已在 ${name} 上`);
      }
      routeLegEnd = Infinity;
      routePickArmed = false;
      return routeMorphing ? routeTarget : routeRing;
    };
    // 恢复随机游走：解锁并重新起算这一段的圈数（1~3 圈后自己挑下一条）
    const setRingAuto = () => {
      ringLock = false;
      routeLegEnd = flightT / lapSec + nextRouteSpan();
      routePickArmed = false;
      return true;
    };
    const ringShort = {
      castle: '城堡圈', lake: '湖圈', outer: '大圈', estate: '庭院圈', huge: '超大圈',
      schloss: '白城堡圈', eastvale: '东湖村圈', westglow: '茜色谷圈', northlake: '北汀湖庄圈',
    };
    window.__rings = {
      list: RING_SPECS.map((s, i) => ({ i, key: s.key, label: s.label })),
      // 过渡中报目标环（排队等落地的那条优先）：高亮的按钮就是鸟正飞向的那条
      get index() { return routePending >= 0 ? routePending : (routeMorphing ? routeTarget : routeRing); },
      get morphing() { return routeMorphing; },
      get locked() { return ringLock; },
      pick: pickRingUI,
      auto: setRingAuto,
    };
    if (ctx.perfHud?.addAction) {
      // 按钮顺序按外→内读：自动 / 超大圈 / 大圈 / 城堡圈 / 湖圈 / 庭院圈。
      // RING_SPECS 的顺序是索引（castle=0、lake=1、outer=2、estate=3、huge=4），
      // 不能动——它同时是航线数组的索引，精选路线里写的 ring 编号也按它。
      const BTN_ORDER = [4, 2, 0, 1, 3];
      const btns = [];
      const autoBtn = ctx.perfHud.addAction('自动', () => { setRingAuto(); syncRingBtns(); });
      for (const i of BTN_ORDER) {
        btns[i] = ctx.perfHud.addAction(
          ringShort[RING_SPECS[i].key] || RING_SPECS[i].label,
          () => { pickRingUI(i); syncRingBtns(); },
        );
      }
      // 高亮跟着实际所在环走：自动游走换完一圈、排队的那条落地，都要跟上。
      // 「自动」按钮单独表示是否在随机游走，和环高亮互不替代。
      // 借 400ms 的轻定时器而不是另接一套事件——三种状态变化全在 stepRoute
      // 里，逐处埋回调只会漏掉某一条路径。值没变时不碰 DOM。
      let shown = -2;
      let shownLock = null;
      const syncRingBtns = () => {
        // 环按钮亮着 = 「正钉在这条环上」，和「自动」互斥。原来自动游走走到
        // 哪条就把哪条点亮，会出现「大圈 + 自动」同时亮，读起来像两条规则
        // 打架；自动模式下游走的目标仍然由 window.__rings.index 给出。
        const cur = ringLock
          ? (routePending >= 0 ? routePending : (routeMorphing ? routeTarget : routeRing))
          : -1;
        if (cur !== shown) {
          shown = cur;
          btns.forEach((b, i) => b.setActive(i === cur));
        }
        if (ringLock !== shownLock) {
          shownLock = ringLock;
          autoBtn.setActive(!ringLock);
        }
      };
      syncRingBtns();
      ringBtnTimer = setInterval(syncRingBtns, 400);
    }
    // ── 盘旋调试入口（同一排按钮，跟在选圈后面）──────────────────
    // 四个圈：主宅 / 庭院 / 庄园 / 周边。点同一个再点一次退出；
    // 按钮的激活态以 startDebugOrbit 的返回值为准（没有庄园时点不动）。
    // 和选圈共用 perf.js 的 addAction 那一排，不另开一行——角标本来就小。
    ctx.perfHud?.setOrbitHandler((key) => {
      // 「飞天」是这一排里唯一的开关式按钮（其余是单选机位）：亮着 = 在高空，
      // 再点 = 收天回原位。一键两态，所以单独一支。
      if (key === 'sky') {
        if (!skyRide) {
          if (startSkyRide()) ctx.perfHud.setOrbitActive('sky');
        } else if (skyRide.phase !== 'down') {
          // 取消：按钮立刻灭（「不高亮」就是这一下），收天动画随后自己走完
          endSkyRide();
          ctx.perfHud.setOrbitActive(null);
        } else {
          // 收天途中又点 = 反悔，原地接着升回去（smoothstep 对称，接得上）
          skyRide.phase = 'up';
          skyRide.t = 1 - skyRide.t;
          ctx.perfHud.setOrbitActive('sky');
        }
        return;
      }
      // 选别的机位：先把飞天收掉，两个接管相机的模式不能叠
      endSkyRide();
      const active = startDebugOrbit(key);
      ctx.perfHud.setOrbitActive(active);
    });
    window.__world = world;
    // 庄园 QA 把手：园坐标进出、当前点位读数、直接空投。
    // 室内（enter/exit/door）属于 Phase 2，等有门可过时再补。
    window.__estate = {
      ...world.estate,
      state: () => ({
        onEstate: world.estate.contains(bird.position.x, bird.position.z, 0),
        blocked: world.estate.blocked(bird.position.x, bird.position.z),
        top: world.estate.topAt(bird.position.x, bird.position.z),
        ground: world.heightAt(bird.position.x, bird.position.z),
        clear: bird.position.y - groundAt(bird.position.x, bird.position.z),
      }),
      // 按园内坐标（SITE 局部米）空投到某点上空 h 米。落点不是 t 的纯函数，
      // 只给 QA 用，别写进截图脚本的定帧路径。
      teleportSite(sx, sy, h = 40) {
        const p = world.estate.siteToWorld(sx, sy);
        bird.position.set(p.x, world.heightAt(p.x, p.z) + h, p.z);
        return [p.x, p.z];
      },
    };
    // 季节 uniform 的对外把手：截图/调试可以直接推值，不必改代码等重编译
    window.__worldUniforms = world.uniforms;
    // 气候驱动器的对外把手。set 挂在这里而不是面板那段：面板代码在 build 里
    // 先跑，那时 __climate 还没创建，写在那里只会是一次空赋值。
    window.__climate = {
      driver: climate,
      set: setClimate,
      cycle: cycleClimate,
      get params() { return climate.params; },
    };

    // ── 开场模式 / 首次引导 / 飞行日志 ──────────────────────────
    // 三件事共用一份地标表：开场「去某地」的落点、日志里的途经地、护照邮戳。
    const windmillPos = (() => {
      const hub = world.windmills?.[0];
      if (!hub) return null;
      const v = new THREE.Vector3();
      hub.getWorldPosition(v);
      return { x: v.x, z: v.z };
    })();
    const places = makePlaces({
      lake: world.lake, siteCenter: SITE_CENTER, windmill: windmillPos,
      // 东湖村地标用镇中心不用谷心：谷心离小湖太近，按它找环点必命中
      // 湖缘过渡带，机头前方挑不出干地（restLen 5402 的回机场就是这么来的）。
      // northlake/westglow 同理用南岸/丘东正面锚，不用湖心/丘心（会落在
      // 丘顶平台、坡背面，看不到主景——见 world.js 的落点锚注释）。
      schloss: world.schloss, eastvale: world.valleyTown || world.valley,
      westglow: world.westFront || world.westhill,
      northlake: world.northShore || world.como,
    });

    // 「降落到」面板的选项从 places 动态渲染：城堡/庭院走起降 pad（庭院有
    // 固定进场航线），其余地标走环上就地落脚。预览图是各落点到达后的第一眼
    // （tools/landing-thumbs.mjs 批量生成，新地标要补拍）。
    {
      const padIds = new Set(['castle', 'estate']);
      const panel = document.getElementById('land-panel');
      panel?.querySelectorAll('.land-opt').forEach((el) => el.remove());
      for (const p of places) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'land-opt';
        if (padIds.has(p.id)) b.dataset.pad = p.id;
        else b.dataset.place = p.id;
        const img = document.createElement('img');
        img.src = `assets/landing/${p.id}.jpg?v=${VER}`;
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => { img.style.display = 'none'; };
        const txt = document.createElement('span');
        txt.className = 'land-txt';
        const name = document.createElement('b');
        name.textContent = p.label;
        const blurb = document.createElement('span');
        blurb.textContent = p.blurb;
        txt.append(name, blurb);
        b.append(img, txt);
        panel?.appendChild(b);
      }
    }

    const journal = createJournal();
    const journalUI = createJournalUI({ journal });
    const tracker = createTracker(journal, {
      places,
      // 降落不再自动弹结算卡：飞行是连续的事，卡片一弹就挡在画面前。
      // 记录照旧跑，想回看去设置 → 存档 → 今日点那一趟（见 journal-ui.js）。
      onLand: () => { journalUI.refresh(); },
    });

    // ?shot / ?nosplash / ?route / ?ring / ?pose 都是脚本与 QA 路径：
    // 不弹开场卡、不弹引导、也不记账。
    const introEnabled = !isCapture
      && !qpRoute
      && !qp.has('nosplash')
      && !qp.get('pose')
      && qp.get('ring') == null;

    const finishIntro = () => { tracker.arm(); intro.showGuide(); };
    const intro = createIntro({
      routes: CAPTURE_ROUTES.map((r) => ({
        id: r.id, name: r.name, blurb: r.blurb, climateLabel: climateLabel(r),
      })),
      places,
      ver: VER,
      enabled: introEnabled,
      onFree: finishIntro,
      onRoute: (r) => { jumpToRoute(r); finishIntro(); },
      onPlace: (p) => { jumpToPlace(p); finishIntro(); },
    });

    window.addEventListener('ride:splash-done', () => {
      // 同一标签页里第二次打开（或从水下回来）不再问，但记账要接着算。
      if (intro.maybeShow()) return;
      if (introEnabled) tracker.arm();
    });

    // 日志采样自己一条 rAF：不写进 update，就不受采集模式 / 录制锁帧影响。
    // dt 由时间戳现算；暂停、书房、切后台时由 __demo.halted 让路（页面隐藏
    // 时浏览器本来就会停 rAF）。
    let lastSampleMs = 0;
    const sampleLog = (ms) => {
      requestAnimationFrame(sampleLog);
      const dt = lastSampleMs ? (ms - lastSampleMs) / 1000 : 0;
      lastSampleMs = ms;
      const p = bird.position;
      tracker.tick({
        x: p.x, y: p.y, z: p.z,
        phase: restPhase,
        halted: !!window.__demo?.halted,
        climate: climate.params,
        dt,
      });
    };
    requestAnimationFrame(sampleLog);

    // QA 把手：不必真飞十几秒也能验结算卡与面板。
    window.__tour = {
      route: (id) => { const r = routeById(id); return r ? jumpToRoute(r) : false; },
      place: (id, opts = null) => {
        const p = places.find((x) => x.id === id);
        if (p && opts && 'hover' in opts) p.hover = !!opts.hover;
        return p ? jumpToPlace(p) : false;
      },
      places: () => places.map((p) => ({ ...p })),
    };
    window.__journal = {
      get state() { return tracker.state; },
      today: () => journal.todaySummary(),
      get passport() { return journal.passport; },
      refresh: () => journalUI.refresh(),
      openPanel: () => {
        window.__settings?.toggle?.(true);
        window.__settings?.setTab?.('archive');
      },
      closePanel: () => window.__settings?.toggle?.(false),
      simulateLanding: (o = {}) => {
        const out = journal.recordFlight({
          dist: o.dist ?? 3200,
          sec: o.sec ?? 420,
          maxAlt: o.maxAlt ?? 480,
          climate: o.climate ?? climate.params,
          places: o.places ?? ['castle'],
          stamps: o.stamps ?? [],
        });
        journalUI.showLanding(out);
        journalUI.refresh();
        return out;
      },
      clearAll: () => { journal.clearAll(); journalUI.refresh(); },
    };
    window.__intro = {
      get state() { return { open: intro.open, guideVisible: intro.guideVisible }; },
      open: () => intro.openGate(),
      close: () => intro.close(),
      guide: () => intro.showGuide(),
    };
    document.getElementById('mode-btn')?.addEventListener('click', () => intro.openGate());

    return {
      update,
      dispose,
      uniforms: world.uniforms,
      bird,
      hitRay,
      // QA：近山的解析剖面（不给 UI 用）。净空是否成立靠它取样核对。
      ridgeAt,
      castleTopAt,
      // QA：走路姿态直调（冻结 update 后按相位摆手脚拍定帧，验收摆臂用）。
      rider, walker, setRiderWalk, setRiderPose,
      // QA：航线采样与控制点（俯视图标注 / 手动定制航线用）。
      rings, ringSpecs: RING_SPECS,
      // 开场模式用的摆位（不录制）：沿航线 / 去某地。
      tour: { route: jumpToRoute, place: jumpToPlace },
      state: () => ({
        boost, diveK, steer, steerV, elapsed, fov: camera.fov,
        followCam, povCam, freeYaw, freePitch, viewYaw, viewYawOff, viewPitch,
        restPhase, restK, restW, foldW, legW, flightT, lapSec, restLen, restDur,
        // 上/下鸟（QA 验这个状态机用）
        mounted, mounting: mountTween ? +mountTween.t.toFixed(2) : null,
        walkerPos: walker.visible ? walker.position.toArray() : null,
        restBoost, ascendOrigin, boostHold,
        turnDir, turnAge,
        driveYaw, driveLat, driveLatV, driveFwd, driveLift, liftV, liftRate, driveThr,
        // QA：边界状态机读数（软区提示武装 / 硬边接触秒数 / 导流是否该接管）
        edgeDbg: { contact: +edgeContact.toFixed(2), soft: edgeSoftShown, hard: edgeShown,
          idle: +turnIdle.toFixed(2), ...edgeTrace },
        // 触屏：收翅档位 / 生效倍率 / 左手模拟量 / 盘旋状态（QA 验手势用）
        glideGear, glideK, touchSteer, touchLift,
        orbit: orbit ? { a: orbit.a, R: orbit.R, age: orbit.age, v: orbit.v } : null,
        sky: skyRide ? { phase: skyRide.phase, t: +skyRide.t.toFixed(3) } : null,
        // 巡航选圈：routeRing→routeTarget 混到 routeW；QA 靠这几个数判断
        // 「有没有被硬拉回轨道」、换圈时是不是平滑过渡。
        routeRing, routeTarget, routeW, routeMorphing, routeLegEnd,
        // 角标里点过环之后就锁住（false = 正在随机游走）
        routeRingAuto: !ringLock,
        ringLabel: routeMorphing
        ? `${rings[routeRing].label}→${rings[routeTarget].label}`
        : rings[routeRing].label,
        // 松手接环的判据：鸟到各环最近点的水平距离（就是换过去要横着漂
        // 多远）。和 pickRingByRadius 同一套语义。QA 靠它核对「飞远了是不是
        // 真的会接大圈」。
        ringGap: rings.map((ring) => {
          let d = Infinity;
          for (let k = 0; k < 64; k++) {
            ringSample(ring, k / 64, _pickP, null);
            const dd = Math.hypot(_pickP.x - bird.position.x, _pickP.z - bird.position.z);
            if (dd < d) d = dd;
          }
          return d;
        }).map((d) => +d.toFixed(0)),
        downLim, liftBounce, tuning: TUNING,
        // 净空读数：terrLift 是被山托起来的高度，ridgeY 是脚下山面的上界，
        // r 是世界半径。三个数一起看就知道「是被边界挡住还是被山托着」。
        terrLift, ridgeY: ridgeAt(bird.position.x, bird.position.z), diveRoom,
        // 城堡占位：脚下这一列最高建筑的上表面（-1e9 = 不在城堡上）
        castleTop: castleTopAt(bird.position.x, bird.position.z),
        r: Math.hypot(bird.position.x, bird.position.z), y: bird.position.y,
        // 空速：环境音的驱动量，也让 QA 能核对「点鸟/油门是否真的提速」
        speed: speedMps,
        bankNow,
        pad: PERCH.pos.toArray(), padStand: PERCH.stand,
        // 就地落地：groundFree 表示这次落在草地上而不是起降台；
        // clearance 是脚下净空（地形/山体/城堡顶取最高，不含鸟自身高度）。
        groundFree,
        // 走路：起点锚、是否被方向键接管、脚底锚（QA 验「按住方向键到底有没有位移」）
        groundManual, groundPos: groundPos.toArray(),
        clearance: bird.position.y - groundAt(bird.position.x, bird.position.z),
        // 地面反射色（线性色彩空间）：QA 核对「飞过湖面/林梢时补光有没有跟着换」
        bounce: [_bounceCur.r, _bounceCur.g, _bounceCur.b].map((v) => +v.toFixed(3)),
        anchor: groundAnchor.toArray(),
        cam: camera.position.toArray(),
      }),
    };
  },
);

// ── 声音设置：总开关 / 配乐 / 环境音 / 音量 ───────────────────
// 状态存 localStorage：「关过一次」才算用户不要，进页默认全开。
// 三个开关各管一段，互不牵连：
//   master  = 全都静音（配乐与环境音一起停，但各自的开关键状态保留）
//   bgm     = 背景音乐 + 起降 cue
//   amb     = 风 / 雨 / 雪
// 环境音量不单独存——它就是手感参数里的 ambience，两个面板同改一个数。
// 配乐与环境音的音频实现分属后面两个闭包，这里只做状态 + 面板 + 广播。
{
  const KEY = 'ghibli-ride.sound.v2';
  // v1 把「点一下配乐按钮关掉」也写进了存储：那本来是这一次会话的临时开关，
  // 结果刷新后一直是静的——用户读到的是「默认配乐怎么关了」。v2 迁移时
  // 只带 master / amb / bgmVol，bgm 回到默认的「开」；以后照常记住。
  const OLD_KEY = 'ghibli-ride.sound.v1';
  // ui = 界面提示音（按钮 / 开关 / 页签 / 面板开合 / 滑杆），uiVol 单独调；
  // 它不受「环境音」「配乐」开关牵连，只听总开关——这是操作反馈，不是氛围声。
  const DEF = { master: true, bgm: true, amb: true, ui: true, bgmVol: 1, uiVol: 0.7 };
  const S = { ...DEF };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw);
      for (const k of Object.keys(DEF)) {
        if (typeof v[k] === typeof DEF[k]) S[k] = v[k];
      }
    } else {
      const old = localStorage.getItem(OLD_KEY);
      if (old) {
        const v = JSON.parse(old);
        for (const k of ['master', 'amb']) {
          if (typeof v[k] === typeof DEF[k]) S[k] = v[k];
        }
        if (typeof v.bgmVol === 'number') S.bgmVol = v.bgmVol;
        S.bgmVol = Math.min(1, Math.max(0, S.bgmVol));
        localStorage.setItem(KEY, JSON.stringify(S));
      }
    }
    S.bgmVol = Math.min(1, Math.max(0, S.bgmVol));
    S.uiVol = Math.min(1, Math.max(0, S.uiVol));
  } catch { /* 隐私模式：用默认值 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { } };

  const panel = document.getElementById('sound-panel');
  const btn = document.getElementById('settings-btn');
  // 构建号挂在面板标题右边：主屏 Web App 从后台恢复时不一定重新加载页面，
  // 报「没生效」之前先对一眼版本——和 index.html 里 main.js?v= 同源，不手写。
  {
    const tag = document.getElementById('build-tag');
    const src = document.querySelector('script[src*="main.js"]')?.getAttribute('src') || '';
    const m = /[?&]v=([\w.-]+)/.exec(src);
    if (tag && m) tag.textContent = t('自动记住 · {v}', { v: m[1] });
  }
  // 设置里五页（声音 / 视角 / 画面 / 手感 / 存档）。手感那一页的行由上面的
  // TUNE 块建好塞进来，这里只负责切 hidden——切 tab 不重建滑杆，也不丢当前
  // 拖动。画面页含录制；存档页里再分今日 / 护照 / 配置三个子页签。
  const tabs = {
    sound: document.getElementById('set-tab-sound'),
    tune: document.getElementById('set-tab-tune'),
    view: document.getElementById('set-tab-view'),
    gfx: document.getElementById('set-tab-gfx'),
    archive: document.getElementById('set-tab-archive'),
  };
  const panes = {
    sound: document.getElementById('set-pane-sound'),
    tune: document.getElementById('set-pane-tune'),
    view: document.getElementById('set-pane-view'),
    gfx: document.getElementById('set-pane-gfx'),
    archive: document.getElementById('set-pane-archive'),
  };
  // 存档页内层三页签。日志内容由 journal-ui 现画，配置区是静态骨架。
  const archiveTabs = {
    today: document.getElementById('ja-today'),
    pass: document.getElementById('ja-pass'),
    cfg: document.getElementById('ja-cfg'),
  };
  const archivePanes = {
    today: document.getElementById('j-today'),
    pass: document.getElementById('j-pass'),
    cfg: document.getElementById('j-cfg'),
  };
  let archiveTab = 'today';
  const setArchiveTab = (name) => {
    if (!archivePanes[name]) name = 'today';
    archiveTab = name;
    for (const k of Object.keys(archivePanes)) {
      const on = k === name;
      if (archivePanes[k]) archivePanes[k].hidden = !on;
      archiveTabs[k]?.classList.toggle('is-on', on);
      archiveTabs[k]?.setAttribute('aria-selected', String(on));
    }
    // 设置模块和飞行控制器不在同一层作用域：走 window 把手（__journal 在
    // controller 里挂上，含 refresh）。
    if (name !== 'cfg') window.__journal?.refresh?.();
  };
  for (const [k, el] of Object.entries(archiveTabs)) {
    el?.addEventListener('click', () => setArchiveTab(k));
  }
  // 主人翁形象（视角页最上一排）：四套配色 + 马尾长度，和机位预设同一套
  // view-opt 按钮皮，色点是发色/裙色拼的渐变圆点，一眼认出谁是谁。切换走
  // window 把手 __riderLook（controller 作用域里才有换材质的函数），选择写
  // localStorage——键与 controller 里启动读取的那处一致，两边不要各改各的。
  {
    const pane = panes.view;
    // 把手由 boot 回调里建骑手时挂上，晚于本模块执行——先查再听，谁先都接得上
    const buildLook = () => {
      const handle = window.__riderLook;
      if (!handle || !pane) return;
      const names = handle.list();
      const kEl = document.createElement('div');
      kEl.className = 'view-k';
      kEl.textContent = t('主人翁');
      const opts = document.createElement('div');
      opts.className = 'view-opts';
      opts.setAttribute('role', 'group');
      opts.setAttribute('aria-label', t('主人翁形象'));
      const btns = names.map((name, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'view-opt';
        b.dataset.look = String(i);
        const c = handle.colors(i);
        b.innerHTML = `<i aria-hidden="true" style="display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px;background:linear-gradient(135deg,#${c.hair} 50%,#${c.skirt} 50%)"></i>${name}`;
        opts.append(b);
        return b;
      });
      pane.prepend(opts);
      pane.prepend(kEl);
      const syncLook = () => {
        const cur = handle.get();
        for (const b of btns) b.classList.toggle('is-on', +b.dataset.look === cur);
      };
      for (const b of btns) {
        b.addEventListener('click', () => {
          handle.apply(+b.dataset.look);
          try { localStorage.setItem('ghibli-ride:rider-look', b.dataset.look); } catch { }
          syncLook();
        });
      }
      syncLook();
      // 面板每次打开都校一遍高亮：controller 启动也读了记忆值，两边不会漂
      btn?.addEventListener('click', syncLook);
    };
    if (window.__riderLook) buildLook();
    else window.addEventListener('ride:riderlook', buildLook, { once: true });
  }
  // 视角页的按钮：模式三档（跟随 / 第一视角 / 自由）+ 机位预设。点一下走
  // window 事件进机位控制器（那边才有 setFollow / setPov / viewYaw），
  // 这里只负责把「现在选中哪一档」点亮。
  const viewModeBtns = [...document.querySelectorAll('#set-pane-view [data-view]')];
  const viewYawBtns = [...document.querySelectorAll('#set-pane-view [data-yaw]')];
  const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const syncView = () => {
    const st = window.__demo?.controller?.state?.();
    if (!st) return;
    for (const b of viewModeBtns) {
      // follow / pov 都活在 followCam=true 这一支里，靠 povCam 再分。
      const on = b.dataset.view === 'free'
        ? !st.followCam
        : b.dataset.view === 'pov'
          ? st.followCam && st.povCam
          : st.followCam && !st.povCam;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    for (const b of viewYawBtns) {
      // 高亮的是**预设**（落盘的那层），不是合成角：拖拽环顾只动临时偏移，
      // 预设有没被改掉一眼就能看出来。第一视角不用公转预设，全部熄灭。
      const on = st.followCam && !st.povCam
        && Math.abs(wrapPi(st.viewYaw - +b.dataset.yaw)) < 0.1;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  for (const b of viewModeBtns) {
    b.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('ride:view', { detail: { mode: b.dataset.view } }));
      syncView();
    });
  }
  for (const b of viewYawBtns) {
    b.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('ride:view',
        { detail: { mode: 'follow', yaw: +b.dataset.yaw } }));
      syncView();
    });
  }
  // 截图 / 录屏页：键盘 P / P P 在手机上没有，这里给两颗按钮。
  // 状态只在录屏那一侧（window.__capture / 常驻条），按钮文字跟着
  // ride:capture 事件改——不自己存一份「开没开」。
  const capShot = document.getElementById('cap-shot');
  const capRec = document.getElementById('cap-rec');
  const capRoutes = document.getElementById('cap-routes');
  const syncCap = () => {
    const on = !!window.__capture?.recording;
    capRec?.classList.toggle('is-on', on);
    if (capRec) capRec.textContent = on ? t('停止录屏') : t('开始录屏');
    // 录屏 / 路线录制期间路线卡不可点：入口只有「停止」与 Esc。
    const busy = on || !!window.__capture?.locked;
    if (capRoutes) {
      for (const el of capRoutes.children) el.disabled = busy;
    }
  };
  // 落盘提示由截图那一侧自己弹（`截图已保存 · 文件名`），这里不重复弹
  capShot?.addEventListener('click', () => { window.__capture?.shot(); });
  capRec?.addEventListener('click', () => {
    const cap = window.__capture;
    if (!cap) return;
    if (cap.recording) cap.stop(); else cap.start();
    syncCap();
  });
  // 路线卡：数据来自 capture-routes.js，这里只负责长成按钮。点击后由
  // __capture.route 接管瞬移 / 倒计时 / 录制，面板会自己收起。
  if (capRoutes) {
    for (const r of CAPTURE_ROUTES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cap-route';
      b.dataset.route = r.id;
      b.setAttribute('aria-label', t('录制路线：{name}。{blurb}', { name: r.name, blurb: r.blurb }));
      const name = document.createElement('span');
      name.className = 'cap-route-name';
      name.textContent = r.name;
      const badge = document.createElement('span');
      badge.className = 'cap-route-badge';
      badge.textContent = `${routeDur(r)}s`;
      const blurb = document.createElement('span');
      blurb.className = 'cap-route-blurb';
      blurb.textContent = r.blurb;
      const cli = document.createElement('span');
      cli.className = 'cap-route-cli';
      cli.textContent = climateLabel(r);
      b.append(name, badge, blurb, cli);
      b.addEventListener('click', () => { window.__capture?.route?.(r.id); });
      capRoutes.append(b);
    }
  }
  addEventListener('ride:capture', syncCap);
  syncCap();

  let curTab = 'sound';
  // 声音页开着时给 body 打个标记：配乐那边据此暂停起降 ducking。用户正在拖
  // 音量条，得听见真实档位——落地巡航把音乐压到 16%，滑杆从 100% 拖到 20%
  // 几乎听不出区别，读到的就是「音量条没效果」。
  const syncDuck = () => {
    const on = !panel?.hidden && curTab === 'sound';
    if (document.body.classList.contains('sound-tuning') === on) return;
    document.body.classList.toggle('sound-tuning', on);
    window.dispatchEvent(new CustomEvent('ride:sound-change', { detail: { k: 'duck', v: on } }));
  };
  const setTab = (name) => {
    if (!panes[name]) name = 'sound';
    curTab = name;
    for (const k of Object.keys(panes)) {
      const on = k === name;
      if (panes[k]) panes[k].hidden = !on;
      tabs[k]?.classList.toggle('is-on', on);
      tabs[k]?.setAttribute('aria-selected', String(on));
    }
    if (name === 'view') syncView();
    if (name === 'gfx') { syncGfx(); syncCap(); }
    if (name === 'archive') setArchiveTab(archiveTab);
    syncDuck();
  };
  for (const [k, el] of Object.entries(tabs)) {
    el?.addEventListener('click', () => setTab(k));
  }
  setTab('sound');

  const sws = {
    master: document.getElementById('sw-master'),
    bgm: document.getElementById('sw-bgm'),
    amb: document.getElementById('sw-amb'),
    ui: document.getElementById('sw-ui'),
  };
  const volBgm = document.getElementById('vol-bgm');
  const volBgmV = document.getElementById('vol-bgm-v');
  const volAmb = document.getElementById('vol-amb');
  const volAmbV = document.getElementById('vol-amb-v');
  const volUi = document.getElementById('vol-ui');
  const volUiV = document.getElementById('vol-ui-v');
  const pct = (v) => `${Math.round(v * 100)}%`;
  const ambVol = () => window.__tuning?.get('ambience') ?? 0.55;
  // 开关的即时回声，和画面中央那条 .hud-mode 提示同一套（配乐那边也有一份）。
  // 关掉背景音乐之后风还在吹，用户读成「没关掉」——把「谁还在响」说出来。
  let sayT = 0;
  const say = (msg) => {
    const el = document.querySelector('.hud-mode');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(sayT);
    sayT = setTimeout(() => el.classList.remove('show'), 1700);
  };

  // 画面页：院子草。初值和落盘都在 main.js 顶部（GFX），这里只把开关画成
  // 当前状态、点击转给 __gfx——真正的建 / 拆在 build 闭包里，那段代码在
  // 这个块之外，只能走 window 把手。开启是**现场构建**（几百毫秒），
  // 关闭会连顶点缓冲一起释放，所以再开必须重建。
  const swGrass = document.getElementById('sw-grass');
  const syncGfx = () => { swGrass?.setAttribute('aria-checked', String(!!window.__gfx?.grass)); };
  swGrass?.addEventListener('click', () => {
    const on = !window.__gfx?.grass;
    window.__gfx?.setGrass(on);
    syncGfx();
    say(on ? t('院子草：开（贴地才看得见）') : t('院子草：关'));
  });
  syncGfx();

  const paint = () => {
    for (const [k, el] of Object.entries(sws)) el?.setAttribute('aria-checked', String(S[k]));
    if (volBgm) volBgm.value = String(S.bgmVol);
    if (volBgmV) volBgmV.textContent = pct(S.bgmVol);
    const av = ambVol();
    if (volAmb) volAmb.value = String(av);
    if (volAmbV) volAmbV.textContent = pct(av);
    if (volUi) volUi.value = String(S.uiVol);
    if (volUiV) volUiV.textContent = pct(S.uiVol);
    // 总开关关掉时把下面两组压暗：还能点，但一眼看出「这一区现在不发声」
    panel?.classList.toggle('is-muted', !S.master);
  };

  // ── 配置整包导出 / 导入 ──────────────────────────────────────
  // 「全部用户设置」就是这四把 localStorage 键。文件里用可读名而不是键名：
  // 换版本时键名会变（v1→v2），旧文件照样能导进新版本，迁移逻辑本来就在
  // 各模块自己的读取处。
  // 导入后整页重载——各模块都在初始化时读一次存储，重载是最短也最不容易
  // 出错的一条路，比热更新调色板 / 24 根滑杆 / 机位三处简单得多。
  const CFG_MAP = {
    sound: 'ghibli-ride.sound.v2',
    view: 'ghibli-ride.view.v1',
    tuning: 'ghibli-ride.tuning.v2',
    tuneCat: 'ghibli-ride.tune.cat',
    gfx: 'ghibli-ride.gfx.v1',
  };
  const cfgStatus = document.getElementById('cfg-status');
  const cfgSay = (msg) => { if (cfgStatus) cfgStatus.textContent = msg; };
  const cfgRead = () => {
    const out = {};
    for (const [name, key] of Object.entries(CFG_MAP)) {
      const raw = localStorage.getItem(key);
      if (raw == null) continue;
      try { out[name] = JSON.parse(raw); } catch { out[name] = raw; }
    }
    return out;
  };
  const cfgPayload = () => ({
    app: 'ghibli-ride', kind: 'settings', v: 1,
    exportedAt: new Date().toISOString(),
    settings: cfgRead(),
  });
  document.getElementById('cfg-copy')?.addEventListener('click', async () => {
    const json = JSON.stringify(cfgPayload(), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      cfgSay(t('已复制 {c} 组设置到剪贴板', { c: Object.keys(cfgPayload().settings).length }));
      say(t('配置已复制'));
    } catch {
      // 和手感页「复制参数」同一套兜底：至少让人能手动抄
      console.log(json);
      cfgSay(t('复制失败（这个环境不给剪贴板），配置已打印到控制台'));
    }
  });
  document.getElementById('cfg-export')?.addEventListener('click', () => {
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const blob = new Blob([JSON.stringify(cfgPayload(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `ghibli-ride-settings-${stamp}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    cfgSay(t('已导出 ghibli-ride-settings-{s}.json', { s: stamp }));
    say(t('配置已导出'));
  });
  const cfgFile = document.getElementById('cfg-file');
  document.getElementById('cfg-import')?.addEventListener('click', () => cfgFile?.click());
  cfgFile?.addEventListener('change', async () => {
    const file = cfgFile.files?.[0];
    cfgFile.value = '';                    // 同一个文件连导两次也要能再次触发
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { cfgSay(t('这个文件不是 JSON，没有改动任何设置')); return; }
    // 兼容两种写法：带外壳的导出文件，或直接是 { sound: …, view: … }
    const set = (data && typeof data.settings === 'object' && data.settings) || data;
    if (!set || typeof set !== 'object') { cfgSay(t('文件里没有可识别的设置')); return; }
    const hit = [];
    for (const [name, key] of Object.entries(CFG_MAP)) {
      if (!(name in set)) continue;
      const v = set[name];
      // 字符串原样写回（tuning 之外的键本来就是裸字符串），对象才序列化
      try { localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v)); hit.push(name); }
      catch { /* 隐私模式：写不进去就跳过 */ }
    }
    if (!hit.length) { cfgSay(t('文件里没有这个游戏的设置项（字段名对不上）')); return; }
    const names = { sound: t('声音'), view: t('视角'), tuning: t('手感'), tuneCat: t('页签'), gfx: t('画面') };
    cfgSay(t('已导入 {n}，正在刷新…', { n: hit.map((n) => names[n]).join(' / ') }));
    say(t('设置已导入'));
    setTimeout(() => location.reload(), 650);
  });

  window.__sound = {
    get master() { return S.master; },
    get bgm() { return S.bgm; },
    get amb() { return S.amb; },
    get ui() { return S.ui; },
    get bgmVol() { return S.bgmVol; },
    get ambVol() { return ambVol(); },
    get uiVol() { return S.uiVol; },
    // silent = 只同步状态：配乐那一套已经自己改完了音量，不该再回头触发一次动作
    set(k, v, silent = false) {
      if (!(k in DEF)) return;
      if (k === 'bgmVol' || k === 'uiVol') v = Math.min(1, Math.max(0, v));
      S[k] = v;
      save();
      paint();
      if (!silent) window.dispatchEvent(new CustomEvent('ride:sound-change', { detail: { k, v } }));
    },
  };

  const toggle = (on) => {
    if (!panel) return;
    const open = on === undefined ? panel.hidden : on;
    panel.hidden = !open;
    btn?.setAttribute('aria-expanded', String(open));
    btn?.classList.toggle('is-active', open);
    if (open) {
      paint();
      if (curTab === 'view') syncView();
      // 录完一次再打开设置时，路线卡的可点状态要按当前 recorder / 锁重新算，
      // 否则上一次录制期间禁用过的按钮会一直灰着。
      if (curTab === 'gfx') syncCap();
      if (curTab === 'archive') setArchiveTab(archiveTab);
      // 同一角上只开一张：气候面板在下面 48px，先收起来
      const cp = document.getElementById('climate-panel');
      if (cp) {
        cp.hidden = true;
        document.getElementById('climate-btn')?.setAttribute('aria-expanded', 'false');
      }
    }
    syncDuck();
  };
  btn?.addEventListener('click', () => toggle());
  // 点面板外面 = 只收面板，这一下不准漏到画布上：漏下去可能点到鸟身，
  // 用户只是想把面板收起来，鸟却被顺手加了速。
  // 只吞落在画布上的那一下；点别的 HUD 按钮照常干活——它们本来就是一个
  // 点击一个动作，不需要再点第二次。
  let outsideSwallow = false;
  document.addEventListener('pointerdown', (e) => {
    if (panel.hidden) return;
    if (panel.contains(e.target) || btn?.contains(e.target)) return;
    toggle(false);
    if (e.target instanceof HTMLCanvasElement) {
      outsideSwallow = true;
      e.stopPropagation();
    }
  }, true);
  document.addEventListener('pointerup', (e) => {
    if (!outsideSwallow) return;
    outsideSwallow = false;
    e.stopPropagation();
  }, true);
  // QA / 调试把手：直接开设置到指定页，不用模拟两次点击
  window.__settings = { toggle, setTab, tab: () => curTab, syncView };

  // 总开关 / 界面音效「打开」的那一下：点击前的委托音被开关自己静音了，
  // 所以状态落定后补一记「开」的提示——不然开启这两个开关看起来毫无回音。
  sws.master?.addEventListener('click', () => {
    const on = !S.master;
    window.__sound.set('master', on);
    if (on) window.__ambience?.ui?.('toggle-on');
    say(on ? t('声音 · 开') : t('声音 · 全关'));
  });
  sws.bgm?.addEventListener('click', () => {
    const on = !S.bgm;
    window.__sound.set('bgm', on);
    // 配乐关掉之后风声还在吹：不点名的话就是「关了还有声音」
    if (!on && S.amb) say(t('配乐 · 关 · 环境音仍在'));
  });
  sws.amb?.addEventListener('click', () => {
    const on = !S.amb;
    window.__sound.set('amb', on);
    say(on ? t('环境音 · 开') : (S.bgm ? t('环境音 · 关 · 配乐仍在') : t('环境音 · 关')));
  });
  sws.ui?.addEventListener('click', () => {
    const on = !S.ui;
    window.__sound.set('ui', on);
    if (on) window.__ambience?.ui?.('toggle-on');
    say(on ? t('界面音效 · 开') : t('界面音效 · 关'));
  });
  // 34×19 的胶囊在手指下太窄：整行（标签 + 胶囊）都算开关。落在胶囊上的点击
  // 由它自己的监听处理，这里只接管落在标签那一半的。
  for (const [k, el] of Object.entries(sws)) {
    const row = el?.closest('.sound-row');
    if (!row) continue;
    row.addEventListener('click', (e) => {
      if (el.contains(e.target)) return;
      el.click();
    });
  }
  volBgm?.addEventListener('input', () => {
    window.__sound.set('bgmVol', +volBgm.value);
    window.__ambience?.tick?.({ k: Math.round(+volBgm.value * 4) });
  });
  volAmb?.addEventListener('input', () => {
    window.__tuning?.set('ambience', +volAmb.value);
    paint();
    window.__ambience?.tick?.({ k: Math.round(+volAmb.value * 4) });
  });
  volUi?.addEventListener('input', () => {
    window.__sound.set('uiVol', +volUi.value);
    // 界面音量自己也要有回音：用新音量播一记滑杆 tick
    window.__ambience?.tick?.({ k: Math.round(+volUi.value * 4) });
  });

  onKeydown(LAYER.settings, (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.code === 'Comma') { toggle(); return; }
    // 吃掉 Esc 再关：只关最上面这一层
    if (e.code === 'Escape' && panel && !panel.hidden) { e.preventDefault(); toggle(false); }
  });
  paint();
}

// ── 配乐 ────────────────────────────────────────────────────────
// 默认开——但得知道这条边界在哪：**没有用户手势，Chrome/Safari 一律拒绝
// 带声的 play()**（实测连 `muted = true` 的 <audio> 也照拒，静音豁免只对
// <video> 成立），这不是代码能绕过去的。所以「默认开」落到实现上是三件事：
//   1) 进页立刻尝试一次 play()——部分环境（站点已授权、桌面 PWA）会放行；
//   2) 被拒就挂到第一次真正的手势上（pointerdown / keydown / touchstart），
//      在同一个同步调用栈里 play()，浏览器才认；wheel 不算用户激活，
//      只挂一份无害的重试，真正生效的是点或按键；
//   3) 还没出声时什么都不显示（配乐按钮已经收进设置，不再占右上角）；
//      第一次手势到了就起播，M 键与设置里的背景音乐开关都能再关再开。
// 用户关掉就是关掉（want=false），之后任何手势都不会再把音乐拉起来。
// 淡入/淡出用 requestAnimationFrame 而不是 CSS——音量是音频图里的量，不是样式。
{
  const btn = document.getElementById('bgm-btn');
  const el = document.getElementById('bgm');
  const isCapture = document.body.classList.contains('capture');
  // ?sea 是另一个世界，这块整个跳过：<audio> 元素是 index.html 里的公共节点，
  // 没有这一道判断，潜水下去第一次点画面就会把飞行 BGM 拉起来（want 默认 true）。
  const isSea = new URLSearchParams(location.search).has('sea');
  // 从海底上浮回来的这一页（水下跳转前埋的标记，读完即删）：配乐的淡入
  // 放长到 1.6s。跳转把耳朵清空过一次，回来时声音应该是「浮上来」而不是
  // 「啪一下打开」。
  const RETURNING = (() => {
    try {
      const k = 'ghibli:return';
      const v = sessionStorage.getItem(k) === '1';
      sessionStorage.removeItem(k);
      return v;
    } catch { return false; }
  })();

  if (el && !isCapture && !isSea) {
    // iOS Safari 的 <audio>.volume 是只读的：赋值不报错，播放音量却不跟着变，
    // 只认侧键。也就是说设置里的「背景音乐音量」在 iPhone 上原本是个死开关
    // （环境音走 WebAudio gain，那条路一直是通的，所以只有配乐失联）。
    // 修法是把元素接进音频图，音量交给 GainNode——桌面/安卓不接，路径不变。
    // ?volfix=1 强制走这条分支：本机只有桌面浏览器，靠它验接线。
    const VOLFIX = new URLSearchParams(location.search).has('volfix');
    const IOS_LIKE = VOLFIX
      || /iP(hone|ad|od)/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    // 元素音量的唯一真值。iOS 上读 el.volume 永远是 1，不能拿它当状态：
    // 元素与 GainNode 都只是这张表的下游。
    const vols = new WeakMap();
    const gains = new Map();     // 只有 iOS 才会有条目
    const getVol = (n) => (vols.has(n) ? vols.get(n) : 1);
    const setVol = (n, v) => {
      const x = Math.min(1, Math.max(0, v));
      vols.set(n, x);
      n.volume = x;              // 桌面 / 安卓吃这个
      const g = gains.get(n);
      if (g) g.gain.value = x;   // iPhone 吃这个
    };
    // 接进音频图。必须发生在手势里（AudioContext 要用户激活才能 running），
    // 所以调用点都在 play() 旁边，而不是建元素时。接进来之后元素不再直连
    // 扬声器，全部经 mediaBus 出去。
    // 只挂到**已经存在**的音频上下文上，不自己建：进页 300ms 那次自动尝试
    // 没有手势，在这里 build() 会在世界加载期间白跑一遍噪声缓冲。
    // 真正的挂接点都在 play() 成功之后——那时同一次手势已经把上下文建好并
    // resume 过了（环境音那一路的捕获监听比这里晚注册，在同一次派发里跑完）。
    const route = (n) => {
      if (!IOS_LIKE || gains.has(n)) return;
      if (!window.__ambience?.ctx) return;
      const rec = window.__ambience.media?.(n);
      if (!rec) return;
      rec.gain.gain.value = getVol(n);
      gains.set(n, rec.gain);
    };
    // QA 探针：iPhone 上没法在本机复现，靠 ?volfix=1 强制走 iOS 那条分支验收
    window.__bgmAudio = {
      get ios() { return IOS_LIKE; },
      get routed() { return gains.size; },
      // 每个接了音频图的元素：我们想要的音量 / GainNode 实际值
      levels() {
        return [...gains].map(([n, g]) => ({
          vol: +getVol(n).toFixed(3), gain: +g.gain.value.toFixed(3),
          elVol: +n.volume.toFixed(3), id: n.id,
        }));
      },
    };

    const PEAK = 0.5;
    // 背景音乐的目标比例（不是实际音量）。起降时压下去给 cue 让位，
    // 回到巡航再抬起来——音乐本身不中断，接上的是同一个播放位置。
    // 实测绝对值：巡航 0.5，起飞/降落 0.025~0.03（约 −26dB），
    // 再高就会和 cue 抢同一片频段，落地那一下的「解决」就听不出来了。
    const BED = { air: 1, descend: 0.05, ground: 0.16, ascend: 0.06 };
    const CUE_PEAK = 0.5;
    let bed = BED.air;
    // 实际峰值 = 基准 × 设置里的音乐音量 × 总开关。乘在这里而不是建图时一次，
    // 拖滑杆/关总开关就能立刻反映到下一次淡变上，不用重建 <audio>。
    const peak = () => PEAK
      * (window.__sound?.bgmVol ?? 1)
      * (window.__sound?.master === false ? 0 : 1);
    // 设置面板停在声音页时不做 ducking：那一页就是在调音量，压到 16% 之后
    // 滑杆怎么拖都听不出来（用户读到的是「音量条没效果」）。
    const tuning = () => document.body.classList.contains('sound-tuning');
    const bedVol = () => peak() * (tuning() ? 1 : bed);
    let live = false;      // 真的在出声
    let running = false;   // 带子在走（切后台会暂停）
    let want = window.__sound?.bgm ?? true;   // 用户意图：进页按上次的设置，默认要听
    let starting = false;  // 一次点击会同时发 pointerdown+click，别重复 play
    // 暂停界面接管音频：held 期间所有自动恢复路径（切回前台、点画面补播、
    // 手势起播）都让路，恢复时按用户意图接回。状态留在本块内部，外面只拿
    // hold()/release()——两处各记一半，迟早对不上。
    let held = false;
    const holdBgm = () => {
      if (held) return;
      held = true;
      stopCues(0);
      if (!el.paused) el.pause();
    };
    const releaseBgm = () => {
      if (!held) return;
      held = false;
      if (!want || !live || !el.paused) return;
      // 这里的 play() 由暂停界面上的用户手势触发，策略上算数；
      // 真被拒也保持 live，下一次手势会再试。
      el.play().then(() => { running = true; }).catch(() => {});
    };
    window.__bgm = {
      hold: holdBgm,
      release: releaseBgm,
      get held() { return held; },
      get returning() { return RETURNING; },   // QA：这一页是不是从海底回来的
    };
    // 每个 <audio> 一条独立的淡变：BGM 和起降 cue 会同时淡，共用一个 raf
    // 句柄时后启动的会把先启动的 cancel 掉，音量就停在半路。
    const faders = new Map();

    // rAF 回调拿到的时间戳是**这一帧的开始时刻**，可能比这里刚取的 t0 还早：
    // (now - t0) 于是为负，k 也为负，音量越过 0 算成 −2.5e-5。赋给 volume
    // 直接抛 IndexSizeError，而异常是在 rAF 回调里抛的——这一道淡变当场中断，
    // 不再排下一帧，元素就永远停在 0 音量、按钮却显示「开」。
    // 实测到的就是「关了再开没声音」：再开的那道淡变第一帧就死在越界上。
    // 所以 k 和结果都夹在 [0,1]；ms 非正（stopCues(0)）直接落值，别除以 0。
    const fadeTo = (to, ms, node = el) => {
      cancelAnimationFrame(faders.get(node));
      const from = getVol(node);
      const end = Math.min(1, Math.max(0, to));
      if (!(ms > 0)) { setVol(node, end); faders.delete(node); return; }
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, Math.max(0, (now - t0) / ms));
        setVol(node, from + (end - from) * k);
        if (k < 1) faders.set(node, requestAnimationFrame(step));
        else faders.delete(node);
      };
      faders.set(node, requestAnimationFrame(step));
    };

    const lbl = btn?.querySelector('.lbl');
    // 一次点击必须有回音：光靠按钮自己变样式，没声的机器上还是「点了没反应」。
    // 复用画面中央那条 toast，和机位提示同一个位置、同一套节奏。
    const modeEl = document.querySelector('.hud-mode');
    let sayT = 0;
    const say = (msg) => {
      if (!modeEl) return;
      modeEl.textContent = msg;
      modeEl.classList.add('show');
      clearTimeout(sayT);
      sayT = setTimeout(() => modeEl.classList.remove('show'), 1700);
    };
    // 环境音（下面的 WebAudio 块）跟的是**用户意图** want，不是「BGM 真的响了」：
    // BGM 被自动播放策略拦下时，环境音仍然该在有手势后起来；用户按 M 关掉时，
    // want 变 false，风声雨声一起停。用 getter 暴露，免得每次改 want 都同步一次。
    Object.defineProperty(window, '__bgmOn', { get: () => want, configurable: true });

    const setLive = (v) => {
      live = v;
      // 配乐按钮已经下了 HUD（开关在设置页），btn 为空时这些只是空操作。
      btn?.setAttribute('aria-pressed', String(v));
      btn?.setAttribute('aria-label', v ? t('配乐：开') : (want ? t('配乐：还没放行，点一下播放') : t('配乐：关')));
      btn?.classList.toggle('waiting', !v && want);
      if (lbl && !btn.disabled) lbl.textContent = t('配乐');
    };

    // 起播。play() 必须在手势的同步调用栈里调用，所以它在第一个 await
    // 之前就已经发出去了——异步的是「等它成功」，不是调用本身。
    // floor：用户**亲手**点的「开」不该被起降ducking压成 0.025（那和没声没区别）。
    // 自动起播（进页那一次）不给 floor，让 BED 照常工作。
    // 手势到真正出声的分段计时：play() 的 Promise 要等到「能播出第一段」
    // 才兑现，而那之前 preload="none" 还没发过一次请求——真机上读到的就是
    // 「点了屏幕，过一会才响」。把这几段报到 beacon 里，别靠猜。
    let gestureAt = 0;
    const startNow = async (fadeMs = 900, floor = 0) => {
      if (live) return true;
      if (starting) return false;
      starting = true;
      el.muted = false;
      setVol(el, 0);
      const t0 = performance.now();
      try {
        await el.play();
      } catch (e) {
        // 没有手势 / 解码失败：留着监听，下一次再试。
        // 同时把按钮刷成「轻点开声」——被拒时按钮不能毫无变化。
        // 失败也要报一条：iPhone 上新文档没有用户激活，进页那次必然走到
        // 这里，「点了屏幕多久才响」的分段计时得靠它和成功那条对齐。
        setLive(false);
        probe('sky-audio', {
          tag: 'deny', err: String(e?.name || e), play: Math.round(performance.now() - t0),
          sinceGesture: gestureAt ? Math.round(performance.now() - gestureAt) : null,
          rs: el.readyState, pre: el.preload,
        });
        return false;
      } finally {
        starting = false;
      }
      running = true;
      setLive(true);
      route(el);                 // iOS：play 成功、上下文已在同一次手势里建好
      fadeTo(Math.max(bedVol(), floor), fadeMs);
      removeGestures();
      probe('sky-audio', {
        tag: 'bgm', play: Math.round(performance.now() - t0),
        sinceGesture: gestureAt ? Math.round(performance.now() - gestureAt) : null,
        rs: el.readyState, net: el.networkState, pre: el.preload,
      });
      return true;
    };

    const GESTURES = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
    const onGesture = (e) => {
      // M 键自己就是配乐开关（见 keydown 里的 ride:bgm-toggle）：
      // 这里再抢着起播一次，就成了「开 + 关」两个动作。
      if (e.type === 'keydown' && e.code === 'KeyM') return;
      if (held || !want || live) return;
      // 合成事件（自动化测试/脚本）的 target 可能是 window，不是 Node——
      // contains 会直接抛 TypeError。真事件不会走到这条，但一条判断的事。
      if (btn && e.target instanceof Node && btn.contains(e.target)) return;   // 按钮有自己的一套，别抢
      // 落在画布上的这一下只有一个意思：让页面出声。给机位控制器打个标记，
      // 让它把整段按压（down+up）吃掉——否则同一下点击可能读到鸟身，
      // 顺手就给了加速。HUD 上的按钮不算，它们有自己的动作。
      // 800ms 兜底：事件没配成对（拖出画布、指针被取消）时标记不会留到
      // 下一次真正的操作上。
      if (e.target instanceof HTMLCanvasElement) {
        audioWakeGate = true;
        setTimeout(() => { audioWakeGate = false; }, 800);
      }
      gestureAt = performance.now();
      // 记一下手势落下那一瞬间元素手里有什么：readyState 4 = 预取已经把
      // 数据备好，0/1 = 这一下才开始下载。真机「点了半天才响」是哪种，
      // 看这条和随后那条 bgm/deny 的差值。
      probe('sky-audio', { tag: 'touch', rs: el.readyState, net: el.networkState, pre: el.preload });
      startNow(RETURNING ? 1600 : 900);
    };
    const removeGestures = () => {
      for (const ev of GESTURES) window.removeEventListener(ev, onGesture, true);
    };
    for (const ev of GESTURES) window.addEventListener(ev, onGesture, { passive: true, capture: true });

    el.addEventListener('error', () => {
      // 两个源都不认（或文件缺失）：按钮置灰，别让用户点了没反应
      btn?.setAttribute('aria-label', t('配乐不可用'));
      if (btn) btn.disabled = true;
      btn?.classList.remove('waiting');
      if (lbl) lbl.textContent = t('无配乐');
    });

    // 进页就试一次。世界还在建，别抢主线程，等 300ms。
    setTimeout(() => {
      if (want && !live) startNow(2400);
    }, 300);

    // 起播慢的主因：preload="none" 的元素直到第一次 play() 才发请求，而那个
    // Promise 要等「能播出第一段」才兑现——1.8MB 的带子从零下载 + 解码，
    // 落在手机上就是「点了屏幕，过一会才响」。世界一就绪就把带子预取进
    // 网络缓存（不播放、不动音量），手势落下时基本只剩解码时间。
    // 只在前景做，且只做一次；关掉配乐的用户不必为它花流量。
    //
    // 两条腿，先到的算：
    //   ① 元素预取：preload=auto + load()，Chrome/安卓立刻开始流式下载；
    //   ② blob 兜底：iOS 上 <audio>.preload 一直不太作数（不点就不拉数据），
    //      但 fetch() 不要手势。整段拉下来换成 blob: URL，之后 play() 完全不
    //      碰网络——第二下、每一次重进都直接出声。
    // 拉到一半用户就点了的话不换源：那次 play() 正在用流式数据，换 src 会把它
    // 打断成 AbortError，反而更慢。
    {
      const warm = async () => {
        if (!want || live) return;
        if (el.readyState < 2) {
          el.preload = 'auto';
          try { el.load(); } catch { /* 无所谓 */ }
          probe('sky-audio', { tag: 'prefetch', rs: el.readyState });
        }
        const src = el.querySelector('source[type="audio/mp4"]')?.getAttribute('src');
        if (!src) return;
        try {
          const t0 = performance.now();
          const res = await fetch(src);
          if (!res.ok) { probe('sky-audio', { tag: 'blob-fail', code: res.status }); return; }
          const blob = await res.blob();
          probe('sky-audio', { tag: 'blob', ms: Math.round(performance.now() - t0), bytes: blob.size });
          // 已经出声或正在起播：流式那一份就够，别动它
          if (live || starting || !want || el.currentSrc.startsWith('blob:')) return;
          el.src = URL.createObjectURL(blob);
          el.preload = 'auto';
          try { el.load(); } catch { /* 无所谓 */ }
        } catch {
          probe('sky-audio', { tag: 'blob-fail' });
        }
      };
      // 预取**不等世界建完**。之前的触发点是 body.ready，从那一下到玩家
      // 第一次触摸通常只有一两秒，1.4MB 的带子刚下到一半——回海底再回来
      // 还是「点了半天才响」。世界构建要 5~8 秒，这段时间网络是空的，正好
      // 用来下音频。600ms 起步是给模块加载让个位，别抢首屏的带宽。
      setTimeout(warm, 600);
    }

    // 开声这一路要能重试：进页那一次 play() 可能还悬着（大文件在下载），
    // 此时 startNow 会因为 starting 直接返回 false——按钮看上去就「没反应」。
    // 所以点在「还没出声」上时，等着在飞的那次落定，最多再补试 1.2s。
    const tryStart = async () => {
      if (live) return true;
      want = true;
      btn?.classList.add('waiting');
      for (let i = 0; i < 13; i++) {
        if (await startNow(900, peak() * 0.5)) return true;
        if (live) return true;
        if (!starting) return false;   // 没有在飞的尝试，就是真被浏览器拒了
        await new Promise(r => setTimeout(r, 100));
      }
      return live;
    };

    const toggleBgm = async () => {
      if (!live) {
        const ok = await tryStart();
        say(ok ? t('配乐 · 开') : t('浏览器没放行 · 再点一下试试'));
      } else {
        want = false;
        setLive(false);
        fadeTo(0, 450);
        stopCues(450);
        say(t('配乐 · 关'));
        // 等淡出走完再停带子。必须连 want 一起判：0.47s 内又被点开的话，
        // 这一次 pause 会把刚 play() 成功的元素按死在后台，音量淡上来却是静音。
        setTimeout(() => {
          if (!live && !want) {
            el.pause();
            running = false;
          }
        }, 470);
      }
      // 设置面板里的「背景音乐」开关跟这里同一个状态。silent：音频已经改完了，
      // 不需要再广播一次让监听器回头再关/开一遍。
      window.__sound?.set('bgm', want, true);
    };
    btn?.addEventListener('click', toggleBgm);
    // M 键（见上游的 keydown）走同一个入口
    window.addEventListener('ride:bgm-toggle', toggleBgm);

    // 设置面板改了声音状态：这里只执行音频侧，不再回写设置（避免 A→B→A 的回环）。
    window.addEventListener('ride:sound-change', (e) => {
      const { k, v } = e.detail || {};
      if (k === 'bgm') {
        if (v && !want) {
          want = true;
          btn?.classList.add('waiting');
          tryStart();
        } else if (!v && want) {
          want = false;
          setLive(false);
          fadeTo(0, 450);
          stopCues(450);
          say(t('配乐 · 关'));
          setTimeout(() => {
            if (!live && !want) { el.pause(); running = false; }
          }, 470);
        }
        return;
      }
      if (!live) return;
      if (k === 'master') {
        if (v === false) { fadeTo(0, 350); stopCues(350); }
        else fadeTo(bedVol(), 300);
      } else if (k === 'bgmVol') {
        route(el);               // 上一次若没接上（ctx 还没建），这里补一次
        fadeTo(bedVol(), 220);
      } else if (k === 'duck') {
        // 声音页开了 → 抬到巡航档；关了 → 回到当前阶段的 bed
        fadeTo(bedVol(), 260);
      }
    });

    // 手机上的 MediaRecorder 起停会打断音频会话：录完 BGM 元素常被系统按了
    // 暂停，界面却还显示「开」，得手动关一下再开才有声音。两道兜底：
    // 停止后立刻补播一次（可能被自动播放策略拒掉），不行就等下一次触摸。
    const resumeIfInterrupted = () => {
      if (held || !want) return;
      const ctxNow = window.__ambience?.ctx;
      if (ctxNow && ctxNow.state !== 'running') ctxNow.resume?.()?.catch?.(() => {});
      // 第一次触摸才有上下文（环境音那一路也是在这一下建的）。放到派发之后
      // 再挂，那时它已经在同一次手势里建好，iOS 上的配乐从这儿开始受控。
      if (live) setTimeout(() => route(el), 0);
      if (!el.paused) return;
      // 元素被系统按了暂停：状态还写着「开」就直接续播（音量停在原档），
      // 状态已经被改成关（从没起播过）就走 startNow 从头淡入。
      if (live) el.play().then(() => { running = true; }).catch(() => {});
      else startNow(600);
    };
    window.addEventListener('ride:capture', (e) => {
      if (e.detail?.recording) return;
      setTimeout(resumeIfInterrupted, 260);
    });
    window.addEventListener('pointerdown', resumeIfInterrupted, { passive: true, capture: true });

    // 切后台就停，回来按用户最后的意图恢复（cue 是一次性的，不补播）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopCues(0);
        if (running) {
          el.pause();
          running = false;
        }
      } else if (want && live && !held) {
        // 回前台补播也可能被拒（锁屏、长时间切走、浏览器重置了激活）。
        // **不要把 live 改掉**：意图还是「开」，改掉之后触摸兜底也失效，
        // 用户只能手动关开一次；保持 live，交给 pointerdown 再试。
        el.play().then(() => { running = true; }).catch(() => {});
      }
    });

    // ── 起飞/降落配乐 ─────────────────────────────────────────
    // 巡航 BGM 是 95 秒的循环，它不会为「落地」这件事改形状。起降各配一段
    // 短 cue（10.2s 下行解决 / 5.4s 上行推进），走独立的 <audio>：不打断
    // BGM 的播放位置，回来接上的是同一段旋律。
    // 同相位把 BGM 压到 BED 比例，cue 才站得到前面；回巡航再抬回 1。
    const cues = {
      land: document.getElementById('cue-land'),
      takeoff: document.getElementById('cue-takeoff'),
    };

    const stopCues = (ms) => {
      for (const node of Object.values(cues)) {
        if (!node || node.paused) continue;
        fadeTo(0, ms, node);
        setTimeout(() => {
          if (getVol(node) === 0) { node.pause(); node.currentTime = 0; }
        }, ms + 60);
      }
    };

    const playCue = (node) => {
      if (!node || !want) return;   // 用户关掉的音乐不因按了降落自己冒出来
      // 连按 L 时从头重放，不叠成两轨
      try { node.pause(); node.currentTime = 0; } catch {}
      setVol(node, 0);
      route(node);
      // 已经播过 BGM 的页面不再受自动播放限制；还没解锁时这里会被拒，
      // 静默失败即可——下一次手势起 BGM 时相位多半已经不是起降段了。
      node.play().then(() => {
        route(node);
        fadeTo(peak() * (CUE_PEAK / PEAK), 220, node);
      }).catch(() => {});
    };

    // 跨世界跳转：把这一页的声音交出去。遮罩滑下来的 1.1s 正好用来淡出，
    // 落地页听到的是干净的开场而不是一声「咔」。跳转排在 1.16s，与这里
    // 的时长对齐；万一跳转被拦下，2.5s 后再把 BGM 接回来（别让页面
    // 停在「按钮显示开着却一声不响」的状态）。
    // 淡出用感知曲线（(1-k)^1.8），不是线性幅度：线性淡出听起来是「一直
    // 挺响，最后一下掉了」，而人耳对幅度是指数感知的。淡入继续走 fadeTo
    // 的线性——那一段本来就有 setTargetAtTime 垫着，听不出台阶。
    const fadeOutNode = (node, ms) => {
      cancelAnimationFrame(faders.get(node));
      const from = getVol(node);
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, Math.max(0, (now - t0) / ms));
        setVol(node, from * Math.pow(1 - k, 1.8));
        if (k < 1) faders.set(node, requestAnimationFrame(step));
        else faders.delete(node);
      };
      faders.set(node, requestAnimationFrame(step));
    };
    const handOff = (ms = 1100) => {
      removeGestures();                       // 正在走，别让触摸把它重新拉起来
      try { window.__ambience?.fadeOut?.(ms); } catch { /* 没建过图 */ }
      stopCues(ms);
      for (const node of [el, ...Object.values(cues)]) {
        if (node && !node.paused) fadeOutNode(node, ms);
      }
      setTimeout(() => {
        if (document.visibilityState === 'hidden' || !live) return;
        fadeTo(Math.max(bedVol(), 0.05), 900);
      }, ms + 2500);
      return new Promise((res) => setTimeout(res, ms));
    };
    window.__bgm.fadeOut = handOff;

    window.addEventListener('ride:phase', (e) => {
      const phase = e.detail;
      if (phase === 'descend') playCue(cues.land);
      else if (phase === 'ascend') {
        stopCues(500);              // 落地余音若还在拖尾，先让位
        playCue(cues.takeoff);
      }
      // ground 不掐 cue：它自己会在 10.2s 收尾，落地后那几秒余音正好
      bed = BED[phase] ?? BED.air;
      if (live) fadeTo(bedVol(), 1200);
    });

    setLive(false);   // 初始态：意图是要听，但还没出声 → 呼吸 + 「轻点开声」
  }
}

// ── 环境音：风 / 雨 / 雪 ────────────────────────────────────────
// 素材全部是合成噪声：不加音频文件，也不碰上面那条 <audio> 链路。
// BGM 是「带子」，这一路是 WebAudio 图，两套独立，只有总开关共享
// （window.__bgmOn）——M 键关掉配乐时，风声雨声一起停。
//
// 为什么这么分层：
//   wind 中频 = 带通噪声，吹过耳边那层「呼」，音量与中心频率都跟空速走
//   wind 低频 = 低通褐噪，胸腔里的风压，只在高速段明显
//   wind 高频 = 高通白噪，翼尖撕裂空气的细「嘶」，是速度感的主要来源
//   rain      = 高通白噪，音量取气候表的 rain
//   snow      = 低通噪声，很轻，只做「空气变厚」的暗示（雪本身几乎不发声）
//
// 所有增益都用 setTargetAtTime 追目标：直接赋值会在采样边界上留台阶，
// 慢速巡航时听感是周期性的「滋」声。
{
  const GESTURES = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
  let ctx = null;
  let built = false;
  let master = null;
  let stepNoise = null;     // 脚步用的白噪底（build 时挂上）
  let stepCount = 0;        // QA：一共踩了几步
  let windBP = null, windMid = null, windLow = null, windHigh = null;
  let rainGain = null, snowGain = null;
  let waterBP = null, waterGain = null, waterBody = null;
  let hidden = document.hidden;
  // 淡出接管期间，10Hz 的 tick 不能再用 setTargetAtTime 覆写 master——
  // 它每 100ms 写一次 0.45×vol，任何 ramp 都会被抹平（等于淡不出去）。
  let fading = false;
  // 暂停界面接管音频：held 期间不建图、不 resume、不发声；恢复后按页面
  // 可见性接回（仍隐藏着就先不响）。
  let held = false;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // 噪声底三档：white 给雨/水/脚步，brown 给低频厚度，pink（1/f）给风。
  // 风必须用粉噪：白噪的谱密度是平的，滤成带通之后仍是一条「嘶——」；
  // 粉噪每倍频程降 3dB，同样的带通下才是「呼——」的听感。
  // 4 秒的噪声底：loop 点落在首尾相接处，4 秒足够长到听不出周期。
  // 粉噪低频多，4 秒循环会有一次可闻的「周期起伏」，所以风那一路给 8 秒。
  // 不追求可复现——这层不进任何验收口径，和截图时间轴无关。
  const noise = (kind, sec = 4) => {
    const brown = kind === 'brown' || kind === true;
    const pink = kind === 'pink';
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    // Paul Kellet 三极点近似（1/f），几行就够，不必逐采样做 FFT
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
      else if (pink) {
        b0 = 0.99765 * b0 + w * 0.0990460;
        b1 = 0.96300 * b1 + w * 0.2965164;
        b2 = 0.57000 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11;
      } else d[i] = w;
    }
    // 粉噪按峰值归一：公式的绝对量随实现浮动，不归一的话增益映射没法按「层」调
    if (pink) {
      let mx = 0;
      for (let i = 0; i < len; i++) mx = Math.max(mx, Math.abs(d[i]));
      if (mx > 0) for (let i = 0; i < len; i++) d[i] *= 0.8 / mx;
    }
    return buf;
  };

  const loopSource = (buf) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.start();
    return src;
  };

  const build = () => {
    if (built) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const white = noise(false);
    const brown = noise(true);
    const pink = noise('pink', 8);
    stepNoise = white;

    // 风的「呼」是**窄带共鸣 + 慢速游走 + 呼吸**，不是一条宽带白噪。
    // 旧写法是白噪过 Q=0.8 的带通（中心 260~900Hz），听起来就是「嘶——」：
    // 带通太宽，白噪的裙边一直铺到 2kHz 以上，而且中心频率再高也只是同一条
    // 嘶声换音高。现在：
    //   ① 声源换粉噪（1/f），同样的带通下低频更厚、高频更少；
    //   ② Q 提到 1.4，带通变窄 → 有「空腔/呼呼」的共鸣感，而不是一层噪声；
    //   ③ 后面串一个 1.2kHz 低通，把带通裙边彻底砍掉（这一刀去的就是「嘶」）；
    //   ④ 增益上挂两个不成倍数的 LFO（0.83 / 0.31Hz）→ 呼吸起伏，
    //      人耳读到的「风在吹」主要来自这个慢调制，不是来自噪声本身。
    windBP = ctx.createBiquadFilter();
    windBP.type = 'bandpass';
    windBP.frequency.value = 240;
    windBP.Q.value = 1.4;
    const windLP = ctx.createBiquadFilter();
    windLP.type = 'lowpass';
    windLP.frequency.value = 1200;
    const windAM = ctx.createGain();
    windAM.gain.value = 1;
    for (const [f, depth] of [[0.83, 0.13], [0.31, 0.09]]) {
      const osc = ctx.createOscillator();
      osc.frequency.value = f;
      const depthGain = ctx.createGain();
      depthGain.gain.value = depth;
      osc.connect(depthGain).connect(windAM.gain);
      osc.start();
    }
    windMid = ctx.createGain();
    windMid.gain.value = 0;
    loopSource(pink).connect(windBP).connect(windLP).connect(windAM).connect(windMid).connect(master);

    const lowLP = ctx.createBiquadFilter();
    lowLP.type = 'lowpass';
    lowLP.frequency.value = 220;
    windLow = ctx.createGain();
    windLow.gain.value = 0;
    loopSource(brown).connect(lowLP).connect(windLow).connect(master);

    // 高速的「空气撕裂」层：也换粉噪、门槛抬到 3.2kHz。
    // 旧版这层是白噪高通 2.6k，任何时候只要油门大就「嘶」——用户听到的
    // 噪音感有一半是它。现在只在明显快过巡航时露一点，而且用粉噪，
    // 3.2k 以上本来就稀疏，读起来像「气流」不像「静电」。
    const highHP = ctx.createBiquadFilter();
    highHP.type = 'highpass';
    highHP.frequency.value = 3200;
    windHigh = ctx.createGain();
    windHigh.gain.value = 0;
    loopSource(pink).connect(highHP).connect(windHigh).connect(master);

    const rainHP = ctx.createBiquadFilter();
    rainHP.type = 'highpass';
    rainHP.frequency.value = 1500;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    loopSource(white).connect(rainHP).connect(rainGain).connect(master);

    const snowLP = ctx.createBiquadFilter();
    snowLP.type = 'lowpass';
    snowLP.frequency.value = 800;
    snowGain = ctx.createGain();
    snowGain.gain.value = 0;
    loopSource(white).connect(snowLP).connect(snowGain).connect(master);

    // 水面：两层。「嘶」是带通白噪（掠过的水皮/水花），「哗」是低通褐噪
    // （河床和湖面本身的那层厚度）。只有真的飞到水面上空且贴水时才给量，
    // 且带一点 1.6Hz 的慢起伏——恒定白噪听着是「坏掉的风扇」，不是水。
    waterBP = ctx.createBiquadFilter();
    waterBP.type = 'bandpass';
    waterBP.frequency.value = 780;
    waterBP.Q.value = 0.55;
    waterGain = ctx.createGain();
    waterGain.gain.value = 0;
    loopSource(white).connect(waterBP).connect(waterGain).connect(master);

    const waterLP = ctx.createBiquadFilter();
    waterLP.type = 'lowpass';
    waterLP.frequency.value = 260;
    waterBody = ctx.createGain();
    waterBody.gain.value = 0;
    loopSource(brown).connect(waterLP).connect(waterBody).connect(master);

    armStateWatcher();
    built = true;
    return true;
  };

  // 0.35s 的目标时间 ≈ 一次呼吸：慢到听不出阶梯，快到速度变化跟得上。
  const set = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.35);

  // 脚步声：低频「咚」+ 一小撮摩擦噪声，整段 <0.2s。翼展 22m 的鸟，体量感
  // 全靠 60Hz 的尾巴撑住；草地是闷的摩擦，木板多一层亮的箱响。
  // side 让左右脚有一点点音高差，k 是力度（跟走路速度）。每步新建节点、
  // 自己停——不常驻振荡器，停下来就没有底噪。
  const step = ({ side = 1, k = 1, wood = false } = {}) => {
    if (!built || hidden || !ctx || ctx.state !== 'running') return;
    stepCount++;
    const t0 = ctx.currentTime;
    const f0 = (wood ? 132 : 104) * (1 + side * 0.05);
    const g = ctx.createGain();
    g.connect(master);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime((wood ? 0.95 : 0.8) * k, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + (wood ? 0.15 : 0.19));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.45, t0 + 0.13);
    osc.connect(g);
    osc.start(t0);
    osc.stop(t0 + 0.2);
    if (stepNoise) {
      const n = ctx.createBufferSource();
      n.buffer = stepNoise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = wood ? 1500 : 850;   // 木板更亮、草地更闷
      bp.Q.value = 0.7;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0, t0);
      ng.gain.linearRampToValueAtTime((wood ? 0.17 : 0.12) * k, t0 + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
      n.connect(bp).connect(ng).connect(master);
      // 每次换一段随机起点，避免每步的噪声波形一模一样（听成「复读」）
      n.start(t0, Math.random() * 3.5, 0.1);
    }
  };

  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    if (!ctx) return;
    // 切后台挂起：噪声是常驻循环，不停的话回来会「积攒」一段时间（也费电）
    if (hidden) ctx.suspend();
    else if (!held) ctx.resume();
  });

  // 只有真的跑起来才摘监听：wheel 不算用户激活，第一次手势若被拒，
  // 摘了监听就永远不会再试——用户只能刷新页面才有风声。
  const removeGestures = () => {
    for (const ev of GESTURES) window.removeEventListener(ev, onGesture, true);
  };
  const onGesture = () => {
    if (held) return;
    if (!ctx && !build()) return;
    // 手势里 resume 才不会被自动播放策略拒绝
    if (ctx.state === 'suspended') ctx.resume()?.catch?.(() => {});
    if (ctx.state === 'running') removeGestures();
  };
  const armStateWatcher = () => {
    ctx.onstatechange = () => { if (ctx.state === 'running') removeGestures(); };
  };
  for (const ev of GESTURES) window.addEventListener(ev, onGesture, { passive: true, capture: true });

  // 10Hz 足够：耳朵分辨不出 100ms 的音量台阶，而每帧算一遍纯属浪费。
  setInterval(() => {
    if (!built) return;
    // 录屏混音里元素那几路的增益跟着播放音量走（元素捕获拿到的是音量前的
    // 信号，不跟的话静音了照样录到声音）。放在早退之前：总开关关掉时
    // 这几路也得跟着降到 0。
    for (const [el, g] of capGains) {
      const want = el.muted ? 0 : el.volume;
      if (Math.abs(g.gain.value - want) > 0.002) g.gain.value = want;
    }
    if (fading) return;        // 淡出期间 master 由 fadeOut 独占
    const st = window.__demo?.controller?.state?.();
    const p = window.__climate?.params;
    const vol = st?.tuning?.ambience ?? 0.55;
    // 环境音有自己的开关（设置里的「环境音」），不再跟配乐绑在一起：
    // 想听音乐不要风声、或者想听风声不要音乐，都是合理选择。
    // 总开关仍然一票否决。
    if (!st || window.__sound?.master === false || window.__sound?.amb === false || hidden) {
      set(master.gain, 0);
      return;
    }
    // 空速归一到 1 倍巡航（约 140m/s 记作 1）；油门 2.2 倍就是 2.2。
    const spdK = clamp((st.speed || 0) / 140, 0.2, 2.4);
    // 高空空气薄：只做很轻的提亮，不做「越飞越响」——那会变成噪音攻击
    const altK = 0.9 + clamp((st.y || 0) / 4000, 0, 1) * 0.2;
    const wind = p?.wind ?? 1;
    // 落地/起降段速度本来就低；俯冲反而要更明显（真的在往下扎）
    const phaseK = st.restPhase === 'ground' ? 0.35
      : st.restPhase === 'descend' ? 1.1 : 1.0;
    // 阵风：两个互不成倍数的慢正弦相乘 → 十几秒一次起伏，能落到接近安静
    // 再涨满。之前是恒定值，读起来「风一直在吹」，像条底噪而不是风。
    // 低谷留在 0.1 而不是 0：完全静音会显得风停了，0.1 是「风小了」。
    const gt = ctx.currentTime;
    const gust = 0.10 + 0.90 * Math.pow(
      (0.5 + 0.5 * Math.sin(gt * 0.31 + 0.7))
      * (0.55 + 0.45 * Math.sin(gt * 0.73 + 2.1)), 0.75);
    const base = spdK * wind * altK * phaseK * gust;

    set(master.gain, 0.45 * vol);
    // 中频（呼）给足、低频只做「有体量」的暗示：手机上 200Hz 以下几乎
    // 放不出来，旧版把 0.75 的权重压在低频上，实际听到的只剩那层嘶。
    set(windMid.gain, clamp(base * 0.62, 0, 1));
    set(windLow.gain, clamp(base * 0.55, 0, 1));
    // 空气层只在明显快过巡航时才露：门槛从 0.6 抬到 1.0、上限压到 0.16
    set(windHigh.gain, clamp((spdK - 1.0) * 0.16 * wind * gust, 0, 1));
    // 中心频率 190Hz（慢）→ 610Hz（快），再叠一层十几秒周期的游走：
    // 固定中心频率会被听成「一条音高」，风自己要会换调。
    const wander = 1 + 0.14 * Math.sin(gt * 0.37 + 1.3) + 0.07 * Math.sin(gt * 0.91);
    set(windBP.frequency, (190 + 420 * clamp((spdK - 0.4) / 1.8, 0, 1)) * wander);

    set(rainGain.gain, clamp((p?.rain ?? 0) * 1.0, 0, 1));
    set(snowGain.gain, clamp((p?.snowfall ?? 0) * 0.25, 0, 1));

    // 水面：heightAt 在水面以下是湖盆/河床（-40m 级），水皮在 y=0。
    // 判据用「脚下是水」而不是「世界里有水」——飞在城堡上空不该听到水声。
    // 高度淡出给 90m：贴着水皮掠过去最响，爬升到云下就没了。
    const bp = window.__demo?.controller?.bird?.position;
    let water = 0;
    if (bp) {
      const gh = window.__world?.heightAt?.(bp.x, bp.z);
      if (typeof gh === 'number' && gh < -2) {
        water = clamp(1 - Math.max(0, bp.y) / 90, 0, 1);
        water *= 0.75 + 0.25 * clamp(spdK, 0, 1.4);
      }
    }
    // 慢起伏（1.6Hz × 0.63Hz 的拍频）：水面在动，不是一根恒定白噪
    const lap = 0.72 + 0.28 * Math.sin(ctx.currentTime * 1.6)
      * Math.sin(ctx.currentTime * 0.63 + 1.2);
    set(waterGain.gain, clamp(water * 0.55, 0, 1));
    set(waterBody.gain, clamp(water * 0.45 * lap, 0, 1));
  }, 100);

  // 录屏要带声音：canvas.captureStream 只有画面。环境音本来就在这张 WebAudio
  // 图里，挂一个媒体目的地就是「你听到什么就录什么」的副本。BGM 和两段起降
  // cue 是三个 <audio>，各自 captureStream 后再接进同一张图（MediaStream 源
  // 不占元素、不改变播放路径）；几个不同来源的流并不成一条轨，必须先在这里
  // 混好，MediaRecorder 才只带一条音轨。
  let capDest = null;
  const capGains = new Map();
  // iOS Safari 没有 HTMLMediaElement.captureStream（<audio> 元素捕获）。
  // 那边改走 createMediaElementSource：把元素接进 WebAudio，听见的和录进去的
  // 是同一路信号。总线独立于 master——master 是环境音的开关旋钮，BGM 不该被
  // 「关掉环境音」牵连。
  let mediaBus = null;
  const mediaSources = new Map();
  const bus = () => {
    if (!mediaBus) {
      mediaBus = ctx.createGain();
      mediaBus.gain.value = 1;
      mediaBus.connect(ctx.destination);
      if (capDest) mediaBus.connect(capDest);
    }
    return mediaBus;
  };
  // 把一个 <audio> 接进音频图，返回它的音量 GainNode。给 iOS 用：那里
  // HTMLMediaElement.volume 是只读的，音量只能由 WebAudio 决定。
  // 接进来之后元素不再直连扬声器，信号经 mediaBus 出去（bus 直连 destination、
  // 与 master 无关——关掉环境音不该连带静音配乐）。
  const mediaVols = new Map();
  const media = (el) => {
    const hit = mediaVols.get(el);
    if (hit) return hit;
    if (!build()) return null;
    try {
      const src = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      gain.gain.value = 1;
      src.connect(gain).connect(bus());
      mediaSources.set(el, src);   // 录屏那一路复用这个源，别再建第二个
      const rec = { src, gain };
      mediaVols.set(el, rec);
      return rec;
    } catch (err) {
      console.warn('[audio] media element', err);
      return null;
    }
  };
  const captureStream = () => {
    if (!build()) return null;
    if (!capDest) {
      capDest = ctx.createMediaStreamDestination();
      master.connect(capDest);
      if (mediaBus) mediaBus.connect(capDest);
    }
    for (const el of document.querySelectorAll('audio')) {
      if (capGains.has(el)) continue;
      if (typeof el.captureStream === 'function') {
        try {
          // 元素捕获在 Chrome 里拿的是**音量之前**的信号：实测把 volume 拧到 0
          // 仍录到满电平。所以每个元素过一道自己的增益，跟播放音量同步
          // （见下面 10Hz 的循环）——静音/调小音量时录出来的也跟着变。
          const g = ctx.createGain();
          g.gain.value = el.muted ? 0 : el.volume;
          ctx.createMediaStreamSource(el.captureStream()).connect(g).connect(capDest);
          capGains.set(el, g);
        } catch { /* 老浏览器没有元素捕获：至少还有环境音 */ }
        continue;
      }
      try {
        // 元素一旦被 WebAudio 接管就不再直连扬声器，必须经 bus 出去。
        // 只会成功一次，第二次 createMediaElementSource 会抛。
        let src = mediaSources.get(el);
        // iOS 的音量旋钮那条路已经接成 src → gain → bus：串着元素自己的音量。
        // 这里再直连一次 bus 就绕开了那道增益，录进来的电平跟滑杆无关。
        if (mediaVols.has(el)) continue;
        if (!src) {
          src = ctx.createMediaElementSource(el);
          mediaSources.set(el, src);
        }
        src.connect(bus());
      } catch (err) { console.warn('[rec] element audio', err); }
    }
    return capDest.stream;
  };

  // 界面提示音：滑杆、按钮、开关、页签、面板开合各有一声短音。
  // 音色统一（三角波基音 + 正弦泛音），音高落在五声音阶上——听感是木琴 /
  // 风铃，不是电子哔声。走独立的 uiGain 直连 destination：这是操作反馈，
  // 不该被「环境音」「配乐」开关牵连；总开关与「界面音效」开关一票否决。
  // 28ms 的最小间隔防连续拖动 / 连点糊成噪音。
  let uiGain = null;
  let tickCount = 0;
  let uiCount = 0;
  let lastUiAt = -1;

  const UI_VOICE = {
    tap:          { notes: [523.25],           dur: 0.075, gain: 0.045 },
    tab:          { notes: [783.99],           dur: 0.06,  gain: 0.042 },
    key:          { notes: [739.99],           dur: 0.07,  gain: 0.04 },
    'toggle-on':  { notes: [659.25, 987.77],   dur: 0.1,   gap: 0.055, gain: 0.052 },
    'toggle-off': { notes: [659.25, 440.0],    dur: 0.1,   gap: 0.055, gain: 0.048 },
    open:         { notes: [392.0, 587.33],    dur: 0.15,  gap: 0.05,  gain: 0.05 },
    close:        { notes: [523.25, 349.23],   dur: 0.12,  gap: 0.04,  gain: 0.044 },
  };

  const tone = (f, at, dur, gain) => {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f, at);
    const g = ctx.createGain();
    g.connect(uiGain);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    o.start(at);
    o.stop(at + dur + 0.02);
    // 八度泛音：钟琴的「亮」，也让短音在手机小喇叭上更容易听见
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f * 2, at);
    const g2 = ctx.createGain();
    g2.connect(uiGain);
    g2.gain.setValueAtTime(0.0001, at);
    g2.gain.linearRampToValueAtTime(gain * 0.3, at + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, at + dur * 0.6);
    o2.connect(g2);
    o2.start(at);
    o2.stop(at + dur);
  };

  const playUi = (kind, { k = 0 } = {}) => {
    if (hidden || !ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    if (t0 - lastUiAt < 0.028) return;
    lastUiAt = t0;
    uiCount++;
    if (kind === 'tick') tickCount++;
    if (!uiGain) {
      uiGain = ctx.createGain();
      uiGain.gain.value = 0.7;
      uiGain.connect(ctx.destination);
    }
    // 每次发声前同步音量：拖「界面音量」时下一记立刻按新音量响
    const vol = Math.max(0, Math.min(1, window.__sound?.uiVol ?? 0.7));
    uiGain.gain.setTargetAtTime(vol, t0, 0.01);
    if (kind === 'tick') {
      // A5 B5 D6 E6 G6：音高跟着滑杆位置走，拖起来是「滴滴答答」
      const scale = [880, 987.77, 1174.66, 1318.51, 1567.98];
      tone(scale[Math.abs(Math.round(k)) % scale.length], t0, 0.075, 0.055);
      return;
    }
    const v = UI_VOICE[kind] || UI_VOICE.tap;
    v.notes.forEach((f, i) => tone(f, t0 + i * (v.gap || 0), v.dur, v.gain * (i ? 0.82 : 1)));
  };

  const ui = (kind = 'tap', opts = {}) => {
    if (held) return;
    if (!built) { if (!build()) return; }
    if (hidden || !ctx) return;
    if (window.__sound?.master === false || window.__sound?.ui === false) return;
    if (ctx.state !== 'running') {
      // resume 是异步的：直接 return 会把「第一次手势」的那一记吞掉。
      // 手机上最常见的第一下正好是点设置 icon（去看声音开关），听起来
      // 就是「设置点了没声音」。挂到 resume 成功之后补播，只有这一记。
      const p = ctx.resume?.();
      if (p && typeof p.then === 'function') p.then(() => playUi(kind, opts)).catch(() => {});
      return;
    }
    playUi(kind, opts);
  };

  const tick = ({ k = 0 } = {}) => ui('tick', { k });

  // 全局委托：新加的控件只要还是 button / a / input[type=range] / .sw /
  // [aria-expanded]，就自动有对应的声音，不必逐个接线。
  const cueFor = (el) => {
    if (!(el instanceof Element)) return null;
    if (el.closest('.splash')) return null;   // 启动页有自己的起风声
    const sw = el.closest('.sw');
    if (sw) return sw.getAttribute('aria-checked') === 'true' ? 'toggle-off' : 'toggle-on';
    if (el.closest('.set-tab')) return 'tab';
    const exp = el.closest('[aria-expanded]');
    if (exp) return exp.getAttribute('aria-expanded') === 'true' ? 'close' : 'open';
    if (el.closest('input[type="range"]')) return 'tick';
    if (el.closest('button, a, [role="button"]')) return 'tap';
    return null;
  };
  window.addEventListener('pointerdown', (e) => {
    const kind = cueFor(e.target);
    if (kind) ui(kind, { k: 2 });
  }, { capture: true, passive: true });

  // 键盘操作也出声，但别把 WASD / 升降 / 俯冲这些持续驾驶键变成打字机。
  const KEY_CUES = new Set([
    'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
    'KeyL', 'KeyT', 'KeyF', 'KeyI', 'KeyO', 'KeyR', 'KeyM', 'KeyP', 'Comma', 'Escape', 'Enter', 'Tab',
  ]);
  // 旁观者：它只发声音、从不拦键，所以 always——上面谁吃掉了都得响。
  onKeydown(LAYER.sfx, (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!KEY_CUES.has(e.code)) return;
    if (e.code === 'Escape') {
      const anyOpen = document.querySelector(
        '.sound-panel:not([hidden]), .climate-panel:not([hidden]), .help-panel:not([hidden])');
      if (anyOpen) ui('close');
      return;
    }
    ui('tap', { k: 2 });
  }, { always: true });

  // QA 把手：headless 里没有真手势，靠它手动建图并读实际增益。
  window.__ambience = {
    get ctx() { return ctx; },
    get held() { return held; },
    // 交出去：跨世界跳转前把风/雨/雪一起淡到 0（见 __bgm.fadeOut 的说明）。
    // 用 ramps 而不是 suspend：悬浮式挂起会在采样点硬切，一样是「咔」。
    fadeOut(ms = 1100) {
      if (!ctx || !master || fading) return;
      fading = true;
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
        master.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.05, ms / 1000));
      } catch { /* 图已拆 */ }
    },
    hold() {
      if (held) return;
      held = true;
      ctx?.suspend?.();
    },
    release() {
      if (!held) return;
      held = false;
      if (!ctx || hidden) return;
      ctx.resume?.()?.catch?.(() => {});
    },
    get state() { return ctx ? ctx.state : 'none'; },
    build,
    captureStream,
    media,
    step,
    tick,
    ui,
    get steps() { return stepCount; },
    get ticks() { return tickCount; },
    get uis() { return uiCount; },
    levels: () => ({
      master: master?.gain.value ?? 0,
      windMid: windMid?.gain.value ?? 0,
      windLow: windLow?.gain.value ?? 0,
      windHigh: windHigh?.gain.value ?? 0,
      rain: rainGain?.gain.value ?? 0,
      snow: snowGain?.gain.value ?? 0,
      water: waterGain?.gain.value ?? 0,
      waterBody: waterBody?.gain.value ?? 0,
      bp: windBP?.frequency.value ?? 0,
      speed: window.__demo?.controller?.state?.().speed ?? 0,
    }),
  };
}

// ── 操作说明面板 ──────────────────────────────────────────────
// 鼠标：悬停即开、点击固定；留 220ms 关闭延时（指针从 i 移到卡片要穿过
// 10px 空隙）。触屏：没有「悬停」，只认点击——否则手指抬起时补发的
// pointerleave 会在点击之后把卡片关掉（用户实测「点一下就闪没了」）。
{
  const btn = document.getElementById('help-btn');
  const panel = document.getElementById('help-panel');
  const bar = btn?.closest('.hud-helpbar');
  if (btn && panel && bar) {
    const hoverable = matchMedia('(hover: hover) and (pointer: fine)').matches;
    let pinned = false;
    let timer = 0;
    const show = (v) => {
      if (!v) clearTimeout(timer);
      panel.hidden = !v;
      btn.setAttribute('aria-expanded', String(v));
    };
    const enter = () => { clearTimeout(timer); show(true); };
    const leave = () => {
      if (pinned) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!pinned) show(false); }, 220);
    };
    if (hoverable) {
      btn.addEventListener('pointerenter', enter);
      btn.addEventListener('pointerleave', leave);
      panel.addEventListener('pointerenter', () => clearTimeout(timer));
      panel.addEventListener('pointerleave', leave);
    }
    btn.addEventListener('click', () => {
      clearTimeout(timer);
      if (pinned) { pinned = false; show(false); }
      else { pinned = true; show(true); }
    });
    onKeydown(LAYER.help, (e) => {
      if (e.code !== 'Escape' || panel.hidden) return;
      e.preventDefault();
      pinned = false;
      show(false);
    });
    // 点面板外面 = 收：固定住的卡片不该一直挡着画面。落在画布上的那一下
    // 吞掉，别顺手点到鸟身就加速（同设置 / 气候面板的做法）。
    let swallow = false;
    document.addEventListener('pointerdown', (e) => {
      if (!pinned) return;
      if (bar.contains(e.target) || panel.contains(e.target)) return;
      pinned = false;
      show(false);
      if (e.target instanceof HTMLCanvasElement) {
        swallow = true;
        e.stopPropagation();
      }
    }, true);
    document.addEventListener('pointerup', (e) => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
    }, true);
  }

  // ── 性能角标：点左上标题开关 ──────────────────────────────
  // 真机上改不了地址栏，`?perf` 那个入口只有桌面和自动化脚本能用。
  // 角标本身在 boot.js 里常驻创建（默认隐藏），这里只负责那颗开关。
  // 这里在 boot 的 build 回调之外，拿不到 ctx，所以从 window.__demo 取——
  // 必须在点击时才读：模块体执行时 __demo 还没挂上。
  {
    const title = document.querySelector('.hud-title');
    if (title) {
      title.setAttribute('role', 'button');
      title.setAttribute('aria-label', t('性能角标'));
      title.addEventListener('click', () => window.__demo?.perfHud?.toggle());
    }
  }
}

// ── 暂停 ──────────────────────────────────────────────────────
// 交互与音频协作都在 src/lib/pause.js；这里只回答「现在能不能暂停」。
// 录制/倒计时是独家状态机（Esc 归它），书房和两颗全屏画自己会挂起循环、
// 也各有 Esc 出口——这些时候按 Esc 都该先伺候它们，不能抢。面板同理：
// 键盘链的优先级已经保证 Esc 先给面板，这里主要是给切后台那条路兜底。
{
  // 暂停没有 HUD 键了（2026-11-19 用户裁决）：Esc 与切后台两条路都在 pause.js。
  // 共同底线：有自己状态机的时候谁都不许暂停
  const canPauseBase = () => {
    if (isCapture) return false;
    if (document.querySelector('.splash')) return false;   // 启动页还在
    if (window.__capture?.locked || window.__capture?.recording) return false;
    if (!document.getElementById('book-overlay')?.hidden) return false;
    if (document.getElementById('piano-full') || document.getElementById('starry-full')) return false;
    // 开场模式卡和启动页同级：还没开局，Esc 归它（自由飞），不该弹暂停。
    const gate = document.getElementById('mode-gate');
    if (gate && !gate.hidden) return false;
    return true;
  };
  createPause({
    // 手动：Esc / 按钮。面板开着时 Esc 归面板，不能抢。
    canPause: () => canPauseBase() && !document.querySelector(
      '.sound-panel:not([hidden]), .climate-panel:not([hidden]),'
      + ' .help-panel:not([hidden]), #land-panel:not([hidden]),'
      + ' #journal-pop:not([hidden])'),
    // 自动（切标签页 / 失焦）比手动宽：面板开着也算人走了
    canAutoPause: canPauseBase,
  });
}
