import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, SITE_CENTER, ESTATE_Y, SKIRT, siteToWorld, worldToSite,
  terraceHeightAt, estateGroundAt, estateAt, estateContains, estateSkirtAt,
  estateTopAtSite, estateBlocked, estateFloorAt, estateRoomAt,
  BUILDINGS, DOORS, ROADS, TERRACES, TERRACE_STAIRS, ENTRY_STAIR,
  COURTYARD, FOUNTAIN, PERGOLA, BENCHES, FRUIT_TREES,
  GUEST_COTTAGE, DOG_RUN, PLAYGROUND, HEDGES, GARDEN_BEDS,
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

  for (const [y, r] of [[0, SITE.topR], [77.5, SITE.centerR], [155, SITE.bottomR]]) {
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

test('院子是一整块平平台，只有入口坡道有高差', () => {
  near(terraceHeightAt(0), ESTATE_Y);
  near(terraceHeightAt(77.5), ESTATE_Y);
  near(terraceHeightAt(155), ESTATE_Y);

  near(g(55, 20), ESTATE_Y);
  near(g(55, 70), ESTATE_Y);
  near(g(55, 120), ESTATE_Y);
  near(g(5, 150), ESTATE_Y);
  // 入口台阶：y=-5 -> ESTATE_Y-1.2（= 裙边顶面），y=0 -> ESTATE_Y。
  near(g(55, -2.5), ESTATE_Y - 0.6);
  assert.equal(g(55, 200), null);
});

test('外围裙边：墙边满权重、外缘归零、轮廓内不接管', () => {
  const sk = (x, y) => { const p = siteToWorld(x, y); return estateSkirtAt(p.x, p.z); };
  near(sk(55, -5), 1);                       // 墙外 5m，平带内
  near(sk(55, 55), 0);                       // 轮廓内不接管（院内另有台面口径）
  assert.ok(sk(55, -SKIRT.flat - 30) > 0.2 && sk(55, -SKIRT.flat - 30) < 0.8);
  near(sk(55, -SKIRT.blend), 0);
  near(sk(55, -SITE.w - SKIRT.blend - 40), 0);
  near(SKIRT.top, ESTATE_Y - 1.2);
});

test('庄园搬到风车前空地：256°、中心半径 1050m、平台 70m', () => {
  near(SITE.angle, 256 * Math.PI / 180);
  assert.equal(SITE.centerR, 1050);
  assert.equal(SITE.topR, 972.5);
  assert.equal(SITE.bottomR, 1127.5);
  assert.equal(ESTATE_Y, 70);
  // 风车（252°/880m）留在顶墙外，不压建筑也不压院子。
  const wm = polar(880, 252);
  assert.equal(estateContains(wm.x, wm.z, 0), false);
});

test('主宅放大到 52×28、檐口 14.0m、脊 20.6m', () => {
  const m = BUILDINGS.find((b) => b.id === 'main');
  assert.equal(m.w, 52);
  assert.equal(m.d, 28);
  assert.equal(m.wallH, 14.0);
  assert.equal(m.roofH, 6.6);
  near(terraceHeightAt() + m.wallH, ESTATE_Y + 14.0);
  near(terraceHeightAt() + m.wallH + m.roofH, ESTATE_Y + 20.6);
  assert.equal(m.top, ESTATE_Y + 22.7, '顶取烟囱帽，不是屋脊');
});

test('庄园缓冲：内部 1、12m 外 0、边界连续', () => {
  assert.equal(a(55, 77.5), 1);
  assert.equal(a(55, 77.5 + 155 + 20), 0);
  assert.equal(c(55, 77.5, 0), true);
  assert.equal(c(55, -5, 0), false);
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
  // 主宅顶取烟囱帽（脊 20.6 + 烟囱），不是屋脊：飞行净空要按最高构件算。
  near(estateTopAtSite(55, 19), ESTATE_Y + 22.7);
  near(estateTopAtSite(19, 59), ESTATE_Y + 15.0);
  near(estateTopAtSite(93, 58), ESTATE_Y + 9.8);
  // 2026-11-22 重排四轮：木工房/车棚南移农用院 (31,139)/(10,138.5)，客舍
  // 搬东南原水塔位（水塔拆除）、游乐区搬东南原狗舍位、狗舍跑场进东南
  // 服务角与客舍作伴（y117..133）；滑梯向西投影 3.2m 也在净空内。
  near(estateTopAtSite(31, 139), ESTATE_Y + 9.2);      // 木工房
  near(estateTopAtSite(10, 138.5), ESTATE_Y + 5.7);    // 车棚
  near(estateTopAtSite(98, 140), ESTATE_Y + 8.2);      // 客舍（原水塔位）
  near(estateTopAtSite(99.35, 130.05), ESTATE_Y + 3.4); // 狗屋
  near(estateTopAtSite(96, 102), ESTATE_Y + 4.6);      // 塔架
  near(estateTopAtSite(93, 102), ESTATE_Y + 4.6);      // 滑梯投影
  assert.equal(estateTopAtSite(90, 42), -1e9, '客舍旧位（游戏厅北）清空');
  assert.equal(estateTopAtSite(70.35, 81.05), -1e9, '狗舍中带旧位清空');
  assert.equal(estateTopAtSite(55, 63), -1e9);
  assert.equal(estateTopAtSite(28, 109), -1e9, '藤架只有柱，无顶');
  assert.equal(estateTopAtSite(66, 110), -1e9);
});

test('碰撞：建筑/院墙/挡土墙挡路，门洞与台阶可过', () => {
  const at = (x, y) => {
    const p = siteToWorld(x, y);
    return estateBlocked(p.x, p.z);
  };
  assert.equal(at(55, 19), false, '主宅 1F 已掏空，室内可走');
  assert.equal(at(40, 6.3), true, '主宅正面墙挡路');
  assert.equal(at(55, 6.3), false, '主宅正门洞可过');
  assert.equal(at(19, 59), false, '琴房室内可走');
  assert.equal(at(12.3, 59), true, '琴房西墙挡路');
  assert.equal(at(55, 60), false, '院子中间');
  assert.equal(at(30, 0), true, '上院墙');
  assert.equal(at(55, 0), false, '主门洞');
  assert.equal(at(30, 42), false, '原 4m 挡土墙已拆，平地可走');
  assert.equal(at(55, 45), false, '平平台可走');
  assert.equal(at(20, 90), false, '下院也是平地可走');
  assert.equal(at(0, 129), false, '左服务门');
  assert.equal(at(110, 128), false, '右车行口');
  assert.equal(at(55, 155), true, '下院墙');
  assert.equal(at(FOUNTAIN.x, FOUNTAIN.y), true, '喷泉');
  assert.equal(at(55, -20), false, '庄园外');
  // 2026-11-22 重排新增的可走/挡路判据（三轮轮换后坐标）
  assert.equal(at(26, 134), true, '木工房北墙挡路');
  assert.equal(at(31, 134), false, '木工房北门洞可过');
  assert.equal(at(92, 125), false, '狗舍围栏门洞可过');
  assert.equal(at(92, 119), true, '狗舍围栏西段挡路');
  assert.equal(at(99, 117), true, '狗舍围栏北段挡路');
  assert.equal(at(96, 102), true, '游乐区塔架挡路');
  assert.equal(at(93, 102), true, '滑梯投影区挡路');
  assert.equal(at(98, 140), true, '客舍墙挡路');
  assert.equal(at(98, 146), false, '客舍以南草坪可走');
  assert.equal(at(91, 140), false, '客舍以西草坪可走');
});

test('室内地坪：台基顶作为室内地面，室外返回 null', () => {
  const f = (x, y) => { const p = siteToWorld(x, y); return estateFloorAt(p.x, p.z); };
  near(f(55, 19), ESTATE_Y + 0.8);
  near(f(19, 59), ESTATE_Y + 0.6);
  near(f(93, 58), ESTATE_Y + 0.6);
  near(f(31, 139), ESTATE_Y + 0.6);
  assert.equal(f(55, 60), null);
  const r = (x, y) => { const p = siteToWorld(x, y); return estateRoomAt(p.x, p.z); };
  assert.equal(r(55, 19)?.id, 'main');
  assert.equal(r(55, 60), null);
});

test('室外平台：后露台/前门廊/踏步也是可走地面', () => {
  const f = (x, y) => { const p = siteToWorld(x, y); return estateFloorAt(p.x, p.z); };
  // 后门出口（DOORS 的 main-rear outsideSite）必须踩在露台上，不是踩空
  near(f(55, 35), ESTATE_Y + 0.85);
  near(f(50, 36), ESTATE_Y + 0.85);
  near(f(55, 38.9), ESTATE_Y + 0.35);
  near(f(55, 5), ESTATE_Y + 0.355);
  near(f(55, 3.2), ESTATE_Y + 0.2);
  assert.equal(f(40, 36), null, '露台两侧仍是院子地面');
});

test('数据表完整、尺寸与 spec 一致', () => {
  assert.equal(TERRACES.length, 1);
  assert.equal(TERRACE_STAIRS.length, 0);
  assert.equal(ENTRY_STAIR.steps, 4);
  assert.equal(COURTYARD.w, 22, '广场收回成 22×16');
  assert.equal(COURTYARD.d, 16);
  assert.equal(PERGOLA.posts.length, 4);
  assert.equal(BENCHES.length, 2);
  assert.equal(FRUIT_TREES.length, 4);
  assert.ok(GATES.length >= 3);
  assert.equal(WALL_BANDS.length, 4);
  assert.equal(Object.keys(OPENINGS).length, 3);
  assert.ok(OBSTACLES.length >= 20);
  assert.ok(ROADS.length >= 6);
  // 2026-11-22 重排新增的四张表
  assert.equal(HEDGES.length, 6, '广场四角 4 + 轴线两侧 2');
  assert.equal(GARDEN_BEDS.length, 14);
  // 客舍与狗舍跑场：狗屋圆要在围栏内、门洞在西侧
  const r = GUEST_COTTAGE.rect;
  assert.ok(r.x1 - r.x0 > 7 && r.y1 - r.y0 > 9, '朝西后 9.6 宽沿世界 Z');
  assert.ok(r.y1 < 155 && r.x1 < 109.3, '客舍不贴南墙/东墙');
  const f = DOG_RUN.fence;
  assert.ok(DOG_RUN.dog.x > f.x0 && DOG_RUN.dog.x < f.x1, '狗屋在围栏内');
  assert.ok(DOG_RUN.dog.y > f.y0 && DOG_RUN.dog.y < f.y1);
  assert.equal(f.gateY1 - f.gateY0, 4, '门洞 4m');
  assert.ok(f.gateY0 > f.y0 && f.gateY1 < f.y1, '门洞在西边内嵌，不顶角');
  // 游乐区三件套互相不重叠、都在区块内
  const p = PLAYGROUND;
  assert.ok(p.tower.x < p.swing.x && p.swing.x < p.sandbox.x1, '塔架—秋千—沙坑从西到东');
  assert.ok(p.tower.x - p.tower.half > p.x0 && p.sandbox.x1 < p.x1);
});
