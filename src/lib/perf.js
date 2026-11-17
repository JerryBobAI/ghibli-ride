// 帧率诊断角标：桌面上看不出问题，真正的瓶颈只在真机 GPU 上，
// 而 iPhone Safari 没有 WebGL 计时器查询（EXT_disjoint_timer_query 常被关掉），
// 唯一能拿到的是 rAF 的帧间隔。这块角标就是把这几个数摆到屏幕上：
//   fps / 平均帧时长 / 当前像素比 / 实际渲染缓冲区 / 已经降过几档
// 读数比截图更可靠，手机上截一张图就知道该砍什么。
//
// 默认隐藏，点标题（`.hud-title`）开关——真机上没法改地址栏加 `?perf`，
// 每次排查都要换一次 URL 就等于「这个功能在真机上不存在」。`?perf` 仍然
// 一开始就展示，给自动化脚本和「复制一条能复现的链接」用。
//
// 角标里还带三个**调试盘旋**入口（两个小圈 + 一个大圈）：只负责摆按钮，
// 真正的相机逻辑由调用方通过 `setOrbitHandler` 注册——这个模块不知道场景。
export function createPerfHud(opts = {}) {
  // 角标得能自己说明「现在是什么条件」：真机排查靠用户截图回传，一张图上
  // 只有 fps 和 buf，分不清是原样、?noshadow 还是旧版本，来回问一轮就是
  // 十几分钟。tag 由调用方给（当前开的诊断开关 + 构建号），空则不长这一行。
  const tag = opts.tag ? String(opts.tag) : '';
  // 调试盘旋的回调：由 main.js 在场景建好后注册。没注册时那排按钮不出现。
  let orbitHandler = null;
  const el = document.createElement('div');
  el.id = 'perf-hud';
  // 不再是纯装饰：底下带着可点的调试按钮，交给读屏正常识别。
  el.style.cssText = [
    'position:fixed',
    'top:calc(env(safe-area-inset-top, 0px) + 6px)',
    'left:calc(env(safe-area-inset-left, 0px) + 6px)',
    'z-index:90',
    'padding:4px 7px',
    'border-radius:6px',
    'background:rgba(12,16,26,0.62)',
    'color:#e8f0ff',
    'font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace',
    'letter-spacing:0.2px',
    'pointer-events:none',
    'text-shadow:0 1px 2px rgba(0,0,0,0.5)',
  ].join(';');

  // 数字行和调试按钮分成两块：paint() 每 500ms 重写数字行的 textContent，
  // 写成整个 el.textContent 会把按钮一起擦掉。
  const statEl = document.createElement('div');
  statEl.style.whiteSpace = 'pre';
  statEl.textContent = 'perf …';
  el.appendChild(statEl);

  // 调试盘旋入口：三个圈二选一，点中同一个再点一次退出。
  // 容器照旧 pointer-events:none，只有按钮自己接事件——角标平时不该挡住画布。
  const dbgEl = document.createElement('div');
  dbgEl.style.cssText = 'display:flex;gap:4px;margin-top:4px';
  dbgEl.hidden = true;
  const orbitBtns = new Map();
  for (const [key, label] of [['house', '环·主宅'], ['court', '环·庭院'],
    ['estate', '环·庄园'], ['wide', '环·周边']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', 'false');
    b.style.cssText = [
      'pointer-events:auto',
      'font:inherit',
      'color:#e8f0ff',
      'background:rgba(255,255,255,0.10)',
      'border:1px solid rgba(255,255,255,0.22)',
      'border-radius:4px',
      'padding:2px 6px',
      'cursor:pointer',
      'text-shadow:none',
    ].join(';');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      orbitHandler?.(key);
    });
    orbitBtns.set(key, b);
    dbgEl.appendChild(b);
  }
  el.appendChild(dbgEl);

  // 挂在标题下方：标题是左上角的品牌块，角标放同一角会盖住它。
  // 顶距按标题块高算：12px 顶距 + 小字 ~14px + h1（手机 20 / 桌面 26px）
  // ≈ 56~62px，留 76px 让 h1 的下沿和角标之间有一道气口。
  el.style.top = 'calc(env(safe-area-inset-top, 0px) + 76px)';
  el.hidden = true;

  let sum = 0;
  let n = 0;
  let worst = 0;
  let sinceUpdate = 0;
  const stats = { fps: 0, avgMs: 0, p95Ms: 0, dpr: 0, buf: '', drops: 0 };

  function paint(renderer, governor) {
    stats.fps = n ? +(1000 / (sum / n)).toFixed(0) : 0;
    stats.avgMs = n ? +(sum / n).toFixed(1) : 0;
    stats.p95Ms = worst;
    stats.dpr = +(renderer.getPixelRatio()).toFixed(2);
    stats.buf = `${renderer.domElement.width}×${renderer.domElement.height}`;
    stats.drops = governor?.drops ?? 0;
    // 隐藏时只更新数字不动 DOM：`?perf` 关掉之后角标还要给脚本读
    if (el.hidden) return;
    statEl.textContent = `${String(stats.fps).padStart(2, ' ')} fps · ${stats.avgMs.toFixed(1)}ms (worst ${worst.toFixed(1)}) · dpr ${stats.dpr}\n${stats.buf} · 降档 ${stats.drops}${tag ? '\n' + tag : ''}`;
  }

  // 打开的那一下不要等 500ms 的刷新窗：拿上一帧的引用立刻画一次
  let lastRenderer = null;
  let lastGov = null;
  function setVisible(v) {
    el.hidden = !v;
    if (!el.hidden && lastRenderer && n) paint(lastRenderer, lastGov);
  }

  // 注册盘旋入口。传 null 收起按钮（场景还没建好 / 没有庄园时不该出现）。
  function setOrbitHandler(fn) {
    orbitHandler = typeof fn === 'function' ? fn : null;
    dbgEl.hidden = !orbitHandler;
  }

  // 当前激活的圈（key），null = 不在盘旋。按钮状态由它同步，
  // 不做成「点击后自己切」，切换失败的场景由 main.js 说了算。
  function setOrbitActive(key) {
    for (const [k, b] of orbitBtns) {
      const on = k === key;
      b.setAttribute('aria-pressed', String(on));
      b.style.background = on ? 'rgba(120,180,255,0.42)' : 'rgba(255,255,255,0.10)';
      b.style.borderColor = on ? 'rgba(150,200,255,0.75)' : 'rgba(255,255,255,0.22)';
    }
  }

  return {
    el,
    stats,
    setVisible,
    setOrbitHandler,
    setOrbitActive,
    get visible() { return !el.hidden; },
    toggle() { setVisible(el.hidden); },
    tick(ms, renderer, governor) {
      lastRenderer = renderer;
      lastGov = governor;
      // 切后台/首帧的长间隔不算负荷
      if (ms > 0 && ms < 400) {
        sum += ms;
        n++;
        if (ms > worst) worst = ms;
      }
      sinceUpdate += ms;
      if (sinceUpdate >= 500) {
        paint(renderer, governor);
        sum = 0;
        n = 0;
        worst = 0;
        sinceUpdate = 0;
      }
    },
  };
}
