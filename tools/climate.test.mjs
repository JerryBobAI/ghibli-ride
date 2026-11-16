import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compose, sanitize, ClimateDriver,
  ALLOWED_WEATHER, ALLOWED_LIGHT, SEASONS, LIGHT,
} from '../climate.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('summer / clear / afternoon 等于改造前基线', () => {
  const p = compose('summer', 'clear', 'afternoon');
  near(p.sunIntensity, 3.35);
  near(p.fogNear, 1100);
  near(p.fogFar, 6200);
  near(p.leafMix, 0);
  near(p.groundMix, 0);
  near(p.groundSnow, 0);
  near(p.ice, 0);
  near(p.rain, 0);
  near(p.snowfall, 0);
  near(p.wet, 0);
  near(p.sunDir[1], 0.34 / Math.hypot(0.52, 0.34, 0.78));
});

test('夏季天空乘子恒等：晴空与旧值逐位相等', () => {
  const p = compose('summer', 'clear', 'afternoon');
  // 旧实现就是 LIGHT.afternoon 的原值经过 towardGrey(…, 0)，k=0 时数值不变。
  // skyZenithMul/skyHorizonMul 必须是 [1,1,1]，否则基线回归立刻破。
  assert.deepEqual(p.zenith, LIGHT.afternoon.zenith);
  assert.deepEqual(p.horizon, LIGHT.afternoon.horizon);
});

test('秋季天空偏暖：horizon 的 R 分量高于其余三季', () => {
  const autumn = compose('autumn', 'clear', 'afternoon').horizon[0];
  for (const s of ['spring', 'summer', 'winter']) {
    assert.ok(autumn > compose(s, 'clear', 'afternoon').horizon[0],
      `autumn horizon R ${autumn} 应大于 ${s}`);
  }
});

test('winter / golden 太阳不落到地平线下', () => {
  const p = compose('winter', 'clear', 'golden');
  // 钳位后正好落在 1°，浮点上取等号即可（Math.sin 同一个输入值）
  assert.ok(p.sunDir[1] >= Math.sin(Math.PI / 180) - 1e-9,
    `winter/golden 的 sunDir.y=${p.sunDir[1]} 不应低于 sin(1°)`);
});

test('winter / snow 有积雪、结冰、飘雪', () => {
  const p = compose('winter', 'snow', 'afternoon');
  near(p.groundSnow, 1);
  near(p.ice, 1);
  near(p.snowfall, 1);
  near(p.sunIntensity, 3.35 * 0.55);
});

test('非法组合回退', () => {
  assert.deepEqual(sanitize({ season: 'winter', weather: 'rain', light: 'afternoon' }),
    { season: 'winter', weather: 'clear', light: 'afternoon' });
  assert.deepEqual(sanitize({ season: 'autumn', weather: 'rain', light: 'golden' }),
    { season: 'autumn', weather: 'rain', light: 'afternoon' });
  assert.deepEqual(sanitize({ season: 'spring', weather: 'overcast', light: 'golden' }),
    { season: 'spring', weather: 'overcast', light: 'golden' });
});

test('合法预设恰好 20 套', () => {
  let n = 0;
  for (const s of Object.keys(SEASONS))
    for (const w of ALLOWED_WEATHER[s])
      for (const l of ALLOWED_LIGHT[w]) n++;
  assert.equal(n, 20);
});

test('原型链键不当成已知键（URL 白屏回归）', () => {
  const d = new ClimateDriver({ season: 'constructor' }, { check: false });
  assert.equal(d.combo.season, 'summer');
  assert.ok(Array.isArray(d.params.leafColor));
  // 默认 check 路径同样不能炸：sanitize 的表查询也要只认自有键
  const s = new ClimateDriver({ season: 'constructor' });
  assert.equal(s.combo.season, 'summer');
  assert.ok(Array.isArray(s.params.leafColor));
});

test('set 入参非法时不改变组合', () => {
  const d = new ClimateDriver({ season: 'summer', weather: 'overcast', light: 'afternoon' });
  const before = { ...d.combo };
  const params = d.params;
  d.set('weather');             // 缺 name
  d.set('weather', 'drizzle');  // 表外值
  assert.deepEqual(d.combo, before);
  assert.equal(d.params, params, '非法入参应原样返回当前 params');
});

test('driver 过渡与瞬时设置', () => {
  const d = new ClimateDriver({ season: 'summer', weather: 'clear', light: 'afternoon' });
  d.set('season', 'winter');
  near(d.params.groundSnow, 0);
  d.update(1.25);
  assert.ok(d.params.groundSnow > 0 && d.params.groundSnow < 1);
  d.update(1.25);
  near(d.params.groundSnow, 1);
  d.set('weather', 'snow', { instant: true });
  near(d.params.snowfall, 1);
});

test('夏季晴空午后分级恒等：成片一个像素都不该变', () => {
  const p = compose('summer', 'clear', 'afternoon');
  assert.deepEqual(p.gradeShadow, [1, 1, 1]);
  assert.deepEqual(p.gradeHigh, [1, 1, 1]);
  near(p.gradeSplit, 0);
  near(p.gradeSat, 1);
  near(p.gradeLift, 0);
  near(p.gradeExposure, 1);
});

test('分级方向：秋暖亮部/冬冷暗部，黄金时刻分离最强', () => {
  const a = compose('autumn', 'clear', 'afternoon');
  const w = compose('winter', 'clear', 'afternoon');
  const g = compose('summer', 'clear', 'golden');
  assert.ok(a.gradeHigh[0] > a.gradeHigh[2], `秋季亮部应偏暖，实得 ${a.gradeHigh}`);
  assert.ok(w.gradeShadow[2] > w.gradeShadow[0], `冬季暗部应偏蓝，实得 ${w.gradeShadow}`);
  assert.ok(g.gradeSplit > compose('summer', 'clear', 'afternoon').gradeSplit);
  assert.ok(g.gradeHigh[0] > g.gradeHigh[2], '黄金时刻亮部应偏琥珀');
  // 雨天要降饱和、抬黑
  const r = compose('summer', 'rain', 'afternoon');
  assert.ok(r.gradeSat < 1 && r.gradeLift > 0);
});
