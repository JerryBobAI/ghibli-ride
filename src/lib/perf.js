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
  // 文字单独放一个节点：角标里还要挂按钮行（见 addAction），直接写
  // el.textContent 会把整行按钮一起清掉。
  const textEl = document.createElement('div');
  // 读数里带换行（第二行是缓冲尺寸、降档数、tag），默认 white-space 会把它
  // 折成空格，必须 pre。
  textEl.style.whiteSpace = 'pre';
  textEl.textContent = 'perf …';
  el.appendChild(textEl);
  // 挂在标题下方：标题是左上角的品牌块，角标放同一角会盖住它。
  // 顶距按标题块高算：12px 顶距 + 小字 ~14px + h1（手机 20 / 桌面 26px）
  // ≈ 56~62px，留 76px 让 h1 的下沿和角标之间有一道气口。
  el.style.top = 'calc(env(safe-area-inset-top, 0px) + 76px)';
  // 调试按钮行：挂在角标内部，跟着角标一起显隐，点标题打开就能点到。
  // el 本体是 pointer-events:none（不挡画面触摸），这一行单独开回 auto。
  const bar = document.createElement('div');
  // 两套调试按钮（选环 4 个 + 盘旋 4 个）共用这一行，手机上放不下就换行，
  // 别把角标撑出屏幕右沿。
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;pointer-events:auto';
  bar.hidden = true;
  el.appendChild(bar);
  el.hidden = true;
  // 上面的 outline:none 把鼠标点按的焦点框去掉了；键盘 Tab 走到按钮时
  // 仍然要看得见焦点，所以补一条只在 `:focus-visible` 生效的描边。
  if (!document.getElementById('perf-hud-focus')) {
    const st = document.createElement('style');
    st.id = 'perf-hud-focus';
    st.textContent = '#perf-hud button:focus-visible{outline:2px solid rgba(160,215,255,0.9);outline-offset:1px}';
    document.head.appendChild(st);
  }

  let sum = 0;
  let n = 0;
  let worst = 0;
  let sinceUpdate = 0;
  let note = '';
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
    textEl.textContent = `${String(stats.fps).padStart(2, ' ')} fps · ${stats.avgMs.toFixed(1)}ms (worst ${worst.toFixed(1)}) · dpr ${stats.dpr}\n${stats.buf} · ${stats.calls ?? '—'} calls · ${Math.round((stats.tris || 0) / 1000)}k tris · 降档 ${stats.drops}${note ? ' · ' + note : ''}${tag ? '\n' + tag : ''}`;
  }

  // 打开的那一下不要等 500ms 的刷新窗：拿上一帧的引用立刻画一次
  let lastRenderer = null;
  let lastGov = null;
  function setVisible(v) {
    el.hidden = !v;
    if (!el.hidden && lastRenderer && n) paint(lastRenderer, lastGov);
  }

  // 角标里的调试按钮（本项目用来选环/选盘旋圈）。
  // 返回句柄而不是裸节点：选中态的高亮样式留在这里，调用方只管说
  // 「现在这条是选中的」，不重复一份颜色。
  function addAction(label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = [
      'font:inherit',
      'padding:1px 7px',
      'border-radius:999px',
      'border:1px solid rgba(255,255,255,0.24)',
      'background:rgba(255,255,255,0.10)',
      'color:inherit',
      'cursor:pointer',
      'pointer-events:auto',
      // 点完不要把浏览器的焦点框留在按钮上：连点比对时一圈蓝边很扎眼，
      // 而且它和下面 setActive 的选中态叠在一起，分不清哪个才是状态。
      'outline:none',
      '-webkit-tap-highlight-color:transparent',
    ].join(';');
    // 按钮不在 canvas 上，画面手势收不到这一下；stopPropagation 只用来
    // 拦住 document 上「点空白关面板」那一类监听。
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    const handle = {
      el: b,
      setActive(v) {
        b.style.background = v ? 'rgba(122,192,255,0.42)' : 'rgba(255,255,255,0.10)';
        b.style.borderColor = v ? 'rgba(160,215,255,0.85)' : 'rgba(255,255,255,0.24)';
        b.setAttribute('aria-pressed', v ? 'true' : 'false');
      },
    };
    handle.setActive(false);
    bar.hidden = false;
    bar.appendChild(b);
    return handle;
  }

  // 调试盘旋入口：和选环那排共用同一条 addAction 按钮行，不另开一排——
  // 两排按钮会把本来就小的角标撑成两块。key 的顺序就是按钮顺序。
  // 只留庄园庭院那一圈：主宅 / 庄园 / 周边三个圈平时用不上，按钮挤在角标
  // 里反而让选环那排看不清。
  // 按钮名别叫「庭院圈」：那是航线环的按钮（见 main.js 的 ringShort），
  // 这里只是把相机绕到宅院上空看房子的调试机位。
  const ORBIT_BTNS = [['court', '环绕宅院'], ['sky', '飞天']];
  const orbitBtns = new Map();
  let orbitSep = null;
  function setOrbitHandler(fn) {
    orbitHandler = typeof fn === 'function' ? fn : null;
    if (!orbitHandler) {
      for (const h of orbitBtns.values()) h.el.remove();
      orbitBtns.clear();
      orbitSep?.remove();
      orbitSep = null;
      return;
    }
    if (orbitBtns.size) return;
    // 这两组按钮管的是完全不同的东西：前面几个选「鸟飞哪条环」，后面选
    // 「相机绕谁转」。中间不隔开就会被读成一组单选——实测用户把「点了盘旋、
    // 大圈还亮着」当成了 bug。小标签比换配色省地方，也说得清。
    orbitSep = document.createElement('span');
    orbitSep.textContent = '盘旋';
    orbitSep.style.cssText = 'align-self:center;font-size:9px;letter-spacing:0.12em;opacity:0.5;margin:0 1px 0 4px';
    bar.appendChild(orbitSep);
    for (const [key, label] of ORBIT_BTNS) {
      orbitBtns.set(key, addAction(label, () => orbitHandler?.(key)));
    }
  }
  // 当前激活的圈（key），null = 不在盘旋。切换成不成功由 main.js 说了算。
  function setOrbitActive(key) {
    for (const [k, h] of orbitBtns) h.setActive(k === key);
  }

  return {
    el,
    stats,
    setVisible,
    // 角标第三行的附加说明（当前只有「锁帧」在用）：像降档数一样，
    // 用户截图回传时一眼能看出「现在是不是已经限帧了」。
    setNote(s) {
      const v = s ? String(s) : '';
      if (v === note) return;
      note = v;
      if (!el.hidden && lastRenderer) paint(lastRenderer, lastGov);
    },
    setOrbitHandler,
    setOrbitActive,
    get visible() { return !el.hidden; },
    toggle() { setVisible(el.hidden); },
    addAction,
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
