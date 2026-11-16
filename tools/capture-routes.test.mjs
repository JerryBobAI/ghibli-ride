import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize } from '../climate.js';
import {
  CAPTURE_ROUTES, CINE_PRE_SEC, CINE_DUR_SEC, viewFor,
  routeById, climateLabel, routeDur, speedAt, shapeAt, shapeMean, flightSecAt,
} from '../src/lib/capture-routes.js';

test('精选路线不超过 10 条，且 id 唯一', () => {
  assert.ok(CAPTURE_ROUTES.length > 0);
  assert.ok(CAPTURE_ROUTES.length <= 10);
  const ids = CAPTURE_ROUTES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'id 不能重复');
});

test('每条路线的字段都在合法范围内', () => {
  for (const r of CAPTURE_ROUTES) {
    assert.match(r.id, /^[a-z0-9-]+$/, `${r.id} 只能是 kebab-case`);
    assert.ok(r.name && r.blurb, `${r.id} 缺少名称或亮点说明`);
    assert.ok(Number.isInteger(r.ring) && r.ring >= 0 && r.ring <= 2, `${r.id} ring 越界`);
    assert.ok(Number.isFinite(r.u) && r.u >= 0 && r.u < 1, `${r.id} u 越界`);
    assert.ok(Number.isFinite(r.hero) && r.hero > 0 && r.hero < routeDur(r),
      `${r.id} hero 必须落在成片时长内`);
    assert.ok(Number.isFinite(r.yaw) && r.yaw >= -Math.PI && r.yaw <= Math.PI,
      `${r.id} yaw 越界`);
  }
});

test('每条路线自带时长与节奏，曲线合法', () => {
  for (const r of CAPTURE_ROUTES) {
    const dur = routeDur(r);
    assert.ok(Number.isFinite(dur) && dur >= 8 && dur <= 16, `${r.id} dur 越界`);
    assert.ok(Number.isFinite(r.pace) && r.pace >= 0.5 && r.pace <= 2, `${r.id} pace 越界`);
    assert.ok(Array.isArray(r.speed) && r.speed.length >= 2, `${r.id} 速度曲线太短`);
    assert.equal(r.speed[0][0], 0, `${r.id} 曲线必须从 t=0 起`);
    assert.equal(r.speed[r.speed.length - 1][0], 1, `${r.id} 曲线必须收在 t=1`);
    for (let i = 0; i < r.speed.length; i++) {
      const [t, k] = r.speed[i];
      assert.ok(Number.isFinite(t) && Number.isFinite(k), `${r.id} 曲线含非数值`);
      assert.ok(k >= 0.3 && k <= 2, `${r.id} 曲线倍率越界`);
      if (i) assert.ok(t > r.speed[i - 1][0], `${r.id} 曲线关键帧必须递增`);
    }
  }
});

test('speedAt：端点连续、均值等于 pace、越界不炸', () => {
  for (const r of CAPTURE_ROUTES) {
    const mean = shapeMean(r.speed);
    assert.ok(mean > 0.85 && mean < 1.2, `${r.id} 曲线形状均值离谱（${mean.toFixed(3)}）`);
    // 归一化之后，整段平均倍率必须正好等于 pace——里程才可预测。
    const N = 512;
    let sum = 0;
    for (let i = 0; i < N; i++) sum += speedAt(r, (i + 0.5) / N * routeDur(r));
    assert.ok(Math.abs(sum / N - r.pace) < 1e-9, `${r.id} 平均倍率不等于 pace`);
    // 端点：曲线在 t=0 / t=dur 处正好取到首尾关键帧的值。
    assert.ok(Math.abs(speedAt(r, 0) / r.pace - shapeAt(r.speed, 0) / mean) < 1e-9);
    assert.ok(Math.abs(speedAt(r, routeDur(r)) / r.pace - shapeAt(r.speed, 1) / mean) < 1e-9);
    for (const t of [-5, 0, 0.5, routeDur(r) / 2, routeDur(r), routeDur(r) + 8, NaN]) {
      assert.ok(Number.isFinite(speedAt(r, t)) && speedAt(r, t) > 0, `${r.id} t=${t} 输出非法`);
    }
  }
});

test('气候组合必须是 climate.js 认可的合法组合', () => {
  for (const r of CAPTURE_ROUTES) {
    assert.deepEqual(sanitize(r.climate), { ...r.climate },
      `${r.id} 的气候组合会被 sanitize 改写`);
  }
});

test('路线数据是只读的，防止 UI / QA 顺手改坏', () => {
  assert.ok(Object.isFrozen(CAPTURE_ROUTES));
  for (const r of CAPTURE_ROUTES) {
    assert.ok(Object.isFrozen(r), `${r.id} 未冻结`);
    assert.ok(Object.isFrozen(r.climate), `${r.id} 的 climate 未冻结`);
    if (r.portrait) assert.ok(Object.isFrozen(r.portrait), `${r.id} 的 portrait 未冻结`);
  }
});

test('viewFor：横屏用原机位，竖屏用覆盖并逐字段回落', () => {
  for (const r of CAPTURE_ROUTES) {
    const wide = viewFor(r, 1.78);
    assert.equal(wide.yaw, r.yaw, `${r.id} 横屏 yaw 不该被改`);
    // 横屏也允许给 pitch（湖面低飞压低高度后要把城堡压回画框内），缺省仍是 0
    assert.equal(wide.pitch, Number.isFinite(r.pitch) ? r.pitch : 0);
    assert.equal(wide.fov, 0);
    assert.equal(wide.u, r.u);
    const tall = viewFor(r, 390 / 844);
    assert.ok(Number.isFinite(tall.yaw), `${r.id} 竖屏 yaw 非法`);
    assert.equal(tall.u, r.u, `${r.id} 竖屏默认不改起点`);
    if (r.portrait) {
      if (Number.isFinite(r.portrait.yaw)) assert.equal(tall.yaw, r.portrait.yaw);
      assert.ok(Number.isFinite(tall.pitch) && Number.isFinite(tall.fov));
    } else {
      assert.equal(tall.yaw, r.yaw, `${r.id} 没有竖屏覆盖时应回落横屏 yaw`);
      assert.equal(tall.pitch, wide.pitch, `${r.id} 没有竖屏覆盖时应回落横屏 pitch`);
    }
  }
  // 边界：宽高比缺失 / 非法时按横屏处理，不炸
  for (const a of [undefined, 0, NaN, -1, 1]) {
    assert.equal(viewFor(CAPTURE_ROUTES[0], a).yaw, CAPTURE_ROUTES[0].yaw);
  }
  assert.equal(viewFor(null, 0.5).yaw, 0);
  assert.equal(viewFor({ yaw: 0.7, u: 0.2, portrait: { fov: 56 } }, 0.5).fov, 56);
});

test('routeById 只认自有键', () => {
  const first = CAPTURE_ROUTES[0];
  assert.equal(routeById(first.id), first);
  assert.equal(routeById('no-such-route'), null);
  assert.equal(routeById('__proto__'), null);
  assert.equal(routeById('constructor'), null);
  assert.equal(routeById(''), null);
  assert.equal(routeById(null), null);
  assert.equal(routeById(42), null);
});

test('预滚与成片时长是设计值', () => {
  assert.equal(CINE_PRE_SEC, 3);
  assert.equal(CINE_DUR_SEC, 10);
});

test('flightSecAt：起点为 0、单调、整段积分等于 pace×dur', () => {
  for (const r of CAPTURE_ROUTES) {
    const dur = routeDur(r);
    assert.equal(flightSecAt(r, 0), 0);
    let prev = 0;
    for (let t = 0.5; t <= dur + 0.001; t += 0.5) {
      const cur = flightSecAt(r, t);
      assert.ok(cur > prev, `${r.id} 航线时钟不单调（t=${t}）`);
      prev = cur;
    }
    assert.ok(Math.abs(flightSecAt(r, dur) - r.pace * dur) < r.pace * dur * 0.01,
      `${r.id} 整段积分应约等于 pace×dur`);
    // hero 帧必须落在成片之内
    const atHero = flightSecAt(r, r.hero);
    assert.ok(atHero > 0 && atHero < r.pace * dur, `${r.id} hero 超出成片`);
    // 尾部外推：超过时长后仍按尾速前进，不冻结
    assert.ok(flightSecAt(r, dur + 5) > flightSecAt(r, dur) + 1, `${r.id} 尾速外推失效`);
  }
});

test('气候标签给 UI 用', () => {
  assert.equal(
    climateLabel({ climate: { season: 'autumn', weather: 'clear', light: 'golden' } }),
    '秋 · 晴 · 黄金时刻',
  );
  assert.equal(climateLabel({}), '');
});
