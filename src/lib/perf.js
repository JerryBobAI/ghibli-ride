// 帧率诊断角标：桌面上看不出问题，真正的瓶颈只在真机 GPU 上，
// 而 iPhone Safari 没有 WebGL 计时器查询（EXT_disjoint_timer_query 常被关掉），
// 唯一能拿到的是 rAF 的帧间隔。这块角标就是把这几个数摆到屏幕上：
//   fps / 平均帧时长 / 当前像素比 / 实际渲染缓冲区 / 已经降过几档
// 读数比截图更可靠，手机上截一张图就知道该砍什么。
//
// 默认隐藏，点标题（`.hud-title`）开关——真机上没法改地址栏加 `?perf`，
// 每次排查都要换一次 URL 就等于「这个功能在真机上不存在」。`?perf` 仍然
// 一开始就展示，给自动化脚本和「复制一条能复现的链接」用。
export function createPerfHud(opts = {}) {
  // 角标得能自己说明「现在是什么条件」：真机排查靠用户截图回传，一张图上
  // 只有 fps 和 buf，分不清是原样、?noshadow 还是旧版本，来回问一轮就是
  // 十几分钟。tag 由调用方给（当前开的诊断开关 + 构建号），空则不长这一行。
  const tag = opts.tag ? String(opts.tag) : '';
  const el = document.createElement('div');
  el.id = 'perf-hud';
  el.setAttribute('aria-hidden', 'true');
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
    'white-space:pre',
    'pointer-events:none',
    'text-shadow:0 1px 2px rgba(0,0,0,0.5)',
  ].join(';');
  // 文字单独放一个节点：角标里还要挂按钮行（见 addAction），直接写
  // el.textContent 会把整行按钮一起清掉。
  const textEl = document.createElement('div');
  textEl.textContent = 'perf …';
  el.appendChild(textEl);
  // 挂在标题下方：标题是左上角的品牌块，角标放同一角会盖住它。
  // 顶距按标题块高算：12px 顶距 + 小字 ~14px + h1（手机 20 / 桌面 26px）
  // ≈ 56~62px，留 76px 让 h1 的下沿和角标之间有一道气口。
  el.style.top = 'calc(env(safe-area-inset-top, 0px) + 76px)';
  // 调试按钮行：挂在角标内部，跟着角标一起显隐，点标题打开就能点到。
  // el 本体是 pointer-events:none（不挡画面触摸），这一行单独开回 auto。
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:4px;margin-top:5px;pointer-events:auto';
  bar.hidden = true;
  el.appendChild(bar);
  el.hidden = true;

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
    textEl.textContent = `${String(stats.fps).padStart(2, ' ')} fps · ${stats.avgMs.toFixed(1)}ms (worst ${worst.toFixed(1)}) · dpr ${stats.dpr}\n${stats.buf} · 降档 ${stats.drops}${note ? ' · ' + note : ''}${tag ? '\n' + tag : ''}`;
  }

  // 打开的那一下不要等 500ms 的刷新窗：拿上一帧的引用立刻画一次
  let lastRenderer = null;
  let lastGov = null;
  function setVisible(v) {
    el.hidden = !v;
    if (!el.hidden && lastRenderer && n) paint(lastRenderer, lastGov);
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
    get visible() { return !el.hidden; },
    toggle() { setVisible(el.hidden); },
    // 角标里的调试按钮（本项目用来选盘旋环）。
    // 返回句柄而不是裸节点：选中态的高亮样式留在这里，调用方只管说
    // 「现在这条是选中的」，不重复一份颜色。
    addAction(label, onClick) {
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
    },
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
