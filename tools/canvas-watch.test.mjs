// 画布体检的判据本身也要守：真机实测丢上下文后的事件一次都不送达，只能靠
// 中心块的三条统计特征（全透明 / 全白 / 没方差）判「没画出来」。这里用一个
// 假的 renderer 把块内容喂进去，确认每条判据都只在该触发时触发。
// 标定见 src/lib/canvas-watch.js 头注释：健康页 std 19.6–53，白画布 std 0。
import test from 'node:test';
import assert from 'node:assert/strict';

// 模块构造时会起一个轮询等 body.ready：给一个永远就绪的假文档
globalThis.document = { body: { classList: { contains: () => true } } };
const { watchCanvas } = await import('../src/lib/canvas-watch.js');

// fill 可以是常量 [r,g,b,a]，也可以是按像素序号返回颜色的函数
const fakeGL = ({ size = 8, lost = false, fill }) => ({
  isContextLost: () => lost,
  drawingBufferWidth: size,
  drawingBufferHeight: size,
  RGBA: 6408,
  UNSIGNED_BYTE: 512,
  readPixels: (_x, _y, _w, _h, _f, _t, out) => {
    for (let i = 0; i < out.length; i += 4) {
      const c = typeof fill === 'function' ? fill(i >> 2) : fill;
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = c[3];
    }
  },
});
const renderer = (opts) => ({ getContext: () => fakeGL(opts) });

// 健康画面：不透明、亮度有起伏（std 远超 0.8）
const healthy = (i) => { const v = 90 + (i % 9) * 14; return [v, v - 8, v - 22, 255]; };

const tick = () => new Promise((r) => setTimeout(r, 0));
const ready = () => new Promise((r) => setTimeout(r, 300));   // 等轮询见到 body.ready

test('有内容的块：不判死，并且采样一次就收工', async () => {
  let dead = 0;
  const w = watchCanvas(renderer({ fill: healthy }), { onDead: () => dead++, frames: 1, samples: 3, delayMs: 0 });
  await ready();
  for (let i = 0; i < 20; i++) { w.frame(); await tick(); }
  assert.equal(dead, 0);
});

test('连续全透明：判死一次，之后不再重复触发', async () => {
  let dead = 0;
  const w = watchCanvas(renderer({ fill: [0, 0, 0, 0] }), { onDead: () => dead++, frames: 1, samples: 3, delayMs: 0 });
  await ready();
  for (let i = 0; i < 30; i++) { w.frame(); await tick(); }
  assert.equal(dead, 1);
});

test('整块纯白（上下文恢复后 three 资源全旧）：判死', async () => {
  let dead = 0;
  const w = watchCanvas(renderer({ fill: [255, 255, 255, 255] }), { onDead: () => dead++, frames: 1, samples: 1, delayMs: 0 });
  await ready();
  w.frame();
  assert.equal(dead, 1);
});

test('整块纯色没有方差：判死', async () => {
  let dead = 0;
  const w = watchCanvas(renderer({ fill: [128, 128, 128, 255] }), { onDead: () => dead++, frames: 1, samples: 1, delayMs: 0 });
  await ready();
  w.frame();
  assert.equal(dead, 1);
});

test('偶尔一帧读到空不算数：中途读到内容就收工', async () => {
  let dead = 0;
  let painted = false;
  const w = watchCanvas({ getContext: () => fakeGL({ fill: (i) => (painted ? healthy(i) : [0, 0, 0, 0]) }) }, { onDead: () => dead++, frames: 1, samples: 5, delayMs: 0 });
  await ready();
  w.frame(); w.frame();            // 两帧空
  painted = true;                  // 第三帧有画了
  w.frame();
  for (let i = 0; i < 20; i++) { w.frame(); await tick(); }
  assert.equal(dead, 0);
});

test('上下文已丢：直接判死', async () => {
  let dead = 0;
  const gl = { ...fakeGL({ fill: [0, 0, 0, 0] }), isContextLost: () => true };
  const w = watchCanvas({ getContext: () => gl }, { onDead: () => dead++, frames: 1, samples: 1, delayMs: 0 });
  await ready();
  w.frame();
  assert.equal(dead, 1);
});

test('drawingBuffer 被压成 0×0：判死', async () => {
  let dead = 0;
  const gl = { ...fakeGL({ fill: [0, 0, 0, 0] }), drawingBufferWidth: 0, drawingBufferHeight: 0 };
  const w = watchCanvas({ getContext: () => gl }, { onDead: () => dead++, frames: 1, samples: 1, delayMs: 0 });
  await ready();
  w.frame();
  assert.equal(dead, 1);
});
