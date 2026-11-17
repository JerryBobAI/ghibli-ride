// 城堡庄园（风车前空地, 256°）的纯数据与纯数学。
// 不 import three、不读 DOM、不消耗 RNG；Node 测试直接 import。
export const DEG = Math.PI / 180;

export const SITE = Object.freeze({
  angle: 256 * DEG,
  centerR: 1050,
  topR: 972.5,
  bottomR: 1127.5,
  w: 110,
  d: 155,
  centerX: 55,
  centerY: 77.5,
});

export const SITE_CENTER = Object.freeze({
  x: Math.cos(SITE.angle) * SITE.centerR,
  z: Math.sin(SITE.angle) * SITE.centerR,
});

export const AXIS_X = Object.freeze({ x: Math.cos(166 * DEG), z: Math.sin(166 * DEG) });
export const AXIS_Y = Object.freeze({ x: Math.cos(256 * DEG), z: Math.sin(256 * DEG) });
export const ROT_Y = -166 * DEG;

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

// 整块平台的绝对标高：墙外一圈草地实测 59.6~68.2m，取 70 让地基在整个周边
// 都露出草地之上（最高处留 1.8m，最低处 10.4m），草坪不会高过院面。
// 其余所有绝对高度都由它推导，搬家只改这一个数。
export const ESTATE_Y = 70;

// 外围填方裙边：墙外一圈自然地形最低只有 59.9m、最高 67.7m，而院面 70m——
// 原样留着，墙基在低侧要露出十米，整座庄园像悬在一根土柱上。
// 现在把墙外一圈垫到「院面 −1.2m」（正好是一道石砌台基的高度），
// 再向外 60m 平滑回落，接回原来的坡地。
//   flat  —— 墙外这个距离内完全平（要盖过极坐标网格 ~9.4m 的格距，
//            太窄的话顶点采不到，平带会被插值抹成斜坡）
//   blend —— 从这个距离起回落到自然地形（60m 跨 6~7 个顶点，坡度约 19%）
//   top   —— 裙边顶面标高。用 −1.2 而不是齐平 70：基脚正好露 1.2m，
//            「院子垫在基座上」还读得出来，草坪也不会高过院墙。
export const SKIRT = Object.freeze({ flat: 26, blend: 86, top: ESTATE_Y - 1.2 });

export const TERRACES = Object.freeze([
  Object.freeze({ id: 'flat', y0: 0, y1: 155, height: ESTATE_Y }),
]);

// 院子已压成一整块平台，院内不再有台阶；保留空数组给既有 import 与测试。
export const TERRACE_STAIRS = Object.freeze([]);

// 裙边垫到 ESTATE_Y−1.2 之后，门外只剩一级多点的高差，原来 11m/8 级的
// 大台阶就落不到地了。改成 5m/4 级，起点正好等于裙边顶面。
export const ENTRY_STAIR = Object.freeze({
  x0: 52, x1: 58, y0: -5, y1: 0, h0: SKIRT.top, h1: ESTATE_Y, width: 6, steps: 4,
});

export function terraceHeightAt() {
  return ESTATE_Y;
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

// 到庄园轮廓的距离（轮廓内为 0，外正数）。裙边与植被排除带共用同一套算法。
export function estateDist(x, z) {
  const p = worldToSite(x, z);
  return Math.hypot(Math.max(0, -p.x, p.x - SITE.w), Math.max(0, -p.y, p.y - SITE.d));
}

export function estateAt(x, z, buffer = 12) {
  const d = estateDist(x, z);
  if (d >= buffer) return 0;
  if (d === 0) return 1;
  const t = 1 - d / buffer;
  return t * t * (3 - 2 * t);
}

// 裙边权重（0..1）：1 = 完全垫到 SKIRT.top，0 = 完全交给自然地形。
// 轮廓内返回 0 —— 院内地形由 estateGroundAt / terraceHeightAt 决定，
// 不能在这里再压一次。入口台阶走廊同理，它自己就是一条坡道。
export function estateSkirtAt(x, z) {
  const d = estateDist(x, z);
  if (d <= 0) return 0;
  if (d <= SKIRT.flat) return 1;
  if (d >= SKIRT.blend) return 0;
  const t = (d - SKIRT.flat) / (SKIRT.blend - SKIRT.flat);
  return 1 - t * t * (3 - 2 * t);
}

const building = (id, name, x, y, w, d, wallH, roofH, roof, top) => Object.freeze({
  id, name, x, y, w, d, wallH, roofH, roof, top,
});

export const BUILDINGS = Object.freeze([
  building('main', '主宅', 29, 6, 52, 28, 9.3, 5.2, 'slate', ESTATE_Y + 17.2),
  building('music', '琴房', 12, 52, 14, 14, 4.2, 5.2, 'tile', ESTATE_Y + 10.1),
  building('game', '游戏厅', 80, 52, 26, 12, 4.0, 2.2, 'blue', ESTATE_Y + 7.1),
  building('workshop', '工坊', 18, 104, 20, 10, 3.8, 1.8, 'shed', ESTATE_Y + 6.0),
  building('carwash', '洗车间', 46, 106, 14, 9, 4.2, 0, 'canopy', ESTATE_Y + 4.7),
]);

export const DOORS = Object.freeze([
  Object.freeze({
    id: 'main-entry', building: 'main', atLocal: [26, 0], outsideSite: [55, 5],
    insideLocal: [26, 1.5], interior: 'main', spawn: 'foyer',
  }),
  Object.freeze({
    id: 'main-rear', building: 'main', atLocal: [26, 28], outsideSite: [55, 35],
    insideLocal: [26, 26.8], interior: 'main', spawn: 'dining',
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
// 井心从 (55,65) 南移到 (55,69)：十字路 court-cross 的路带是 y 61..65，
// 原来井心正好压在路南沿，半个井圈埋进铺装里。r 是护圈半径，与步行阻挡一致。
export const WELL = Object.freeze({ x: 55, y: 69, r: 3.2 });
export const PERGOLA = Object.freeze({
  x0: 60, y0: 70, x1: 68, y1: 74,
  posts: Object.freeze([[60, 70], [68, 70], [60, 74], [68, 74]]),
});
// 长椅随井南移到 y=74：原位置 (49.5/57.5, 69.5) 与南移后的井圈重叠
// （井护圈 r3.2，长椅半长 1.2，最近距离只剩 2.55m）。
export const BENCHES = Object.freeze([
  Object.freeze({ x: 49.5, y: 74 }),
  Object.freeze({ x: 57.5, y: 74 }),
]);
// 第四棵从 (74,74) 移到 (72,74)：东侧绿篱在 x=75，原位置树冠压在绿篱上。
export const FRUIT_TREES = Object.freeze([
  Object.freeze([39, 74]), Object.freeze([72, 74]),
  Object.freeze([39, 51]), Object.freeze([71, 51]),
]);
export const WATER_TOWER = Object.freeze({ x: 66, y: 110, r: 3, top: ESTATE_Y + 10.5 });

export const OPENINGS = Object.freeze({
  'main-gate': Object.freeze({ x0: 52, y0: -2, x1: 58, y1: 2 }),
  'service-gate': Object.freeze({ x0: -2, y0: 126, x1: 2, y1: 132 }),
  'vehicle-gate': Object.freeze({ x0: 108, y0: 126, x1: 112, y1: 131 }),
});

export const GATES = Object.freeze(Object.entries(OPENINGS).map(([id, r]) =>
  Object.freeze({ id, ...r })));

export const WALL_BANDS = Object.freeze([
  Object.freeze({ id: 'top', x0: -0.7, y0: -0.7, x1: 110.7, y1: 0.7, gate: 'main-gate' }),
  Object.freeze({ id: 'left', x0: -0.7, y0: 0, x1: 0.7, y1: 155, gate: 'service-gate' }),
  Object.freeze({ id: 'right', x0: 109.3, y0: 0, x1: 110.7, y1: 155, gate: 'vehicle-gate' }),
  Object.freeze({ id: 'bottom', x0: 0, y0: 154.3, x1: 110, y1: 155.7, gate: null }),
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
