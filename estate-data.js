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
  // 墙 0.6~5.0；单坡顶，从檐口再抬约 1.2（脊 ≈6.2），顶取烟囱帽 9.2。
  // 2026-11-22 庄园重排二轮：工坊/车棚整体南移到 service 农道以南的农用
  // 院（琴房南侧原来塞得太满），大门改朝北开门正对农道（谷仓滑门朝路）。
  building('workshop', '木工房', 21, 134, 20, 10, 5.0, 1.2, 'shed', ESTATE_Y + 9.2, 0.6, 4.8),
  // 开敞雨棚：柱 5.2，棚顶 5.35；无屋面。西墙根农用院当车棚，敞开面朝北
  // （农道），棚下停老爷车。
  building('carwash', '车棚', 3, 134, 14, 9, 5.35, 0, 'canopy', ESTATE_Y + 5.7, 0.14, 5.2, true),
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
    id: 'workshop-entry', building: 'workshop', atLocal: [10, 0], outsideSite: [31, 130],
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

// 2026-11-22 庄园重排（参考图「花园庄园」）：道路收敛成一横一纵的十字
// 石路 + 南侧两条农道。纵轴从喷泉广场南缘直落到南墙；横路把院子分成
// 四块草坪（西北=车棚/木工房、东北=游乐场、西南=藤架餐区/花园、
// 东南=狗舍跑场）。
export const ROADS = Object.freeze([
  Object.freeze({ id: 'forecourt', x0: 48, y0: 0, x1: 62, y1: 8, kind: 'stone' }),
  Object.freeze({ id: 'rear-path', x0: 53, y0: 34, x1: 57, y1: 42, kind: 'stone' }),
  Object.freeze({ id: 'axis', x0: 53, y0: 58, x1: 57, y1: 154, kind: 'stone' }),
  Object.freeze({ id: 'cross', x0: 4, y0: 86, x1: 106, y1: 90, kind: 'stone' }),
  Object.freeze({ id: 'service', x0: 0, y0: 127, x1: 110, y1: 131, kind: 'gravel' }),
  Object.freeze({ id: 'lower-cross', x0: 14, y0: 117, x1: 90, y1: 121, kind: 'gravel' }),
]);

// 喷泉广场：主宅后露台正南方的方形铺装（参考图宅前的喷泉广场）。
// 原来的 40×30 大石板院子收回成 22×16 一块，其余还给草坪。
export const COURTYARD = Object.freeze({ x: 44, y: 42, w: 22, d: 16 });
// 喷泉（取代老井）：广场正中的方形水池 + 中央金环雕塑。r 是池缘外接圆，
// 与步行阻挡一致。
export const FOUNTAIN = Object.freeze({ x: 55, y: 50, r: 3.8 });
// 藤架餐区（参考图左下的大藤架）：西南草坪上 22×12，柱在四角，架下
// 长桌四凳 + 一席吊在梁上的木秋千（几何与桌椅坐标在 estate.js）。
export const PERGOLA = Object.freeze({
  x0: 20, y0: 102, x1: 42, y1: 114,
  posts: Object.freeze([[20, 102], [42, 102], [20, 114], [42, 114]]),
});
// 两条长椅在喷泉广场东西两侧，面向泉心：ry = -π/2 朝东、+π/2 朝西
// （长椅几何的默认朝向是 -y 即朝北）。
export const BENCHES = Object.freeze([
  Object.freeze({ x: 46.5, y: 50, ry: -Math.PI / 2 }),
  Object.freeze({ x: 63.5, y: 50, ry: Math.PI / 2 }),
]);
// 四棵果树撒在四块草坪的边缘（避开路带与各元素，判据见 OBSTACLES）。
export const FRUIT_TREES = Object.freeze([
  Object.freeze([6, 44]), Object.freeze([6, 118]),
  Object.freeze([74, 63]), Object.freeze([66, 100]),
]);
// 客舍（参考图宅右上小屋）：三轮轮换搬进东南服务角原水塔位（水塔拆除），
// 距南墙 10.2m、东墙 8.4m。灰泥墙 + 红陶人字顶 + 蓝窗 + 壁灯原样保留，
// 容器 rotY=-π/2、正面（+Z）朝西——迎着院内大片草坪与 axis 路视线。
// rect 是本体墙转正后的轴对齐包围盒：9.6 宽沿世界 Z、7.2 深沿世界 X。
export const GUEST_COTTAGE = Object.freeze({
  cx: 98, cy: 140,
  rect: Object.freeze({ x0: 94.4, y0: 135.2, x1: 101.6, y1: 144.8 }),
  top: ESTATE_Y + 8.2,                  // 屋脊 = 墙 5.4 + 人字顶 2.8
});

// 狗舍跑场（参考图右下的围栏狗圈）：四轮搬进东南服务角，与客舍作伴——
// 坐在游乐区（y98..114）和客舍（y135.2..144.8）之间的空带 x92..106、
// y117..133。木狗屋/泰迪狗/雏菊/饭盆沿用狗舍角的组局部坐标系，装进
// rotY=-π/2 的容器放 fence 中央（世界偏移 = (−z, x)）；围栏是院内轴
// 对齐的木桩 + 双横杆，西侧留 4m 门洞（无门扇，随意进出），狗屋正面
// 朝西。树是跑场西南的单独一棵绿荫树（批次几何，与 FRUIT_TREES 同
// 口径：只有树干挡人）。
export const DOG_RUN = Object.freeze({
  cx: 99, cy: 125,                      // 容器中心；rotY = -π/2，狗屋正面朝西（门洞）
  fence: Object.freeze({ x0: 92, y0: 117, x1: 106, y1: 133, gateY0: 123, gateY1: 127 }),
  // 狗屋圆障碍：容器局部 (4.05,-0.35) → 世界 (cx+0.35, cy+4.05)。
  dog: Object.freeze({ x: 99.35, y: 130.05, r: 2.3, top: ESTATE_Y + 3.4 }),
  tree: Object.freeze({ x: 87, y: 133, r: 0.9 }),
  // 泰迪狗（狗屋门洞前，组局部坐标，与狗舍角完全一致）：facing 传给
  // estate-dog.js 状态机；-π/2 经容器 -π/2 叠加后狗面朝世界正西——望着
  // 门洞和来客的方向。bowls 同局部坐标，狗会走去吃/喝。
  poodle: Object.freeze({
    x: 2.4, z: 2.3, facing: -Math.PI / 2, s: 0.55,
    bowls: Object.freeze({
      food: Object.freeze({ x: 1.35, z: 3.3 }),
      water: Object.freeze({ x: 2.15, z: 3.75 }),
    }),
  }),
});

// 儿童游乐区（参考图右侧）：三轮轮换搬进东南草坪原狗舍位 x92..106、
// y98..114。塔架（四柱平台 + 四棱锥小顶 + 西侧滑梯）、双座秋千、沙坑。
// tower.top 是飞行净空用的塔顶标高；topAt 还要盖住滑梯向西的投影
// （estateTopAtSite 里再让 3.2m——新区里滑梯出口落在 x91.1 的草坪上）。
export const PLAYGROUND = Object.freeze({
  x0: 92, y0: 98, x1: 106, y1: 114,
  tower: Object.freeze({ x: 96, y: 102, half: 1.7, top: ESTATE_Y + 4.6 }),
  swing: Object.freeze({ x: 102, y: 102 }),
  sandbox: Object.freeze({ x0: 98, y0: 108, x1: 104, y1: 114 }),
});

// 绿篱（参考图广场角的修剪灌木 + 轴线两侧的绿篱带）。x/y 是中心，
// w/d 是整段尺寸。
export const HEDGES = Object.freeze([
  Object.freeze({ x: 46.5, y: 44.5, w: 1.8, d: 1.8 }),
  Object.freeze({ x: 63.5, y: 44.5, w: 1.8, d: 1.8 }),
  Object.freeze({ x: 46.5, y: 55.5, w: 1.8, d: 1.8 }),
  Object.freeze({ x: 63.5, y: 55.5, w: 1.8, d: 1.8 }),
  Object.freeze({ x: 50.2, y: 73, w: 1.2, d: 22 }),
  Object.freeze({ x: 59.8, y: 73, w: 1.2, d: 22 }),
]);

// 花园花坛（二轮南移：北/中零散花坛清掉，花园集中到南墙花境 + 藤架
// 周边，参考图的「南花园地块」）。第三位是 estate.js 花色板索引
// （0 粉 1 白 2 红 3 黄）。
export const GARDEN_BEDS = Object.freeze([
  Object.freeze([16, 105, 2]), Object.freeze([16, 111, 0]), Object.freeze([45, 108, 1]),
  Object.freeze([8, 148, 0]), Object.freeze([36, 148, 1]), Object.freeze([48, 148, 3]),
  Object.freeze([62, 148, 0]), Object.freeze([74, 148, 2]), Object.freeze([86, 148, 1]),
  Object.freeze([98, 148, 2]),
  Object.freeze([64, 136, 1]), Object.freeze([72, 136, 3]),
  Object.freeze([84, 84, 1]), Object.freeze([105.5, 124, 0]),
]);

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
  Object.freeze({ type: 'circle', x: FOUNTAIN.x, y: FOUNTAIN.y, r: FOUNTAIN.r + 0.4 }),
  ...PERGOLA.posts.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.45 })),
  // 藤架下的长桌（含两凳）与吊椅：矩形障碍，人绕得开但穿不进去
  Object.freeze({ type: 'rect', x0: 25.7, y0: 106.6, x1: 29.3, y1: 109.4 }),
  Object.freeze({ type: 'rect', x0: 35.5, y0: 107.3, x1: 37.5, y1: 108.7 }),
  ...BENCHES.map((b) => {
    // 长椅按 ry 转过 90° 时长边沿 z，包围盒跟着换轴
    const alongX = Math.abs(Math.cos(b.ry || 0)) > 0.5;
    return Object.freeze(alongX
      ? { type: 'rect', x0: b.x - 1.2, y0: b.y - 0.5, x1: b.x + 1.2, y1: b.y + 0.5 }
      : { type: 'rect', x0: b.x - 0.5, y0: b.y - 1.2, x1: b.x + 0.5, y1: b.y + 1.2 });
  }),
  ...FRUIT_TREES.map(([x, y]) => Object.freeze({ type: 'circle', x, y, r: 0.55 })),
  // 客舍（主宅东侧）：墙体外沿放 0.3 肩宽
  Object.freeze({
    type: 'rect',
    x0: GUEST_COTTAGE.rect.x0 - 0.3, y0: GUEST_COTTAGE.rect.y0 - 0.3,
    x1: GUEST_COTTAGE.rect.x1 + 0.3, y1: GUEST_COTTAGE.rect.y1 + 0.3,
  }),
  // 狗舍跑场：围栏四边（西边让开门洞断成两段）+ 狗屋圆 + 绿荫树干
  Object.freeze({
    type: 'rect',
    x0: DOG_RUN.fence.x0 - 0.3, y0: DOG_RUN.fence.y0 - 0.3,
    x1: DOG_RUN.fence.x1 + 0.3, y1: DOG_RUN.fence.y0 + 0.3,
  }),
  Object.freeze({
    type: 'rect',
    x0: DOG_RUN.fence.x0 - 0.3, y0: DOG_RUN.fence.y1 - 0.3,
    x1: DOG_RUN.fence.x1 + 0.3, y1: DOG_RUN.fence.y1 + 0.3,
  }),
  Object.freeze({
    type: 'rect',
    x0: DOG_RUN.fence.x1 - 0.3, y0: DOG_RUN.fence.y0,
    x1: DOG_RUN.fence.x1 + 0.3, y1: DOG_RUN.fence.y1,
  }),
  Object.freeze({
    type: 'rect',
    x0: DOG_RUN.fence.x0 - 0.3, y0: DOG_RUN.fence.y0,
    x1: DOG_RUN.fence.x0 + 0.3, y1: DOG_RUN.fence.gateY0,
  }),
  Object.freeze({
    type: 'rect',
    x0: DOG_RUN.fence.x0 - 0.3, y0: DOG_RUN.fence.gateY1,
    x1: DOG_RUN.fence.x0 + 0.3, y1: DOG_RUN.fence.y1,
  }),
  Object.freeze({ type: 'circle', x: DOG_RUN.dog.x, y: DOG_RUN.dog.y, r: DOG_RUN.dog.r }),
  Object.freeze({ type: 'circle', x: DOG_RUN.tree.x, y: DOG_RUN.tree.y, r: DOG_RUN.tree.r }),
  // 游乐场：塔架 + 滑梯投影一体矩形（滑梯向西 3.2m）、秋千两组 A 脚
  // （沙坑围板 0.3 高可跨过）。全从 PLAYGROUND 算，不再硬编码。
  Object.freeze({
    type: 'rect',
    x0: PLAYGROUND.tower.x - PLAYGROUND.tower.half - 3.2,
    y0: PLAYGROUND.tower.y - PLAYGROUND.tower.half,
    x1: PLAYGROUND.tower.x + PLAYGROUND.tower.half,
    y1: PLAYGROUND.tower.y + PLAYGROUND.tower.half,
  }),
  Object.freeze({ type: 'circle', x: PLAYGROUND.swing.x - 1.2, y: PLAYGROUND.swing.y, r: 0.5 }),
  Object.freeze({ type: 'circle', x: PLAYGROUND.swing.x + 1.2, y: PLAYGROUND.swing.y, r: 0.5 }),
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
  // 客舍（东南服务角原水塔位）：人字顶。castleTopAt 把 estate.topAt 并成
  // 「脚下最高实体」的唯一口径，这组实体不进来的话，低空掠过会直接穿进
  // 屋顶。
  const c = GUEST_COTTAGE.rect;
  if (lx >= c.x0 - 0.6 && lx <= c.x1 + 0.6
    && ly >= c.y0 - 0.6 && ly <= c.y1 + 0.6 && GUEST_COTTAGE.top > top) top = GUEST_COTTAGE.top;
  const ddx = lx - DOG_RUN.dog.x;
  const ddy = ly - DOG_RUN.dog.y;
  if (ddx * ddx + ddy * ddy <= DOG_RUN.dog.r * DOG_RUN.dog.r
    && DOG_RUN.dog.top > top) top = DOG_RUN.dog.top;
  // 游乐场塔架（含滑梯向西的投影，水平伸出约 3.2m）
  const t = PLAYGROUND.tower;
  if (lx >= t.x - t.half - 3.2 && lx <= t.x + t.half
    && ly >= t.y - t.half && ly <= t.y + t.half && t.top > top) top = t.top;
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
  // 狗舍已随 2026-11-22 重排挪进院子，四界回到轮廓 +3m 的老口径
  // （北面多让 10m 给入口台阶走廊）。
  if (lx < -3 || lx > SITE.w + 3 || ly < -13 || ly > SITE.d + 3) return false;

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
