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

// floor = 室内地坪的绝对标高（台基顶面）；ceil = 一层顶棚（扣掉层间石带的
// 下表面）；open = 没有外墙的房间（开敞雨棚），整块可走。人下鸟之后要能走进
// 房间，所以这三项必须和几何对得上。
const building = (id, name, x, y, w, d, wallH, roofH, roof, top, floor, ceil,
  open = false) => Object.freeze({
  id, name, x, y, w, d, wallH, roofH, roof, top,
  floor: ESTATE_Y + floor, ceil: ESTATE_Y + ceil, open,
});

// 2026-11-19：庭院建筑按城堡的石造语言重做——楼层层高整体抬高，
// 主宅 1F 净高 7.6 / 2F 4.8（原 6.1 / 3.7），其余各栋也各抬 1.2~1.6m。
// top / ceil 跟着几何一起改，别只改 estate.js（走路限高与飞行净空都读这里）。
// wallH = 檐口/墙顶标高（相对台基），roofH = 屋面从檐口再升多少（脊 = wallH+roofH）；
// 这两个字段运行时没人读，只有测试拿它验「数据对得上几何」，也必须跟着几何走。
export const BUILDINGS = Object.freeze([
  // 檐 0.8+7.6+0.35+4.8+0.45 = 14.0，屋面 RISE 6.6（脊 20.6），顶取烟囱帽 22.7
  building('main', '主宅', 29, 6, 52, 28, 14.0, 6.6, 'slate', ESTATE_Y + 22.7, 0.8, 8.4),
  // 墙 0.6~6.4，锥顶高 7.4（尖 + 宝顶到 15.0）
  building('music', '琴房', 12, 52, 14, 14, 6.4, 7.4, 'tile', ESTATE_Y + 15.0, 0.6, 6.2),
  // 墙 0.6~5.8，双坡 rise 2.8（脊 8.6），顶取烟囱帽 9.8
  building('game', '游戏厅', 80, 52, 26, 12, 5.8, 2.8, 'blue', ESTATE_Y + 9.8, 0.6, 5.6),
  // 墙 0.6~5.0；单坡顶，从檐口再抬约 1.2（脊 ≈6.2），顶取烟囱帽 9.2
  building('workshop', '工坊', 18, 104, 20, 10, 5.0, 1.2, 'shed', ESTATE_Y + 9.2, 0.6, 4.8),
  // 开敞雨棚：柱 5.2，棚顶 5.35；无屋面
  building('carwash', '洗车间', 46, 106, 14, 9, 5.35, 0, 'canopy', ESTATE_Y + 5.7, 0.14, 5.2, true),
]);

// 室外抬高的可走面（site 矩形 + 相对台基的高度）。几何在 estate.js 里，
// 走路高度读这里：主宅后露台 0.7+0.15、前门廊台 0.18+0.175、前后各两级踏步。
// 漏了这张表，出后门就是一脚踩进 0.85m 深的石台（人陷进去只露上半身）。
export const PLATFORMS = Object.freeze([
  { id: 'main-rear-terrace', x0: 49, x1: 61, y0: 34, y1: 38, top: 0.85 },
  { id: 'main-rear-step-1', x0: 53, x1: 57, y0: 38.1, y1: 38.7, top: 0.55 },
  { id: 'main-rear-step-2', x0: 53, x1: 57, y0: 38.6, y1: 39.2, top: 0.35 },
  { id: 'main-porch', x0: 47, x1: 63, y0: 3.6, y1: 6.2, top: 0.355 },
  { id: 'main-porch-step-1', x0: 51, x1: 59, y0: 2.95, y1: 3.65, top: 0.2 },
  { id: 'main-porch-step-2', x0: 51, x1: 59, y0: 3.5, y1: 4.2, top: 0.4 },
]);

// 外墙厚：几何做成四片墙（原先是一整块实心盒子），碰撞也按这个厚度算墙带。
export const WALL_T = 0.6;

// 门洞（site 局部坐标）。side 给洞在哪面墙，at = 洞心沿墙的位置（局部坐标），
// w/h = 洞口净宽净高。尺寸与几何里那几块门板的宽度对齐（门开在人能进的大小）。
export const BUILDING_OPENINGS = Object.freeze({
  main: Object.freeze([
    Object.freeze({ side: 'y0', at: 26, w: 2.8, h: 4.0 }),
    Object.freeze({ side: 'y1', at: 26, w: 3.4, h: 4.0 }),
  ]),
  music: Object.freeze([Object.freeze({ side: 'x1', at: 7, w: 2.0, h: 3.2 })]),
  game: Object.freeze([Object.freeze({ side: 'x0', at: 6, w: 2.4, h: 3.2 })]),
  workshop: Object.freeze([Object.freeze({ side: 'y0', at: 10, w: 4.4, h: 3.4 })]),
  carwash: Object.freeze([]),
});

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

// 琴房里的书桌：桌上一本立体书，走近翻开就进「popup-books 书房」（iframe 叠加，
// 见 main.js 的 book-btn）。desk 是桌面矩形（site 坐标，贴琴房北墙），stand 是
// 站在桌前翻书的交互点——按钮/按键的接近判定按它算。碰撞把桌面外沿 0.25 计入
// OBSTACLES，人绕得开桌子但穿不进去。
export const BOOK_DESK = Object.freeze({
  building: 'music',
  desk: Object.freeze({ x0: 14.1, y0: 52.6, x1: 16.5, y1: 53.5 }),
  stand: Object.freeze([15.3, 54.6]),
  reach: 2.6,
});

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

// 狗舍角：东墙外裙边上的农家一角——木狗屋、乡村小屋、绿荫树、门前雏菊。
// 「院子外面」：不占院内任何可走面，正对院子东缘，从井/长椅那边越过墙就能看见
// 树冠与红瓦顶；也避开了北面大门台阶走廊（x 52~58, y −5~0）与 vehicle-gate。
// 整组贴 SKIRT 平带（最远角距轮廓 23.8m < flat 26m），脚下永远是 68.8 的平地。
// 几何在 estate.js（独立 Group + CanvasTexture，不进顶点色批次；随机走固定
// seed 的 mulberry32，不碰 erng）；走路阻挡读 OBSTACLES，飞行净空读
// estateTopAtSite——两处都从这份参数推导，别在几何里另抄一份坐标。
export const DOGHOUSE = Object.freeze({
  cx: 121, cy: 57,                    // 组中心（site 坐标）；rotY = -PI/2，正面朝西（院墙）
  // 乡村小屋：本体 9.6×7.2 + 檐口出挑，自转 -0.26 后的 site 轴包围盒。
  // 顶 = 裙边顶面 + 墙 5.4 + 屋脊 2.8（小屋站在裙边上，不是院面 70）。
  cottage: Object.freeze({ x0: 124.4, y0: 53.4, x1: 136.0, y1: 66.2, top: SKIRT.top + 8.2 }),
  // 狗屋：本体 2.55×2.8、自转 -0.45，包成圆最省事（脊顶 3.24m + 余量）。
  dog: Object.freeze({ x: 121.4, y: 61.1, r: 2.3, top: SKIRT.top + 3.4 }),
  // 绿荫树：只有树干挡人（冠在头顶，与 FRUIT_TREES 同口径、按冠幅放大）。
  tree: Object.freeze({ x: 125.5, y: 50.6, r: 0.9 }),
  // 泰迪狗（狗屋门洞前，组局部坐标）：x/z 落在门前踏石旁的空地上（雏菊
  // 撮 2.15~3.6 / 0.1~1.75 的西南侧）；facing 面向（+X 为正面，-PI/4 转
  // 西南——狗屋门朝西北，狗守在门口望着墙外来客的方向），由 estate-dog.js
  // 的状态机接管（行走/吃喝都会自己转向）；s 缩放（原狗约 2.6m 高，0.55
  // 倍≈1.4m，和 2m 狗屋比例相称）。狗不进 OBSTACLES——狗屋圆障碍
  // （心 121.4,61.1 r 2.3）罩不到它站的格子，玩家能走到它跟前。
  // bowls：狗粮盆/水盆（组局部坐标，狗舍角建模里放），狗会走去吃/喝。
  // 都避开雏菊撮（x<2.15 或 z>1.75）与狗屋本体。
  poodle: Object.freeze({
    x: 2.4, z: 2.3, facing: -Math.PI / 4, s: 0.55,
    bowls: Object.freeze({
      food: Object.freeze({ x: 1.35, z: 3.3 }),
      water: Object.freeze({ x: 2.15, z: 3.75 }),
    }),
  }),
  // 程序树排除圈（世界坐标，siteToWorld(121, 57) 为心）：撒树/树篱经过
  // 狗舍角时整棵丢弃。判据放 putTree 的 rng 抽取之后，不动主随机序列。
  clear: (() => {
    const p = siteToWorld(121, 57);
    return Object.freeze({ x: p.x, z: p.z, r: 17 });
  })(),
});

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
  // 狗舍角（东墙外裙边）：小屋/狗屋/树干。墙外原本不设障（estateBlocked
  // 的轮廓 +3m 边界），随狗舍角一起扩到 +27m——OBSTACLES 没数据的墙外
  // 区域行为不变，只是多过两三个矩形/圆判断。
  Object.freeze({
    type: 'rect',
    x0: DOGHOUSE.cottage.x0, y0: DOGHOUSE.cottage.y0,
    x1: DOGHOUSE.cottage.x1, y1: DOGHOUSE.cottage.y1,
  }),
  Object.freeze({ type: 'circle', x: DOGHOUSE.dog.x, y: DOGHOUSE.dog.y, r: DOGHOUSE.dog.r }),
  Object.freeze({ type: 'circle', x: DOGHOUSE.tree.x, y: DOGHOUSE.tree.y, r: DOGHOUSE.tree.r }),
  // 琴房书桌：矩形障碍，外沿留 0.25 肩宽容差（同建筑墙带的口径）
  Object.freeze({
    type: 'rect',
    x0: BOOK_DESK.desk.x0 - 0.25, y0: BOOK_DESK.desk.y0 - 0.25,
    x1: BOOK_DESK.desk.x1 + 0.25, y1: BOOK_DESK.desk.y1 + 0.25,
  }),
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
  // 狗舍角（东墙外裙边）：小屋人字顶 + 狗屋脊。castleTopAt 把 estate.topAt
  // 并成「脚下最高实体」的唯一口径，墙外这组实体不进来的话，低空掠过会
  // 直接穿进小屋顶。
  const c = DOGHOUSE.cottage;
  if (lx >= c.x0 && lx <= c.x1 && ly >= c.y0 && ly <= c.y1 && c.top > top) top = c.top;
  const ddx = lx - DOGHOUSE.dog.x;
  const ddy = ly - DOGHOUSE.dog.y;
  if (ddx * ddx + ddy * ddy <= DOGHOUSE.dog.r * DOGHOUSE.dog.r
    && DOGHOUSE.dog.top > top) top = DOGHOUSE.dog.top;
  return top;
}

// 点是否落在某栋建筑的门洞里。洞横跨整面墙（墙厚 + 两侧各留一点余量），
// 这样从室外到室内是一条连续的通道，不会在墙心那 0.6m 上被挡住。
function inOpening(b, lx, ly) {
  for (const op of BUILDING_OPENINGS[b.id] || []) {
    const half = op.w / 2;
    if (op.side === 'y0' || op.side === 'y1') {
      const wallY = op.side === 'y0' ? b.y : b.y + b.d;
      if (ly < wallY - 0.6 || ly > wallY + WALL_T + 0.6) continue;
      if (lx >= b.x + op.at - half && lx <= b.x + op.at + half) return true;
    } else {
      const wallX = op.side === 'x0' ? b.x : b.x + b.w;
      if (lx < wallX - 0.6 || lx > wallX + WALL_T + 0.6) continue;
      if (ly >= b.y + op.at - half && ly <= b.y + op.at + half) return true;
    }
  }
  return false;
}

// 室内矩形（扣掉墙厚）。机位收进房间、进出门时判断「人在屋里」用。
// 返回的是可以直接夹坐标的矩形，不是建筑本身。
export function estateRoomAt(x, z) {
  const p = worldToSite(x, z);
  for (const b of BUILDINGS) {
    if (b.open) continue;
    if (p.x > b.x + WALL_T && p.x < b.x + b.w - WALL_T
      && p.y > b.y + WALL_T && p.y < b.y + b.d - WALL_T) {
      return {
        id: b.id,
        x0: b.x + WALL_T, x1: b.x + b.w - WALL_T,
        y0: b.y + WALL_T, y1: b.y + b.d - WALL_T,
        floor: b.floor, ceil: b.ceil,
      };
    }
  }
  return null;
}

// 建筑轮廓内（含墙带与门洞）的地板标高：走路的高度取它，门里门外才有一个
// 上得去的台阶，不会一脚踩进台基里，也不会被屋顶高度顶上去。
export function estateFloorAt(x, z) {
  const p = worldToSite(x, z);
  for (const b of BUILDINGS) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.d) return b.floor;
  }
  // 建筑外：室外平台（露台/门廊/踏步）。多块重叠时取最高那块——踏步压在
  // 台面上也不会把人拽回低处。
  let top = null;
  for (const q of PLATFORMS) {
    if (p.x >= q.x0 && p.x <= q.x1 && p.y >= q.y0 && p.y <= q.y1) {
      top = top == null ? q.top : Math.max(top, q.top);
    }
  }
  return top == null ? null : ESTATE_Y + top;
}

export function estateBlocked(x, z) {
  const p = worldToSite(x, z);
  const lx = p.x;
  const ly = p.y;
  // 东界 +27：狗舍角在墙外 6~26m（OBSTACLES 里有它的三条数据），不扩界
  // 的话绕墙散步会直接穿过小屋。没有障碍数据的墙外区域照旧放行。
  if (lx < -3 || lx > SITE.w + 27 || ly < -13 || ly > SITE.d + 3) return false;

  for (const b of BUILDINGS) {
    // 轮廓外沿只留 0.25（原来是 0.5）：0.5 的容差让墙外 0.5m 那圈也归
    // 建筑管，而「管」的边界恰好落在 b.y+b.d+0.5 这条线上——贴墙走路时
    // 人的 z 正好被钳在这条线上，浮点一抖就时挡时不挡，沿墙能一路滑过去
    // （实测从后墙外侧横穿进院子）。人肩宽 0.6，0.25 足够防穿模。
    if (lx < b.x - 0.25 || lx > b.x + b.w + 0.25
      || ly < b.y - 0.25 || ly > b.y + b.d + 0.25) continue;
    if (b.open) continue;                       // 洗车间：三面矮墙，随便进
    const t = WALL_T;
    // 室内（扣掉墙厚）可走；门洞可走；其余是墙。
    if (lx > b.x + t && lx < b.x + b.w - t
      && ly > b.y + t && ly < b.y + b.d - t) continue;
    if (inOpening(b, lx, ly)) continue;
    return true;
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

// 贴墙滑动：撞墙后沿**庄园的轴**（site ±x / ±y）走一步，优先朝最近的门洞。
// 用行进方向的切向是错的——斜着撞方盒墙时，两个切向里必有一个朝墙里、
// 必然被判挡，只剩另一个可用，于是滑动方向由撞墙角度决定，跟「去门口」
// 无关。实测斜撞主宅后墙，人被带着沿墙往西滑 15m 绕过墙角走出庄园。
// 返回世界坐标 {x, z}；四向都被挡时返回 null，由调用方兜底。
export function slideAlongWalls(x, z, dirX, dirZ, step) {
  let goal = null;
  let gd = Infinity;
  for (const d of DOORS) {
    if (!d.outsideSite) continue;
    const p = siteToWorld(d.outsideSite[0], d.outsideSite[1]);
    const dd = Math.hypot(p.x - x, p.z - z);
    if (dd < gd) { gd = dd; goal = p; }
  }
  const q = worldToSite(x, z);
  const cands = [];
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const p = siteToWorld(q.x + ax * step, q.y + ay * step);
    if (estateBlocked(p.x, p.z)) continue;
    const L = Math.hypot(p.x - x, p.z - z) || 1;
    cands.push({
      x: p.x, z: p.z,
      g: goal ? Math.hypot(p.x - goal.x, p.z - goal.z) : 0,
      dot: (dirX * (p.x - x) + dirZ * (p.z - z)) / L,
    });
  }
  if (!cands.length) return null;
  // 有「更靠近门口」的候选就只在里面挑，否则退回到「与行进方向最一致」
  const toward = goal && gd < 30 ? cands.filter((p) => p.g < gd - 1e-6) : [];
  const pool = toward.length ? toward : cands;
  let best = pool[0];
  for (const p of pool) {
    const better = toward.length
      ? (p.g < best.g - 1e-9 || (Math.abs(p.g - best.g) <= 1e-9 && p.dot > best.dot))
      : p.dot > best.dot;
    if (better) best = p;
  }
  return { x: best.x, z: best.z };
}
