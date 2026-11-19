// 画布体检 —— 「这一页到底有没有画出来」
//
// 真机实测过两种失败形态，webglcontextlost 一次都没送达，事件守卫完全没被
// 触发，所以只能绕过事件直接看像素：
//   ① 上下文被回收还没恢复：画布全透明，透出 html 的渐变底；
//   ② 上下文被自动恢复：three 的 GPU 资源全是旧的，整屏画成一片白。
// 判据就是「没有内容」的三条特征，取中心一块来量（单像素太容易被偶发状态骗）：
//   全透明（含 drawingBuffer 被压成 0×0）/ 几乎全白 / 几乎没有方差。
// 标定：健康页中心块 std ≈ 19.6（天空）、53.1（海底）；白画布 std=0、white=1；
// 丢上下文后 buffer 变 0×0——阈值取 0.9 / 0.8，离两边都远。
//
// 三个讲究：
//   ① drawing buffer 一旦交给合成器就被清空，所以必须在 render 之后、同一个
//      任务里读（这也是本模块只提供 frame() 给渲染钩子调的原因）；
//   ② 只在 body.ready（boot 的首帧标记）之后再隔一会开始采——首帧前后本来
//      就有合法的空窗，太早采会把正常页判死；
//   ③ 要连续 samples 次「没内容」才算死，采样之间还隔 frames 帧：尺寸变更、
//      合成器抢跑都可能有单帧读到空。

const N = 48;                 // 采样块边长（像素）
const CLEAR_MAX = 0.9;        // 全透明占比超过这个 = 没画
const WHITE_MAX = 0.9;        // 纯白占比超过这个 = 没画
const STD_MIN = 0.8;          // 亮度标准差低于这个 = 没画

export function watchCanvas(renderer, { onDead, frames = 6, samples = 8, delayMs = 1200 } = {}) {
  let readyAt = 0;
  let left = samples;
  let tick = 0;
  let stopped = false;

  const poll = setInterval(() => {
    if (stopped) return;
    if (!document.body.classList.contains('ready')) return;
    clearInterval(poll);
    readyAt = performance.now();
  }, 250);

  const stop = () => {
    stopped = true;
    clearInterval(poll);
  };

  const read = () => {
    const gl = renderer.getContext();
    if (gl.isContextLost()) return { dead: true, why: 'lost' };
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!w || !h) return { dead: true, why: 'zero-buffer' };

    const bw = Math.min(N, w);
    const bh = Math.min(N, h);
    const px = new Uint8Array(bw * bh * 4);
    gl.readPixels((w - bw) >> 1, (h - bh) >> 1, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);

    const n = bw * bh;
    let sum = 0, sum2 = 0, white = 0, clear = 0;
    for (let i = 0; i < px.length; i += 4) {
      const y = px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722;
      sum += y;
      sum2 += y * y;
      if (px[i + 3] === 0) clear++;
      else if (px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255) white++;
    }
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    const stats = { mean: +mean.toFixed(1), std: +std.toFixed(2), white: +(white / n).toFixed(3), clear: +(clear / n).toFixed(3) };
    if (stats.clear > CLEAR_MAX) return { dead: true, why: 'clear', stats };
    if (stats.white > WHITE_MAX) return { dead: true, why: 'white', stats };
    if (stats.std < STD_MIN) return { dead: true, why: 'flat', stats };
    return { dead: false, stats };
  };

  const frame = () => {
    if (stopped || !readyAt) return;
    if (performance.now() - readyAt < delayMs) return;
    if ((tick++ % frames) !== 0) return;

    let r;
    try { r = read(); } catch { r = { dead: true, why: 'throw' }; }

    if (!r.dead) { stop(); return; }        // 有内容，收工，之后不再采样
    if (--left === 0) { stop(); onDead?.(r); }
  };

  return { frame, stop };
}
