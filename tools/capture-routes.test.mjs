import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize } from '../climate.js';
import {
  CAPTURE_ROUTES, CINE_PRE_SEC, CINE_DUR_SEC,
  routeById, climateLabel,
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
    assert.ok(Number.isFinite(r.hero) && r.hero > 0 && r.hero < CINE_DUR_SEC,
      `${r.id} hero 必须落在成片时长内`);
    assert.ok(Number.isFinite(r.yaw) && r.yaw >= -Math.PI && r.yaw <= Math.PI,
      `${r.id} yaw 越界`);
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
  }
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

test('气候标签给 UI 用', () => {
  assert.equal(
    climateLabel({ climate: { season: 'autumn', weather: 'clear', light: 'golden' } }),
    '秋 · 晴 · 黄金时刻',
  );
  assert.equal(climateLabel({}), '');
});
