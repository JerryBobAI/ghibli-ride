// 飞行日志 / 护照 / 地标落点的纯逻辑单测（不碰 DOM、不碰 WebGL）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dateKey, fmtDist, fmtDur, createJournal, createTracker,
  MAX_PER_DAY, STAMP_DEFS,
} from '../src/lib/journal.js';
import { nearestRingPoint, faceYaw, makePlaces } from '../src/lib/places.js';

const memStore = (seed = null) => {
  const m = new Map(seed ? Object.entries(seed) : []);
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
};

const at = (y, mo, d, h = 12, mi = 0) => () => new Date(y, mo - 1, d, h, mi);

test('dateKey 用本地自然日，跨午夜就是新的一天', () => {
  assert.equal(dateKey(new Date(2026, 10, 19, 0, 0)), '2026-11-19');
  assert.equal(dateKey(new Date(2026, 10, 19, 23, 59)), '2026-11-19');
  assert.equal(dateKey(new Date(2026, 10, 20, 0, 1)), '2026-11-20');
});

test('格式化：米 / 公里与时长', () => {
  assert.equal(fmtDist(820), '820 m');
  assert.equal(fmtDist(4210), '4.2 km');
  assert.equal(fmtDist(12345), '12 km');
  assert.equal(fmtDist(23400), '23 km');
  assert.equal(fmtDur(42), '42 秒');
  assert.equal(fmtDur(632), '10 分 32 秒');
  assert.equal(fmtDur(3720), '1 小时 2 分');
});

test('邮戳：地点 / 高度 / 气候各点亮一次，第二次调用不重复', () => {
  const storage = memStore();
  const j = createJournal({ storage, now: at(2026, 11, 19, 21, 4) });
  const first = j.touchStamps({
    places: ['castle', 'lake'],
    climate: { season: 'autumn', weather: 'rain', light: 'golden' },
    alt: 620,
  });
  assert.deepEqual(first.sort(), ['autumn', 'castle', 'cloud', 'golden', 'lake', 'rain'].sort());
  assert.equal(j.passport.stamps.castle, '2026-11-19');

  const second = j.touchStamps({ places: ['castle'], climate: { season: 'autumn' }, alt: 620 });
  assert.deepEqual(second, []);
  // 晴 / 阴 不是邮戳；只有雨雪。
  assert.deepEqual(j.touchStamps({ climate: { season: 'summer', weather: 'clear', light: 'afternoon' } }), ['summer']);
  // 所有邮戳 id 都在定义表里
  for (const id of Object.keys(j.passport.stamps)) {
    assert.ok(STAMP_DEFS.some((s) => s.id === id), id);
  }
});

test('recordFlight：今日流水、累计、每人每天上限', () => {
  const storage = memStore();
  const j = createJournal({ storage, now: at(2026, 11, 19, 21, 4) });
  const out = j.recordFlight({
    dist: 4210, sec: 632, maxAlt: 612,
    climate: { season: 'autumn', weather: 'clear', light: 'afternoon' },
    places: ['castle', 'lake'], stamps: ['lake'],
  });
  assert.equal(out.entry.t, '21:04');
  assert.equal(out.entry.dist, 4210);
  assert.deepEqual(out.today.entries.map((e) => e.dist), [4210]);
  assert.equal(out.today.count, 1);

  const p = j.passport;
  assert.deepEqual([p.dist, p.sec, p.flights, p.since], [4210, 632, 1, '2026-11-19']);

  for (let i = 0; i < MAX_PER_DAY + 5; i++) j.recordFlight({ dist: 100, sec: 20, maxAlt: 400, places: [] });
  assert.equal(j.todaySummary().entries.length, MAX_PER_DAY);
  assert.equal(j.passport.flights, MAX_PER_DAY + 6);
  // 落盘可读
  assert.equal(storage.dump('ghibli-ride.journal.v1').days['2026-11-19'].length, MAX_PER_DAY);
});

test('recordFlight：超过 30 天时淘汰最旧的一天', () => {
  const days = {};
  for (let i = 0; i < 31; i++) {
    const d = new Date(2026, 9, i + 1);           // 2026-10-01 … 2026-10-31
    days[dateKey(d)] = [{ t: '10:00', dist: 100, sec: 60, maxAlt: 300, climate: null, places: [], stamps: [] }];
  }
  const storage = memStore({ 'ghibli-ride.journal.v1': JSON.stringify({ days }) });
  const j = createJournal({ storage, now: at(2026, 11, 19) });
  j.recordFlight({ dist: 50, sec: 30, maxAlt: 300, places: [] });
  const keys = Object.keys(j.journal.days).sort();
  assert.equal(keys.length, 30);
  assert.ok(!keys.includes('2026-10-01'));
  assert.ok(keys.includes('2026-11-19'));
});

test('tracker：空中累计、落地结算、瞬移不吃里程', () => {
  const storage = memStore();
  const j = createJournal({ storage, now: at(2026, 11, 19, 9, 30) });
  let landed = null;
  const t = createTracker(j, { onLand: (out) => { landed = out; } });

  // 没 arm 之前不记
  t.tick({ x: 0, y: 400, z: 0, phase: 'air', halted: false, climate: null, dt: 1 });
  assert.equal(t.state.sec, 0);

  t.arm();
  for (let i = 0; i < 200; i++) {
    t.tick({ x: i * 8, y: 400 + i, z: 0, phase: 'air', halted: false, climate: null, dt: 0.1 });
  }
  assert.ok(t.state.sec >= 19.9 && t.state.sec <= 20.1, String(t.state.sec));
  assert.ok(Math.abs(t.state.dist - 200 * 8) <= 8);
  assert.equal(t.state.maxAlt, 599);

  // 瞬移一步：里程不涨
  const before = t.state.dist;
  t.tick({ x: 99999, y: 400, z: 0, phase: 'air', halted: false, climate: null, dt: 0.1 });
  assert.ok(t.state.dist - before < 10);

  // 暂停（halted）不累计
  const secBefore = t.state.sec;
  t.tick({ x: 100000, y: 400, z: 0, phase: 'air', halted: true, climate: null, dt: 0.1 });
  assert.equal(t.state.sec, secBefore);

  // 落地 → 结算一次
  t.tick({ x: 100000, y: 400, z: 0, phase: 'ground', halted: false, climate: null, dt: 0.1 });
  assert.ok(landed, '有效飞行应当结算');
  assert.equal(j.todaySummary().count, 1);
  assert.equal(t.state.sec, 0);

  // 再落地一次（没起飞过）：不重复记账
  t.tick({ x: 100000, y: 400, z: 0, phase: 'ground', halted: false, climate: null, dt: 0.1 });
  assert.equal(j.todaySummary().count, 1);
});

test('tracker：短跳不记账', () => {
  const storage = memStore();
  const j = createJournal({ storage, now: at(2026, 11, 19, 9, 30) });
  let landed = 0;
  const t = createTracker(j, { onLand: () => { landed++; } });
  t.arm();
  for (let i = 0; i < 40; i++) {
    t.tick({ x: 0, y: 400, z: 0, phase: 'air', halted: false, climate: null, dt: 0.1 });
  }
  t.tick({ x: 0, y: 400, z: 0, phase: 'ground', halted: false, climate: null, dt: 0.1 });
  assert.equal(landed, 0);
  assert.equal(j.todaySummary().count, 0);
});

test('tracker：地标进圈与邮戳在 tick 里点亮', () => {
  const storage = memStore();
  const j = createJournal({ storage, now: at(2026, 11, 19, 9, 30) });
  const places = makePlaces({
    lake: { x: 1000, z: 0 },
    siteCenter: { x: 0, z: 1000 },
    windmill: null,
  });
  const t = createTracker(j, { places });
  t.arm();
  // 站在湖边 1 秒以上（stampAcc 每 1s 检查一次）
  for (let i = 0; i < 15; i++) {
    t.tick({ x: 1000, y: 380, z: 0, phase: 'air', halted: false, climate: { season: 'winter' }, dt: 0.1 });
  }
  assert.ok(t.state.places.includes('lake'));
  assert.ok(j.passport.stamps.lake);
  assert.ok(j.passport.stamps.winter);
  assert.deepEqual(t.state.stamps.sort(), ['lake', 'winter']);
});

test('nearestRingPoint：跨环取最近，切线一并带出', () => {
  const N = 8;
  const ring = (cx, cz, r) => {
    const pos = new Float32Array(N * 3);
    const tan = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      pos[i * 3] = cx + Math.cos(a) * r;
      pos[i * 3 + 2] = cz + Math.sin(a) * r;
      tan[i * 3] = -Math.sin(a);
      tan[i * 3 + 2] = Math.cos(a);
    }
    return { pos, tan };
  };
  const rings = [ring(0, 0, 100), ring(1000, 0, 100)];
  // 站在 (1095, 5)：离第二环的 (1100, 0) 最近，切线朝 +z。
  const hit = nearestRingPoint(rings, 1095, 5);
  assert.equal(hit.ring, 1);
  assert.ok(hit.dist <= 8, String(hit.dist));
  assert.ok(Math.abs(hit.x - 1100) < 1e-3);
  assert.ok(Math.abs(hit.tz - 1) < 1e-6);
});

test('nearestRingPoint：accept 把水面 / 屋顶采样点筛掉，退到次近的合法点', () => {
  const N = 8;
  const pos = new Float32Array(N * 3);
  const tan = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * 100;
    pos[i * 3 + 2] = Math.sin(a) * 100;
    tan[i * 3] = -Math.sin(a);
    tan[i * 3 + 2] = Math.cos(a);
  }
  const rings = [{ pos, tan }];
  const all = nearestRingPoint(rings, 95, 0);
  assert.ok(Math.abs(all.x - 100) < 1e-3);
  // 只允许 x ≤ 90 的采样点：(100, 0) 被拒，最近降级到 ±45° 那两个点。
  const seen = [];
  const hit = nearestRingPoint(rings, 95, 0, (x, z, tx, tz) => {
    seen.push([tx, tz]);
    return x <= 90;
  });
  assert.ok(hit);
  assert.ok(hit.x <= 90, String(hit.x));
  assert.ok(Math.abs(hit.z) > 50, String(hit.z));
  // 切线原样传给 accept（落点判据要用它看前方一小段）。
  assert.equal(seen.length, N);
  assert.ok(seen.some(([tx, tz]) => Math.hypot(tx, tz) > 0));
  // 全拒时返回 null，让调用方自己决定兜底。
  assert.equal(nearestRingPoint(rings, 95, 0, () => false), null);
});

test('faceYaw：+z 前进朝 +x 目标 = +π/2（three 的绕 Y 旋转）', () => {
  assert.ok(Math.abs(faceYaw(0, 1, 1, 0) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(faceYaw(1, 0, 0, 1) + Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(faceYaw(0, 1, 0, 1)) < 1e-9);          // 正前方
  assert.ok(Math.abs(Math.abs(faceYaw(0, 1, 0, -1)) - Math.PI) < 1e-9); // 正后方
});
