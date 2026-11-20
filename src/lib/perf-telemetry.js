// 生产可观测性：每 5 秒把一窗帧时延与渲染开销打到后台（/__probe）。
//
// 存在的理由只有一个——让「改了哪一条、p95 有没有降」变成可以前后对比的
// 曲线，而不是靠「感觉顺了一点」。验收门（p95 ≤33ms、5 分钟不爬升）如果
// 没有这条通道，就只能靠人盯着手机猜。
//
// 三条纪律：
//   ① 渲染循环里零分配：帧时长进预分配的 Float32Array 环形缓冲，分位数
//      每 5 秒算一次，用第二块预分配缓冲排序。
//   ② 切后台/首帧的长间隔（>400ms）不进样本：那不是负荷，是暂停。
//   ③ 上报走 sendBeacon（页面正在跳转时也能发出去），端点不存在就静默失败。
//
// 注意 renderer.info 与 EffectComposer：composer 每个 pass 都调一次
// renderer.render，默认 autoReset 会把 calls 重置成「最后一个全屏 quad」。
// 调用方必须先 renderer.info.autoReset = false，并在每帧开头 reset()。

const WINDOW_MS = 5000;
const CAP = 1024;

// 诊断开关串：进 payload 的 diag 字段。一次算好，每窗只拼一次。
const diagTag = (() => {
  const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const parts = [];
  for (const k of ['noshadow', 'nobloom', 'nograss', 'nofxaa', 'nofilm', 'basicshadow']) {
    if (q.has(k)) parts.push(k);
  }
  for (const k of ['dpr', 'hide']) {
    const v = q.get(k);
    if (v) parts.push(`${k}=${v}`);
  }
  return parts.join(',');
})();

export function createPerfTelemetry({
  renderer, stats = {}, scene = 'sky', build = '', on = true,
} = {}) {
  const ring = new Float32Array(CAP);
  const scratch = new Float32Array(CAP);
  // 每帧主线程里从「开始更新」到「提交完 draw」的忙时。和帧间隔一起看才
  // 分得清「CPU 自己算得慢」还是「GPU 拖住了」：忙时≈间隔 → CPU/驱动提交
  // 受限；忙时远小于间隔 → GPU 或等待 vsync。
  const workRing = new Float32Array(CAP);
  const workScratch = new Float32Array(CAP);
  let n = 0;
  let at = 0;
  let wn = 0;
  let wat = 0;
  let sinceMs = 0;
  let lostCount = 0;

  const send = (obj) => {
    try {
      const msg = JSON.stringify(obj);
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/__probe', new Blob([msg], { type: 'text/plain' }));
      } else {
        fetch('/__probe', { method: 'POST', body: msg, keepalive: true }).catch(() => {});
      }
    } catch { /* 没端点就算了 */ }
  };

  // 分位数：先拷进 scratch 再排，环形缓冲本身不动
  const pctIn = (src, len, dst, p) => {
    if (!len) return 0;
    dst.set(src.subarray(0, len));
    const a = len === dst.length ? dst : dst.subarray(0, len);
    a.sort();
    return +a[Math.min(len - 1, Math.floor(p * len))].toFixed(1);
  };
  const pct = (p) => pctIn(ring, n, scratch, p);

  const flush = () => {
    if (!n) return;
    const p50 = pct(0.5);
    const p95 = pct(0.95);
    const max = pct(1);
    const info = renderer.info;
    const r = info.render;
    const m = info.memory;
    let heap = null;
    try { heap = Math.round(performance.memory.usedJSHeapSize / 1048576); } catch { /* Safari 没有这个 API */ }

    // window.__perf 的形状按验收要求铺开：calls / tris / geo / tex / dpr /
    // frameMs{p50,p95} / mem。角标和 QA 脚本读的是同一个对象。
    stats.frameMs = stats.frameMs || { p50: 0, p95: 0 };
    stats.frameMs.p50 = p50;
    stats.frameMs.p95 = p95;
    stats.frameMs.max = max;
    stats.calls = r.calls;
    stats.tris = r.triangles;
    stats.geo = m.geometries;
    stats.tex = m.textures;
    stats.mem = heap;
    stats.lost = lostCount;

    send({
      k: 'perf', v: build, scene,
      p50, p95, max,
      calls: r.calls, tris: r.triangles,
      geo: m.geometries, tex: m.textures,
      dpr: +renderer.getPixelRatio().toFixed(2),
      devicePixelRatio: window.devicePixelRatio,
      heapMB: heap, lost: lostCount,
      // 阴影节拍与鸟离世界原点的水平距离：日志里直接看得到门控有没有生效，
      // 不用再从 calls/tris 的跳动反推（那是单帧快照，噪声大）。
      shadow: stats.shadowEvery ?? null, r: stats.birdR ?? null,
      // 主线程忙时（ms）：w50/w95 与 p50/p95 一比就知道是谁在拖。
      w50: pctIn(workRing, wn, workScratch, 0.5),
      w95: pctIn(workRing, wn, workScratch, 0.95),
      // 锁帧与隔帧状态：p50 被锁在 33.3 时，锁没锁、倍数多少必须一起看。
      lock: stats.lock ?? null, div: stats.paceDiv ?? null,
      // 诊断开关自报：哪一轮是哪一档，日志里必须能自证。
      // 之前靠 tris 反推「这轮是不是真的 hide=trees」，一轮白跑。
      diag: diagTag,
      vis: document.visibilityState,
      ts: Date.now(),
    });
    n = 0;
    at = 0;
    wn = 0;
    wat = 0;
  };

  // 上下文丢失单独一条：iOS 在内存压力下会丢 context，这条计数就是我们
  // 「切场景 10 次后是否回基线」的判据（canvas-watch 负责白屏体检，这条
  // 负责事件本身）。
  renderer.domElement.addEventListener('webglcontextlost', () => {
    lostCount++;
    send({
      k: 'perf', v: build, scene, event: 'contextlost', n: lostCount,
      dpr: +renderer.getPixelRatio().toFixed(2), ts: Date.now(),
    });
  });

  return {
    get lostCount() { return lostCount; },
    get samples() { return n; },
    windowMs: WINDOW_MS,
    // 每帧喂入原始帧间隔（ms）与本帧主线程忙时（ms，可缺省）
    tick(ms, workMs) {
      if (!on) return;
      if (!(ms > 0 && ms < 400)) return;   // 切后台 / 首帧的长间隔不算负荷
      ring[at] = ms;
      at = (at + 1) % CAP;
      if (n < CAP) n++;
      if (workMs > 0 && workMs < 400) {
        workRing[wat] = workMs;
        wat = (wat + 1) % CAP;
        if (wn < CAP) wn++;
      }
      sinceMs += ms;
      if (sinceMs >= WINDOW_MS) { sinceMs = 0; flush(); }
    },
    flush,
  };
}
