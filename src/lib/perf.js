// 帧率诊断角标（`?perf`）：桌面上看不出问题，真正的瓶颈只在真机 GPU 上，
// 而 iPhone Safari 没有 WebGL 计时器查询（EXT_disjoint_timer_query 常被关掉），
// 唯一能拿到的是 rAF 的帧间隔。这块角标就是把这几个数摆到屏幕上：
//   fps / 平均帧时长 / 当前像素比 / 实际渲染缓冲区 / 已经降过几档
// 读数比截图更可靠，手机上截一张图就知道该砍什么。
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
  el.textContent = 'perf …';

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
    el.textContent = `${String(stats.fps).padStart(2, ' ')} fps · ${stats.avgMs.toFixed(1)}ms (worst ${worst.toFixed(1)}) · dpr ${stats.dpr}\n${stats.buf} · 降档 ${stats.drops}${tag ? '\n' + tag : ''}`;
  }

  return {
    el,
    stats,
    tick(ms, renderer, governor) {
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
