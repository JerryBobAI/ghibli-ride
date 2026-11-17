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
