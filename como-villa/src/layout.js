// 布局单一事实源：全部坐标/尺寸/标高（米）。模块只读，不写。
// 世界轴：+X 东（画面右）、+Z 南（朝相机）、Y 上；水面 y=0。
// 机位在西南（x<0, z>0）朝东北看 → 低翼西端朝画面左、东翼在画面右后。

export const WATER_Y = 0;

// ---- 场地标高 ----
export const LEVEL = {
  lake: 0,
  plateau: 11.0,    // 半岛顶台地（岩面）
  poolDeck: 11.15,  // 泳池平台完成面
  poolWater: 11.05,
  wingBase: 13.0,   // 低翼楼板
  wingRoof: 17.05,  // 低翼绿屋顶完成面
  garden: 17.05,    // 上层草坪（与低翼屋顶同高，连成一片）
  houseTerrace: 18.6, // 东侧主屋平台
  houseRoof: 25.2,  // 东翼绿屋顶
  towerTop: 32.0,
  finTop: 34.6,
};

// ---- 低翼（长条玻璃盒）----
export const WING = {
  x0: -21.5, x1: 3.5,
  z0: 3.6, z1: 15.4,
  y0: LEVEL.wingBase, h: 4.05,
  glass: { x0: -18.2, x1: -2.4, y0: 13.55, y1: 16.75, z: 15.42 },
  // 西端悬挑：楼板越过岩肩，4 根细柱落到下层平台
  columns: [-20.6, -19.2, -17.8, -16.4].map((x) => ({ x, z: 12.0 })),
};

// ---- 东翼主屋 ----
export const HOUSE = {
  x0: 12.0, x1: 30.0,
  z0: -14.0, z1: 0.0,
  y0: LEVEL.houseTerrace, h: LEVEL.houseRoof - LEVEL.houseTerrace,
  roofGreen: true,
  // 南面大窗（暖室内）
  window: { x0: 16.2, x1: 22.6, y0: 20.6, y1: 24.4, z: 0.02 },
  // 西面转角玻璃
  cornerGlass: { z0: -12.0, z1: -3.4, y0: 20.4, y1: 24.4, x: 12.02 },
  roofBox: { x0: 20.0, x1: 23.4, z0: -6.6, z1: -3.4, y0: LEVEL.houseRoof, y1: LEVEL.houseRoof + 0.9 },
};

export const TOWER = {
  x0: 9.0, x1: 17.6,
  z0: -20.4, z1: -10.2,
  y0: LEVEL.houseTerrace, y1: LEVEL.towerTop,
  fin: { x0: 13.6, x1: 15.1, z0: -19.4, z1: -17.9, y1: LEVEL.finTop },
};

// ---- 泳池平台 ----
export const POOL = {
  // 参考图里池面占平台宽度约 72%、且是整块近黑矩形，四周只留一圈窄铺面
  deck: { x0: -10.0, x1: 17.5, z0: 25.0, z1: 46.5, y: LEVEL.poolDeck, th: 0.55 },
  basin: { x0: -7.4, x1: 11.2, z0: 29.6, z1: 42.4, depth: 1.7 },
  // 竖向水墙：1.3 宽 × 12.5 m，立在池北缘——参考图里它比低翼屋顶还高出一截，
  // 是全图最醒目的竖向元素，压到 9 m 就退成池边一块黑碑
  blade: { x0: 1.1, x1: 3.6, z: 40.6, y0: LEVEL.poolWater, y1: 23.6 },
};

// ---- 上层草坪 + 挡墙 ----
export const GARDEN = {
  x0: -20.0, x1: 11.5,
  z0: -12.5, z1: 3.4,
  y: LEVEL.garden,
};

// 楼梯（池台→草坪；草坪→主屋平台）
export const STAIRS = [
  { x0: 6.4, x1: 8.9, zTop: 18.8, zBot: 26.0, yTop: LEVEL.garden, yBot: LEVEL.poolDeck, steps: 12 },
  { x0: 10.2, x1: 11.9, zTop: 2.0, zBot: -3.0, yTop: LEVEL.houseTerrace, yBot: LEVEL.garden, steps: 6 },
];

// ---- 机位（参考图反解）----
// 反解依据：池台（3,11.15,36）落在 v≈0.565、塔顶（13,34.6,-18）落在 v≈0.228，
// 两点竖向张角 15.5° → vfov≈46°（≈24 mm 等效，无人机常规焦段）。
// 之前用 33° 太像长焦模型台，46° 才有俯冲透视。
// 俯角 20.2°：地平线落在画面顶部 ~6% 处——参考图顶部那一窄条就是
// 「湖面收束到霾岸线」的带子，俯角再大这条带子就出画了
// 距离按参考图主体占比定：低翼到东翼横跨画宽约 0.10→0.90，池台底边落在 v≈0.71。
// 149 m 时整组建筑只占画宽 0.60，读成「远处的小模型」，收到 121 m 才对上
export const CAMERA = {
  // 机位已用 8 锚点数值反解验证（tools/camsolve.py 模式：fin/塔楼/低翼/池台
  // 四组的 u,v 投影残差全 ≤0.06）：最优 (10,59,119) 与旧值 (5,59,121) 差 5m
  // 在锚点误差内——正南机位是对的，「沙盘感」的根源在世界几何（礁裙过长、
  // 池台南缘没贴崖头），不在相机
  pos: [5, 59, 121],
  look: [5, 18.5, 10],
  vfov: 46, // 垂直 FOV（3:4 竖幅）
};

// ---- 地表：半岛脊线 ----
export function ridgeCenterX(z) {
  return 1.5 * Math.sin(z * 0.026) + 0.010 * z;
}
// 岬尖收窄：参考图池台以南是 2-3 条分离岩柱（岩柱群只占画宽 ~1/3），
// 不是一整块板。旧 0.56@40-74 在崖头 (z≈45.5) 只收到 0.93——礁裙
// 全宽 ~21 m 摊到画底（v47 掩膜实锤：画底 v0.88-1.0 渲染 31% 岩 vs
// 参考 0%，参考画底缘是水）。池台南缘 46.5 以南必须立刻窄：
// 崖头 ~12 m、z>50 ~10 m、南端 ~4.4 m；z<38 完全不动（池台北地形不变）
function tipTaper(z) {
  return 1 - 0.55 * smoothstep(38, 48, z) - 0.25 * smoothstep(50, 64, z);
}
// 岬角东西不对称：西侧窄（低翼悬挑直接压在水上），东侧宽（接主屋与林坡）
export function ridgeHalfWidthW(z) {
  return (10 + 10 * smoothstep(80, 24, z) * (1 - smoothstep(-16, -46, z))
       + 4 * Math.sin(z * 0.02)) * tipTaper(z);
}
export function ridgeHalfWidthE(z) {
  return (12 + 23 * smoothstep(80, 8, z) * (1 - smoothstep(-8, -44, z))
       + 4 * Math.sin(z * 0.02)) * tipTaper(z);
}
// 沿脊线的高度剖面（z 从南到北逐段抬升，尖端入水）
// 顶峰在 z≈-10（别墅台地），南北两头入水：南端 z>72 是池台下的礁脚，
// 北端 z<-34 就是湖面——参考图里主屋背后直接是水，不是山
const RIDGE_PROFILE = [
  // 南段是陡崖：参考图泳池下面的石灰岩近乎垂直落下（岩带只占画高 ~17%）。
  // 礁裙 8 锚点反解后北收：岬尖中点旧值 (z≈62) 投到 v≈0.95（参考 0.82）——
  // 礁裙伸到画底；崖头收到 z≈45.5 让池台南缘 (46.5) 贴住崖头（参考图
  // 池台边就是崖，中间没有缓坡过渡带）
  // v48 再压南段水线：旧 [48,+3]/[52,−2] 让 z 48-52 的地形本身出水，
  // 投在画底 v 0.90-0.94（掩膜 25.9% vs 参考 0%）。v53 染色探针实锤画底
  // 岩 100% 是崖壁面地形本身（rocks/水下 terrain 均 0%）后复核投影：参考
  // 水线 (y=0@z≈44.5) 投 v 0.88，渲染水线 z≈46.9 投 v 0.908——礁裙南端
  // 比参考长 2.3 m。落水段北移到 44.5-46：崖顶 9.2 @44.5，46 处已 -1.5，
  // 池台南缘 (46.5) 悬在水线上方（参考同款悬挑），水线 z≈45.6 → v≈0.888
  [80, -13], [66, -10], [58, -8], [52, -5.5], [46, -1.5],
  [44.5, 9.2], [42, 10.1], [34, 10.5], [26, 11.4],
  [16, 12.6], [4, 13.8], [-10, 14.6], [-20, 13.4],
  [-27, 9.0], [-33, 2.0], [-40, -5.0], [-52, -12], [-80, -17],
];
export function ridgeHeight(z) {
  const P = RIDGE_PROFILE;
  if (z >= P[0][0]) return P[0][1];
  if (z <= P[P.length - 1][0]) return P[P.length - 1][1];
  for (let i = 0; i < P.length - 1; i++) {
    const [z0, h0] = P[i], [z1, h1] = P[i + 1];
    if (z <= z0 && z >= z1) {
      const t = (z0 - z) / (z0 - z1);
      const s = t * t * (3 - 2 * t);
      return h0 + (h1 - h0) * s;
    }
  }
  return 0;
}
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// 东侧山坡：x>32 起坡，向北抬升（画面右侧的密林坡）
export function hillHeight(x, z) {
  // 东侧陆肩 + 密林坡：主屋东侧先接一段岸台（x 28–46 抬到水上），
  // 再向东爬升；南侧 z>40 渐渐落回湖里（池台东南的礁湾）
  // 坡顶别抬太高：150 m 时这道坡会一路顶出画面右缘，整条边没有湖水
  // 崖脚更陡：参考图主屋右侧紧贴着一面 ~30 m 的米白石灰岩壁（崖根贴主屋
  // 东墙 x≈30-32，崖脚即水没有缓坡过渡），崖顶以上才是密林。base 从 x32
  // 快速起坡：x30 起坡让崖区摊到 16 m 宽长出假平台，x36 起坡又让主屋东侧
  // 塌出一条水湾（实锤）
  // 崖顶压到 ~80 m：原来 112 m 时整个右缘从底到顶都被坡体占满，
  // 参考图右上角其实是「湖面 + 霾对岸」，坡体只占右缘中段
  const base = smoothstep(32, 42, x) * 26;
  const rise = Math.pow(smoothstep(44, 108, x), 1.30) * 52;
  const southFall = 1 - 0.72 * smoothstep(40, 130, z);
  const northGate = 1 - 0.30 * smoothstep(-40, -140, z);
  return (base + rise) * southFall * northGate;
}
