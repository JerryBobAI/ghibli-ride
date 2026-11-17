### Task 1: `estate-data.js` 纯数据与单元测试

**Files:**
- Create: `estate-data.js`
- Create: `tools/estate.test.mjs`

**Interfaces:**
- Consumes: 无（不 import three、不读 DOM）。
- Produces:
  - `SITE`、`SITE_CENTER`、`AXIS_X`、`AXIS_Y`、`ROT_Y`
  - `siteToWorld(x, y) -> { x, z }`
  - `worldToSite(x, z) -> { x, y }`
  - `terraceHeightAt(y) -> number`
  - `estateGroundAt(x, z) -> number | null`
  - `estateAt(x, z, buffer=12) -> 0..1`
  - `estateContains(x, z, margin=0) -> boolean`
  - `estateTopAtSite(lx, ly) -> number`（`-1e9` = 无建筑）
  - `estateBlocked(x, z) -> boolean`
  - `BUILDINGS`、`DOORS`、`ROADS`、`TERRACES`、`TERRACE_STAIRS`、`ENTRY_STAIR`、`COURTYARD`、`WELL`、`PERGOLA`、`BENCHES`、`FRUIT_TREES`、`WATER_TOWER`、`GATES`、`WALL_BANDS`、`OPENINGS`、`OBSTACLES`

- [ ] **Step 1: 写失败测试 `tools/estate.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, SITE_CENTER, siteToWorld, worldToSite,
  terraceHeightAt, estateGroundAt, estateAt, estateContains, estatePathAt,
  estateTopAtSite, estateBlocked,
  BUILDINGS, DOORS, ROADS, TERRACES, TERRACE_STAIRS, ENTRY_STAIR, CEREMONIAL_PATH,
  COURTYARD, WELL, PERGOLA, BENCHES, FRUIT_TREES, WATER_TOWER,
  GATES, WALL_BANDS, OPENINGS, OBSTACLES,
} from '../estate-data.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const g = (x, y) => { const p = siteToWorld(x, y); return estateGroundAt(p.x, p.z); };
const a = (x, y) => { const p = siteToWorld(x, y); return estateAt(p.x, p.z); };
const c = (x, y, m = 0) => { const p = siteToWorld(x, y); return estateContains(p.x, p.z, m); };
const polar = (r, deg) => {
  const t = deg * Math.PI / 180;
  return { x: Math.cos(t) * r, z: Math.sin(t) * r };
};

test('场地映射：中心/上边界/下边界的半径正确', () => {
  const c = siteToWorld(55, 77.5);
  near(c.x, SITE_CENTER.x, 1e-6);
  near(c.z, SITE_CENTER.z, 1e-6);

  for (const [y, r] of [[0, 408], [77.5, 485.5], [155, 563]]) {
    const p = siteToWorld(55, y);
    near(Math.hypot(p.x, p.z), r, 0.02);
  }
});

test('siteToWorld / worldToSite 往返', () => {
  for (const [x, y] of [[0, 0], [110, 0], [0, 155], [110, 155], [55, 77.5], [33, 8], [106, 114]]) {
    const p = siteToWorld(x, y);
    const q = worldToSite(p.x, p.z);
    near(q.x, x, 1e-9);
    near(q.y, y, 1e-9);
  }
});

test('台地标高与台阶坡道', () => {
  near(terraceHeightAt(0), 128.5);
  near(terraceHeightAt(41.9), 128.5);
  near(terraceHeightAt(42), 124.5);
  near(terraceHeightAt(96.9), 124.5);
  near(terraceHeightAt(97), 118);
  near(terraceHeightAt(155), 118);

  near(g(55, 20), 128.5);
  near(g(55, 70), 124.5);
  near(g(55, 120), 118);
  // 中层大台阶：y=42 -> 128.5，y=48 -> 124.5
  near(g(55, 45), 126.5);
  // 下层大台阶：y=97 -> 124.5，y=104 -> 118
  near(g(55, 100.5), 121.25);
  // 入口大台阶：y=-11 -> 130.2（环镇路面），y=0 -> 128.5。
  // 实测 210° 环镇路地形 129.17 + 路面抬升 1.0 ≈ 130.2，落差只有 1.7m。
  near(g(55, -5.5), 129.35);
  assert.equal(g(55, 200), null);
});

test('庄园缓冲：内部 1、12m 外 0、边界连续', () => {
  assert.equal(a(55, 77.5), 1);
  assert.equal(a(55, 77.5 + 155 + 20), 0);
  assert.equal(c(55, 77.5, 0), true);
  assert.equal(c(55, -5, 0), false);
});

test('仪式步道走廊：210° 径向、8m 路面 + 缓冲', () => {
  const p0 = polar(250, 210);
  const p1 = polar(250, 218);
  const p2 = polar(430, 210);
  assert.equal(estatePathAt(p0.x, p0.z), true);
  assert.equal(estatePathAt(p1.x, p1.z), false);
  assert.equal(estatePathAt(p2.x, p2.z), false);
  assert.equal(CEREMONIAL_PATH.r1, 397);
});

test('建筑都在庄园内且互不重叠', () => {
  for (const b of BUILDINGS) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SITE.w && b.y + b.d <= SITE.d, `${b.id} 越界`);
  }
  for (let i = 0; i < BUILDINGS.length; i++) {
    for (let j = i + 1; j < BUILDINGS.length; j++) {
      const a = BUILDINGS[i], b = BUILDINGS[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.d && a.y + a.d > b.y;
      assert.equal(overlap, false, `${a.id} 与 ${b.id} 重叠`);
    }
  }
});

test('门锚点：外侧在墙外、内侧在建筑内、atLocal 在墙上', () => {
  const byId = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));
  const rect = (b) => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.d });
  const inside = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.y0 && p[1] < r.y1;
  const outside = (p, r) => p[0] < r.x0 || p[0] > r.x1 || p[1] < r.y0 || p[1] > r.y1;
  for (const d of DOORS) {
    const b = byId[d.building];
    const r = rect(b);
    assert.ok(outside(d.outsideSite, r), `${d.id} outsideSite 在建筑内`);
    assert.ok(inside(d.insideLocal.map((v, i) => [b.x, b.y][i] + v), r), `${d.id} insideLocal 在建筑外`);
    const lx = b.x + d.atLocal[0], ly = b.y + d.atLocal[1];
    const onEdge = (Math.abs(lx - r.x0) < 1e-6 || Math.abs(lx - r.x1) < 1e-6
      || Math.abs(ly - r.y0) < 1e-6 || Math.abs(ly - r.y1) < 1e-6);
    assert.ok(onEdge, `${d.id} atLocal 不在墙上`);
  }
});

test('屋面高度：建筑内返回顶、院子返回 -1e9', () => {
  // 主宅顶取烟囱帽（base 128.5 + 14.6 + 0.3），不是屋脊：飞行净空要按最高构件算。
  near(estateTopAtSite(55, 19), 143.4);
  near(estateTopAtSite(19, 59), 134.6);
  near(estateTopAtSite(93, 58), 131.6);
  near(estateTopAtSite(28, 109), 124.0);
  near(estateTopAtSite(53, 110.5), 122.7);
  near(estateTopAtSite(66, 110), 128.5);
  assert.equal(estateTopAtSite(55, 63), -1e9);
});

test('碰撞：建筑/院墙/挡土墙挡路，门洞与台阶可过', () => {
  const at = (x, y) => {
    const p = siteToWorld(x, y);
    return estateBlocked(p.x, p.z);
  };
  assert.equal(at(55, 19), true, '主宅内');
  assert.equal(at(55, 60), false, '院子中间');
  assert.equal(at(30, 0), true, '上院墙');
  assert.equal(at(55, 0), false, '主门洞');
  assert.equal(at(30, 42), true, '4m 挡土墙');
  assert.equal(at(55, 45), false, '中层大台阶');
  assert.equal(at(0, 129), false, '左服务门');
  assert.equal(at(110, 128), false, '右车行口');
  assert.equal(at(55, 155), true, '下院墙');
  assert.equal(at(WELL.x, WELL.y), true, '井');
  assert.equal(at(55, -20), false, '庄园外');
});

test('数据表完整、尺寸与 spec 一致', () => {
  assert.equal(TERRACES.length, 3);
  assert.equal(TERRACE_STAIRS.length, 2);
  assert.equal(ENTRY_STAIR.steps, 8);
  assert.equal(COURTYARD.w, 40);
  assert.equal(COURTYARD.d, 30);
  assert.equal(PERGOLA.posts.length, 4);
  assert.equal(BENCHES.length, 2);
  assert.equal(FRUIT_TREES.length, 4);
  assert.equal(WATER_TOWER.r, 3);
  assert.ok(GATES.length >= 3);
  assert.ok(WALL_BANDS.length >= 6);
  assert.ok(Object.keys(OPENINGS).length >= 5);
  assert.ok(OBSTACLES.length >= 10);
  assert.ok(ROADS.length >= 6);
});
```

注意：`g` / `a` / `c` 三个 helper 已经写在测试文件顶部，后面的 Task 9 浏览器 eval 也用同一套语义，不要改成裸 `Object.values()`。

- [ ] **Step 2: 运行测试，确认失败**

Run:

```bash
npm test
```

Expected: FAIL，`Cannot find module '../estate-data.js'` 或导出缺失。

- [ ] **Step 3: 写 `estate-data.js`**

```js
// 城堡庄园（Site C, 210°）的纯数据与纯数学。
// 不 import three、不读 DOM、不消耗 RNG；Node 测试直接 import。
export const DEG = Math.PI / 180;

export const SITE = Object.freeze({
  angle: 210 * DEG,
  centerR: 485.5,
  topR: 408,
  bottomR: 563,
  w: 110,
  d: 155,
  centerX: 55,
  centerY: 77.5,
});

export const SITE_CENTER = Object.freeze({
  x: Math.cos(SITE.angle) * SITE.centerR,
  z: Math.sin(SITE.angle) * SITE.centerR,
});

export const AXIS_X = Object.freeze({ x: Math.cos(120 * DEG), z: Math.sin(120 * DEG) });
export const AXIS_Y = Object.freeze({ x: Math.cos(210 * DEG), z: Math.sin(210 * DEG) });
export const ROT_Y = -120 * DEG;

export function siteToWorld(x, y) {
  return {
    x: SITE_CENTER.x + (x - SITE.centerX) * AXIS_X.x + (y - SITE.centerY) * AXIS_Y.x,
    z: SITE_CENTER.z + (x - SITE.centerX) * AXIS_X.z + (y - SITE.centerY) * AXIS_Y.z,
  };
}

export function worldToSite(x, z) {
  const dx = x - SITE_CENTER.x;
  const dz = z - SITE_CENTER.z;
  return {
    x: SITE.centerX + dx * AXIS_X.x + dz * AXIS_X.z,
    y: SITE.centerY + dx * AXIS_Y.x + dz * AXIS_Y.z,
  };
}

export const TERRACES = Object.freeze([
  Object.freeze({ id: 'upper', y0: 0, y1: 42, height: 128.5 }),
  Object.freeze({ id: 'middle', y0: 42, y1: 97, height: 124.5 }),
  Object.freeze({ id: 'lower', y0: 97, y1: 155, height: 118 }),
]);

export const TERRACE_STAIRS = Object.freeze([
  Object.freeze({ x0: 51, x1: 59, y0: 42, y1: 48, h0: 128.5, h1: 124.5 }),
  Object.freeze({ x0: 51, x1: 59, y0: 97, y1: 104, h0: 124.5, h1: 118 }),
]);

export const ENTRY_STAIR = Object.freeze({
  x0: 52, x1: 58, y0: -11, y1: 0, h0: 130.2, h1: 128.5, width: 6, steps: 8,
});

export function terraceHeightAt(y) {
  if (y < 42) return 128.5;
  if (y < 97) return 124.5;
  return 118;
}

export function estateGroundAt(x, z) {
  const p = worldToSite(x, z);
  const lx = p.x;
  const ly = p.y;
  // 入口大台阶：在庄园轮廓外 11m 的走廊里，把自然坡切成直跑梯的坡道。
  if (lx >= ENTRY_STAIR.x0 && lx <= ENTRY_STAIR.x1
    && ly >= ENTRY_STAIR.y0 && ly <= ENTRY_STAIR.y1) {
    const t = (ly - ENTRY_STAIR.y0) / (ENTRY_STAIR.y1 - ENTRY_STAIR.y0);
    return ENTRY_STAIR.h0 + (ENTRY_STAIR.h1 - ENTRY_STAIR.h0) * t;
  }
  if (lx < 0 || lx > SITE.w || ly < 0 || ly > SITE.d) return null;
  for (const s of TERRACE_STAIRS) {
    if (lx >= s.x0 && lx <= s.x1 && ly >= s.y0 && ly <= s.y1) {
      const t = (ly - s.y0) / (s.y1 - s.y0);
      return s.h0 + (s.h1 - s.h0) * t;
    }
  }
  return terraceHeightAt(ly);
}

export function estateContains(x, z, margin = 0) {
  const p = worldToSite(x, z);
  return p.x >= -margin && p.x <= SITE.w + margin
    && p.y >= -margin && p.y <= SITE.d + margin;
}

export function estateAt(x, z, buffer = 12) {
  const p = worldToSite(x, z);
  const dx = Math.max(0, -p.x, p.x - SITE.w);
  const dy = Math.max(0, -p.y, p.y - SITE.d);
  const d = Math.hypot(dx, dy);
  if (d >= buffer) return 0;
  if (d === 0) return 1;
  const t = 1 - d / buffer;
  return t * t * (3 - 2 * t);
}

// 城堡 210° 门到环镇路的仪式步道：8m 宽，210° 径向；排除民居/树/树篱用半宽 + 缓冲。
export const CEREMONIAL_PATH = Object.freeze({
  angle: SITE.angle, r0: 154, r1: 397, half: 6,
});

export function estatePathAt(x, z, margin = 0) {
  const r = Math.hypot(x, z);
  if (r < CEREMONIAL_PATH.r0 - margin || r > CEREMONIAL_PATH.r1 + margin) return false;
  let da = Math.atan2(z, x) - CEREMONIAL_PATH.angle;
  da = Math.atan2(Math.sin(da), Math.cos(da));
  return Math.abs(da) * r <= CEREMONIAL_PATH.half + margin;
}

const building = (id, name, x, y, w, d, wallH, roofH, roof, top) => Object.freeze({
  id, name, x, y, w, d, wallH, roofH, roof, top,
});

export const BUILDINGS = Object.freeze([
  building('main', '主宅', 33, 8, 44, 22, 6.9, 4.5, 'slate', 143.4),
  building('music', '琴房', 12, 52, 14, 14, 4.2, 5.2, 'tile', 134.6),
  building('game', '游戏厅', 80, 52, 26, 12, 4.0, 2.2, 'blue', 131.6),
  building('workshop', '工坊', 18, 104, 20, 10, 3.8, 1.8, 'shed', 124.0),
  building('carwash', '洗车间', 46, 106, 14, 9, 4.2, 0, 'canopy', 122.7),
]);

export const DOORS = Object.freeze([
  Object.freeze({
    id: 'main-entry', building: 'main', atLocal: [21, 0], outsideSite: [54, 7],
    insideLocal: [21, 1.5], interior: 'main', spawn: 'foyer',
  }),
  Object.freeze({
    id: 'main-rear', building: 'main', atLocal: [14.5, 22], outsideSite: [47.5, 31],
    insideLocal: [14.5, 20.8], interior: 'main', spawn: 'dining',
  }),
  Object.freeze({
    id: 'music-entry', building: 'music', atLocal: [14, 7], outsideSite: [27, 59],
    insideLocal: [12.5, 7], interior: 'music', spawn: 'music',
  }),
  Object.freeze({
    id: 'game-entry', building: 'game', atLocal: [0, 6], outsideSite: [79, 58],
    insideLocal: [1.5, 6], interior: 'game', spawn: 'game',
  }),
  Object.freeze({
    id: 'workshop-entry', building: 'workshop', atLocal: [10, 0], outsideSite: [28, 103],
    insideLocal: [10, 1.5], interior: 'workshop', spawn: 'workshop',
  }),
]);

export const ROADS = Object.freeze([
  Object.freeze({ id: 'forecourt', x0: 48, y0: 0, x1: 62, y1: 8, kind: 'stone' }),
  Object.freeze({ id: 'rear-path', x0: 53, y0: 34, x1: 57, y1: 42, kind: 'stone' }),
  Object.freeze({ id: 'court-axis', x0: 53, y0: 78, x1: 57, y1: 97, kind: 'stone' }),
  Object.freeze({ id: 'lower-axis', x0: 53, y0: 104, x1: 57, y1: 155, kind: 'gravel' }),
  Object.freeze({ id: 'service', x0: 0, y0: 127, x1: 110, y1: 131, kind: 'gravel' }),
  Object.freeze({ id: 'lower-cross', x0: 14, y0: 117, x1: 90, y1: 121, kind: 'gravel' }),
  Object.freeze({ id: 'court-cross', x0: 26, y0: 61, x1: 80, y1: 65, kind: 'stone' }),
]);

export const COURTYARD = Object.freeze({ x: 35, y: 48, w: 40, d: 30 });
export const WELL = Object.freeze({ x: 55, y: 65, r: 3.2 });
export const PERGOLA = Object.freeze({
  x0: 60, y0: 70, x1: 68, y1: 74,
  posts: Object.freeze([[60, 70], [68, 70], [60, 74], [68, 74]]),
});
export const BENCHES = Object.freeze([
  Object.freeze({ x: 49.5, y: 69.5 }),
  Object.freeze({ x: 57.5, y: 69.5 }),
]);
export const FRUIT_TREES = Object.freeze([
  Object.freeze([39, 74]), Object.freeze([74, 74]),
  Object.freeze([39, 51]), Object.freeze([71, 51]),
]);
export const WATER_TOWER = Object.freeze({ x: 66, y: 110, r: 3, top: 128.5 });

export const OPENINGS = Object.freeze({
  'main-gate': Object.freeze({ x0: 52, y0: -2, x1: 58, y1: 2 }),
  'service-gate': Object.freeze({ x0: -2, y0: 126, x1: 2, y1: 132 }),
  'vehicle-gate': Object.freeze({ x0: 108, y0: 126, x1: 112, y1: 131 }),
  'stair-1': Object.freeze({ x0: 51, y0: 41, x1: 59, y1: 49 }),
  'stair-2': Object.freeze({ x0: 51, y0: 96, x1: 59, y1: 105 }),
});

export const GATES = Object.freeze(Object.entries(OPENINGS).map(([id, r]) =>
  Object.freeze({ id, ...r })));

export const WALL_BANDS = Object.freeze([
  Object.freeze({ id: 'top', x0: -0.7, y0: -0.7, x1: 110.7, y1: 0.7, gate: 'main-gate' }),
  Object.freeze({ id: 'left', x0: -0.7, y0: 0, x1: 0.7, y1: 155, gate: 'service-gate' }),
  Object.freeze({ id: 'right', x0: 109.3, y0: 0, x1: 110.7, y1: 155, gate: 'vehicle-gate' }),
  Object.freeze({ id: 'bottom', x0: 0, y0: 154.3, x1: 110, y1: 155.7, gate: null }),
  Object.freeze({ id: 'terrace-1', x0: 0, y0: 41.4, x1: 110, y1: 42.6, gate: 'stair-1' }),
  Object.freeze({ id: 'terrace-2', x0: 0, y0: 96.4, x1: 110, y1: 97.6, gate: 'stair-2' }),
]);

export const OBSTACLES = Object.freeze([
  Object.freeze({ type: 'circle', x: WELL.x, y: WELL.y, r: WELL.r + 0.4 }),
  Object.freeze({ type: 'circle', x: WATER_TOWER.x, y: WATER_TOWER.y, r: WATER_TOWER.r + 0.4 }),
  ...PERGOLA.posts.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.45 })),
  ...BENCHES.map((b) => Object.freeze({
    type: 'rect', x0: b.x - 1.2, y0: b.y - 0.5, x1: b.x + 1.2, y1: b.y + 0.5,
  })),
  ...FRUIT_TREES.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.55 })),
]);

const inRect = (lx, ly, r) => lx >= r.x0 && lx <= r.x1 && ly >= r.y0 && ly <= r.y1;

export function estateTopAtSite(lx, ly) {
  let top = -1e9;
  for (const b of BUILDINGS) {
    if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.d && b.top > top) top = b.top;
  }
  const dx = lx - WATER_TOWER.x;
  const dy = ly - WATER_TOWER.y;
  const rr = WATER_TOWER.r + 0.6;
  if (dx * dx + dy * dy <= rr * rr && WATER_TOWER.top > top) top = WATER_TOWER.top;
  return top;
}

export function estateBlocked(x, z) {
  const p = worldToSite(x, z);
  const lx = p.x;
  const ly = p.y;
  if (lx < -3 || lx > SITE.w + 3 || ly < -13 || ly > SITE.d + 3) return false;

  for (const b of BUILDINGS) {
    if (lx >= b.x - 0.5 && lx <= b.x + b.w + 0.5
      && ly >= b.y - 0.5 && ly <= b.y + b.d + 0.5) return true;
  }

  for (const band of WALL_BANDS) {
    if (!inRect(lx, ly, band)) continue;
    const op = band.gate ? OPENINGS[band.gate] : null;
    if (op && inRect(lx, ly, op)) continue;
    return true;
  }

  for (const o of OBSTACLES) {
    if (o.type === 'circle') {
      const dx = lx - o.x;
      const dy = ly - o.y;
      if (dx * dx + dy * dy <= o.r * o.r) return true;
    } else if (inRect(lx, ly, o)) return true;
  }
  return false;
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run:

```bash
npm test
```

Expected: `estate.test.mjs` 全过；现有测试不回归。

- [ ] **Step 5: 提交**

```bash
git add estate-data.js tools/estate.test.mjs
git commit -m "feat(estate): 庄园总平面数据与纯数学层" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

