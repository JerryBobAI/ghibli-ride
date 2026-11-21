// 吉卜力世界：一座长在山丘上的城堡，山脚的镇子、拼布农田、森林、湖与河谷。
//
// 和别的 demo 最大的不同是**物件密度**。一帧里要同时读到：
// 城堡的石缝、镇子的瓦顶、田地的拼块、森林的树冠、远山的雪线。
// 逐个建 Mesh 就是上万次 draw call——所以全部烤进带顶点色的 BufferGeometry，
// 一类东西一次 draw call。地形是极坐标网格（近处密、远处疏），
// 城堡/民居/树用「模板几何 + 实例变换」合批。
import * as THREE from 'three';
import { CLS } from './climate.js?v=20261122c';
import { buildYardGrass } from './yardGrass.js?v=20261130e';
import {
  estateGroundAt, estateAt, estateSkirtAt, SKIRT,
  estateContains, terraceHeightAt,
} from './estate-data.js?v=20261200';
import { buildEstate } from './estate.js?v=20261200';

// 当前建造段的材质类别。批次按段推进，所以用模块级「当前类别」比给
// 每个 addGeo 多传一个参数更不容易漏标。
let CUR_CLS = CLS.ground;
function setClass(c) { CUR_CLS = c; }

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const smoothstep = THREE.MathUtils.smoothstep;

const P = {
  // 石材
  stone: 0xefe3c9, stoneWarm: 0xe7d3b0, stoneCool: 0xdacaa9, stoneDeep: 0xc3ac88,
  trim: 0xfcf5e6,
  // 屋顶
  roof: 0xc4553f, roofAlt: 0xa94636, roofBlue: 0x4d7587, roofSlate: 0x6f6a72,
  gold: 0xe8b64a, winDark: 0x3b3247, winWarm: 0xf4c274,
  // 地面
  meadowA: 0x8bbb5f, meadowB: 0x77a852, meadowC: 0xa1c873, meadowD: 0x6d9a4c,
  sand: 0xd6c8a2, rock: 0x9c8a72, rockDark: 0x7f6f5b, rockLight: 0xb3a189,
  snow: 0xf3f6f8,
  // 农田
  wheat: 0xdfc36c, wheatDeep: 0xc7a955, soilA: 0xa88c62, soilB: 0x93795a,
  cropA: 0x7fae4c, cropB: 0x5d8c3c, cropC: 0x6f9c4c, fallow: 0xc9c08f,
  hedge: 0x3f6137, hayStack: 0xd9c27a,
  // 树
  bark: 0x7a5b41, barkDark: 0x5d4532,
  leafA: 0x5f9c4a, leafB: 0x477f3e, leafC: 0x7cb45c, leafD: 0x63994d, leafE: 0x8cbf63,
  // 秋（西侧秋谷的林子）：同一套模板换叶色板——金橙/橙红/杏黄/深红/杏铜。
  // 饱和度压在 filmic 中间调（与绿板同幅度），太艳会被高光压平成一片橙。
  leafF: 0xd88f35, leafG: 0xc2603a, leafH: 0xe3b34f, leafI: 0xa84a30, leafJ: 0xd9a04e,
  // 北侧湖庄色板：暖白墙 / 赤陶瓦 / 深绿柏树 / 花园树篱——湖畔庄园的一套
  // 固定装饰色（jit 不抽序列，见 9.6 的白墙注释）。
  villaWall: 0xf3e9d4, terra: 0xb8603c, cyp: 0x3e6e50, lau: 0x6d9464,
  // 半岛现代别墅（como-villa 移植）：建筑语言原样保留，颜色按主世界
  // 固定色批处理翻译——锈红钢柱 / 深蓝灰玻璃带 / 近黑池水 / 暖灰铺装。
  // 不另起照片级材质：吉卜力光照会把精确 roughness 读成脏污，风格区分
  // 靠建筑语言与半岛剪影。
  corten: 0x8a4a35, glassDark: 0x2e4756, poolDark: 0x22333b, deckStone: 0x8a8578,
  // 北湖庄 como 色板 v2:按 como-villa 源码色忠实翻译(玻璃 0x0a1012 金属
  // 镜面、暖白石灰华、深灰绿屋面)。v1 组(villaWall/glassDark/lau...)在
  // 吉卜力高亮度光照下被读成「奶粉白+鲜草绿」,风格签名全被主世界吃掉
  // (用户近景截图实锤)——这组是半岛专属,共享色一律不动。
  coWall: 0xd8cbb2, coStone: 0xb7a685, coGlass: 0x131d24, coRoof: 0x57664f,
  coLawn: 0x4a6238, coDeck: 0xc7b694, coRock: 0x7d7466, coRockD: 0x645c4f,
  coFall: 0xe4edee, coPool: 0x18333c, coCorten: 0x8a4a35, coCyp: 0x2f5240,
  water: 0x8fc0d6, waterEdge: 0xc9e3ea,
  road: 0xc9b28c, roadEdge: 0xb09a78,
  mist: 0xf2f8fc, flag: 0xd8563f,
};

// ─── 噪声：地形与颜色抖动的唯一随机源（确定性） ──────────────────
function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, y, oct = 4) {
  let s = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) { s += vnoise(x * f, y * f) * amp; tot += amp; amp *= 0.5; f *= 2.03; }
  return s / tot;
}

// ─── 地形高度场 ───────────────────────────────────────────────────
// 三组科层噪声 = 缓丘 + 中丘 + 碎波；城堡山用径向剖面直接替换（避免山脊高过城堡）；
// 河谷与湖盆分别用「向低值混合」切开，水面统一在 WATER_Y。
const ISLE = 3800;          // 地形半径
const WATER_Y = 0;
const PLATEAU_Y = 152;      // 山顶平台高度
const LAKE = { x: -1500, z: 1000 };
// 山那头的谷地：距原点 ~5.5km（正东偏北），翻过近山环与远山带才能到。
// 围谷山墙是独立的 peak() 网格（与近山同管线），这里只记谷心与谷内小湖；
// 飞行边界的谷地圆（main.js BEYOND）以 VALLEY 为圆心，半径必须 ≤ 山墙内缘。
const VALLEY = { x: 5450, z: -650 };
const VLAKE = { x: 5620, z: -410 };   // 谷心东南的小湖
// 西侧秋谷：垭口对面（主圆西侧对称方位）的第二个圈外世界——丘顶白城堡 +
// 满坡秋林（新天鹅堡秋景的吉卜力化）。与 VALLEY 同构：高度场只管谷底与
// 过渡带，围山墙是独立 peak() 网格，飞行边界的西侧圆（main.js BEYOND_W）
// 以 WEST 为圆心，半径必须 ≤ 山墙内缘。
const WEST = { x: -5410, z: 650 };
const WHILL = { x: -5210, z: 590 };   // 城堡丘：圆心偏垭口一侧，进门正面见堡
const WGAP_A = Math.atan2(WEST.z, WEST.x);   // 垭口方位（原点→西心）
// 北侧湖庄：以 COMO 为圆心，半径必须 ≤ 北围山墙内缘。科莫湖别墅的
// 吉卜力化——一面湖 + 湖对岸的庄园丘（别墅群 + 平台花园 + 码头）。
// 丘在湖北岸、别墅正面朝南（朝湖也朝南垭口）：翻过垭口的人隔湖第一眼
// 就是「对岸山坡上的别墅正面」，与科莫湖经典的隔湖望别墅同一读法。
const COMO = { x: 550, z: -5560 };    // 湖心：北圈外世界的圆心
const CVILLA = { x: 620, z: -5960 };  // 庄园丘：湖北岸，正面朝湖朝垭口
// 半岛参照系：脊线从庄园丘指向湖心（9.7 现代别墅群与 heightAt 礁石项
// 共用同一套 s/t 投影，两处坐标才严丝合缝）。s=沿脊进度（朝湖心为正），
// t=横向。湖庄的礁石半岛：como-villa 的「半岛从湖中立起、崖壁直落」。
const PD_U = (() => {
  const dx = COMO.x - CVILLA.x, dz = COMO.z - CVILLA.z;
  const l = Math.hypot(dx, dz);
  return { ux: dx / l, uz: dz / l };
})();
function penST(x, z) {
  const px = x - CVILLA.x, pz = z - CVILLA.z;
  return [px * PD_U.ux + pz * PD_U.uz, px * PD_U.uz - pz * PD_U.ux];
}
// 城堡丘：庄园丘正后方 520m 的更高山头。新天鹅堡与 Alpsee 的真实关系——
// 湖畔别墅群背后，白墙塔楼群浮在林线上方；正面朝湖，隔湖望别墅的人抬眼
// 就能看到山脊上那一排锥顶。
const CHILL = { x: 620, z: -6480 };
const CGAP_A = Math.atan2(COMO.z, COMO.x);   // 垭口方位（原点→北心）
// 垭口方位（以谷心为原点、朝主世界方向）：atan2(650, -5450) ≈ 3.02
const VGAP_A = 3.02;
// 谷地小镇中心（湖西北岸 800m）。9.5 盖房以它为圆心撒点，「去东湖村」的
// 地标也用它——谷心离湖太近，按谷心找环点会命中湖缘过渡带（见 main.js
// eastvale 环注释）。
const VTOWN = { x: VLAKE.x + Math.cos(VGAP_A) * 800, z: VLAKE.z + Math.sin(VGAP_A) * 800 };
const RIVER = [
  [2350, -1750], [1550, -900], [1180, -100], [820, 900],
  [-100, 1560], [-950, 1400], [-1500, 1050],
];

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function riverDist(x, z) {
  let d = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++) {
    d = Math.min(d, segDist(x, z, RIVER[i][0], RIVER[i][1], RIVER[i + 1][0], RIVER[i + 1][1]));
  }
  return d;
}

export function heightAt(x, z) {
  // 庄园内按台地/坡道的解析标高覆盖自然坡；庄园外（返回 null）走原高度场。
  const eg = estateGroundAt(x, z);
  if (eg !== null) return eg;
  const r = Math.hypot(x, z);
  // 四层频率：5000m 的大地貌、1500m 的丘陵、500m 的坡坎、200m 的碎起伏。
  // 只留两层地面会像一张揉皱的纸；补上中频才有「一片一片的坡」。
  let h = 72
    + (fbm(x * 0.00070 + 13.2, z * 0.00070 - 4.7, 4) - 0.5) * 175
    + (fbm(x * 0.00190 - 7.1, z * 0.00190 + 2.3, 4) - 0.5) * 66
    + (fbm(x * 0.00520 + 3.4, z * 0.00520 - 8.8, 4) - 0.5) * 26
    + (fbm(x * 0.01400, z * 0.01400, 3) - 0.5) * 8;
  // 城堡山：外圈是缓坡，顶上压平
  const hw = 1 - smoothstep(r, 760, 1560);
  const prof = PLATEAU_Y - 96 * smoothstep(r, 170, 980)
    + (fbm(x * 0.0062, z * 0.0062, 3) - 0.5) * 34
    + (fbm(x * 0.0145 + 4.4, z * 0.0145 - 1.9, 2) - 0.5) * 11;
  h = h * (1 - hw) + prof * hw;
  h += (PLATEAU_Y - h) * (1 - smoothstep(r, 170, 300));
  // 软地板：谷底自然摊平，不会冒出莫名其妙的水坑
  h = 8 + Math.log(1 + Math.exp((h - 8) / 10)) * 10;
  // 湖盆：半径先被噪声扭曲，否则湖岸是一个完美的圆——一眼就看出是程序生成的
  const lakeD = Math.hypot(x - LAKE.x, z - LAKE.z)
    * (0.80 + 0.40 * fbm(x * 0.0026 + 3.3, z * 0.0026 - 7.1, 3));
  const lb = 1 - smoothstep(lakeD, 380, 1150);
  h = h * (1 - lb) + -40 * lb;
  // 河谷：河宽同样随位置变化，时收时放
  const rw = 280 * (0.68 + 0.64 * fbm(x * 0.0040 + 1.7, z * 0.0040 + 5.3, 2));
  const rb = Math.exp(-Math.pow(riverDist(x, z) / rw, 2));
  h = h * (1 - rb) + -30 * rb;
  // 谷地：山那头的隐秘谷。谷底是安静的缓坡草甸（幅度比主世界小一半），
  // 东南角一口小湖（半径噪声扭曲，防「完美圆」）。围谷山墙不在高度场里——
  // 它是独立的 peak() 网格（与近山同管线，净空走 ridgeAt），地形只负责
  // 谷底和朝垭口的过渡带。d>1750 与主地形 400m 渐变接平，无接缝。
  const vd = Math.hypot(x - VALLEY.x, z - VALLEY.z);
  if (vd < 1750) {
    let vh = 34
      + (fbm(x * 0.0016 + 31.4, z * 0.0016 + 17.8, 4) - 0.5) * 52
      + (fbm(x * 0.0061 - 12.9, z * 0.0061 - 3.3, 3) - 0.5) * 18;
    const vld = Math.hypot(x - VLAKE.x, z - VLAKE.z)
      * (0.80 + 0.40 * fbm(x * 0.0026 + 8.8, z * 0.0026 + 4.1, 3));
    const vlb = 1 - smoothstep(vld, 300, 760);
    vh = vh * (1 - vlb) + -34 * vlb;
    const vw = 1 - smoothstep(vd, 1300, 1750);
    h = h * (1 - vw) + vh * vw;
  }
  // 西侧秋谷：开阔草甸 + 城堡石丘。丘不在圆心——偏垭口一侧 200m，翻过西侧
  // 垭口的人第一眼看到的就是丘顶城堡的正面。丘坡用平滑噪声扭曲半径（崖线
  // 有凹凸，否则是一口完美的钟形罩）；顶 110m 内压平放城堡建筑群。
  const wd = Math.hypot(x - WEST.x, z - WEST.z);
  if (wd < 1650) {
    let wh = 26
      + (fbm(x * 0.0015 + 7.2, z * 0.0015 - 2.4, 4) - 0.5) * 40
      + (fbm(x * 0.0058 + 4.4, z * 0.0058 + 9.1, 3) - 0.5) * 16;
    const hd = Math.hypot(x - WHILL.x, z - WHILL.z)
      * (0.90 + 0.20 * fbm(x * 0.0034 - 6.6, z * 0.0034 + 2.8, 3));
    const hillTop = 152 + (fbm(x * 0.02, z * 0.02, 2) - 0.5) * 4;
    const hw = 1 - smoothstep(hd, 110, 330);
    wh = wh * (1 - hw) + hillTop * hw;
    const ww = 1 - smoothstep(wd, 1250, 1650);
    h = h * (1 - ww) + wh * ww;
  }
  // 北侧湖庄：开阔缓坡 + 湖盆 + 庄园丘。湖心即 COMO 圆心，丘在湖北岸
  // 400m（离垭口最远的一侧），翻过南垭口的人隔湖望见丘顶别墅群的正面。
  // 丘坡同样用平滑噪声扭曲半径；顶 90m 内压平放别墅与平台花园（体量比
  // 城堡小一档，压平半径也从 110 收到 90）。
  const cd = Math.hypot(x - COMO.x, z - COMO.z);
  if (cd < 1650) {
    let ch = 24
      + (fbm(x * 0.0015 - 9.4, z * 0.0015 + 5.7, 4) - 0.5) * 40
      + (fbm(x * 0.0057 + 2.2, z * 0.0057 - 7.5, 3) - 0.5) * 16;
    const cld = Math.hypot(x - COMO.x, z - COMO.z)
      * (0.82 + 0.36 * fbm(x * 0.0026 - 3.9, z * 0.0026 + 6.2, 3));
    const clb = 1 - smoothstep(cld, 300, 640);
    ch = ch * (1 - clb) + -30 * clb;
    const vdd = Math.hypot(x - CVILLA.x, z - CVILLA.z)
      * (0.90 + 0.20 * fbm(x * 0.0033 + 8.1, z * 0.0033 - 1.6, 3));
    const vtop = 96 + (fbm(x * 0.02 + 5.5, z * 0.02 - 4.4, 2) - 0.5) * 4;
    const vhw = 1 - smoothstep(vdd, 90, 300);
    ch = ch * (1 - vhw) + vtop * vhw;
    // 礁石半岛：como-villa 的现代别墅台地——从庄园丘朝湖心的岸线水里
    // 立起一块平顶礁石（台面顶 20m），端头崖壁直落湖盆（参考 como-villa：
    // 池台南缘就是崖头）。混合写法不是 max：cap=0 处完全保持原地形；
    // 根部 smoothstep 渐入，丘坡原值不被削。崖壁的岩色由地形 shader 按
    // 陡坡自动露岩（vWNrm.y 门），台面平顶走草色、由 9.7 的铺装板盖。
    // 湖面水深顶点色按 heightAt 逐顶点现算，裙边自动带出浅水色环。
    {
      const [ps, pt] = penST(x, z);
      if (ps > -150 && ps < 280 && Math.abs(pt) < 200) {
        // 宽度：根部宽（接坡）→ 崖头段收窄（tipTaper 语义）；侧裙 exp 衰减
        // 尺度 22m 决定崖壁坡度。台面 cap 抬到 20m 后不再退场，由 cliff 段
        // 接管——崖头（s=124）正好压在庄园丘罩的回升带上（vdd≥90 起回抬，
        // 不压住的话崖头会长回一个 60m 圆丘包，探针实锤）
        const halfW = 44 + 26 * (1 - smoothstep(ps, 10, 130));
        const lat = Math.exp(-Math.pow(Math.max(0, Math.abs(pt) - halfW) / 22, 2));
        const grow = smoothstep(ps, -140, -60);
        const cap = lat * grow;
        if (cap > 0.004) ch = ch + (20 - ch) * cap;
        // 崖壁+落水段：s=124 起 90m 内把台面 20m 压到水下 −34。解析值是
        // 54m/90m≈31° 陡崖，但渲染网格在 r≈6000 处角向格距 ~65m、径向 30m，
        // 过渡带必须 ≥1.5 个格距才不被插值抹成缓坡（26m 窗实锤糊平）
        const cliff = smoothstep(ps, 124, 214) * lat * grow;
        if (cliff > 0.004) ch = ch + (-34 - ch) * cliff;
        // 侧海：台面段横向窗外挖到水下 −32——礁石半岛四周临水、从湖面
        // 立起，而不是被两岸草坡夹住的谷地（v11 机位实锤：侧裙不挖水时
        // 半岛读成「岸边凹口里的建筑群」）。skirt 用台面宽做 26m 硬过渡
        // （叠乘 lat 软衰减会被丘坡 64m 高的草坡稀释成缓坡），台面 20m →
        // 水下约 38° 侧崖；s=30~60 渐入（根部连岸），s>200 渐出接回自然
        // 湖盆。
        const sea = smoothstep(ps, 30, 60) * (1 - smoothstep(ps, 200, 280));
        const skirt = smoothstep(Math.abs(pt), halfW - 8, halfW + 18);
        if (sea * skirt > 0.004) ch = ch + (-32 - ch) * sea * skirt;
      }
    }
    // 城堡丘：庄园丘后方更高的山头（150m），顶 85m 内压平放白城堡群。
    // 崖线噪声与庄园丘不同频，两座丘的剪影才不会读成同一个模子。
    const hdd = Math.hypot(x - CHILL.x, z - CHILL.z)
      * (0.90 + 0.20 * fbm(x * 0.0034 - 5.2, z * 0.0034 + 3.7, 3));
    const htop = 150 + (fbm(x * 0.02 - 1.1, z * 0.02 + 2.9, 2) - 0.5) * 4;
    const hwv = 1 - smoothstep(hdd, 85, 300);
    ch = ch * (1 - hwv) + htop * hwv;
    const cw = 1 - smoothstep(cd, 1250, 1650);
    h = h * (1 - cw) + ch * cw;
  }
  // 庄园外围填方裙边：墙外一圈垫到 SKIRT.top（院面下方 1.2m），再向外 60m
  // 回落。只填不挖——自然地形本来就整圈低于院面，但万一将来噪声改了高出
  // 裙边，也不该在这个函数里把山削平。
  const sk = estateSkirtAt(x, z);
  if (sk > 0 && h < SKIRT.top) h += (SKIRT.top - h) * sk;
  return h;
}

export function waterAt() { return WATER_Y; }

// ─── 拼布农地：一块地 = 抖动格心上的一块旋转矩形 ──────────────────
// 关键决定：田地**不单独建面片**，而是把颜色直接写进地形顶点色。
// 面片贴在解析高度场上，而地形网格是分段线性的，两者永远对不齐——
// 要么陷进坡里，要么在坡上浮空。写进顶点色则天然贴着地面，零多余几何。
// 篱笆仍是有厚度的立方体，但和颜色共用同一个 fieldCell()，边界严丝合缝。
const FCELL = 132;
// 颜色配比本身就是设计：金黄与翻过的土各占三分之一，绿色只留两种。
// 全是绿的「农田」在俯视角下就是一片草地，拼布感全靠明度差撑。
const FCOLS = [
  P.wheat, P.wheatDeep, P.soilA, P.fallow, P.cropA,
  P.wheat, P.soilB, P.cropB, P.fallow, P.wheat,
];
const _fc = { cx: 0, cz: 0, ang: 0, w: 0, d: 0, ci: 0, lx: 0, lz: 0 };

function fieldCell(gx, gz, o) {
  const r1 = hash2(gx * 97 + 13, gz * 89 + 7);
  const r2 = hash2(gx * 61 + 31, gz * 43 + 19);
  const r3 = hash2(gx * 29 + 5, gz * 71 + 23);
  const r4 = hash2(gx * 11 + 37, gz * 53 + 41);
  // 抖动收窄到 ±20m：抖得太狠时相邻田块的树篱对不上，
  // 空地界会碎成一地斜着躺的绿色小棍。
  o.cx = (gx + 0.5) * FCELL + (r1 - 0.5) * 20;
  o.cz = (gz + 0.5) * FCELL + (r2 - 0.5) * 20;
  // 朝向只取「吸附到 22.5° 的径向」+ 小抖动。同一扇区里的田块因此近似平行，
  // 树篱能连成长线——地是照坡向和路网切的，本来也不会一块一个方向。
  const step = Math.PI / 8;
  o.ang = Math.round(Math.atan2(o.cz, o.cx) / step) * step + (r3 - 0.5) * 0.20;
  // 田块铺到几乎相接：从空中看，农区是一整张拼布，草只留在田埂和牧地里。
  // 早先留 40% 的空档，草地反而成了主角，田成了撒在草地上的色斑。
  o.w = FCELL * (0.80 + r4 * 0.18);
  o.d = FCELL * (0.78 + r1 * 0.20);
  o.ci = Math.floor(r2 * FCOLS.length) % FCOLS.length;
  return o;
}

// 林地掩码：低频噪声的高值区。地形着色与树的播撒共用同一个判据，
// 否则会出现「漆成深绿的地方一棵树没有、草地正中长出一片森林」。
function forestAt(x, z) {
  // 庄园及其 12m 缓冲带内不铺林地。
  if (estateAt(x, z) > 0.01) return 0;
  return clamp((fbm(x * 0.0013 + 9.4, z * 0.0013 - 3.1, 3) - 0.55) * 4.6, 0, 1);
}
// 某点该不该铺农田（0~1）。半径两端渐隐、乘一层低频牧地噪声、
// 避开林地和陡坡——屋顶上不会长田，树荫下也不该。
function farmAt(x, z, ny, y) {
  // 同上：庄园轮廓（含缓冲带）不铺农田。
  if (estateAt(x, z) > 0.01) return 0;
  const r = Math.hypot(x, z);
  // 外圈也要铺田：t=16~40 那段航线在 r≈2km，全是牧草地的话整段画面没有细节
  const band = smoothstep(r, 190, 250) * (1 - smoothstep(r, 2450, 3100));
  if (band <= 0.02 || y <= 12 || y >= 230) return 0;
  const patchy = clamp((fbm(x * 0.0022 + 21.7, z * 0.0022 - 11.3, 3) - 0.12) * 3.2, 0, 1);
  return band * patchy * (1 - forestAt(x, z)) * (1 - smoothstep(1 - ny, 0.34, 0.66));
}

// 返回命中田块（带 lx/lz 局部坐标），否则 null
function fieldAt(x, z, o = _fc) {
  const gx0 = Math.floor(x / FCELL), gz0 = Math.floor(z / FCELL);
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      fieldCell(gx0 + i, gz0 + j, o);
      const dx = x - o.cx, dz = z - o.cz;
      if (dx * dx + dz * dz > 135 * 135) continue;   // 早退：格心太远不可能命中
      // three 的 Ry(a)：local x → (cos, -sin)。逆变换要按这个方向写，
      // 否则田块的命中区和树篱的位置会差一个镜像。
      const cs = Math.cos(o.ang), sn = Math.sin(o.ang);
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      if (Math.abs(lx) < o.w * 0.5 && Math.abs(lz) < o.d * 0.5) {
        o.lx = lx; o.lz = lz;
        return o;
      }
    }
  }
  return null;
}

// ─── 顶点色批次 ──────────────────────────────────────────────────
const _m4 = new THREE.Matrix4();
const _m3 = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c2 = new THREE.Color();

// ── 批次缓冲：定型数组直写 ────────────────────────────────────
// 合并批次是这台机器上最重的一次内存操作：五百多万顶点 × 四个属性。
// 旧写法把每个分量先推进 JS 数组（V8 里 double 数组 8 字节/槽），finish()
// 时再整体复制成 Float32Array——构建峰值比最终几何还高一倍，是手机上
// 「闪白 → 回到加载页」（WebContent 被回收）的直接原因。
// 现在四个属性按**最终格式**直接写进定型数组，中途翻倍扩容：
//   position  float32            12 字节/顶点
//   normal    int8  normalized    3 字节/顶点（≈0.8°，平涂看不出）
//   color     uint8 normalized    3 字节/顶点（色值来自有限调色板，量化不出色带）
//   aCls      uint8 非归一化      1 字节/顶点（着色器里按档位比大小，归一化会全变 0~1）
// 城堡那道 230MB 的批次降到约 110MB。
class VBuf {
  constructor(Ctor, comps) {
    this.Ctor = Ctor;
    this.comps = comps;
    this.a = new Ctor(1024 * comps);   // 空批次（扩展位）几乎不占地
    this.n = 0;
  }
  grow(k) {
    const a = this.a;
    if (this.n + k <= a.length) return a;
    const b = new this.Ctor(Math.max(a.length * 2, this.n + k));
    b.set(a.subarray(0, this.n));
    this.a = b;
    return b;
  }
  push3(x, y, z) { const a = this.grow(3); a[this.n++] = x; a[this.n++] = y; a[this.n++] = z; }
  push1(x) { this.grow(1); this.a[this.n++] = x; }
  // 定型数组必须截到 n：留着扩容剩下的空槽等于白占一半内存
  take() { return this.a.slice(0, this.n); }
}
// 量化前的钳位不是可选项：Uint8Array 赋值是**取模**，顶点色实测最大 1.053，
// 255 + 13 会写成 13——最高光的几个顶点会直接变黑。
const q8 = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);
const qn8 = (v) => { const q = Math.round(v * 127); return q < -127 ? -127 : q > 127 ? 127 : q; };

function newBatch() {
  return {
    pos: new VBuf(Float32Array, 3),
    nor: new VBuf(Int8Array, 3),
    col: new VBuf(Uint8Array, 3),
    cls: new VBuf(Uint8Array, 1),
  };
}
// 空间分格批次：把「一整片森林」拆成按 500m 网格分开的十几个批次，
// 视锥与阴影视锥各剔各的。
// 为什么要拆：合并成一个批次时 three 只能按一个包围球整体剔除，而森林横跨
// 4km——实测 8 个朝向里真正落在视锥内的三角只占 **1%~11%**，其余九成顶点
// 处理全是白做（主 pass 与阴影 pass 各付一遍）。按**实例原点**分格而不是按
// 顶点位置：一棵树绝不会被劈到两个格子。
function cellBatch(cell = 500) {
  const cells = new Map();
  const router = {
    pos: null, nor: null, col: null, cls: null,
    cells,
    begin(m) {
      const e = m.elements;
      const key = Math.floor(e[12] / cell) * 4096 + Math.floor(e[14] / cell);
      let c = cells.get(key);
      if (!c) { c = newBatch(); cells.set(key, c); }
      router.pos = c.pos; router.nor = c.nor; router.col = c.col; router.cls = c.cls;
    },
  };
  return router;
}

function finishCells(router, mat, lineScale, outlineMat) {
  const g = new THREE.Group();
  for (const c of router.cells.values()) {
    if (!c.pos.n) continue;
    g.add(finish(c, mat, lineScale, outlineMat));
  }
  return g;
}

function xf(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  return _m4.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}
// color 传 null = 沿用几何自带的顶点色（瓦垄、雪山这类已经在别处烤好颜色的部件）
function addGeo(B, geo, m, color) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const srcCol = geo.attributes.color;
  const ac = geo.attributes.aCls;
  const useVC = color === null && !!srcCol;
  const idx = geo.index;
  _m3.getNormalMatrix(m);
  B.begin?.(m);                 // 分格批次靠这一步换格子（普通批次没有这个方法）
  if (!useVC) _c2.set(color);
  const n = idx ? idx.count : pos.count;
  for (let k = 0; k < n; k++) {
    const i = idx ? idx.getX(k) : k;
    _v.fromBufferAttribute(pos, i).applyMatrix4(m);
    _n.fromBufferAttribute(nor, i).applyMatrix3(_m3).normalize();
    B.pos.push3(_v.x, _v.y, _v.z);
    B.nor.push3(qn8(_n.x), qn8(_n.y), qn8(_n.z));
    if (useVC) B.col.push3(q8(srcCol.getX(i)), q8(srcCol.getY(i)), q8(srcCol.getZ(i)));
    else B.col.push3(q8(_c2.r), q8(_c2.g), q8(_c2.b));
    B.cls.push1(ac ? ac.getX(i) : CUR_CLS);
  }
}
// 拷贝一份已经带顶点色的几何（树/民居模板），mul 用来做逐实例明暗抖动，
// tint 可选：逐实例色相偏移（同一片林子里黄绿到深蓝绿都有），不传就不偏
function addGeoVC(B, geo, m, mul = 1, tint = null) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const col = geo.attributes.color;
  const ac = geo.attributes.aCls;
  const idx = geo.index;
  _m3.getNormalMatrix(m);
  B.begin?.(m);                 // 分格批次靠这一步换格子（普通批次没有这个方法）
  const n = idx ? idx.count : pos.count;
  const tr = tint ? tint.r * mul : mul, tg = tint ? tint.g * mul : mul, tb = tint ? tint.b * mul : mul;
  for (let k = 0; k < n; k++) {
    const i = idx ? idx.getX(k) : k;
    _v.fromBufferAttribute(pos, i).applyMatrix4(m);
    _n.fromBufferAttribute(nor, i).applyMatrix3(_m3).normalize();
    B.pos.push3(_v.x, _v.y, _v.z);
    B.nor.push3(qn8(_n.x), qn8(_n.y), qn8(_n.z));
    B.col.push3(q8(col.getX(i) * tr), q8(col.getY(i) * tg), q8(col.getZ(i) * tb));
    B.cls.push1(ac ? ac.getX(i) : CUR_CLS);
  }
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
function box(B, w, h, d, x, y, z, ry, color, rx = 0, rz = 0) {
  addGeo(B, UNIT_BOX, xf(x, y, z, rx, ry, rz, w, h, d), color);
}

const cylCache = new Map();
function cylGeo(rt, rb, h, seg, open = false) {
  const k = `${rt}|${rb}|${h}|${seg}|${open}`;
  let g = cylCache.get(k);
  if (!g) {
    g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
    cylCache.set(k, g);
  }
  return g;
}
function cyl(B, rt, rb, h, seg, x, y, z, color) {
  addGeo(B, cylGeo(rt, rb, h, seg), xf(x, y, z), color);
}

const coneCache = new Map();
function coneGeo(r, h, seg, hs = 1) {
  const k = `${r}|${h}|${seg}|${hs}`;
  let g = coneCache.get(k);
  if (!g) {
    g = new THREE.ConeGeometry(r, h, seg, hs, true);
    coneCache.set(k, g);
  }
  return g;
}

// 拱 = 石造建筑最便宜的辨识符
const archCache = new Map();
function archGeo(w, h, depth) {
  const k = `${w}|${h}|${depth}`;
  let g = archCache.get(k);
  if (!g) {
    const r = w / 2;
    const s = new THREE.Shape();
    s.moveTo(-r, 0);
    s.lineTo(-r, h - r);
    s.absarc(0, h - r, r, Math.PI, 0, true);
    s.lineTo(r, 0);
    s.closePath();
    g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8 });
    archCache.set(k, g);
  }
  return g;
}

// 拱形轮廓，**逆时针**——给 Shape 当洞用。archGeo 是实心面板，
// 当门用只能贴在墙面上；要挖出真门洞得走 Shape.holes。
function archHolePath(w, h, y0) {
  const r = w / 2;
  const p = new THREE.Path();
  p.moveTo(-r, y0);
  p.lineTo(r, y0);
  p.lineTo(r, y0 + h - r);
  p.absarc(0, y0 + h - r, r, 0, Math.PI, false);
  p.lineTo(-r, y0);
  p.closePath();
  return p;
}

// 门楼：矩形外轮廓 + 拱形穿透洞，沿 +z 挤出后径向居中。
// 以前的写法是实心盒子 + 一块 archGeo 面板，面板整个埋在实心体里，
// 门就读成了一堵空白墙（拱面板半径 149，盒子占 r139~161）。
const gateHouseCache = new Map();
function gateHouseGeo(w, h, depth, openW, openH, openY) {
  const k = `${w}|${h}|${depth}|${openW}|${openH}|${openY}`;
  let g = gateHouseCache.get(k);
  if (!g) {
    const hw = w / 2;
    const s = new THREE.Shape();
    s.moveTo(-hw, 0);
    s.lineTo(-hw, h);
    s.lineTo(hw, h);
    s.lineTo(hw, 0);
    s.closePath();
    s.holes.push(archHolePath(openW, openH, openY));
    g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 });
    g.translate(0, 0, -depth / 2);
    gateHouseCache.set(k, g);
  }
  return g;
}

// 门洞外沿的石材拱边：外拱挖内拱，薄薄一层贴在外立面上。
// 外拱底边比门洞底低 m，藏住接缝，不会露出一道横缝。
const archFrameCache = new Map();
function archFrameGeo(iw, ih, y0, m, depth) {
  const k = `${iw}|${ih}|${y0}|${m}|${depth}`;
  let g = archFrameCache.get(k);
  if (!g) {
    const ow = iw + 2 * m;
    const ob = y0 - m;           // 外拱底（略低于门槛）
    const ot = y0 + ih + m;      // 外拱顶
    const or = ow / 2;
    const s = new THREE.Shape();
    s.moveTo(-or, ob);
    s.lineTo(-or, ot - or);
    s.absarc(0, ot - or, or, Math.PI, 0, true);
    s.lineTo(or, ob);
    s.closePath();
    s.holes.push(archHolePath(iw, ih, y0));
    g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 });
    archFrameCache.set(k, g);
  }
  return g;
}

function finish(B, mat, lineScale, outlineMat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(B.pos.take(), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(B.nor.take(), 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(B.col.take(), 3, true));
  g.setAttribute('aCls', new THREE.BufferAttribute(B.cls.take(), 1));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  if (lineScale > 0 && outlineMat) {
    const o = new THREE.Mesh(g, outlineMat);
    o.scale.setScalar(lineScale);
    m.add(o);
  }
  return m;
}

// 变半径管：树干/树枝一头粗一头细，TubeGeometry 只能等粗
function taperTube(curve, r0, r1, seg, radial, color) {
  const frames = curve.computeFrenetFrames(seg, false);
  const pos = [], idx = [];
  const c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    curve.getPointAt(t, c);
    const r = r0 + (r1 - r0) * t;
    const N = frames.normals[Math.min(i, seg - 1)];
    const Bn = frames.binormals[Math.min(i, seg - 1)];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(
        c.x + (N.x * ca + Bn.x * sa) * r,
        c.y + (N.y * ca + Bn.y * sa) * r,
        c.z + (N.z * ca + Bn.z * sa) * r,
      );
    }
  }
  // 绕序必须朝外。写成 (a,b,a+1) 会让法线指内，正面被剔除后整根树干
  // 只剩背面壳的描边色——一根深蓝柱子，看起来像 bug 其实是绕序。
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const col = new Float32Array(pos.length);
  _c2.set(color);
  for (let i = 0; i < pos.length / 3; i++) {
    col[i * 3] = _c2.r; col[i * 3 + 1] = _c2.g; col[i * 3 + 2] = _c2.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// 把带颜色的零件合成一个模板几何（树、民居都靠它批量复制）。
// aCls 跟着一起合：树冠和树干在同一个模板里，靠它才能分别换季。
function template(parts) {
  const pos = [], nor = [], col = [], cls = [];
  for (const { geo, color, m, cls: partCls } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const gp = g.attributes.position, gn = g.attributes.normal, gc = g.attributes.color;
    const gcl = g.attributes.aCls;
    const useVC = color === undefined && !!gc;
    _m3.getNormalMatrix(m || _m4.identity());
    if (!useVC) _c2.set(color);
    for (let i = 0; i < gp.count; i++) {
      _v.fromBufferAttribute(gp, i);
      _n.fromBufferAttribute(gn, i);
      if (m) { _v.applyMatrix4(m); _n.applyMatrix3(_m3).normalize(); }
      pos.push(_v.x, _v.y, _v.z);
      nor.push(_n.x, _n.y, _n.z);
      if (useVC) col.push(gc.getX(i), gc.getY(i), gc.getZ(i));
      else col.push(_c2.r, _c2.g, _c2.b);
      cls.push(gcl ? gcl.getX(i) : (partCls ?? CUR_CLS));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aCls', new THREE.Float32BufferAttribute(cls, 1));
  g.computeBoundingSphere();
  return g;
}

export async function buildWorld({ scene, rng, RAMP, RAMP_M, INK, sunDir, sun, grassClumps, treeDet = 1, noGrass = false, onStage }) {
  // onStage(label)：每进一个构建段报一次。真机排障用——整段构建是同步的，
  // 定时器一次都插不进来；页面的「心跳」停在哪个阶段之间，就只能靠这些
  // 同步发出的 beacon 判断（见 main.js 的 sky-stage）。传 null 时零开销。
  //
  // 段与段之间让出一次事件循环（只在传了 onStage 时）：整段构建是一口气
  // 跑完的，中间那几百 MB 的临时 TypedArray 没有任何机会被回收——真机上
  // 「从海底回来」这一次，页面基线本来就高，再叠一个不喘气的分配高峰，
  // Safari 直接把标签杀掉（白屏）。分段让出后回收能插进来；19 段合计只多
  // 几十毫秒，遮罩一直盖着，看不出来。
  const stage = async (label) => {
    if (!onStage) return;
    onStage(label);
    await new Promise((r) => setTimeout(r, 0));
  };
  const toon = (c, extra = {}) =>
    new THREE.MeshToonMaterial({ color: c, gradientMap: RAMP, ...extra });
  const vmat = () =>
    new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: RAMP });

  const outlineMat = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  const MAT = {
    v: vmat(),
    terrain: vmat(),
    water: new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: RAMP }),
    // 山用一套压低对比的色阶：同样的光照，四档从 0.42~1.0 收到 0.62~1.0。
    // 世界材质那档 58% 的明暗差落在一个个棱面上，近山就成了一堆紫水晶；
    // 收到 38% 之后棱面还在，读成「岩石的几个面」而不是「切成宝石」。
    mountain: new THREE.MeshToonMaterial({
      color: 0xffffff, vertexColors: true, gradientMap: RAMP_M || RAMP,
    }),
    glassWarm: new THREE.MeshBasicMaterial({ color: P.winWarm }),
    mist: toon(P.mist),
    flag: new THREE.MeshBasicMaterial({ color: P.flag, side: THREE.DoubleSide }),
  };

  // ── 世界材质的片元增强 ────────────────────────────────────────
  // 三样东西全部按**世界坐标**算，并且被地形/建筑/树/水面**共用**：
  //   1) 云影：一大片软阴影扫过山川，画面立刻有「天」这一层
  //   2) 地形细颗粒：顶点色在 r≈2km 处一格 20m，只能靠片元补
  //   3) 水面：菲涅尔天空反射 + 涟漪 + 太阳碎光
  // 共用同一个函数的理由很实际——云影在地面、房子、树上的位置必须严丝合缝，
  // 各写各的就会在接缝处裂开一条「云影没盖到树」的亮线。
  // 上次拖尾落点：heroTick 用它判「移动够远才记新点」
  const heroLast = new THREE.Vector3(0, -9999, 0);
  const WU = {
    uTime: { value: 0 },
    // 直接引用天空的太阳方向，不再 clone：光柱、天空、世界三方必须是同一个
    // Vector3，否则任何一方改动光照方向，三处会各走各的。
    uSunDir: { value: sunDir },
    // 主角世界坐标：main.js 每帧 copy(bird.position)，草坪用它做「拨草」。
    // 初始丢到 1 万米外——没接线时推开逻辑天然不激活。
    uHero: { value: new THREE.Vector3(0, -9999, 0) },
    // 拨草拖尾：主角走过的最近 12 个落点，w=权重随龄期衰减——
    // 痕迹停留 ~2s 缓慢弹回，不是瞬时消失。由 buildWorld 返回的
    // heroTick(pos, dt) 每帧推进（替代裸 copy）。
    uHeroTrail: {
      value: Array.from({ length: 12 }, () => new THREE.Vector4(0, -9999, 0, 0)),
    },
    uCloud: { value: 0.76 },   // 云影最深压到这一档
    uDebugClass: { value: 0 },
    // 季节分级：默认全 0，夏天基线一个像素都不动。
    uLeafMix: { value: 0 },
    uLeafColor: { value: new THREE.Vector3(0.2, 0.45, 0.15) },
    uDullMix: { value: 0 },
    uGroundMix: { value: 0 },
    uGroundColor: { value: new THREE.Vector3(0.3, 0.5, 0.15) },
    uSnow: { value: 0 },
    uSnowUp: { value: 0.35 },
    uSnowLine: { value: 4000 },
    uWet: { value: 0 },
    uIce: { value: 0 },
    uFoam: { value: 1 },   // 岸线泡沫强度：默认开，A/B 验收时可推到 0
    uSkyLow: { value: new THREE.Vector3(0.72, 0.83, 0.94) },
    uSkyHigh: { value: new THREE.Vector3(0.36, 0.58, 0.84) },
  };

  const NOISE_GLSL = /* glsl */ `
    float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn2(vec2 p){
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
                 mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
  `;

  const WORLD_HEAD = /* glsl */ `
    varying vec3 vWPos;
    varying float vWDist;
    uniform float uTime;
    ${NOISE_GLSL}
    // 云影：两层噪声按同一个世界速度漂移（3.2 m/s 是积云投影的常见速度）。
    // 两层用同一个偏移而不是各自漂，否则两层会互相穿过，云影边缘会像沸腾的水。
    // 波长定在 ~475m / 140m：再大，一帧里就只剩「整片偏暗」或「整片偏亮」，
    // 看不出有东西在天上飘；再小又变成脏点。
    float cloudShadow(vec2 p, float dist) {
      vec2 q = p + vec2(uTime * 3.2, uTime * 1.15);
      // 三档频率。原来只有两档、基频 0.0021（波长 480m），落到地面就是
      // 一坨没有边界的灰糊——从机位看像「地形脏了」，不像阴影。
      float n = vn2(q * 0.0031) * 0.52 + vn2(q * 0.0105 + 17.0) * 0.33
              + vn2(q * 0.031 + 41.0) * 0.15;
      // 阈值压在噪声均值 0.5 附近；过渡带再收窄到 0.085，边缘才有「云的轮廓」。
      float s = smoothstep(0.485, 0.570, n);
      // 远处按距离收掉：140m 波长的噪声在 4km 外只剩摩尔纹
      return s * (1.0 - smoothstep(2600.0, 4600.0, dist));
    }
  `;

  function patchWorld(mat, mode) {
    // three 默认拿 onBeforeCompile.toString() 当程序缓存键。这三个闭包的源码一模一样，
    // 只有捕获的 mode 不同——同一个键会让后编译的材质直接复用前一个的程序，
    // 于是地形拿到的是建筑那套片元、水面拿到的是地形的。必须显式区分。
    mat.customProgramCacheKey = () => `ghibli-${mode}`;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = WU.uTime;
      sh.uniforms.uSunDir = WU.uSunDir;
      sh.uniforms.uCloud = WU.uCloud;
      sh.uniforms.uDebugClass = WU.uDebugClass;
      const wN = mode !== 'water' ? 'varying vec3 vWNrm;\n' : '';
      // 水深只给水面用：岸线泡沫按「水深几米」画白线，见 color_fragment 的 water 分支
      const wD = mode === 'water' ? 'attribute float aLakeDepth;\nvarying float vLakeDepth;\n' : '';
      sh.vertexShader =
        'attribute float aCls;\nvarying float vCls;\nvarying vec3 vWPos;\nvarying float vWDist;\n' + wN + wD +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWDist = -(modelViewMatrix * vec4(transformed, 1.0)).z;
          vCls = aCls;` +
            (mode === 'water' ? '\n          vLakeDepth = aLakeDepth;' : '') +
            (mode !== 'water' ? '\n          vWNrm = normalize(mat3(modelMatrix) * normal);' : ''),
        );

      // 三个分支各自的 uniform 必须和各自的 body 严格对应。少声明一个，
      // 整个材质编译失败、网格直接不见——水面就是这么「消失」成一片沙地的。
      let head = WORLD_HEAD + 'uniform float uCloud;\n';
      head += 'varying float vCls;\nuniform float uDebugClass;\n';
      if (mode === 'water') head += 'uniform vec3 uSunDir;\nuniform vec3 uSkyLow, uSkyHigh;\nuniform float uIce, uFoam;\nvarying float vLakeDepth;\n';
      if (mode !== 'water') head += 'varying vec3 vWNrm;\n';
      // 季节分级只用 vWNrm / vCls，water 分支没有这两个 varying，
      // 所以声明和挂载都得跟着非 water 分支走。
      if (mode !== 'water') {
        head += 'uniform float uLeafMix, uDullMix, uGroundMix, uSnow, uSnowUp, uSnowLine, uWet;\n';
        head += 'uniform vec3 uLeafColor, uGroundColor;\n';
      }

      // 类别调试：七类各一色，用来肉眼找漏标。默认 0，不改变正式画面。
      // 阈值次序与 climate.js 的 CLS 隐式耦合：
      // 0=ground 1=foliage 2=stone 3=roof 4=wood 5=mountain 6=accent。
      const DBG = /* glsl */ `
          if (uDebugClass > 0.5) {
            vec3 dbg = vec3(1.0, 0.9, 0.1);
            if (vCls < 0.5) dbg = vec3(0.13, 0.55, 0.13);
            else if (vCls < 1.5) dbg = vec3(1.0, 0.45, 0.05);
            else if (vCls < 2.5) dbg = vec3(0.55);
            else if (vCls < 3.5) dbg = vec3(0.85, 0.10, 0.10);
            else if (vCls < 4.5) dbg = vec3(0.45, 0.28, 0.10);
            else if (vCls < 5.5) dbg = vec3(0.45, 0.15, 0.75);
            diffuseColor.rgb = dbg;
          } else {`;
      const DBG_END = '}';

      // 季节分级：树叶/地面按类别换色，积雪按「法线朝上 × 类别权重」，
      // 湿表面按类别压暗。全部在片元做，几何一份就够。
      const GRADE = /* glsl */ `
          float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          bool isLeaf = vCls > 0.5 && vCls < 1.5;
          if (isLeaf) {
            // 直接乘 luma 会把线性季节色再压暗一个量级（秋叶成了暗赭褐）。
            // 改成「基准亮度 + 随顶点亮度增减」：仍有明暗层次，但整体落在季节色附近。
            diffuseColor.rgb = mix(diffuseColor.rgb, uLeafColor * clamp(0.45 + 3.2 * luma, 0.0, 1.6), uLeafMix);
            diffuseColor.rgb = mix(diffuseColor.rgb, luma * vec3(0.62, 0.68, 0.64), uDullMix);
          }
          if (vCls < 0.5) {
            diffuseColor.rgb = mix(diffuseColor.rgb, luma * uGroundColor, uGroundMix);
          }
          float snowClass = vCls < 0.5 ? 1.0
                          : isLeaf ? 0.55
                          : vCls < 3.5 ? 1.0
                          : vCls < 4.5 ? 0.8
                          : vCls < 5.5 ? 1.0 : 0.0;
          float up = smoothstep(uSnowUp - 0.15, uSnowUp + 0.10, vWNrm.y);
          float snowW = uSnow * up * snowClass;
          if (vCls > 4.5 && vCls < 5.5) {
            snowW *= smoothstep(uSnowLine - 60.0, uSnowLine, vWPos.y);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.96), snowW);
          float wetClass = vCls < 0.5 ? 1.0
                         : isLeaf ? 0.2
                         : vCls < 3.5 ? 0.8
                         : vCls < 4.5 ? 0.6
                         : vCls < 5.5 ? 0.5 : 0.0;
          diffuseColor.rgb *= mix(1.0, 0.82, uWet * wetClass);`;

      let body = '';
      if (mode === 'terrain') {
        // 三层：大块地景、坡面、3.6m 的草叶级颗粒。第三层只在近处出现，
        // 700m 外的像素已经是半米一格，再高频就只是噪声。
        body = GRADE + `
          float fade = 1.0 - smoothstep(700.0, 2400.0, vWDist);
          float d1 = vn2(vWPos.xz * 0.021);
          float d2 = vn2(vWPos.xz * 0.087 + 31.7);
          // 细颗粒的衰减门放宽到 1400~3200m。原来 600m 就收干净，
          // 正好是拼布农田占据的那一段——田块被顶点色插值糊成水彩，
          // 又没有任何逐像素的颗粒去补，远看就是一片抹开的色块。
          float near = 1.0 - smoothstep(1400.0, 3200.0, vWDist);
          float d3 = vn2(vWPos.xz * 0.28 + 7.3);
          float g = 1.0 + (d1 - 0.5) * 0.22 + (d2 - 0.5) * 0.14 + (d3 - 0.5) * 0.11 * near;
          // 垄沟：航线离地 200~600m，这一段田块在顶点色里只有一个色阶，
          // 靠片元补一层「耕地」的细条带。条带方向由低频噪声给——逐田精确对齐
          // 是顶点色的活（fieldAt），片元这层只负责「近看有种植的行」。
          // 波长 2.7m：再细在 300m 外就只剩摩尔纹。
          float rf = 1.0 - smoothstep(220.0, 780.0, vWDist);
          if (rf > 0.002) {
            vec2 rdir = vn2(vWPos.xz * 0.0017 + 4.1) * vec2(1.0, 0.0)
                      + vn2(vWPos.xz * 0.0017 - 2.7) * vec2(0.0, 1.0);
            rdir = normalize(rdir - 0.5 + vec2(1e-4));
            float rw = dot(vWPos.xz, rdir) * 2.33;
            float rows = sin(rw + vn2(vWPos.xz * 0.02) * 2.2);
            // 垄是「明暗交替」，不是「撒一层灰」：只动 ±5%，两档之间的边界
            // 由 toon 色阶自己收，看上去是地里的行，不是噪声
            g += rows * 0.055 * rf;
          }
          diffuseColor.rgb *= mix(1.0, g, fade);
          diffuseColor.rgb *= mix(1.0, uCloud, cloudShadow(vWPos.xz, vWDist));
          {
            // 北湖庄礁石半岛：石灰华崖壁层理。s/t 与 heightAt 半岛项同源
            // （PD_U/CVILLA 作编译期常数烘进字符串），条纹 = 12m 波长水平
            // 层带 × 低频扰动，只打在竖直面上（法线门），台面平顶不受影
            // 响。12m 波长在 700m 外已是亚像素，随 fade 自然消失。
            vec2 rel = vWPos.xz - vec2(${CVILLA.x.toFixed(1)}, ${CVILLA.z.toFixed(1)});
            float ps = dot(rel, vec2(${PD_U.ux.toFixed(6)}, ${PD_U.uz.toFixed(6)}));
            float pt = rel.x * ${PD_U.uz.toFixed(6)} - rel.y * ${PD_U.ux.toFixed(6)};
            float phw = 44.0 + 26.0 * (1.0 - smoothstep(10.0, 130.0, ps));
            float side = smoothstep(20.0, 55.0, ps)
                       * smoothstep(phw - 26.0, phw + 2.0, abs(pt));
            float face = smoothstep(105.0, 140.0, ps) * (1.0 - smoothstep(230.0, 250.0, ps));
            float rocky = max(side, face) * (1.0 - smoothstep(0.78, 0.90, vWNrm.y))
              // 高度门与顶点色同款:层理只打在水线崖壁带,水位以上的丘坡
              // 不张条纹(v13:侧海窗内的丘肩曾被误染岩理)。
              * (1.0 - smoothstep(14.0, 24.0, vWPos.y));
            if (rocky > 0.01) {
              float strata = sin(vWPos.y * 0.52 + vn2(vec2(ps, pt) * 0.011) * 3.1);
              diffuseColor.rgb *= mix(1.0, 0.84 + strata * 0.16, rocky * fade);
            }
          }`;
      } else if (mode === 'water') {
        body = `diffuseColor.rgb *= mix(1.0, uCloud, cloudShadow(vWPos.xz, vWDist));
        {
          // 岸线泡沫：贴水线的一条细白边，加上向湖心铺开的一层碎薄沫。
          // 之前是「1.5~12m 深才白」，白带整个缩进湖里，和岸之间隔着一条蓝缝，
          // 又宽又亮——读起来像一团团肥皂泡，而且跟岸边没关系。
          // 现在分成两层：
          //   ① edge：深度 0（真正的水线）处最强，1.5m 深就收干净，负责「贴岸」；
          //   ② wash：5m 内的一层薄沫，被 2~8m 的碎噪声打散，负责「浪花感」。
          // vLakeDepth 在岸上为负（水面平面被地形盖住），land 把岸那侧掐掉。
          float d = max(vLakeDepth, 0.0);
          float land = smoothstep(-0.35, 0.2, vLakeDepth);
          float edge = (1.0 - smoothstep(0.30, 1.5, d)) * land;
          float wash = (1.0 - smoothstep(0.8, 5.0, d)) * land * 0.45;
          float nfz = 1.0 - smoothstep(700.0, 2400.0, vWDist);
          // 碎斑尺度 2~8m：再大就是泡泡，再密就回到「刷白漆」
          float fa = vn2(vWPos.xz * 0.13 + vec2(uTime * 0.16, uTime * 0.11));
          float fb = vn2(vWPos.xz * 0.46 + vec2(-uTime * 0.26, uTime * 0.20));
          float lace = smoothstep(0.34, 0.74, fa * 0.55 + fb * 0.45);
          // 远处高频噪声会闪：换成一条 160m 波长的慢噪声，白线断成几段
          float farN = vn2(vWPos.xz * 0.006 + vec2(uTime * 0.02, uTime * 0.013));
          float farB = 0.62 + 0.38 * smoothstep(0.30, 0.80, farN);
          float breakup = mix(farB, lace, nfz);
          float foam = (edge * 0.8 + wash * breakup) * (1.0 - 0.85 * uIce) * uFoam;
          // 上限 0.42、色偏蓝：纯白 + 0.68 的混合在近景就是一团亮白块
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.95, 0.98), clamp(foam, 0.0, 0.42));
        }`;
      } else {
        // 远景（山、林、镇）补一层三平面噪声。山体只有 14~20 个径向分段，
        // 平涂之后就是一整块灰蓝纸板；这一层纹理是让它读成「有岩理的山」的最短路径。
        // 近了不加：城堡墙面上一片斑会像发霉。
        body = GRADE + `
          diffuseColor.rgb *= mix(1.0, uCloud, cloudShadow(vWPos.xz, vWDist));
          {
            float fade = smoothstep(420.0, 1200.0, vWDist);
            vec3 aw = abs(vWNrm); aw = max(aw, vec3(0.001)); aw /= (aw.x + aw.y + aw.z);
            float nz = vn2(vWPos.zy * 0.030) * aw.x
                     + vn2(vWPos.xz * 0.030 + 5.1) * aw.y
                     + vn2(vWPos.xy * 0.030 + 9.7) * aw.z;
            float nz2 = vn2(vWPos.xz * 0.115 + 23.0);
            diffuseColor.rgb *= mix(1.0, 1.0 + (nz - 0.5) * 0.30 + (nz2 - 0.5) * 0.12, fade);
          }`;
        if (mode === 'mountain') {
          // 高山色带（只打在 MAT.mountain 上，丘陵/城堡山是 terrain 材质不受影响）：
          // 山脚绿（顶点色林线，不动）→ 山腰碎石灰 → 雪白硬边。
          // 边线不是水平的：低频噪声沿世界 xz 扰动 ±38m，水平直边一眼程序生成。
          // 过渡带 18m 在 3km 外 ≈ 3px，读成硬边——「雪白硬边」要的就是这个脆度。
          // 距离门 800~1400m：近山的肩峰圈最近可以伸到 1.3km（baseR 700 大山脚
          // + rad-380），门太高会让同画面里的山「近的灰平、远的分层」。
          // 雪线固定在世界 y≈500：近山峰顶 260~720，约一半戴帽——「有的山戴雪
          // 有的不戴」比全员雪帽更像背景画。
          body += `
          {
            float mBand = smoothstep(800.0, 1400.0, vWDist);
            if (mBand > 0.001) {
              float mEdge = vn2(vWPos.xz * 0.011 + vec2(7.7, 2.3)) - 0.5;
              float my = vWPos.y + mEdge * 76.0;
              // 碎石灰带：比岩体**更亮更暖**——岩体是冷灰蓝（cRock+雾），碎石带
              // 暖棕灰，冷暖一拉开矮山（无雪帽）才有中段层次。0.68 的强度在
              // 蓝灰岩上读作「露了一条碎石坡」，在浅灰岩上也至少动一档明度。
              // 冲沟扇纹：噪声横坐标取「坡向切向」（33m 波长的等高线向条纹）、
              // 纵坐标取高度（250m 波长，纵向近乎恒定）——出来的是沿坡向走的
              // 竖向沟纹，碎石坡的辨识度全在这几道扇面上。
              vec3 nrmXZ = vec3(vWNrm.x, 0.0, vWNrm.z);
              float sl = max(length(nrmXZ), 1e-3);
              vec2 tang = vec2(-nrmXZ.z, nrmXZ.x) / sl;
              float gul = vn2(vec2(dot(vWPos.xz, tang) * 0.03, my * 0.004)) - 0.5;
              // 窗 200~440：矮近山（rad 圈最近的肩峰，距相机 <1km）露出段只有
              // y 0~340——窗太高时这些山整段罩不到，读成一块灰平板。压到 200
              // 起，近矮山露出的上半截进碎石带，远山的三段交界也随之更紧。
              float scree = smoothstep(200.0, 280.0, my) * (1.0 - smoothstep(400.0, 470.0, my))
                          * (0.78 + gul * 0.5);
              // 陡壁裸岩：坡度 >~60°（vWNrm.y<0.42 起算）草挂不住，碎石灰从
              // y≈150 渗入——只作增强不作覆盖，矮山的上段层次不能被抹平。
              float steep = 1.0 - smoothstep(0.42, 0.62, vWNrm.y);
              scree = max(scree, steep * 0.32 * smoothstep(150.0, 240.0, my));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.64, 0.59), clamp(scree, 0.0, 1.0) * 0.68 * mBand);
              // 雪帽地形化：真实雪山雪线不是水平环——沟谷里雪堆积下探、山脊上
              // 雪线抬高。低频大起伏（167m 波长 ±45m）定大形状，冲沟条纹只给
              // ±12m 细锯齿——大块雪帽 + 大锯齿才是背景画的雪山，高频碎边读作脏；
              // 陡壁砍 75%（崖壁断雪要干脆，残雪太细碎像裂纹）。
              float gv = vn2(vWPos.xz * 0.006 + vec2(3.1, 9.4)) - 0.5;
              float sLine = 500.0 - gv * 90.0 - gul * 24.0;
              float mSnow = smoothstep(sLine, sLine + 26.0, my) * (1.0 - steep * 0.75);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 0.98), mSnow * mBand);
            }
          }`;
        }
      }

      body = DBG + body + DBG_END;
      sh.fragmentShader =
        head +
        sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n{ ${body} }`);

      if (mode !== 'water') {
        sh.uniforms.uLeafMix = WU.uLeafMix;
        sh.uniforms.uLeafColor = WU.uLeafColor;
        sh.uniforms.uDullMix = WU.uDullMix;
        sh.uniforms.uGroundMix = WU.uGroundMix;
        sh.uniforms.uGroundColor = WU.uGroundColor;
        sh.uniforms.uSnow = WU.uSnow;
        sh.uniforms.uSnowUp = WU.uSnowUp;
        sh.uniforms.uSnowLine = WU.uSnowLine;
        sh.uniforms.uWet = WU.uWet;
      }
      if (mode === 'water') {
        sh.uniforms.uSkyLow = WU.uSkyLow;
        sh.uniforms.uSkyHigh = WU.uSkyHigh;
        sh.uniforms.uIce = WU.uIce;
        sh.uniforms.uFoam = WU.uFoam;
        // 反射要在光照之后叠加：水面不是「发光的蓝漆」，它是一面很差的镜子。
        sh.fragmentShader = sh.fragmentShader.replace(
          'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
          `vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
          {
            vec3 V = normalize(cameraPosition - vWPos);
            float nf = 1.0 - smoothstep(1600.0, 3600.0, vWDist);
            // 涟漪：两层噪声的有限差分当斜率。只改反射与高光，不改底色——
            // 底色一动，湖就成了一锅翻腾的蓝汤。
            // 波长从 70m 压到 18m/7m：70m 的波在这个机位下每道几十像素宽，
            // 和菲涅耳叠在一起就是一张大理石纹，不是水面。
            // 频率再降一档（0.055/0.150 → 0.012/0.035）：贴着湖面飞的时候，
            // 原来那两档每像素要跨好几个噪声周期，涟漪直接变成一层白噪点，
            // 远看像水面撒了盐。吉卜力的水是**大块色 + 少量长条高光**。
            vec2 q1 = vWPos.xz * 0.012 + vec2(uTime * 0.16, uTime * 0.09);
            vec2 q2 = vWPos.xz * 0.035 + vec2(-uTime * 0.26, uTime * 0.14);
            float e = 0.06;
            float a0 = vn2(q1), a1 = vn2(q1 + vec2(e, 0.0)), a2 = vn2(q1 + vec2(0.0, e));
            float b0 = vn2(q2), b1 = vn2(q2 + vec2(e, 0.0)), b2 = vn2(q2 + vec2(0.0, e));
            float sx = ((a0 - a1) * 2.0 + (b0 - b1) * 0.85) * nf;
            float sz = ((a0 - a2) * 2.0 + (b0 - b2) * 0.85) * nf;
            sx *= 1.0 - 0.92 * uIce;
            sz *= 1.0 - 0.92 * uIce;
            vec3 Nw = normalize(vec3(sx, 1.0, sz));
            vec3 R = reflect(-V, Nw);
            // 菲涅耳封顶 0.55：湖面是「一面很差的镜子」，不是一块白板。
            // 原来 pow 3 + 上限 0.86，掠射角那半屏幕直接糊成奶白。
            float fres = pow(1.0 - clamp(dot(V, Nw), 0.0, 1.0), 4.5);
            fres *= 1.0 - 0.70 * uIce;
            vec3 skyR = mix(uSkyLow, uSkyHigh, smoothstep(0.0, 0.6, R.y));
            // 方位色温：和天空本体（main.js 天空 shader 的 warm/cool 两项）同一套公式。
            // 只有天顶/地平两色时，落日那半边的湖面不偏暖，湖和天之间会裂出
            // 一道一眼可见的色差；把方位项抄过来，两边读作同一片天。
            vec2 hzW = normalize(vec2(R.x, R.z) + vec2(1e-5));
            float azW = dot(hzW, normalize(uSunDir.xz));
            float bandW = smoothstep(-0.18, 0.60, R.y);
            float wWarm = pow(max(azW, 0.0), 1.6) * bandW;
            float wCool = pow(max(-azW, 0.0), 1.6) * bandW;
            skyR *= 1.0 + wWarm * vec3(0.11, 0.035, -0.075);
            skyR *= 1.0 + wCool * vec3(-0.055, -0.012, 0.065);
            // 云的倒影：湖面上几片很淡的亮斑。没有这一层，湖就是一整块蓝色渐变，
            // 「水」的信息全靠边界；有了它，眼睛立刻读出「天上也有东西」。
            // 波长 ~300m、随 uTime 极慢漂——云在动，倒影就该在动。
            float cref = vn2(vWPos.xz * 0.0033 + vec2(uTime * 0.004, uTime * 0.0015));
            float cmask = smoothstep(0.50, 0.82, cref) * (1.0 - smoothstep(2400.0, 3800.0, vWDist));
            skyR = mix(skyR, vec3(0.91, 0.95, 1.0), cmask * 0.62);
            outgoingLight = mix(outgoingLight, skyR, clamp(fres, 0.0, 0.55));
            // 高光从 420 次方压到 150：420 次方只在极窄的一条线上给白点，
            // 近景就是一层「闪光的沙」，没有水面该有的拉长倒影。
            // 再叠一层低频噪声把整条高光打断成碎光：物理上的太阳倒影本来就是
            // 被波面切成一段段的，一条连续的亮带读起来是「漆」不是「水」。
            float gl = pow(max(dot(R, uSunDir), 0.0), 150.0);
            float glit = vn2(vWPos.xz * 0.055 + vec2(uTime * 0.21, -uTime * 0.13));
            gl *= (0.45 + 1.15 * smoothstep(0.30, 0.78, glit)) * (1.0 - uIce);
            outgoingLight += vec3(1.0, 0.95, 0.82) * gl * 0.95 * nf;
            // 太阳光路再补一圈宽雾（pow 18）：只剩 150 次方时，太阳在湖面上
            // 是一串等距白点，没有「光路」的连通感。波瓣宽、强度低，只垫底。
            float glWide = pow(max(dot(R, uSunDir), 0.0), 18.0);
            outgoingLight += vec3(1.0, 0.95, 0.82) * glWide * 0.05 * nf * (1.0 - uIce);
            // 冰面：压掉反射与碎光之后，用一道低频「裂纹」叠白蓝色。
            // 不做几何替换——冻湖是这一帧的颜色，不是新的网格。
            float crack = 1.0 - smoothstep(0.0, 0.012, abs(vn2(vWPos.xz * 0.085 + 11.0) - 0.5));
            // 冰色比雪（0.86,0.90,0.96）往蓝压一档：同值会让远景湖面和雪地
            // 融成一片，读不出「这里是一块冰」。不改几何，只调这一帧的色。
            vec3 iceCol = mix(vec3(0.52, 0.71, 0.87), vec3(0.70, 0.83, 0.94),
                              clamp(dot(Nw, uSunDir), 0.0, 1.0));
            outgoingLight = mix(outgoingLight, iceCol * (1.0 - 0.35 * crack), uIce);
          }`,
        );
      }
    };
    mat.needsUpdate = true;
  }

  patchWorld(MAT.terrain, 'terrain');
  patchWorld(MAT.v, 'solid');
  // 和 MAT.v 共用一个程序（同一个 'solid' 模式、同一段 shader），
  // 只是 gradientMap 这个 uniform 不同——toon 的色阶是 uniform 采样，不是宏。
  patchWorld(MAT.mountain, 'mountain');
  patchWorld(MAT.water, 'water');

  const group = new THREE.Group();
  scene.add(group);
  // ── `?hide=` 诊断：按构建阶段给对象打 kind ─────────────────────────
  // 真机上没法注入 JS，只能靠 URL 逐类隐藏来量「场景里谁贵」。
  // 树和城堡共用 MAT.v，材质分不开，只有阶段是准确的边界。
  // 打标在 group.add 这一层做（traverse 含自身），不影响 RNG 流。
  const STAGE_KIND = {
    '1. 地形': 'terrain',
    '2. 水面': 'water',
    '3. 远景山脉': 'mountains',
    '4. 瓦垄锥顶': 'castle',
    '5. 塔': 'castle',
    '6. 民居': 'castle',
    '7. 丘顶城堡': 'castle',
    '7b. 城墙与院落：一放大就露馅的两块': 'castle',
    '7.5 院子草坪': 'grass',
    '8. 大城门 + 上山路': 'castle',
    '9. 镇子': 'town',
    '10. 田埂与树篱': 'fields',
    '10.5 土路': 'fields',
    '10.6 山坡杂景': 'scenery',
    '11. 森林': 'trees',
    '12. 风车': 'windmills',
    '13. 旗': 'flags',
    '14. 湖边小屋与小码头': 'lakehouse',
    '12. 城堡庄园（Site C, 210°）': 'estate',
  };
  let curKind = 'misc';
  const markStage = (name) => { curKind = STAGE_KIND[name] || 'misc'; return stage(name); };
  const _gadd = group.add.bind(group);
  group.add = (...objs) => {
    for (const o of objs) {
      o.traverse?.((c) => { if (!c.userData.kind) c.userData.kind = curKind; });
    }
    return _gadd(...objs);
  };
  const windmills = [];
  const flags = [];
  let yardGrass = null;   // { mesh, bound, holder }：院子草，供 main.js 高空撤绘
  // 建 / 拆的把手：设置面板「画面 → 院子草」用。在 §7.5 里赋值——那边才闭住
  // 了 heightAt、共享 uniform 与撒点 rng；这里先占位，避免调用方拿到 undefined。
  let ensureYardGrass = () => null;
  let dropYardGrass = () => {};
  const vrng = rng.fork(9901);
  const jit = (hex, amt = 0.12) =>
    new THREE.Color(hex).multiplyScalar(1 - amt / 2 + vrng.range(0, amt)).getHex();

  await markStage("1. 地形");
  // ══ 1. 地形 ═══════════════════════════════════════════════════
  // 极坐标网格：城堡脚下 2m 一格，地平线附近几百米一格。
  {
    // 极坐标网格在半径 1.5~2km 处只有 20~30m 一格，而航线正好在那圈上。
    // 格距大于田块的一半时，拼布就被顶点色插值糊成一团水彩——加密到 ~22m。
    // 原来是 420/700（~18m），这一档 466k 面、占全场一成，是树下最大的单一
    // 名目。降到这里弧长 21.7m、径向 13.2m，仍在一格盖住半个田块的线上。
    // 能降的前提是顶点色的陡坡抛硬币已改成坐标哈希（见下），否则改格距
    // 会重掷整座世界。
    const RINGS = 380, SEG = 580;
    // 外圈：近山环之外补一圈地。地形盘原来到 ISLE(3800) 就断，断口直接露水——
    // 飞行边界一放开，「翻过山脊往下看」就是草地被一刀切成水面。补 40 圈等距环
    // 到 5000，把近山环与远山之间的谷底填平（环距 ~30m，比地平线附近还细），
    // 内圈的幂次分布一个顶点都不动。
    // 谷地（VALLEY，距原点 ~5.5km）进来后延伸到 7250：谷地高度场影响最远到
    // 谷心 +1750 ≈ 7240，环距保持 ~30m（谷底是目的地，玩家会低空看细节）。
    // 西侧对称位置的平原顶点是白付的内存（~10MB），换来零接缝风险。
    const OUT_RINGS = 115, OUT_R = 7250;
    const NR = RINGS + OUT_RINGS;
    const radii = new Float32Array(NR + 1);
    for (let i = 0; i <= RINGS; i++) radii[i] = ISLE * Math.pow(i / RINGS, 1.7);
    for (let k = 1; k <= OUT_RINGS; k++) radii[RINGS + k] = ISLE + (OUT_R - ISLE) * (k / OUT_RINGS);
    const pos = [], idx = [];
    for (let i = 0; i <= NR; i++) {
      const r = radii[i];
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * TAU;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        // 宫内地形的取高不能跟台板面持平：heightAt 在宫内返回台地/坡道标高，
        // 与 0.6m 台板顶面共面会逐面 z-fighting，楼梯坡道段还会从下方台板里
        // 穿出来（实测高出 3~4m，截图上是横穿院子的绿色楔形）。地形网格压到
        // 「覆盖该点的台板顶面」以下 0.5m，正好躺在 0.6m 台板厚度里；
        // heightAt 本身不变（骑手走的是台板面）。
        let y = heightAt(x, z);
        if (estateContains(x, z)) {
          // 院子已压成一整块平平台，边界上不再有台地硬台阶，也就不需要
          // 提前降坡的 8m 缓冲带。地形仍压到台板顶面以下 0.5m 防共面闪烁。
          y = terraceHeightAt() - 0.5;
        }
        pos.push(x, y, z);
      }
    }
    // 绕序决定法线朝上还是朝下。极坐标里「环内角 + 环外角」的先后一写反，
    // 整片地面就会被背面剔除——看到的只剩底下那层水面。
    for (let i = 0; i < NR; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * (SEG + 1) + j;
        const b = a + SEG + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.setAttribute('aCls', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));

    const p = g.attributes.position, nrm = g.attributes.normal;
    const col = new Float32Array(p.count * 3);
    const cA = new THREE.Color(P.meadowA), cB = new THREE.Color(P.meadowB);
    const cC = new THREE.Color(P.meadowC), cD = new THREE.Color(P.meadowD);
    const cForest = new THREE.Color(0x43743c), cForestD = new THREE.Color(0x355f33);
    const cDry = new THREE.Color(0xb3b878), cFine = new THREE.Color(0x6f9e51);
    const cSand = new THREE.Color(P.sand), cRock = new THREE.Color(P.rock), cRockD = new THREE.Color(P.rockDark);
    // 北湖庄半岛专属:修剪草坪深绿 / 石灰华崖岩(层理条纹在 fragment 逐像素做)
    const cCoLawn = new THREE.Color(P.coLawn), cCoRock = new THREE.Color(P.coRock);
    const cFurrow = new THREE.Color(0x8d7452);
    const cFlower = new THREE.Color(0xd9e8a6);   // 野花斑：偏黄绿的亮块
    const cHay = new THREE.Color(0xc9c37f);      // 干草块
    const farmCol = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const r = Math.hypot(x, z);
      const ny = nrm.getY(i);
      // 三档色块 + 一层细颗粒：大块给「地块」，中频给「坡面」，细颗粒防塑料感
      const n1 = fbm(x * 0.0011 + 5.1, z * 0.0011 - 2.2, 3);
      const n2 = fbm(x * 0.0043 - 1.3, z * 0.0043 + 7.7, 3);
      const n3 = vnoise(x * 0.055 + 3.1, z * 0.055 - 6.4);
      _c2.copy(cA).lerp(cB, clamp(n1 * 1.9 - 0.35, 0, 1));
      _c2.lerp(cC, clamp((n2 - 0.54) * 3.0, 0, 1) * 0.55);
      _c2.lerp(cD, clamp((0.46 - n2) * 3.0, 0, 1) * 0.5);
      _c2.lerp(cDry, clamp((0.40 - n1) * 3.5, 0, 1) * 0.42);
      _c2.lerp(cFine, n3 * 0.16);
      // 林地：低频噪声的高值区整片压深，树再盖上去。没有这一层，
      // 撒出去的树就是「草地上随手摆了几个绿球」。
      const fm = forestAt(x, z);
      if (fm > 0) _c2.lerp(n2 > 0.5 ? cForest : cForestD, fm * 0.82);
      // 丘陵带的拼布农田。半径两端渐隐（山顶是城堡、地平线外看不清），
      // 再乘一层低频噪声留出林斑与牧地——铺满会变成一整块花格子布。
      const fw = farmAt(x, z, ny, y);
      if (fw > 0.02) {
        const f = fieldAt(x, z);
        if (f) {
          farmCol.setHex(FCOLS[f.ci]);
          // 田内条带：波长 ~45m 的种植带。更细的垄在地形网格（近处 ~6m）下
          // 采样不到，只会变成噪点——机上视角能读出来的最小单位就是「条带」。
          const row = 0.88 + 0.22 * vnoise(f.lx * 0.022 + f.ci * 3.1, f.lz * 0.022);
          farmCol.multiplyScalar(row);
          // 地界土沟：带宽必须 ≥ 3 个顶点间距，否则沿边只剩一圈软边
          const ex = Math.min(f.w * 0.5 - Math.abs(f.lx), f.d * 0.5 - Math.abs(f.lz));
          if (ex < 9) farmCol.lerp(cFurrow, (1 - ex / 9) * 0.85);
          _c2.lerp(farmCol, fw * 0.94);
        }
      }
      // 陡坡露岩。这里原来抽的是 `vrng.chance(0.5)`——但顶点数随网格密度
      // 变，抽的次数就跟着变，改一次格距整座世界重掷（[单条 RNG 流] 那条
      // 纪律）。换成坐标哈希：分布同样是 50/50，但与顶点顺序无关，网格
      // 密度从此可以当性能旋钮拧，不再牵动下游任何布点。
      const steep = smoothstep(1 - ny, 0.22, 0.62);
      if (steep > 0) {
        const rh = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
        _c2.lerp(rh - Math.floor(rh) > 0.5 ? cRock : cRockD, steep * 0.85);
      }
      // 水边沙带：只留一圈 0~2.6m 的浅滩。原来的 `y < 4` 把整个湖盆缓坡
      // 都染成米黄，从机位看就是一大片沙漠；沙带越窄，岸线才越像岸线。
      if (y < 2.6) _c2.lerp(cSand, smoothstep(2.6, 0.3, y) * 0.55);
      // 山顶高处：草更薄，露一点石
      if (y > 120) _c2.lerp(cRock, smoothstep(y, 120, 160) * 0.25);
      // 北湖庄礁石半岛专属着色（como 风格特区的地形半边）：台面 → 修剪
      // 草坪深绿，崖壁+侧裙 → 石灰华岩底色。混合分量与 heightAt 半岛项
      // 同源（cap/cliff/sea/skirt 逐字一致）；放在花斑/沙带之后，崖岩区
      // 直接压掉全局草色。层理条纹顶点色做不出（r≈6000 顶点距 ~65m），
      // 由 terrain fragment 逐像素补。根部 grow<1 段权重趋零，接回丘坡草色。
      {
        const [ps, pt] = penST(x, z);
        if (ps > -150 && ps < 280 && Math.abs(pt) < 200) {
          const halfW = 44 + 26 * (1 - smoothstep(ps, 10, 130));
          const lat = Math.exp(-Math.pow(Math.max(0, Math.abs(pt) - halfW) / 22, 2));
          const grow = smoothstep(ps, -140, -60);
          const cap = lat * grow;
          const cliff = smoothstep(ps, 124, 214) * lat * grow;
          const sea = smoothstep(ps, 30, 60) * (1 - smoothstep(ps, 200, 280));
          const skirt = smoothstep(Math.abs(pt), halfW - 8, halfW + 18);
          const rockW = Math.max(cliff, sea * skirt)
            // 高度门:岩色只属于水线附近的崖壁带(y 18~26 渐出)。sea 项在
            // s 200~280 渐出慢 + |pt|<200 窗宽,丘东南坡半山腰(y≈40m+)会
            // 被误染成岩坡(v13 实锤)——水位以上的丘坡永远走全局草色。
            * (1 - smoothstep(y, 14, 24));
          if (rockW > 0.02) _c2.lerp(cCoRock, Math.min(1, rockW * 1.3));
          const lawnW = cap * (1 - cliff) * (1 - sea * skirt);
          if (lawnW > 0.02) _c2.lerp(cCoLawn, Math.min(1, lawnW * 0.9));
        }
      }
      // 城堡山脚的草甸：野花斑 + 干草块。
      // 近处（r<600，一格 ~3.5m）才有意义；这里是一整片均匀的绿，
      // 而吉卜力的草坡永远是「一块深一块浅、中间有时令的花」。
      if (r < 620 && fw <= 0.02) {
        const fb = vnoise(x * 0.075 + 11.3, z * 0.075 - 4.9);
        if (fb > 0.62) _c2.lerp(cFlower, (fb - 0.62) * 2.4 * (1 - smoothstep(r, 320, 600) * 0.85));
        const st = vnoise(x * 0.035 - 6.1, z * 0.035 + 8.3);
        _c2.lerp(cHay, clamp((st - 0.56) * 2.2, 0, 1) * 0.35);
      }
      col[i * 3] = _c2.r; col[i * 3 + 1] = _c2.g; col[i * 3 + 2] = _c2.b;
    }
    // RNG 补位：原先「陡坡露岩」那一行逐顶点抽 `vrng.chance(0.5)`，抽的次数
    // 跟着顶点数走——上面把网格从 420/700 降到 380/580，这条流就会少抽，下游
    // 整座世界重掷。现在改成坐标哈希、地形一次不抽，这里按**原网格实测值**
    // 补回去（插桩数过：323,161 个顶点里只有 1 个 ny<0.78 命中，所以是 1 次）。
    // 顺带一个既有事实：那个 `steep > 0` 判定几乎从不成立，地形上其实没有陡坡
    // 露岩——这不是本次改动引入的，先按原样锁住，免得顺手改画质混淆性能账。
    for (let i = 0; i < 1; i++) vrng.chance(0.5);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // ── 按角度切扇区 ─────────────────────────────────────────────
    // 这块地形是一整个半径 3.8km 的极坐标盘，three 的视锥剔除对它等于关掉：
    // 实测 8 个朝向质心落在视锥里的平均只有 8%（3%~17%），也就是说九成的
    // 顶点每帧都在画面外白算。
    // 切法：**先算完再切**。高度、法线、顶点色都在这条完整网格上算好，之后
    // 按三角形整块分配（一个三角形不跨扇区），边界顶点由相邻两块各拷一份、
    // 值完全相同——所以既不会有接缝处的法线断层，也不会出现色阶断层。
    // 12 个扇区：每块 30° 楔形，绕着看时背后那几块整块被剔除。
    const NSEC = 12;
    const secTri = Array.from({ length: NSEC }, () => []);
    for (let i = 0; i < NR; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * (SEG + 1) + j;
        const b = a + SEG + 1;
        const s = Math.min(NSEC - 1, Math.floor((j * NSEC) / SEG));
        secTri[s].push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const gp = g.attributes.position, gn = g.attributes.normal;
    for (let s = 0; s < NSEC; s++) {
      const tris = secTri[s];
      if (!tris.length) continue;
      // 顶点重映射：只拷这一块用到的顶点（极坐标里相邻列的顶点由两块各拷一份）
      const remap = new Map();
      const src = [];
      const idx = new Uint32Array(tris.length);
      for (let k = 0; k < tris.length; k++) {
        const vi = tris[k];
        let ni = remap.get(vi);
        if (ni === undefined) { ni = src.length; remap.set(vi, ni); src.push(vi); }
        idx[k] = ni;
      }
      const sv = src.length;
      const sp = new Float32Array(sv * 3);
      const sn = new Float32Array(sv * 3);
      const sc = new Float32Array(sv * 3);
      const scls = new Float32Array(sv);
      for (let k = 0; k < sv; k++) {
        const vi = src[k];
        sp[k * 3] = gp.getX(vi); sp[k * 3 + 1] = gp.getY(vi); sp[k * 3 + 2] = gp.getZ(vi);
        sn[k * 3] = gn.getX(vi); sn[k * 3 + 1] = gn.getY(vi); sn[k * 3 + 2] = gn.getZ(vi);
        sc[k * 3] = col[vi * 3]; sc[k * 3 + 1] = col[vi * 3 + 1]; sc[k * 3 + 2] = col[vi * 3 + 2];
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
      sg.setAttribute('normal', new THREE.BufferAttribute(sn, 3));
      sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
      sg.setAttribute('aCls', new THREE.BufferAttribute(scls, 1));
      sg.setIndex(new THREE.BufferAttribute(idx, 1));
      sg.computeBoundingSphere();
      const secMesh = new THREE.Mesh(sg, MAT.terrain);
      secMesh.receiveShadow = true;   // 地面收建筑/树的影子
      secMesh.castShadow = false;
      group.add(secMesh);
    }
  }

  await markStage("2. 水面");
  // ══ 2. 水面 ═══════════════════════════════════════════════════
  // 一整片纯色的平面在画面里就是一桶蓝漆。按水深染顶点色：
  // 岸边浅绿松石、深处压深，轮廓自然就有了。水体是单层的，
  // 所以「深」只取决于地形高出水面多少——直接把 heightAt 拿来用。
  {
    // 岸边约 60~130m 一格：岸线泡沫和深浅色带都沿这个网格插值，
    // 46/220 时泡沫线在远处会读出明显的折线段；加密一倍，顶点数才 2 万，
    // 仍然是单个 draw call。
    const RINGS = 64, SEG = 320, RAD = 4600;
    const pos = [], idx = [], col = [], dep = [];
    const cShallow = new THREE.Color(0xaddbe0), cMid = new THREE.Color(0x6fb0c9), cDeep = new THREE.Color(0x3f7b9e);
    for (let i = 0; i <= RINGS; i++) {
      const r = RAD * Math.pow(i / RINGS, 1.6);
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * TAU;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        pos.push(x, WATER_Y, z);
        const depth = WATER_Y - heightAt(x, z);
        dep.push(depth);
        const k = clamp(depth / 30, 0, 1);
        _c2.copy(cShallow).lerp(cMid, clamp(k * 4.5, 0, 1));
        _c2.lerp(cDeep, clamp((k - 0.30) * 1.8, 0, 1));
        // 一点点低频起伏，免得深水区是一整块死蓝
        _c2.multiplyScalar(0.96 + vnoise(x * 0.0012 + 3.3, z * 0.0012 - 8.1) * 0.09);
        col.push(_c2.r, _c2.g, _c2.b);
      }
    }
    // 和地形同一套绕序：俯视时法线才朝上
    for (let i = 0; i < RINGS; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * (SEG + 1) + j, b = a + SEG + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.setAttribute('aCls', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // 水深原值（可负：岸上被地形盖住），岸线泡沫在片元里按米数画白线
    g.setAttribute('aLakeDepth', new THREE.Float32BufferAttribute(dep, 1));
    const water = new THREE.Mesh(g, MAT.water);
    water.position.y = WATER_Y;
    water.receiveShadow = false;
    group.add(water);

    // 谷地小湖的水面：主水面盘只铺到 4600，谷地在 5.5km 外，另铺一小块。
    // 同一套水深顶点色 + aLakeDepth（岸线泡沫走片元），只有中心平移。
    {
      const RINGS = 20, SEG = 96, RAD = 950;
      const pos = [], idx = [], col = [], dep = [];
      for (let i = 0; i <= RINGS; i++) {
        const r = RAD * Math.pow(i / RINGS, 1.6);
        for (let j = 0; j <= SEG; j++) {
          const a = (j / SEG) * TAU;
          const x = VLAKE.x + Math.cos(a) * r, z = VLAKE.z + Math.sin(a) * r;
          pos.push(x, WATER_Y, z);
          const depth = WATER_Y - heightAt(x, z);
          dep.push(depth);
          const k = clamp(depth / 30, 0, 1);
          _c2.copy(cShallow).lerp(cMid, clamp(k * 4.5, 0, 1));
          _c2.lerp(cDeep, clamp((k - 0.30) * 1.8, 0, 1));
          _c2.multiplyScalar(0.96 + vnoise(x * 0.0012 + 3.3, z * 0.0012 - 8.1) * 0.09);
          col.push(_c2.r, _c2.g, _c2.b);
        }
      }
      for (let i = 0; i < RINGS; i++) {
        for (let j = 0; j < SEG; j++) {
          const a = i * (SEG + 1) + j, b = a + SEG + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      const vg = new THREE.BufferGeometry();
      vg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      vg.setIndex(idx);
      vg.computeVertexNormals();
      vg.setAttribute('aCls', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
      vg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      vg.setAttribute('aLakeDepth', new THREE.Float32BufferAttribute(dep, 1));
      const vwater = new THREE.Mesh(vg, MAT.water);
      vwater.position.y = WATER_Y;
      vwater.receiveShadow = false;
      group.add(vwater);
    }

    // 北侧湖庄的湖面：同一套水深顶点色 + aLakeDepth 的第三块（主盘只铺
    // 到 4600，北湖在 5.5km 外）。半径比谷湖小一档——湖庄的水面是「庄
    // 园前的一面湖」，不是谷地的地理主体。
    {
      const RINGS = 20, SEG = 96, RAD = 860;
      const pos = [], idx = [], col = [], dep = [];
      for (let i = 0; i <= RINGS; i++) {
        const r = RAD * Math.pow(i / RINGS, 1.6);
        for (let j = 0; j <= SEG; j++) {
          const a = (j / SEG) * TAU;
          const x = COMO.x + Math.cos(a) * r, z = COMO.z + Math.sin(a) * r;
          pos.push(x, WATER_Y, z);
          const depth = WATER_Y - heightAt(x, z);
          dep.push(depth);
          const k = clamp(depth / 30, 0, 1);
          _c2.copy(cShallow).lerp(cMid, clamp(k * 4.5, 0, 1));
          _c2.lerp(cDeep, clamp((k - 0.30) * 1.8, 0, 1));
          _c2.multiplyScalar(0.96 + vnoise(x * 0.0012 + 3.3, z * 0.0012 - 8.1) * 0.09);
          col.push(_c2.r, _c2.g, _c2.b);
        }
      }
      for (let i = 0; i < RINGS; i++) {
        for (let j = 0; j < SEG; j++) {
          const a = i * (SEG + 1) + j, b = a + SEG + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      cg.setIndex(idx);
      cg.computeVertexNormals();
      cg.setAttribute('aCls', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
      cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      cg.setAttribute('aLakeDepth', new THREE.Float32BufferAttribute(dep, 1));
      const cwater = new THREE.Mesh(cg, MAT.water);
      cwater.position.y = WATER_Y;
      cwater.receiveShadow = false;
      group.add(cwater);
    }
  }

  await markStage("3. 远景山脉");
  // ══ 3. 远景山脉 ═══════════════════════════════════════════════
  // 两层：近山有完整的山体（山脚林带、山腰裸岩、雪线随噪声起伏），
  // 远山只是一排被大气压平的剪影。只做一层的话，地平线永远是「一圈灰锥子」。
  // 近山的**解析剖面**同时记一份给 main.js：山体是几万三角面合并成的一个
  // 网格，逐帧 raycast 太贵，而「别飞进石头里」只需要一个保守的高度上界——
  // 每座峰的底半径 + 峰顶高度就是一个圆锥剖面，一百多个峰一次查询不到 1μs。
  const nearPeaks = [];
  {
    setClass(CLS.mountain);
    // 山环也是「一整个网格横跨 12km」：实测 8 个朝向质心落在视锥里的平均
    // 只有 5%，九成以上的顶点每帧都在画面外白算。按 1500m 分格之后，
    // 视锥背后的那几格整块剔除（峰体经 addGeo 带平移矩阵追加，直接用
    // 森林那套 cellBatch，顶点数据与绘制结果不变）。
    const B = cellBatch(1500);
    const cRock = new THREE.Color(P.rock), cSnow = new THREE.Color(P.snow);
    const cStone = new THREE.Color(0x7d8177), cForest = new THREE.Color(0x41663f);
    // 大气色偏蓝紫：吉卜力远山从来不是灰褐色的锥子，是**蓝紫色的剪影**。
    // 这一档颜色比雾更早介入，所以近山也能读到空气感。
    const cHaze = new THREE.Color(0xa2bedd);

    // 一座山 = 主峰 + 两三个肩峰。孤零零一个圆锥在 3.5km 外读成「纸做的三角」，
    // 连成山体（几座峰交叠、共用山脚）才有山脉这个形。
    let peakId = 0;
    // at：显式世界坐标（谷地围谷山墙用——它们绕**谷心**环布，不走原点极坐标）
    // hidden：只走流程不出几何。远山给谷地让位时用它：随机序列照常前进
    // （vrng 消耗与不避让时逐位一致），只是这一座不落网格——否则跳过的峰
    // 会让后续所有 stage 的随机布局整体移位，主世界的画面跟着全变。
    // rng：随机流。谷地的新内容一律走 vrng 的 fork 子流（见 vrngV），
    // 与主世界的序列完全隔离。
    const peak = (a, rad, baseR, h, haze, snowAt, sink, at, hidden, rng = vrng) => {
      const i = peakId++;
        // 22~30 段在近山（3km 外仍是画面主体）时每面十几米宽，整座山就
        // 剩七八张大三角，读成硬纸板。加到 36~48 段 + 14 层，棱面才够碎。
        const geo = new THREE.ConeGeometry(baseR, h, rng.int(36, 48), 14, true);
        const gp = geo.attributes.position;
        for (let k = 0; k < gp.count; k++) {
          const vx = gp.getX(k), vy = gp.getY(k), vz = gp.getZ(k);
          const t = (vy + h / 2) / h;
          // 位移必须由**位置**决定，不能由遍历顺序决定。圆锥顶部是一个点复制成
          // 二三十份，逐顶点随机会把它撕成几根尖刺——上一版山顶的「针」就是这么来的。
          // 改成按方位角取噪声，径向同一列一起动，出来的才是山脊不是毛刺。
          const ang = Math.atan2(vz, vx);
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const nA = vnoise(ca * 2.2 + i * 7.7, sa * 2.2 + h * 0.01);
          const nB = vnoise(ca * 5.9 - i * 3.3, sa * 5.9 + 11.2);
          const nC = vnoise(ca * 14.0 + i * 1.9, sa * 14.0 + 3.6);
          // 第四档只动轮廓：山脊的锯齿必须细到「一条脊线上有十几个转折」，
          // 前三档最多给出五六个大鼓包。
          const nD = vnoise(ca * 31.0 - i * 5.2, sa * 31.0 + 7.4);
          // 越靠山顶抖得越凶：山脊锯齿、山脚收拢。山脚也要抖，正圆的底缘一眼假。
          const kk = 1 + ((nA - 0.5) * 0.66 + (nB - 0.5) * 0.30 + (nC - 0.5) * 0.14
                        + (nD - 0.5) * 0.07) * (0.34 + t * 1.05);
          gp.setXYZ(k, vx * kk, vy + (nB - 0.5) * h * 0.12 * (0.3 + t), vz * kk);
        }
        gp.needsUpdate = true;
        geo.computeVertexNormals();
        const nb = geo.toNonIndexed();
        // 逐面法线 = 硬棱面。平滑法线也试过：出来是一排竖直条纹的光滑灰锥，
        // 比棱面更假。棱面的明暗对比交给 MAT.mountain 那套压低的色阶去收。
        nb.computeVertexNormals();
        const pa = nb.attributes.position;
        const arr = new Float32Array(pa.count * 3);
        for (let k = 0; k < pa.count; k++) {
          const px = pa.getX(k), py = pa.getY(k), pz = pa.getZ(k);
          const t = (py + h / 2) / h;
          // 雪线随位置起伏：一条水平的雪线一眼就是程序生成的
          const sn = (vnoise(px * 0.012 + pz * 0.004, pz * 0.012 - px * 0.004) - 0.5) * 0.22;
          // 林线也要起伏：水平林线同样是程序味的来源（雪线用同一招治过）
          const fl = (vnoise(px * 0.0042 + 2.1, pz * 0.0042 - 4.7) - 0.5) * 0.30;
          _c2.copy(cForest).lerp(cStone, clamp((t + fl - 0.28) * 2.6, 0, 1));
          _c2.lerp(cRock, clamp((t - 0.34) * 2.4, 0, 1) * 0.72);
          // 逐面明暗扰动：同一种石头色铺满整座山，棱面再碎也是一块色板。
          // 这一行是「山有岩理」最便宜的一半。
          const fz = vnoise(px * 0.0055 + 3.7, py * 0.0055 - pz * 0.0035);
          _c2.multiplyScalar(0.88 + fz * 0.24);
          if (snowAt) _c2.lerp(cSnow, smoothstep(t + sn, snowAt, snowAt + 0.20));
          // 山越高越往大气色靠：这是「远山比近山淡」的线索
          _c2.lerp(cHaze, haze + clamp((t - 0.35) * 0.55, 0, 1) * 0.18);
          arr[k * 3] = _c2.r; arr[k * 3 + 1] = _c2.g; arr[k * 3 + 2] = _c2.b;
        }
        nb.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        const wx = at ? at.x : Math.cos(a) * rad;
        const wz = at ? at.z : Math.sin(a) * rad;
        // 姿态抖动的三次抽取必须在 hidden 门**外**：hidden 峰少抽会让后续
        // stage 的随机布局整体移位（注释里「随机数照常抽完」的承诺靠这里兑现）。
        const jitRx = rng.range(-0.06, 0.06), jitRy = rng.range(0, TAU), jitRz = rng.range(-0.05, 0.05);
        if (!hidden) {
          addGeo(B, nb, xf(wx, h / 2 - 40, wz, jitRx, jitRy, jitRz), null);
          // 解析剖面：底半径按噪声最大外扩（kk 上限≈1.3）往里收，峰顶按噪声
          // 上浮留余量。只求「比真实山体高一点」，净空宁可多抬几十米。
          if (sink) {
            sink.push({ x: wx, z: wz, R: baseR * 0.82, apex: h * 1.06 - 40 });
          }
        }
    };

    const ridge = (n, radMin, radMax, rMin, rMax, hMin, hMax, haze, snowAt, sink, skip) => {
      const da = TAU / n;
      for (let i = 0; i < n; i++) {
        const a = i * da + vrng.range(-0.45, 0.45) * da;
        const rad = vrng.range(radMin, radMax);
        const h = vrng.range(hMin, hMax);
        // skip(x, z) 返回 true = 这个位置不出峰（谷地方向的远山让位给围谷山墙，
        // 否则两套山叠成一团剪影糊）。让位走 peak 的 hidden 门：随机数**照常
        // 抽完**（消耗序列与不避让时逐位一致），只是不出几何——跳过会让后续
        // stage 的随机布局整体移位，主世界的画面跟着全变。
        const px = Math.cos(a) * rad, pz = Math.sin(a) * rad;
        const rBase = vrng.range(rMin, rMax);
        peak(a, rad, rBase, h, haze, snowAt, sink, null, !!(skip && skip(px, pz)));
        // 肩峰：错开一点方位与半径，高度打到主峰的 45%~78%。
        // 山脊线因此有起伏，山脚连成一片，不会再是一个个孤立三角。
        const sh = vrng.int(1, 3);
        for (let k = 0; k < sh; k++) {
          const sgn = vrng.chance(0.5) ? 1 : -1;
          const sa = a + sgn * da * vrng.range(0.28, 0.62);
          const srad = rad + vrng.range(-380, 380);
          const srBase = vrng.range(rMin, rMax) * vrng.range(0.6, 0.9);
          const shH = h * vrng.range(0.45, 0.78);
          const sx = Math.cos(sa) * srad, sz = Math.sin(sa) * srad;
          peak(sa, srad, srBase, shH, haze, snowAt, sink,
            null, !!(skip && skip(sx, sz)));
        }
      }
    };
    // 近山要退到 3km 外：航线半径在 1.6~1.9km，山脚再近一点，
    // 山体就会在机位旁边立成一堵墙，把整个天遮掉。
    // 雪线压到 0.74：低到 0.58 时大半个山体都是白的，远看像一排棉花糖。
    // 岩体只给 0.14 的雾化——雾一重，岩石和森林的层次就一起没了。
    // 近山 haze 从 0.14 提到 0.26：原来那档的岩体是暖褐色，和前景的黄绿田
    // 撞成一片暖色；提上来之后近山带蓝，和远山、天空连成一个色系。
    ridge(30, 3000, 3700, 320, 700, 300, 760, 0.26, 0, nearPeaks);   // 近山不戴雪帽：雪帽+雾=棉花糖
    // 角度差归一到 (-π, π]。谷地/西侧两片围山墙的垭口让空判定共用。
    const wrapPi = (a) => { let t = (a + Math.PI) % TAU; if (t < 0) t += TAU; return t - Math.PI; };

    // 远山：更高更淡，只负责把地平线垒出层次。谷地/西侧秋谷/北侧湖庄
    // 三个方向的让位给各自的围山墙（2800 内不出峰，峰体再外扩 baseR×1.3
    // 也够不着谷地）。hidden 门保随机序：让位圈新增不改变抽取序列
    // （peak 的姿态抖动已无条件抽取），主世界布局不动。
    ridge(24, 4200, 5600, 480, 1050, 460, 1080, 0.55, 0.62, null,
      (x, z) => Math.hypot(x - VALLEY.x, z - VALLEY.z) < 2800
             || Math.hypot(x - WEST.x, z - WEST.z) < 2800
             || Math.hypot(x - COMO.x, z - COMO.z) < 2800);

    // 谷地的围谷山墙：与近山同一套 peak() 管线（mountain 材质、cellBatch、
    // 解析净空）。只朝主世界留一个垭口（VGAP_A，角宽 ±0.42rad）——「翻过山
    // 才看得见」的门户感全靠它。两座门柱峰压在垭口两侧，比其余的高一截。
    // 半径 1600~2000 是从谷心算的：峰线在谷地飞行圆（r=1500）外側，净空锥
    // 内缘 ~1100，贴边飞会沿山脊线——与主世界翻近山的体验一致。
    {
      // 谷地随机子流：与主世界 vrng 完全隔离（fork 独立 seed），谷地内容的
      // 增删不会移位主世界的任何随机布局。
      const vrngV = vrng.fork(5101);
      const vPeak = (pa, rad, baseR, h, snowAt) => {
        peak(pa, 0, baseR, h, 0.40, snowAt, nearPeaks,
          { x: VALLEY.x + Math.cos(pa) * rad, z: VALLEY.z + Math.sin(pa) * rad },
          false, vrngV);
      };
      const daV = TAU / 13;
      // 门柱峰：垭口两侧各一座最高的
      vPeak(VGAP_A - 0.55, 1750, vrngV.range(380, 460), vrngV.range(900, 980), 0.52);
      vPeak(VGAP_A + 0.55, 1750, vrngV.range(380, 460), vrngV.range(900, 980), 0.52);
      for (let i = 0; i < 13; i++) {
        const pa = i * daV + vrngV.range(-0.32, 0.32) * daV;
        if (Math.abs(wrapPi(pa - VGAP_A)) < 0.42) continue;   // 垭口让空
        vPeak(pa, vrngV.range(1600, 2000), vrngV.range(340, 620), vrngV.range(460, 880),
          vrngV.chance(0.3) ? 0.60 : 0);
      }
    }

    // 西侧秋谷的围山墙：与谷围山同一套管线、同一个垭口配方（门柱峰 ±0.55、
    // 绕山垭口 ±0.42 让空），走独立 fork(5104) 子流。两片圈外世界互不引用
    // 随机数，删掉任何一侧另一方也不动。
    {
      const vrngW = vrng.fork(5104);
      const wPeak = (pa, rad, baseR, h, snowAt) => {
        peak(pa, 0, baseR, h, 0.40, snowAt, nearPeaks,
          { x: WEST.x + Math.cos(pa) * rad, z: WEST.z + Math.sin(pa) * rad },
          false, vrngW);
      };
      const daW = TAU / 12;
      wPeak(WGAP_A - 0.55, 1750, vrngW.range(380, 460), vrngW.range(880, 960), 0.52);
      wPeak(WGAP_A + 0.55, 1750, vrngW.range(380, 460), vrngW.range(880, 960), 0.52);
      for (let i = 0; i < 12; i++) {
        const pa = i * daW + vrngW.range(-0.32, 0.32) * daW;
        if (Math.abs(wrapPi(pa - WGAP_A)) < 0.42) continue;   // 垭口让空
        wPeak(pa, vrngW.range(1600, 2000), vrngW.range(340, 620), vrngW.range(440, 860),
          vrngW.chance(0.3) ? 0.60 : 0);
      }
    }

    // 北侧湖庄的围山墙：与前两片同一套管线、同一个垭口配方（门柱峰 ±0.55、
    // 绕山垭口 ±0.42 让空），走独立 fork(5107) 子流。三片圈外世界互不引用
    // 随机数，删掉任何一侧其余两侧也不动。
    {
      const vrngC = vrng.fork(5107);
      const cPeak = (pa, rad, baseR, h, snowAt) => {
        peak(pa, 0, baseR, h, 0.40, snowAt, nearPeaks,
          { x: COMO.x + Math.cos(pa) * rad, z: COMO.z + Math.sin(pa) * rad },
          false, vrngC);
      };
      const daC = TAU / 12;
      cPeak(CGAP_A - 0.55, 1750, vrngC.range(380, 460), vrngC.range(880, 960), 0.52);
      cPeak(CGAP_A + 0.55, 1750, vrngC.range(380, 460), vrngC.range(880, 960), 0.52);
      for (let i = 0; i < 12; i++) {
        const pa = i * daC + vrngC.range(-0.32, 0.32) * daC;
        if (Math.abs(wrapPi(pa - CGAP_A)) < 0.42) continue;   // 垭口让空
        cPeak(pa, vrngC.range(1600, 2000), vrngC.range(340, 620), vrngC.range(440, 860),
          vrngC.chance(0.3) ? 0.60 : 0);
      }
    }
    const m = finishCells(B, MAT.mountain, 0, null);
    // 山只吃雾和光照色阶，不投也不收阴影（分格后 group 里的每块都要点名）
    m.traverse((o) => {
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; }
    });
    group.add(m);
    setClass(CLS.ground);
  }

  await markStage("4. 瓦垄锥顶");
  // ══ 4. 瓦垄锥顶 ═══════════════════════════════════════════════
  // 逐行明暗 + 每行一圈挑出的瓦沿。行差控制在 6% 以内——差多了就成糖果条纹。
  function addTiledRoof(B, x, z, y, r, h, color, rows = 10, seg = 26) {
    const prev = CUR_CLS;
    setClass(CLS.roof);
    const geo = new THREE.ConeGeometry(r, h, seg, rows, true);
    const nb = geo.toNonIndexed();
    const pa = nb.attributes.position;
    const arr = new Float32Array(pa.count * 3);
    const base = new THREE.Color(color);
    for (let i = 0; i < pa.count; i++) {
      const row = Math.floor(((pa.getY(i) + h / 2) / h) * rows);
      _c2.copy(base).multiplyScalar(0.955 + (row % 2) * 0.06);
      arr[i * 3] = _c2.r; arr[i * 3 + 1] = _c2.g; arr[i * 3 + 2] = _c2.b;
    }
    nb.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    addGeo(B, nb, xf(x, y + h / 2, z), null);
    const rimC = new THREE.Color(color).multiplyScalar(0.90).getHex();
    for (let i = 1; i < rows; i++) {
      const t = i / rows;
      const rr = r * (1 - t) * 1.015;
      if (rr < 0.6) break;
      addGeo(B, cylGeo(rr, rr * 1.025, 0.55, seg, true), xf(x, y + h * t, z), rimC);
    }
    CUR_CLS = prev;
  }

  await markStage("5. 塔");
  // ══ 5. 塔 ═════════════════════════════════════════════════════
  function addTower(B, x, z, baseY, r, tiers, opts = {}) {
    const prev = CUR_CLS;
    setClass(CLS.stone);
    let y = baseY;
    let rr = r;
    for (let t = 0; t < tiers.length; t++) {
      const { h, shrink = 0.90 } = tiers[t];
      const topR = rr * shrink;
      cyl(B, topR, rr, h, 28, x, y + h / 2, z, opts.dark ? P.stoneCool : (t % 2 ? P.stone : P.stoneWarm));
      cyl(B, rr * 1.06, rr * 1.06, 1.3, 28, x, y + h - 0.4, z, P.trim);
      cyl(B, rr * 1.03, rr * 1.03, 0.9, 28, x, y + 0.6, z, P.trim);
      // 石砌腰线：一圈错缝的薄石，近看才有「墙是砌的」的密度
      const nb = Math.max(6, Math.round((TAU * rr) / 7));
      for (let i = 0; i < nb; i++) {
        const a = (i / nb) * TAU + (t % 2) * 0.05;
        box(B, (TAU * rr) / nb * 0.82, 1.5, 0.9, x + Math.cos(a) * rr * 1.005, y + h * 0.42, z + Math.sin(a) * rr * 1.005,
          Math.PI / 2 - a, (i + t) % 3 ? P.stone : P.stoneCool);
      }
      const per = Math.max(5, Math.round((TAU * rr) / 13));
      for (let ring = 0; ring < 2; ring++) {
        const wy = y + h * (0.30 + ring * 0.42);
        const kk = (wy - y) / h;
        const rad = rr * (1 - kk * (1 - shrink));
        for (let i = 0; i < per; i++) {
          if ((i * 7 + ring * 3 + t) % 6 === 0) continue;
          const a = ((i + (ring % 2) * 0.5) / per) * TAU;
          const ww = Math.max(1.4, rr * 0.15);
          const wh = ww * 1.9;
          const ry = Math.PI / 2 - a;
          const px = Math.cos(a) * rad * 0.995;
          const pz = Math.sin(a) * rad * 0.995;
          addGeo(B, archGeo(ww + 1.2, wh + 1.2, 0.5), xf(px, wy, pz, 0, ry), P.trim);
          addGeo(B, archGeo(ww, wh, 0.7), xf(px, wy, pz, 0, ry), ((i + t) % 9 === 0) ? P.winWarm : P.winDark);
        }
      }
      y += h;
      rr = topR;
    }
    if (opts.roof !== false) {
      const roofH = rr * (opts.roofTall ?? 1.6);
      addTiledRoof(B, x, z, y - 1.2, rr * 1.22, roofH, opts.roofC ?? P.roof);
      setClass(CLS.accent);
      addGeo(B, new THREE.SphereGeometry(rr * 0.09, 10, 8), xf(x, y + roofH - 0.9, z), P.gold);
      addGeo(B, cylGeo(rr * 0.014, rr * 0.045, rr * 0.5, 6), xf(x, y + roofH + rr * 0.22, z), P.gold);
      CUR_CLS = prev;
      return y + roofH;
    }
    CUR_CLS = prev;
    return y;
  }

  await markStage("6. 民居");
  // ══ 6. 民居 ═══════════════════════════════════════════════════
  // 墙 + 双坡瓦顶 + 烟囱 + 两扇窗。窗向外凸 0.12，避免与墙面 z-fighting。
  function addHouse(B, x, z, y, ry, w, d, h, wallC, roofC) {
    const prev = CUR_CLS;
    setClass(CLS.stone);
    box(B, w, h, d, x, y + h / 2, z, ry, wallC);
    // 勒脚
    box(B, w * 1.03, 1.4, d * 1.03, x, y + 0.7, z, ry, P.stoneCool);
    const cos = Math.cos(ry), sin = Math.sin(ry);
    // 山墙：屋脊沿局部 z（进深方向）。每块坡板是一块「斜放的长方体」：
    // 局部 x = 坡长、y = 板厚、z = 屋脊长，绕局部 z 翻 ±θ。
    // 早先把坡长和屋脊长写反了，屋顶就成了一张横搭在墙上的红板。
    const rh = w * 0.46;                      // 屋脊比檐口高多少
    const half = w * 0.55;                    // 檐口挑出后的水平半跨
    const slabL = Math.hypot(half, rh);       // 坡板长度
    const tilt = Math.atan2(rh, half);        // ≈40°
    setClass(CLS.roof);
    for (const s of [-1, 1]) {
      const ox = cos * (half * 0.5) * s, oz = -sin * (half * 0.5) * s;
      // 倾斜是绕局部 z 轴 +θ 时局部 +x 端抬起。左坡（s=-1，中心在 -x 侧）
      // 的屋脊在它的 +x 端，所以要 +θ——写成 s*tilt 就翻成了「倒 V」的谷。
      addGeo(B, UNIT_BOX,
        xf(x + ox, y + h + rh * 0.5, z + oz, 0, ry, -s * tilt, slabL, 1.6, d * 1.1), roofC);
    }
    // 脊瓦
    box(B, 2.0, 1.8, d * 1.14, x, y + h + rh + 0.4, z, ry,
      new THREE.Color(roofC).multiplyScalar(0.84).getHex());
    // 烟囱
    setClass(CLS.stone);
    const cx = cos * (w * 0.28) - sin * (d * 0.24);
    const cz = -sin * (w * 0.28) - cos * (d * 0.24);
    box(B, 1.5, 4.4, 1.5, x + cx, y + h + rh * 0.72, z + cz, ry, P.stoneDeep);
    // 窗（正反两面）
    setClass(CLS.accent);
    for (const s of [-1, 1]) {
      const ox = -sin * (d * 0.5 + 0.1) * s, oz = -cos * (d * 0.5 + 0.1) * s;
      const wa = ry;
      addGeo(B, archGeo(w * 0.17, h * 0.34, 0.3),
        xf(x + ox + cos * (w * 0.22), y + h * 0.56, z + oz - sin * (w * 0.22), 0, wa), P.winDark);
      addGeo(B, archGeo(w * 0.17, h * 0.34, 0.3),
        xf(x + ox - cos * (w * 0.22), y + h * 0.56, z + oz + sin * (w * 0.22), 0, wa), P.winDark);
    }
    CUR_CLS = prev;
  }

  await markStage("7. 丘顶城堡");
  // ══ 7. 丘顶城堡 ═══════════════════════════════════════════════
  const WALL_R = 150;
  const WALL_H = 26;
  const KEEP_Y = PLATEAU_Y;
  // 城门方位。门楼在 §8 才建，但墙芯在这里就得先让开——否则墙的石层会
  // 正好堵在拱洞里，从外面看是一堵插进来的石墙，门洞等于白挖。
  const CASTLE_GATE_A = Math.PI * 0.25;
  const nearGate = (a, w) => Math.abs(((a - CASTLE_GATE_A + Math.PI * 3) % TAU) - Math.PI) < w;
  let keepTop = KEEP_Y;
  // 城堡的三维占位（自动避让用）。只收「高过净空带」的体量：主堡、八座角塔、
  // 城墙环——院子里的井/马厩/民居、镇上的房子、树和风车都在 55m 净空带以下，
  // 地面抬升那一层已经把它们兜住了，不必逐个建碰撞体。
  const castleVolumes = [];
  // 院子里挡路的地物：[x, z, 半径]，半径已含鸟身余量。落地后可以走到院子里，
  // 上面那层 castleVolumes 只管高过净空带的东西，井/马厩/草垛不在里面——
  // 不给这份清单，鸟会直接从马厩屋顶和马厩之间的空气里穿过去。
  const yardBlocks = [];
  {
    setClass(CLS.stone);
    const B = newBatch();
    // 城墙外的石砌台肩：一圈石块，不是一整块圆盘——整块圆盘会把山顶铺成一张白饼，
    // 而且边缘硬得像飞碟。院内留给草地，只铺一条通向城门的石路。
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      box(B, (TAU * (WALL_R + 11)) / 72 * 1.02, 4.2, 22,
        Math.cos(a) * (WALL_R + 11), KEEP_Y - 0.4, Math.sin(a) * (WALL_R + 11), -a, jit(P.stoneDeep, 0.08));
    }
    for (let i = 0; i < 30; i++) {
      const t = i / 29;
      const a = Math.PI * 0.25;
      const rad = 54 + t * 96;
      box(B, 13, 1.2, 7, Math.cos(a) * rad, KEEP_Y + 0.5, Math.sin(a) * rad, -a, jit(P.road, 0.05));
    }
    // 城墙：错缝石块 + 墙头垛口 + 走道
    const N = 96;
    const segLen = (TAU * WALL_R) / N;
    const courseH = 6.2;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      // 门楼那三跨的墙芯让开（门楼宽 34m ≈ ±0.113rad；取 0.13 正好吃掉 11–13 跨，
      // 留下的最边上一跨已经落在门洞两侧的实心墩身后面）
      if (nearGate(a, 0.13)) continue;
      const cx = Math.cos(a) * WALL_R, cz = Math.sin(a) * WALL_R;
      const tx = -Math.sin(a), tz = Math.cos(a);
      const ry = -a + Math.PI / 2;
      for (let c = 0; c < 4; c++) {
        const off = (c % 2) * segLen * 0.5;
        for (let k = 0; k < 2; k++) {
          const shift = off + k * segLen - segLen * 0.75;
          box(B, segLen * 0.93, courseH - 0.6, 8, cx + tx * shift, KEEP_Y + 5 + c * courseH, cz + tz * shift, ry,
            jit(c % 2 ? P.stoneWarm : P.stone, 0.16));
        }
      }
      if (i % 1 === 0) {
        box(B, segLen * 0.98, 6.2, 9.4, cx, KEEP_Y + WALL_H + 8.1, cz, ry, P.stone);
        box(B, segLen * 1.04, 1.3, 10, cx, KEEP_Y + WALL_H + 5.2, cz, ry, P.trim);
      }
      box(B, segLen * 1.04, 1.5, 7, cx, KEEP_Y + WALL_H + 4.6, cz, ry, P.stoneDeep);
      // 箭孔
      if (i % 3 === 0) {
        box(B, 1.1, 3.4, 0.6, cx, KEEP_Y + 26, cz, ry, P.winDark);
      }
    }
    // 八座角塔
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + Math.PI / 8;
      const h = 50 + (i % 3) * 16;
      const rTower = 15 + (i % 2) * 3;
      const top = addTower(B, Math.cos(a) * WALL_R, Math.sin(a) * WALL_R, KEEP_Y + 4, rTower,
        h > 62 ? [{ h: h * 0.55, shrink: 0.9 }, { h: h * 0.45, shrink: 0.92 }] : [{ h, shrink: 0.9 }],
        { roofC: i % 2 ? P.roofAlt : P.roof });
      castleVolumes.push({ x: Math.cos(a) * WALL_R, z: Math.sin(a) * WALL_R, r: rTower * 1.35, top });
    }
    // 城墙环（含垛口与扶壁）：只在外圈那一条环带上，院内不算
    castleVolumes.push({ ring: [WALL_R - 11, WALL_R + 11], top: KEEP_Y + WALL_H + 12 });
    // 主堡：三层收分 + 四面大拱窗 + 八座小尖塔
    box(B, 96, 9, 96, 0, KEEP_Y + 9.5, 0, 0, P.stoneWarm);
    box(B, 101, 1.5, 101, 0, KEEP_Y + 14.6, 0, 0, P.trim);
    keepTop = addTower(B, 0, 0, KEEP_Y + 14, 44,
      [{ h: 44, shrink: 0.88 }, { h: 36, shrink: 0.86 }, { h: 30, shrink: 0.9 }],
      { roofTall: 1.55 });
    // 主堡占位：半径带进外圈那八座小尖塔（r=50）和方形基座（半宽 50.5）
    castleVolumes.push({ x: 0, z: 0, r: 60, top: keepTop });
    castleVolumes.push({ x: 0, z: 0, r: 74, top: KEEP_Y + 17 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const ry = Math.PI / 2 - a;
      for (let k = 0; k < 3; k++) {
        const y = KEEP_Y + 26 + k * 38;
        const rad = k === 0 ? 44 : k === 1 ? 39 : 34;
        addGeo(B, archGeo(8.5, 16, 0.9), xf(Math.cos(a) * rad, y, Math.sin(a) * rad, 0, ry), P.trim);
        addGeo(B, archGeo(6.6, 13.6, 1.1), xf(Math.cos(a) * rad, y, Math.sin(a) * rad, 0, ry), k === 1 ? P.winWarm : P.winDark);
      }
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.22;
      addTower(B, Math.cos(a) * 50, Math.sin(a) * 50, KEEP_Y + 14, 6.4,
        [{ h: 58 + (i % 3) * 14, shrink: 0.92 }],
        { roofC: i % 2 ? P.roofAlt : P.roof, roofTall: 2.0, dark: true });
    }
    group.add(finish(B, MAT.v, 1.004, outlineMat));
    setClass(CLS.ground);
  }

  await markStage("7b. 城墙与院落：一放大就露馅的两块");
  // ══ 7b. 城墙与院落：一放大就露馅的两块 ════════════════════════
  // 远景靠剪影，近景靠密度。墙面原先是一圈光板，院子里是一块空草地——
  // 滚轮推近之后，这两个地方最先显出「模型没做完」。
  // 扶壁给墙面竖向节奏，挂旗给暖色块；井、草垛、菜圃、晾衣绳、马厩
  // 全是几十个三角形的东西，但它们是「这里住着人」的全部证据。
  {
    setClass(CLS.stone);
    const B = newBatch();
    const gateA = Math.PI * 0.25;
    const near = (a, target, w) => Math.abs(((a - target + Math.PI * 3) % TAU) - Math.PI) < w;

    // 扶壁：每 7.5° 一道，从墙脚到城垛下一线。给城墙加竖向明暗，
    // 侧面在斜光里投的那道影子，比任何贴图都更像石造建筑。
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU;
      if (near(a, gateA, 0.17)) continue;              // 城门那一跨让出来
      const tang = -a + Math.PI / 2;
      const x = Math.cos(a) * (WALL_R + 4.5), z = Math.sin(a) * (WALL_R + 4.5);
      box(B, 4.6, WALL_H + 4, 9.4, x, KEEP_Y + (WALL_H + 4) / 2, z, tang, P.stoneWarm);
      box(B, 5.8, 1.4, 10.6, x, KEEP_Y + WALL_H + 4.9, z, tang, P.trim);
    }

    // 挂旗：两座扶壁之间的墙面上垂一条。蓝布 + 白竖条 + 金边。
    // 白布在这圈米白墙面上等于隐形，红布又会跟屋顶红连成一片——
    // 冷色布是这片暖石头里唯一能跳出来的块。
    // 位置贴着城垛下沿，半径再往外 0.7——挂得太深会被垛口吃掉，
    // 从这个俯角看只剩墙上一条缝。
    setClass(CLS.accent);
    for (let i = 0; i < 48; i += 2) {
      const a = (i / 48) * TAU + TAU / 96;
      if (near(a, gateA, 0.20)) continue;
      const tang = -a + Math.PI / 2;
      const x = Math.cos(a) * (WALL_R + 5.6), z = Math.sin(a) * (WALL_R + 5.6);
      box(B, 7.6, 11.4, 0.45, x, KEEP_Y + WALL_H - 2.0, z, tang, P.roofBlue);
      box(B, 1.5, 11.5, 0.55, x, KEEP_Y + WALL_H - 2.0, z, tang, P.trim);
      box(B, 8.0, 1.0, 0.7, x, KEEP_Y + WALL_H - 8.0, z, tang, P.gold);
    }
    setClass(CLS.stone);

    // 井：石圈 + 水面 + 两根柱子 + 小锥顶 + 吊桶。
    // 小锥顶尤其重要——正俯视时它是一个有半径的屋顶，一眼认出「井」。
    {
      const a = 2.15, r = 116;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      yardBlocks.push([x, z, 6.5]);
      const tang = -a + Math.PI / 2;
      // 井圈与井水都按石质：没有 water 类，井水归 stone 最稳
      cyl(B, 3.7, 4.2, 2.7, 12, x, KEEP_Y + 1.35, z, P.stone);
      cyl(B, 3.0, 3.0, 0.4, 12, x, KEEP_Y + 2.65, z, P.water);
      setClass(CLS.wood);
      const ox = -Math.sin(a), oz = Math.cos(a);
      for (const s of [-1, 1]) {
        box(B, 0.75, 7.6, 0.75, x + ox * 3.5 * s, KEEP_Y + 3.8, z + oz * 3.5 * s, tang, P.bark);
      }
      box(B, 7.8, 0.6, 0.6, x, KEEP_Y + 7.4, z, tang, P.bark);
      setClass(CLS.roof);
      addGeo(B, coneGeo(4.9, 2.8, 8), xf(x, KEEP_Y + 9.0, z), P.roof);
      setClass(CLS.wood);
      cyl(B, 0.85, 0.75, 1.1, 8, x, KEEP_Y + 5.3, z, P.bark);
      setClass(CLS.stone);
    }

    // 草垛与木桶：院子里的「杂物」。散着放，别摆成一条线。
    setClass(CLS.ground);
    for (const [a, r] of [[4.35, 106], [4.95, 121], [3.75, 129]]) {
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      yardBlocks.push([x, z, 7.5]);
      addGeo(B, coneGeo(5.0, 7.2, 9), xf(x, KEEP_Y + 3.6, z), P.wheat);
      addGeo(B, coneGeo(0.85, 3.0, 6), xf(x, KEEP_Y + 8.4, z), P.wheatDeep);
    }
    // 木桶与木箱都是木料，别跟着墙做成石质
    setClass(CLS.wood);
    for (let i = 0; i < 9; i++) {
      const a = 4.05 + (i % 3) * 0.17, r = 112 + Math.floor(i / 3) * 7;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (i % 2) cyl(B, 1.5, 1.5, 3.4, 9, x, KEEP_Y + 1.7, z, P.bark);
      else box(B, 3.2, 3.0, 3.2, x, KEEP_Y + 1.5, z, -a, jit(P.road, 0.08));
    }
    setClass(CLS.stone);

    // 菜圃：一块翻过的土 + 两排小苗。俯视时土色是方圆两百米内唯一的中性色，
    // 绿色院子立刻就分出「耕地」和「草坪」两层。
    for (let b = 0; b < 3; b++) {
      const a = 2.95 + b * 0.34, r = 92 + b * 11;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const tang = -a + Math.PI / 2;
      setClass(CLS.ground);
      box(B, 19, 1.0, 11, x, KEEP_Y + 0.5, z, tang, P.soilA);
      box(B, 19.6, 0.6, 1.2, x, KEEP_Y + 1.0, z, tang, P.roadEdge);
      setClass(CLS.foliage);
      for (let i = 0; i < 10; i++) {
        const lx = (i / 9 - 0.5) * 16;
        const wx = x + Math.cos(tang) * lx, wz = z - Math.sin(tang) * lx;
        addGeo(B, new THREE.SphereGeometry(1.15, 7, 5),
          xf(wx, KEEP_Y + 1.4, wz, 0, 0, 0, 1, 0.7, 1), i % 3 ? P.cropA : P.cropC);
      }
    }
    setClass(CLS.stone);

    // 晾衣绳：两根杆、一条绳、三块布。是院子里最「活」的一件，
    // 因为布的颜色可以跳出石头的米白-灰绿系。
    {
      const a = 5.30, r = 124;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const tang = -a + Math.PI / 2;
      const ox = -Math.sin(a), oz = Math.cos(a);
      setClass(CLS.wood);
      for (const s of [-1, 1]) {
        box(B, 0.7, 8.2, 0.7, x + ox * 7.2 * s, KEEP_Y + 4.1, z + oz * 7.2 * s, tang, P.bark);
      }
      setClass(CLS.stone);
      box(B, 14.6, 0.22, 0.22, x, KEEP_Y + 7.6, z, tang, P.trim);
      setClass(CLS.accent);
      const cc = [P.trim, P.roofBlue, P.sand];
      for (let i = 0; i < 3; i++) {
        const lx = (i - 1) * 4.4;
        box(B, 3.4, 4.6, 0.16,
          x + Math.cos(tang) * lx, KEEP_Y + 5.2, z - Math.sin(tang) * lx, tang, cc[i]);
      }
      setClass(CLS.stone);
    }

    // 马厩：一间矮房，屋顶压深色石板。门朝院子，背靠城墙。
    {
      const a = 1.48, r = 118;
      yardBlocks.push([Math.cos(a) * r, Math.sin(a) * r, 16.2]);
      addHouse(B, Math.cos(a) * r, Math.sin(a) * r, KEEP_Y - 0.3, a + Math.PI / 2,
        24, 15, 10.5, P.stoneWarm, P.roofSlate);
    }

    // 柏树：贴着主堡的八个方向各一棵，给平屋顶的收分线加前景剪影。
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.42;
      const r = 61 + (i % 2) * 5;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const hh = 13 + (i % 3) * 4;
      setClass(CLS.wood);
      cyl(B, 0.55, 0.8, 3.2, 6, x, KEEP_Y + 1.6, z, P.bark);
      setClass(CLS.foliage);
      addGeo(B, coneGeo(2.5, hh, 7), xf(x, KEEP_Y + 3.0 + hh / 2, z), P.leafB);
      setClass(CLS.stone);
    }

    // 路边灯柱：三根，金色球顶在斜阳里是三个亮点，指回城门。
    // 杆必须先切回 wood，否则第 2/3 根会继承上一轮球顶的 accent。
    for (const r of [74, 98, 126]) {
      const a = gateA - 0.085;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      setClass(CLS.wood);
      cyl(B, 0.3, 0.5, 7.4, 6, x, KEEP_Y + 3.7, z, P.bark);
      setClass(CLS.accent);
      addGeo(B, new THREE.SphereGeometry(0.85, 8, 6), xf(x, KEEP_Y + 7.8, z), P.gold);
    }
    setClass(CLS.stone);

    group.add(finish(B, MAT.v, 1.002, outlineMat));
    setClass(CLS.ground);
  }

  await markStage("7.5 院子草坪");
  // ══ 7.5 院子草坪 ═════════════════════════════════════════════
  // 城墙内的短草叶环带（72~141）。落地走路时镜头贴近地面，
  // 顶点色的「草皮」再细也只是纹理——草在风里动，只有真草叶给得了。
  // 飞行时两份塌缩（距离 160~260 / 高于草顶 120~180）把它收回零高，
  // 巡航高度由 main.js 整片撤绘——见 yardGrass.js 的 bound 与 main.js 判定。
  {
    // 参数先备好，但**不建**：设置里「院子草」关着时，连顶点都不该生成。
    // 以前的写法是 `clumps: noGrass ? 1 : …` 建一根再扔掉——省了 draw call，
    // 却照样付了整套数组与材质的内存，等于「关了个寂寞」。现在关就是真不建，
    // 要体验时由设置面板调 ensureYardGrass() 现场建（几百毫秒）。
    const opts = {
      sunDir,
      uTime: WU.uTime,              // 引用共享 uniform，main.js 每帧推进
      uSnow: WU.uSnow,
      heightAt,
      roadA: Math.PI * 0.25,        // 城门石路的方位角（与 §7 石路同一角度）
      sun,                          // 透传给草材质采样 shadowmap
      uHero: WU.uHero,              // 主角位置（引用共享），草坪「拨草」用
      uHeroTrail: WU.uHeroTrail,    // 拨草拖尾（heroTick 推进权重衰减）
      clumps: grassClumps,
    };
    ensureYardGrass = () => {
      if (yardGrass) return yardGrass;
      // rng 每次重建都重新 fork：fork(7707) 只由 base 与 tag 决定，不消耗
      // 父流，所以关掉再打开长出来的还是同一片草，不会每次都不一样。
      const { group: g2, mesh, bound } = buildYardGrass({ ...opts, rng: rng.fork(7707) });
      group.add(g2);
      yardGrass = { mesh, bound, holder: g2 };
      return yardGrass;
    };
    dropYardGrass = () => {
      const cur = yardGrass;
      if (!cur) return;
      group.remove(cur.holder);
      // 必须显式 dispose：GPU 缓冲不跟着 JS 对象回收，光移除网格这 29MB
      // 一直挂在显存里，再开一次就是两份。
      cur.holder.traverse((o) => {
        o.geometry?.dispose();
        const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (const m of ms) m.dispose();
      });
      yardGrass = null;
    };
    // 不在世界构建里建：草是首屏成本第二大的单点（桌面 462ms），而默认
    // 机位在 2km 高空根本画不到。调用方（main.js）在首帧画完后择机
    // ensureYardGrass()；手机默认 noGrass，这条路径整个不存在。
    // 岸带草（湖岸那圈）已整体移除，2026-11-17 用户裁决「高空都看不到」。
    // 理由与函数体去向见 yardGrass.js 末尾注。
  }

  await markStage("8. 大城门 + 上山路");
  // ══ 8. 大城门 + 上山路 ═════════════════════════════════════════
  // 路从山脚盘上来，是「这地方有人住」最强的线索之一。
  {
    setClass(CLS.stone);
    const B = newBatch();
    const gateA = Math.PI * 0.25;
    const gx = Math.cos(gateA) * WALL_R, gz = Math.sin(gateA) * WALL_R;
    // 门楼本体是带真门洞的挤出体：34×40×22，中间一口气挖穿 14 宽、24 高的拱门。
    // 洞底与门楼底面同高（正对城墙外的石台肩），洞顶离檐口还有 16m。
    const gateRy = Math.PI / 2 - gateA;
    addGeo(B, gateHouseGeo(34, 40, 22, 14, 24, 0),
      xf(gx, KEEP_Y + 2, gz, 0, gateRy), P.stoneWarm);
    box(B, 38, 1.6, 25, gx, KEEP_Y + 42.4, gz, gateRy, P.trim);
    // 外立面的石材拱边（外拱 18 宽，内拱贴着门洞 14）
    addGeo(B, archFrameGeo(14.06, 24.06, 0, 1.97, 1.4),
      xf(Math.cos(gateA) * (WALL_R + 11.1), KEEP_Y + 2, Math.sin(gateA) * (WALL_R + 11.1), 0, gateRy), P.trim);
    // 门扇：靠外立面 4m 处。放太深会整天在阴影里，木色被天光染成深蓝，
    // 门洞又读成一个空洞。
    addGeo(B, archGeo(13.4, 23, 0.5),
      xf(Math.cos(gateA) * (WALL_R + 6.5), KEEP_Y + 2.4, Math.sin(gateA) * (WALL_R + 6.5), 0, gateRy), P.bark);
    // 门扇上的两道铁箍：远看是一条淡淡的横线，近看才认出是包铁的门
    box(B, 12.9, 0.35, 0.7, Math.cos(gateA) * (WALL_R + 6.8), KEEP_Y + 8.0, Math.sin(gateA) * (WALL_R + 6.8), gateRy, P.trim);
    box(B, 12.9, 0.35, 0.7, Math.cos(gateA) * (WALL_R + 6.8), KEEP_Y + 17.5, Math.sin(gateA) * (WALL_R + 6.8), gateRy, P.trim);
    // 门槛石：路面顶 1.1，门洞底 2.0，垫一块把台阶抹平
    box(B, 14.2, 1.4, 3.4, Math.cos(gateA) * (WALL_R + 9.4), KEEP_Y + 1.2, Math.sin(gateA) * (WALL_R + 9.4), gateRy, P.roadEdge);
    for (const s of [-1, 1]) {
      addTower(B, gx + Math.cos(gateA + Math.PI / 2) * 19 * s, gz + Math.sin(gateA + Math.PI / 2) * 19 * s,
        KEEP_Y + 5, 8.5, [{ h: 48, shrink: 0.9 }], { roofC: P.roofAlt });
    }
    // 描边壳按 mesh 局部原点等比放大。这批几何在世界坐标里，原点离城门 150m，
    // 1.005 就是 0.75m 的位移——放大后的壳会把新挖的拱洞整片糊住。把几何压到
    // 门楼中心、再抬回 mesh position，缩放就只剩厘米级，洞保持通透。
    const gateMesh = finish(B, MAT.v, 1.005, outlineMat);
    gateMesh.geometry.translate(-gx, -(KEEP_Y + 22), -gz);
    gateMesh.geometry.computeBoundingSphere();
    gateMesh.position.set(gx, KEEP_Y + 22, gz);
    group.add(gateMesh);

    // 山路：螺旋下降，贴地铺一条 12m 宽的土路
    setClass(CLS.ground);
    const roadB = newBatch();
    const pts = [];
    for (let i = 0; i <= 150; i++) {
      const t = i / 150;
      const a = gateA + t * Math.PI * 2.6;
      const rad = WALL_R + 8 + t * 620;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      pts.push(new THREE.Vector3(x, heightAt(x, z) + 0.9, z));
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const dx = p1.x - p0.x, dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz);
      const ry = Math.atan2(dx, dz);
      const mx = (p0.x + p1.x) / 2, mz = (p0.z + p1.z) / 2, my = (p0.y + p1.y) / 2;
      addGeo(roadB, UNIT_BOX, xf(mx, my, mz, Math.atan2(p1.y - p0.y, len) * -1, ry, 0, 13, 0.7, len * 1.25),
        jit(P.road, 0.06));
    }
    const road = finish(roadB, MAT.v, 0, null);
    road.castShadow = false;
    group.add(road);
    setClass(CLS.ground);
  }

  await markStage("9. 镇子");
  // ══ 9. 镇子 ═══════════════════════════════════════════════════
  // 沿山坡与路旁铺 150 座民居。屋顶高低错落、颜色只取三种，
  // 统一色域才不会读成一堆彩色积木。
  {
    const B = newBatch();
    const roofs = [P.roof, P.roofAlt, P.roofBlue];
    let placed = 0;
    for (let i = 0; i < 520 && placed < 168; i++) {
      const a = vrng.range(0, TAU);
      // 半径分布：越靠山脚越密
      const rad = 168 + Math.pow(vrng.range(0, 1), 0.72) * 760;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = heightAt(x, z);
      if (y < 26) continue;                       // 水里不盖房
      // 坡度：四向采样
      const e = 12;
      const slope = Math.max(
        Math.abs(heightAt(x + e, z) - heightAt(x - e, z)),
        Math.abs(heightAt(x, z + e) - heightAt(x, z - e)),
      ) / (2 * e);
      if (slope > 0.42) continue;
      // 离城堡太近的留空（护城河带）
      if (rad < 168) continue;
      // 民居之间留出间距
      let ok = true;
      for (let k = 0; k < placed && k < 400; k++) { /* 省略：靠随机分布自然留白 */ }
      // 宽大于高：吉卜力的民居是「趴」在地上的，瘦高盒子会读成仓库
      const w = vrng.range(10, 17), d = vrng.range(9, 14), h = vrng.range(7.5, 11.5);
      const ry = a + Math.PI / 2 + vrng.range(-0.25, 0.25);
      const wallC = vrng.chance(0.55) ? jit(P.trim, 0.05) : jit(P.stone, 0.07);
      const roofC = roofs[Math.floor(vrng.range(0, 3))];
      if (estateAt(x, z) > 0) { placed++; continue; }
      addHouse(B, x, z, y - 0.9, ry, w, d, h, wallC, roofC);
      placed++;
    }
    // 这批横跨 900m：描边壳是按世界原点等比放大的，1.004 到边上就是 3.6m 的错位，
    // 近看会变成一大堆飘在屋顶外面的深蓝尖角。镇子不描边。
    group.add(finish(B, MAT.v, 0, null));
  }

  await markStage("9.5 谷地小镇");
  // ══ 9.5 谷地小镇 ═════════════════════════════════════════════
  // 山那头的湖畔村。落在小湖的西北岸——翻过垭口的人第一眼就看到它。
  // 手法与主镇完全一致（addHouse + 三种屋顶），只是规模小一半：
  // 隐秘谷的村读作「几十户人家」，一百多户就是另一座镇子了。
  {
    const vrngV = vrng.fork(5102);   // 谷地子流：不动主世界的随机序列
    const B = newBatch();
    const roofs = [P.roof, P.roofAlt, P.roofBlue];
    const VCX = VTOWN.x;   // 湖西北岸（顶层 VTOWN，与「去东湖村」地标同源）
    const VCZ = VTOWN.z;
    let placed = 0;
    for (let i = 0; i < 240 && placed < 56; i++) {
      const a = vrngV.range(0, TAU);
      const rad = 60 + Math.pow(vrngV.range(0, 1), 0.8) * 460;
      const x = VCX + Math.cos(a) * rad, z = VCZ + Math.sin(a) * rad;
      if (Math.hypot(x - VALLEY.x, z - VALLEY.z) > 1450) continue;   // 别撒到山墙脚
      if (Math.hypot(x - VLAKE.x, z - VLAKE.z) < 560) continue;      // 岸线外留滩
      const y = heightAt(x, z);
      if (y < 3) continue;                        // 水里不盖房
      const e = 12;
      const slope = Math.max(
        Math.abs(heightAt(x + e, z) - heightAt(x - e, z)),
        Math.abs(heightAt(x, z + e) - heightAt(x, z - e)),
      ) / (2 * e);
      if (slope > 0.42) continue;
      const w = vrngV.range(10, 17), d = vrngV.range(9, 14), h = vrngV.range(7.5, 11.5);
      const ry = a + Math.PI / 2 + vrngV.range(-0.25, 0.25);
      // jit 抽的是 vrng 主序列（56 栋房就把主世界森林整体挪位 56 格）——
      // 湖畔村的明暗抖动走 vrngV 子流，观感同款、序列零占用。
      const jitV = (hex, amt = 0.12) =>
        new THREE.Color(hex).multiplyScalar(1 - amt / 2 + vrngV.range(0, amt)).getHex();
      const wallC = vrngV.chance(0.55) ? jitV(P.trim, 0.05) : jitV(P.stone, 0.07);
      const roofC = roofs[Math.floor(vrngV.range(0, 3))];
      addHouse(B, x, z, y - 0.9, ry, w, d, h, wallC, roofC);
      placed++;
    }
    group.add(finish(B, MAT.v, 0, null));
  }

  await markStage("9.6 西侧秋谷城堡");
  // ══ 9.6 西侧秋谷城堡 ═════════════════════════════════════════
  // 丘顶白城堡：新天鹅堡秋景的吉卜力化——白墙塔楼群立在秋色石丘上，
  // 蓝灰锥顶，正面朝西侧垭口（翻过山的人第一眼看到的就是它）。几何走
  // 与民居同一套批处理（box 斜板坡顶 + cyl/cone 塔楼），只是体量大一档。
  // 随机只有 jit 明度抖动（无布局抽取），不占任何随机序列。
  {
    const B = newBatch();
    const groundW = heightAt(WHILL.x, WHILL.z);
    // 正面朝垭口：从丘心指向原点（垭口就在那个方向的山脊上）
    const ry = Math.atan2(-WHILL.z, -WHILL.x);
    const fx = Math.cos(ry), fz = Math.sin(ry);
    const rx = -fz, rz = fx;
    const at = (f, r) => ({
      x: WHILL.x + fx * f + rx * r,
      z: WHILL.z + fz * f + rz * r,
    });
    // 白墙用固定色：jit 会抽主随机序列（一次抽取就把森林/云的布局整体
    // 移位一格），白墙本来也不需要明暗抖——新天鹅堡的读法是「一块白」。
    const wallC = P.trim;
    const roofC = P.roofBlue;
    // 坡顶：与 addHouse 同款——两块斜放长方体 + 脊瓦。w 沿屋脊方向。
    // 板厚/脊瓦随 w 走（城堡体量是民居的几倍，固定厚度的坡板会读成纸片）。
    const gable = (x, y, z, w, d, rh, rc) => {
      const rh0 = rh;
      const half = w * 0.55;
      const slabL = Math.hypot(half, rh0);
      const tilt = Math.atan2(rh0, half);
      const th = Math.max(1.8, w * 0.045);
      setClass(CLS.roof);
      for (const s of [-1, 1]) {
        addGeo(B, UNIT_BOX, xf(
          x + fx * (half * 0.5) * s, y + rh0 * 0.5, z + fz * (half * 0.5) * s,
          0, ry, -s * tilt, slabL, th, d * 1.12,
        ), rc);
      }
      box(B, w * 0.06, w * 0.05, d * 1.16, x, y + rh0 + w * 0.025, z, ry,
        new THREE.Color(rc).multiplyScalar(0.84).getHex());
    };
    // 圆塔：白柱 + 石檐环 + 蓝灰锥顶 + 塔尖杆
    const tower = (x, y, z, r, h, coneH) => {
      setClass(CLS.stone);
      addGeo(B, cylGeo(r, r * 1.08, h, 12), xf(x, y + h / 2, z), wallC);
      box(B, r * 2.6, r * 0.35, r * 2.6, x, y + h + r * 0.175, z, ry, P.stoneCool);
      setClass(CLS.roof);
      addGeo(B, coneGeo(r * 1.28, coneH, 12), xf(x, y + h + r * 0.35 + coneH / 2, z),
        new THREE.Color(roofC).multiplyScalar(0.94).getHex());
      box(B, r * 0.08, h * 0.11, r * 0.08, x, y + h + r * 0.35 + coneH + h * 0.055, z, ry, P.barkDark);
    };
    // 台基：两层石座，把建筑群从丘顶草色里托出来
    setClass(CLS.stone);
    {
      const p = at(7, 0);
      box(B, 142, 8, 88, p.x, groundW + 4, p.z, ry, P.stone);
      box(B, 119, 7, 71, p.x, groundW + 11.5, p.z, ry, P.stoneCool);
    }
    const y0 = groundW + 15;   // 一层台面标高
    // 主楼（后排中央）+ 双坡顶
    {
      const p = at(-20, 0);
      setClass(CLS.stone);
      box(B, 68, 37, 34, p.x, y0 + 18.5, p.z, ry, wallC);
      gable(p.x, y0 + 37, p.z, 68, 34, 12.7, roofC);
    }
    // 高塔（主楼左侧角上，全城堡的最高点）
    {
      const p = at(-27, -39);
      tower(p.x, y0 - 3, p.z, 10.5, 68, 25);
    }
    // 副塔（主楼右侧角上，矮一截）
    {
      const p = at(-14, 37);
      tower(p.x, y0 - 2, p.z, 7.8, 46, 18.5);
    }
    // 中翼（向前伸出，顶层走廊）
    {
      const p = at(24, 7);
      setClass(CLS.stone);
      box(B, 44, 24, 24, p.x, y0 + 12, p.z, ry, wallC);
      gable(p.x, y0 + 24, p.z, 44, 24, 9.3, roofC);
    }
    // 前楼（最靠垭口的一排）+ 门楼塔
    {
      const p = at(54, -3);
      setClass(CLS.stone);
      box(B, 37, 19, 20, p.x, y0 - 5 + 9.5, p.z, ry, wallC);
      gable(p.x, y0 - 5 + 19, p.z, 37, 20, 8.5, roofC);
      const q = at(54, -20);
      tower(q.x, y0 - 7, q.z, 6.1, 31, 15);
    }
    group.add(finish(B, MAT.v, 0, null));
    // 净空占位：一个保守圆柱罩住全部建筑（顶取高塔尖 + 杆）。castleTopAt
    // 是「脚下最高实体面」的唯一口径，飞行净空/俯冲限位/落点判定都读它。
    // walkR 是**步行**阻挡半径（建筑实际包络 + 几米）：r95 的边缘到墙根
    // 隔着几十米裸草坡，walkBlocked 读它会把人拦在半坡上（隐形墙）。
    castleVolumes.push({
      x: WHILL.x, z: WHILL.z, r: 95, walkR: 68,
      top: y0 + 68 + 10.5 * 0.35 + 25 + 68 * 0.11 + 2,
    });
  }

  await markStage("9.7 北侧湖庄");
  // ══ 9.7 北侧湖庄 ═══════════════════════════════════════════════
  // 科莫湖现代别墅（como-villa）的移植：建筑语言原样保留——长条玻璃盒
  // 低翼、锈红蘑菇头钢柱、平顶绿屋面、崖头悬出的池台、竖向水墙——材质
  // 走主世界固定色批处理（照片级管线在吉卜力光照里不成立，风格区分靠
  // 建筑语言与半岛剪影）。别墅群立在 heightAt 礁石半岛的台面上（台顶
  // 20m），与丘顶的白城堡（9.8）拉出两层，隔湖望去是「半岛上的现代
  // 别墅、身后山坡白城堡」的双剪影。全固定色、无布局抽取，不占任何
  // 随机序列。
  {
    const B = newBatch();
    // 参照系：与 heightAt 半岛项同一套脊线基。como-villa 布局（+z 朝
    // 观察者、+x 向东）映射到 f=朝湖心、r=横向；尺度 ×1.8（隔湖 800m
    // 可读，内部比例关系——水墙比低翼屋顶高出一截等——原样保持）。
    const fx = PD_U.ux, fz = PD_U.uz;
    const rx = fz, rz = -fx;                 // 布局 +x → 世界（f 顺时针 90°）
    const ry = Math.atan2(fx, fz);           // 盒深沿 f、盒宽沿 r
    const P0S = 40;                          // 布局 z=0 的沿脊进度
    const S = 1.8;
    const at = (zc, xc) => ({
      x: CVILLA.x + fx * (P0S + zc * S) + rx * (xc * S),
      z: CVILLA.z + fz * (P0S + zc * S) + rz * (xc * S),
    });
    const dc = at(10, 5);                    // 建筑群质心（台面中部）
    const deckY = heightAt(dc.x, dc.z);      // 台面顶（~20），标高基准
    const yl = (y) => deckY + (y - 11) * S;  // como 标高（台地 11）→世界 y
    // 柏树：地中海沿岸的细高绿锥，湖庄的剪影签名。高过屋檐才有科莫感。
    const cypress = (zc, xc, h, rw) => {
      const p = at(zc, xc);
      const gy = heightAt(p.x, p.z);
      setClass(CLS.foliage);
      addGeo(B, coneGeo(rw, h, 10), xf(p.x, gy + h * 0.42, p.z), P.coCyp);
      box(B, rw * 0.5, h * 0.14, rw * 0.5, p.x, gy + h * 0.9, p.z, ry, P.barkDark);
    };
    // ---- 台地铺装 + 别墅群（como-villa 布局直译 ×1.8）----
    // 布局盒像 layout.js 一样用 (x0,x1,z0,z1) 定尺寸：宽沿 r、深沿 f，
    // 坐标全部从布局数值乘 S 而来，不手工换算。
    const bx = (x0, x1, z0, z1, yb, yt, color) => {
      const p = at((z0 + z1) / 2, (x0 + x1) / 2);
      box(B, (x1 - x0) * S, yt - yb, (z1 - z0) * S, p.x, (yb + yt) / 2, p.z, ry, color);
    };
    setClass(CLS.stone);
    // 池台铺装板：罩住台面草色，南缘出崖头（参考的池台缘悬水读法）
    bx(-13.5, 20.0, 22.0, 46.5, deckY, deckY + 1.1, P.coDeck);
    // 上层草坪（布局 garden 17.05）：实心绿台 + 前沿锈色矮墙（参考同款）
    bx(-20.0, 11.5, -12.5, 3.4, deckY, yl(17.05), P.coLawn);
    bx(-20.0, 11.5, 2.6, 3.6, deckY, yl(17.05), P.coCorten);
    // 低翼：东段石基座 + 全宽楼体（西端悬出基座）+ 南向玻璃带 + 绿屋顶
    bx(-13.5, 3.5, 3.6, 15.4, deckY, yl(13.0), P.coStone);
    bx(-21.5, 3.5, 3.6, 15.4, yl(13.0), yl(17.05), P.coWall);
    bx(-18.2, -2.4, 14.8, 15.6, yl(13.55), yl(16.75), P.coGlass);
    bx(-22.3, 4.3, 2.8, 16.2, yl(17.05), yl(17.05) + 1.2, P.coRoof);
    // 西端悬挑：4 根锈红钢柱落到台面，柱脚蘑菇头扩大（参考的签名细节）
    for (const cxc of [-20.6, -19.2, -17.8, -16.4]) {
      const p = at(12.0, cxc);
      addGeo(B, cylGeo(0.38, 0.46, yl(13.0) - deckY, 10),
        xf(p.x, (yl(13.0) + deckY) / 2, p.z), P.coCorten);
      addGeo(B, cylGeo(0.86, 0.98, 0.62, 18),
        xf(p.x, deckY + 0.31, p.z), P.coCorten);
    }
    // 东翼主屋 + 塔楼：共用一座石台（布局主屋平台 18.6 的石坎读法）
    bx(9.0, 30.0, -20.4, 0.0, deckY, yl(18.6), P.coStone);
    bx(12.0, 30.0, -14.0, 0.0, yl(18.6), yl(25.2), P.coWall);
    bx(16.2, 22.6, -0.5, 0.3, yl(20.6), yl(24.4), P.coGlass);    // 南向大窗
    bx(11.6, 12.4, -12.0, -3.4, yl(20.4), yl(24.4), P.coGlass);  // 西向转角玻璃
    bx(11.2, 31.0, -14.8, 0.8, yl(25.2), yl(25.2) + 1.2, P.coRoof);   // 绿屋顶
    bx(20.0, 23.4, -6.6, -3.4, yl(25.2), yl(26.1), P.coWall);   // 屋顶小盒
    bx(9.0, 17.6, -20.4, -10.2, yl(18.6), yl(32.0), P.coWall);  // 塔楼
    bx(13.6, 15.1, -19.4, -17.9, yl(28.0), yl(34.6), P.coCorten);    // 塔顶竖鳍
    // 泳池：近黑矩形嵌进池台铺装（布局 basin ×1.8）。盒顶**高于**铺装面
    // 0.05m——低于铺装会被实心铺装盒整个盖住（v13 实锤：俯瞰只见整片浅
    // 米、黑水面消失），固定色盒没有挖洞，只能靠 5cm 越沿把水面读出来。
    bx(-7.4, 11.2, 29.6, 42.4, deckY + 0.1, deckY + 1.15, P.coPool);
    // 竖向水墙：全图最醒目的竖向元素，顶比低翼屋顶还高出一截（参考同构）
    bx(0.7, 4.1, 39.6, 41.6, deckY, yl(23.6), P.coFall);
    // 崖壁墩：地形网格在 r≈6000 处角向格距 ~65m，heightAt 的 31° 崖坡被
    // 插值抹成缓草坡（探针实锤），「崖壁直落」由建筑语言补——一堵石墩
    // 从池台南缘直插进湖（前缘伸到 cliff 段地形已压到水下的 z=62，水面
    // 以上是完整的 20m 垂直面），como-villa 的垂直层理崖在这个尺度就是
    // 一面深色直立墙；水线处石面入水即崖。
    bx(-16.0, 23.0, 42.0, 62.0, -28, deckY + 0.5, P.coRock);
    // 崖面层理横带：batch 盒子吃不到 terrain 的逐像素层理，立面上叠 4 条
    // 交替深浅的窄带（凸出 0.35m）——石灰华崖的水平层理在这个尺度的最
    // 低成本读法（v14：纯色立面像一块巧克力壁）。
    for (let i = 0; i < 4; i++) {
      const yb = deckY - 3.5 - i * 5.2;
      bx(-16.0, 23.0, 61.65, 62.1, yb, yb + 2.2, i % 2 ? P.coRockD : P.coRock);
    }
    // 崖缘铺装：铺装板只到 z=46.5，墩顶（+0.5）在板外露出一大块深色顶
    // 面，俯瞰读成「深褐桌子」（v13 实锤）。盖一块与池台同高的铺装延伸
    // 板把墩顶收进石灰华色——读法回到 como 语义：铺装一直铺到崖缘，
    // 缘外直落崖壁。
    bx(-16.0, 23.0, 46.0, 62.0, deckY + 0.35, deckY + 1.1, P.coDeck);
    // 池台→草坪的大台阶（布局 STAIRS[0]，6 级阶梯剖面）
    {
      const stN = 6, stZ0 = 19.0, stZ1 = 26.0;
      const stY0 = yl(17.05), stY1 = yl(11.15);
      for (let i = 0; i < stN; i++) {
        const t0 = i / stN, t1 = (i + 1) / stN;
        bx(6.4, 8.9, stZ0 + (stZ1 - stZ0) * t0, stZ1,
          stY0 + (stY1 - stY0) * t1, stY0 + (stY1 - stY0) * t0, P.coStone);
      }
    }
    // 草坪→主屋平台的小台阶（布局 STAIRS[1]，3 级）
    for (let i = 0; i < 3; i++) {
      bx(10.2, 11.9, 2.0 - i * 1.7, -3.0,
        yl(17.05) + i * 0.93, yl(17.05) + (i + 1) * 0.93, P.coStone);
    }
    // （旧平台花园 / 树篱花坛 / 码头随经典别墅一起撤绘：现代语言的半岛
    // 别墅没有花园平台与栈桥，池台南缘之外就是崖壁直落的水。）
    // 柏树列：半岛台面点 3 棵 + 丘坡一圈，剪影收住「半岛上的现代别墅、
    // 身后柏树坡白城堡」的轮廓
    cypress(24, -18, 30, 3.0);
    cypress(30, 22, 26, 2.6);
    cypress(-2, -26, 34, 3.2);
    cypress(-30, -34, 34, 3.2);
    cypress(-36, -42, 26, 2.6);
    cypress(-44, -38, 38, 3.5);
    cypress(-30, 34, 30, 3.0);
    cypress(-38, 42, 24, 2.5);
    cypress(-46, 36, 36, 3.4);
    cypress(-52, 0, 40, 3.6);
    cypress(-44, 18, 22, 2.4);
    group.add(finish(B, MAT.v, 0, null));
    // 净空占位：丘顶（柏树坡，庄园落点区）+ 半岛别墅各一个保守圆柱罩。
    // 同 9.6，castleTopAt 是「脚下最高实体面」的唯一口径。walkR = 步行
    // 阻挡半径（别墅包络 + 几米，柏树列不挡路）。
    castleVolumes.push({
      x: CVILLA.x, z: CVILLA.z, r: 80, walkR: 55, top: deckY + 45,
    });
    {
      const pc = at(20, 3);
      castleVolumes.push({
        x: pc.x, z: pc.z, r: 95, walkR: 62, top: yl(34.6) + 1.5,
      });
    }
  }

  await markStage("9.8 丘顶白城堡");
  // ══ 9.8 丘顶白城堡 ═════════════════════════════════════════════
  // 新天鹅堡的第二个实例：庄园丘正后方的更高山头上，白墙塔楼群立在林线
  // 之上（城堡在山上、湖在山下——新天鹅堡与 Alpsee 的真实关系）。几何是
  // 9.6 西谷白城堡的 0.8 倍复刻（同一座城堡，两个世界各立一座），配色
  // 同本尊：石灰白墙 + 蓝灰锥顶。正面朝湖：从湖面、码头、别墅平台抬头，
  // 看到的都是城堡的正面。
  {
    const B = newBatch();
    const groundH = heightAt(CHILL.x, CHILL.z);
    // 正面朝湖心：从丘心指向 COMO
    const ry = Math.atan2(COMO.z - CHILL.z, COMO.x - CHILL.x);
    const fx = Math.cos(ry), fz = Math.sin(ry);
    const rx = -fz, rz = fx;
    const at = (f, r) => ({
      x: CHILL.x + fx * f + rx * r,
      z: CHILL.z + fz * f + rz * r,
    });
    // 白墙固定色（同 9.6：无 jit、不占随机序列）
    const wallC = P.trim;
    const roofC = P.roofBlue;
    // 坡顶 / 圆塔：与 9.6 同配方
    const gable = (x, y, z, w, d, rh, rc) => {
      const rh0 = rh;
      const half = w * 0.55;
      const slabL = Math.hypot(half, rh0);
      const tilt = Math.atan2(rh0, half);
      const th = Math.max(1.8, w * 0.045);
      setClass(CLS.roof);
      for (const s of [-1, 1]) {
        addGeo(B, UNIT_BOX, xf(
          x + fx * (half * 0.5) * s, y + rh0 * 0.5, z + fz * (half * 0.5) * s,
          0, ry, -s * tilt, slabL, th, d * 1.12,
        ), rc);
      }
      box(B, w * 0.06, w * 0.05, d * 1.16, x, y + rh0 + w * 0.025, z, ry,
        new THREE.Color(rc).multiplyScalar(0.84).getHex());
    };
    const tower = (x, y, z, r, h, coneH) => {
      setClass(CLS.stone);
      addGeo(B, cylGeo(r, r * 1.08, h, 12), xf(x, y + h / 2, z), wallC);
      box(B, r * 2.6, r * 0.35, r * 2.6, x, y + h + r * 0.175, z, ry, P.stoneCool);
      setClass(CLS.roof);
      addGeo(B, coneGeo(r * 1.28, coneH, 12), xf(x, y + h + r * 0.35 + coneH / 2, z),
        new THREE.Color(roofC).multiplyScalar(0.94).getHex());
      box(B, r * 0.08, h * 0.11, r * 0.08, x, y + h + r * 0.35 + coneH + h * 0.055, z, ry, P.barkDark);
    };
    // 台基：两层石座（比西谷小一档，标高照 9.7 的 13m）
    setClass(CLS.stone);
    {
      const p = at(6, 0);
      box(B, 114, 7, 70, p.x, groundH + 3.5, p.z, ry, P.stone);
      box(B, 95, 6, 57, p.x, groundH + 10, p.z, ry, P.stoneCool);
    }
    const y0 = groundH + 13;   // 一层台面标高
    // 主楼（后排中央，Palas）+ 双坡顶
    {
      const p = at(-16, 0);
      setClass(CLS.stone);
      box(B, 54, 30, 27, p.x, y0 + 15, p.z, ry, wallC);
      gable(p.x, y0 + 30, p.z, 54, 27, 10.2, roofC);
    }
    // 高塔（主楼左侧角上，全城堡最高点——北塔）
    {
      const p = at(-22, -31);
      tower(p.x, y0 - 2.5, p.z, 8.4, 54, 20);
    }
    // 副塔（主楼右侧角上，矮一截——南塔）
    {
      const p = at(-11, 30);
      tower(p.x, y0 - 2, p.z, 6.2, 37, 15);
    }
    // 中翼（向前伸出）
    {
      const p = at(19, 6);
      setClass(CLS.stone);
      box(B, 35, 19, 19, p.x, y0 + 9.5, p.z, ry, wallC);
      gable(p.x, y0 + 19, p.z, 35, 19, 7.4, roofC);
    }
    // 前楼（最靠湖的一排）+ 门楼塔
    {
      const p = at(43, -2);
      setClass(CLS.stone);
      box(B, 30, 15, 16, p.x, y0 - 4 + 7.5, p.z, ry, wallC);
      gable(p.x, y0 - 4 + 15, p.z, 30, 16, 6.8, roofC);
      const q = at(43, -16);
      tower(q.x, y0 - 6, q.z, 4.9, 25, 12);
    }
    group.add(finish(B, MAT.v, 0, null));
    // 净空占位：一个保守圆柱罩住城堡群（顶取高塔尖 + 杆）。同 9.6/9.7。
    // walkR = 步行阻挡半径（0.8 倍城堡的实际包络 + 几米）。
    castleVolumes.push({
      x: CHILL.x, z: CHILL.z, r: 85, walkR: 56,
      top: y0 - 2.5 + 54 + 8.4 * 0.35 + 20 + 54 * 0.11 + 2,
    });
  }

  await markStage("10. 田埂与树篱");
  // ══ 10. 田埂与树篱 ══════════════════════════════════════════════
  // 田块的颜色已经写进地形顶点色（见 fieldAt），这里只补「有厚度」的那一层：
  // 沿地界立矮树篱。飞机视角下树篱有影子、有起伏，拼布才不是一张贴图。
  //
  // 做法换了三次才定：一开始按 13.5m 分段摆长方体，屏幕上永远是**一串绿虚线**。
  // 原因不是间距——是长方体是直的，地形是弯的：每段只有 downhill 那一小截
  // 露在坡面之外，其余全埋进地里，于是「连续的一排」被地形啃成了虚线。
  // 加长、加高都救不回来（加高只让露出的那截更粗）。
  // 现在按 8m 采样地形，生成**贴地的矮墙**（顶面 + 两侧面）：
  // 每一段都重新落在高度场上，弯的地方跟着弯，缝就没了。
  {
    const B = newBatch();
    // 通用：把折线抬成一条贴地矮墙。top/side/edge 三种顶点色按面分开，
    // 顶面亮、侧面暗——飞机视角看到的主要是顶面和朝镜头那侧，
    // 这一对明暗就是「有厚度」的全部。
    const wall = (pts, halfW, hFn, cTop, cSide) => {
      const rows = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const nx = pts[Math.min(i + 1, pts.length - 1)];
        const pv = pts[Math.max(i - 1, 0)];
        let tx = nx.x - pv.x, tz = nx.z - pv.z;
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl; tz /= tl;
        const h = hFn(p.x, p.z);
        const lx2 = p.x + tz * halfW, lz2 = p.z - tx * halfW;
        const rx2 = p.x - tz * halfW, rz2 = p.z + tx * halfW;
        const yl = heightAt(lx2, lz2), yr = heightAt(rx2, rz2);
        rows.push({
          lb: { x: lx2, y: yl - 1.2, z: lz2 },
          rb: { x: rx2, y: yr - 1.2, z: rz2 },
          lt: { x: lx2, y: yl + h, z: lz2 },
          rt: { x: rx2, y: yr + h, z: rz2 },
        });
      }
      const tri = (a, b, c2, col) => {
        let ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
        let vx = c2.x - a.x, vy = c2.y - a.y, vz = c2.z - a.z;
        let nx2 = uy * vz - uz * vy, ny2 = uz * vx - ux * vz, nz2 = ux * vy - uy * vx;
        if (ny2 < 0 && col === cTop) {         // 顶面永远朝上
          const t = b; b = c2; c2 = t;
          ux = b.x - a.x; uy = b.y - a.y; uz = b.z - a.z;
          vx = c2.x - a.x; vy = c2.y - a.y; vz = c2.z - a.z;
          nx2 = uy * vz - uz * vy; ny2 = uz * vx - ux * vz; nz2 = ux * vy - uy * vx;
        }
        const nl = Math.hypot(nx2, ny2, nz2) || 1;
        for (const p of [a, b, c2]) {
          B.pos.push3(p.x, p.y, p.z);
          B.nor.push3(qn8(nx2 / nl), qn8(ny2 / nl), qn8(nz2 / nl));
          B.col.push3(q8(col.r), q8(col.g), q8(col.b));
          B.cls.push1(CLS.foliage);
        }
      };
      const quad = (a, b, c2, d, col) => { tri(a, b, c2, col); tri(a, c2, d, col); };
      for (let i = 1; i < rows.length; i++) {
        const A = rows[i - 1], C = rows[i];
        quad(A.lt, A.rt, C.rt, C.lt, cTop);     // 顶
        quad(A.lb, A.lt, C.lt, C.lb, cSide);    // 左侧
        quad(A.rt, A.rb, C.rb, C.rt, cSide);    // 右侧
      }
    };

    // 顶面高度：2.0~3.5m 的连续起伏。用噪声而不是逐段随机——
    // 逐段随机会让顶面变成一排台阶，连续噪声才是「一路伸展过去的树篱」。
    const hedgeH = (x, z) => 1.5 + vnoise(x * 0.045 + 3.1, z * 0.045 - 1.7) * 1.1;
    const N = Math.ceil(2400 / FCELL);
    const tmp = {};
    const pts = [];
    for (let gx = -N; gx <= N; gx++) {
      for (let gz = -N; gz <= N; gz++) {
        const c = fieldCell(gx, gz, tmp);
        const r = Math.hypot(c.cx, c.cz);
        if (r < 240 || r > 2400) continue;
        // 与地形色同一套掩码，否则树篱会跑进林子和陡坡
        const fm = clamp((fbm(c.cx * 0.0013 + 9.4, c.cz * 0.0013 - 3.1, 3) - 0.55) * 4.6, 0, 1);
        if (fm > 0.42) continue;
        const hh = heightAt(c.cx, c.cz);
        if (hh < 14 || hh > 215) continue;
        if (hash2(gx * 13 + 7, gz * 17 + 3) > 0.60) continue;
        const cos = Math.cos(c.ang), sin = Math.sin(c.ang);
        const cTop = new THREE.Color(jit(P.hedge, 0.26));
        const cSide = cTop.clone().multiplyScalar(0.72);
        // 四条边各自 26% 概率不立：留出敞口与机耕道，拼布不会成一张规整的网
        const edges = [
          { lz: -0.5, ax: 1, len: c.w }, { lz: 0.5, ax: 1, len: c.w },
          { lx: -0.5, ax: 0, len: c.d }, { lx: 0.5, ax: 0, len: c.d },
        ];
        for (let e = 0; e < 4; e++) {
          if (hash2(gx * 31 + e * 7, gz * 17 + 5) < 0.44) continue;
          const ed = edges[e];
          const bx0 = ed.ax ? c.cx + sin * ed.lz * c.d : c.cx + cos * ed.lx * c.w;
          const bz0 = ed.ax ? c.cz + cos * ed.lz * c.d : c.cz - sin * ed.lx * c.w;
          const dx = ed.ax ? cos : sin, dz = ed.ax ? -sin : cos;
          // 8m 一采样：地形起伏的特征波长在 20m 以上，这个密度足够贴地
          const segN = Math.max(4, Math.round(ed.len / 8));
          pts.length = 0;
          for (let k = 0; k <= segN; k++) {
            const off = (k / segN - 0.5) * ed.len;
            const x = bx0 + dx * off, z = bz0 + dz * off;
            // 树篱线穿过庄园边界时在边界处断开，不整条丢弃
            if (estateAt(x, z) > 0) {
              if (pts.length > 2) wall(pts.slice(), 1.2, hedgeH, cTop, cSide);
              pts.length = 0;
              continue;
            }
            // 偶发缺口：树篱不该像用尺子画的，一处缺口就是一处院门
            if (k > 0 && k < segN && hash2(k * 13 + gx + e * 5, gz) < 0.05) {
              if (pts.length > 2) wall(pts.slice(), 1.2, hedgeH, cTop, cSide);
              pts.length = 0;
              continue;
            }
            pts.push({ x, z });
          }
          if (pts.length > 2) wall(pts.slice(), 1.5, hedgeH, cTop, cSide);
        }
      }
    }
    const m = finish(B, MAT.v, 0, null);
    m.receiveShadow = true;
    group.add(m);
  }

  await markStage("10.5 土路");
  // ══ 10.5 土路 ══════════════════════════════════════════════════
  // 从空中看，乡村的可读性有一半来自路网：田块是色块，路是把色块串起来的线，
  // 人的眼睛会顺着路把整片地读出「这里有人住」。
  // 做成贴地窄带而不是顶点色——地形网格 12m 一格，7m 宽的路写进顶点色就是
  // 一串虚线；窄带自己采样高度场，边缘干净，还能做车辙。
  {
    const B = newBatch();
    const cRoad = new THREE.Color(P.road);
    const cEdge = new THREE.Color(P.roadEdge);
    const HALF = 3.6;          // 半宽；乡道 7m，跑得下两辆马车
    const LIFT = 0.85;         // 离地高度：解析高度场与地形网格差 ~0.5m，抬不够会穿插
    // 一段路：给二维折线，生成「左缘 / 中线 / 右缘」三列顶点。
    // 三列是为了车辙：中线压实得亮，两侧压暗；三列法线全靠高度场差分求。
    // 直接往非索引批次里塞三角形——finish() 只认 pos/nor/col/cls 四列。
    const ribbon = (pts, halfW = HALF, tint = 1) => {
      const row = [];          // 每个采样点一行三列：{x,y,z,r,g,b}
      const rows = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (heightAt(p.x, p.z) < 3) { rows.push(null); continue; }  // 水面上不铺路
        const nx = pts[Math.min(i + 1, pts.length - 1)];
        const pv = pts[Math.max(i - 1, 0)];
        let tx = nx.x - pv.x, tz = nx.z - pv.z;
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl; tz /= tl;
        // 路口收边：两端各收 28%，接缝不会出现一个方头
        const w = halfW * (i === 0 || i === pts.length - 1 ? 0.72 : 1);
        row.length = 0;
        for (const s of [-1, 0, 1]) {
          const x = p.x - tz * s * w, z = p.z + tx * s * w;
          const v = (s === 0 ? 1.0 : 0.86) * (0.94 + vnoise(x * 0.06, z * 0.06) * 0.12) * tint;
          _c2.copy(s === 0 ? cRoad : cEdge).multiplyScalar(v);
          row.push({ x, y: heightAt(x, z) + LIFT, z, r: _c2.r, g: _c2.g, b: _c2.b });
        }
        rows.push(row.slice());
      }
      const tri = (a, b, c) => {
        // 由三点求面法线。绕序必须自己确认：极坐标那边写反一次，
        // 整片地面就被背面剔除成「只剩水」。这里直接按法线的 y 分量兜底——
        // 朝下的三角形把 b/c 换过来，路永远不会消失。
        let ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
        let vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
        let nx2 = uy * vz - uz * vy, ny2 = uz * vx - ux * vz, nz2 = ux * vy - uy * vx;
        if (ny2 < 0) {
          const t = b; b = c; c = t;
          ux = b.x - a.x; uy = b.y - a.y; uz = b.z - a.z;
          vx = c.x - a.x; vy = c.y - a.y; vz = c.z - a.z;
          nx2 = uy * vz - uz * vy; ny2 = uz * vx - ux * vz; nz2 = ux * vy - uy * vx;
        }
        const nl = Math.hypot(nx2, ny2, nz2) || 1;
        nx2 /= nl; ny2 /= nl; nz2 /= nl;
        for (const p of [a, b, c]) {
          B.pos.push3(p.x, p.y, p.z);
          B.nor.push3(qn8(nx2), qn8(ny2), qn8(nz2));
          B.col.push3(q8(p.r), q8(p.g), q8(p.b));
          B.cls.push1(CLS.ground);
        }
      };
      for (let i = 1; i < rows.length; i++) {
        const A = rows[i - 1], C = rows[i];
        if (!A || !C) continue;
        for (let s = 0; s < 2; s++) {
          tri(A[s], C[s], A[s + 1]);
          tri(A[s + 1], C[s], C[s + 1]);
        }
      }
    };
    // 环镇路：绕山脚一圈，半径带一点摆，不然是一道圆规画的圈
    {
      const pts = [];
      for (let i = 0; i <= 150; i++) {
        const a = (i / 150) * TAU;
        const r = 392 + Math.sin(a * 3.1 + 1.2) * 26 + Math.sin(a * 7.3) * 11;
        pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
      }
      ribbon(pts, 4.0, 1.0);
    }
    // 城门道：从城门（45°）盘下来接环镇路，再顺着山脚往田里伸。
    // 这一条是近景唯一的路——没有它，城堡脚下就是一片没有出入口的草坪。
    {
      const pts = [];
      for (let i = 0; i <= 96; i++) {
        const t = i / 96;
        const r = 158 + Math.pow(t, 1.25) * 1180;
        // 下坡段绕一下（之字），出山脚之后才拉直
        const a = Math.PI * 0.25 + Math.sin(t * Math.PI * 1.15) * 0.24 * (1 - t * 0.45);
        pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
      }
      ribbon(pts, 3.2, 1.0);
    }
    // 出山的四条乡道：从环镇路向外扭着走，穿过农田到 2.6km
    const RADIALS = [0.35, 2.02, 3.55, 5.28];
    for (let ri = 0; ri < RADIALS.length; ri++) {
      const a0 = RADIALS[ri];
      const pts = [];
      for (let i = 0; i <= 78; i++) {
        const t = i / 78;
        const r = 360 + t * 2280;
        // 方位角随半径缓慢漂：路是顺地形绕的，不是直线
        const a = a0 + Math.sin(t * 3.4 + ri * 1.7) * 0.10 + t * (ri % 2 ? 0.12 : -0.09);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        pts.push({ x, z });
      }
      ribbon(pts, 3.5, 0.97);
    }
    // 两条田间断头路：只连到湖边和林缘，用来把中景的田块切开
    const CUTS = [
      [{ r: 700, a: 1.15 }, { r: 1250, a: 1.35 }, { r: 1780, a: 1.28 }, { r: 2150, a: 1.5 }],
      [{ r: 820, a: 4.4 }, { r: 1300, a: 4.15 }, { r: 1750, a: 4.3 }, { r: 2200, a: 4.05 }],
    ];
    for (const cut of CUTS) {
      const pts = [];
      for (let i = 0; i < cut.length - 1; i++) {
        const A = cut[i], Bp = cut[i + 1];
        for (let k = 0; k < 14; k++) {
          const t = k / 14;
          const r = A.r + (Bp.r - A.r) * t;
          const a = A.a + (Bp.a - A.a) * t + Math.sin(t * Math.PI) * 0.06;
          pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
        }
      }
      ribbon(pts, 3.0, 0.95);
    }
    const m = finish(B, MAT.v, 0, null);
    m.receiveShadow = true;
    m.castShadow = false;
    group.add(m);
  }

  await markStage("10.6 山坡杂景");
  // ══ 10.6 山坡杂景 ══════════════════════════════════════════════
  // 城堡脚下的坡面上撒灌木、石头与草垛。近景里这几百个小东西是
  // 「地面不是一张绿纸」的关键：它们有影子、有高低、有颜色差，
  // 眼睛立刻知道脚下是有尺度的实地。
  {
    const B = newBatch();
    const ICO = new THREE.IcosahedronGeometry(1, 0);
    const cBushA = new THREE.Color(0x4f7f3c), cBushB = new THREE.Color(0x3f6a34);
    const cBushC = new THREE.Color(0x648f45);
    const cRock = new THREE.Color(0x9a8f7d), cRockD = new THREE.Color(0x7b7263);
    for (let i = 0; i < 520; i++) {
      const a = vrng.range(0, TAU);
      const rad = 158 + Math.pow(vrng.range(0, 1), 0.85) * 560;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = heightAt(x, z);
      if (y < 12) continue;
      const r = vrng.range(0, 1);
      if (r < 0.74) {
        // 灌木：压扁的二十面体，贴地长；带一点随机倾角，不然像一排棋子
        const s = vrng.range(1.8, 4.4);
        const bx = vrng.range(0, 1);
        const col = bx < 0.4 ? cBushA : bx < 0.75 ? cBushB : cBushC;
        const mul = vrng.range(0.86, 1.14);
        const rx = vrng.range(-0.14, 0.14), ry = vrng.range(0, TAU), rz = vrng.range(-0.14, 0.14);
        const sy = s * vrng.range(0.62, 0.86);
        _c2.copy(col).multiplyScalar(mul);
        // 庄园轮廓内不撒灌木
        if (estateAt(x, z) > 0) continue;
        setClass(CLS.foliage);
        addGeo(B, ICO, xf(x, y + s * 0.52, z, rx, ry, rz, s, sy, s), _c2.getHex());
      } else {
        // 石头：小的多、大的少，露一半埋一半
        const s = vrng.range(0.9, 3.0);
        const col = vrng.chance(0.5) ? cRock : cRockD;
        const mul = vrng.range(0.9, 1.1);
        const rx = vrng.range(0, TAU), ry = vrng.range(0, TAU), rz = vrng.range(0, TAU);
        const sy = s * vrng.range(0.55, 0.9), sz = s * vrng.range(0.8, 1.2);
        _c2.copy(col).multiplyScalar(mul);
        // 庄园轮廓内不撒石头
        if (estateAt(x, z) > 0) continue;
        setClass(CLS.stone);
        addGeo(B, ICO, xf(x, y + s * 0.26, z, rx, ry, rz, s, sy, sz), _c2.getHex());
      }
    }
    // 干草垛：圆柱 + 圆锥顶，麦收之后山坡上最显眼的暖色点
    for (let i = 0; i < 34; i++) {
      const a = vrng.range(0, TAU);
      const rad = vrng.range(210, 660);
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = heightAt(x, z);
      if (y < 14) continue;
      const rr = vrng.range(2.6, 4.2), hh = vrng.range(3.4, 5.6);
      const mul = vrng.range(0.92, 1.08);
      _c2.set(P.hayStack).multiplyScalar(mul);
      // 庄园轮廓内不放草垛
      if (estateAt(x, z) > 0) continue;
      setClass(CLS.ground);
      addGeo(B, cylGeo(rr, rr * 0.96, hh, 12), xf(x, y + hh * 0.5, z), _c2.getHex());
      addGeo(B, coneGeo(rr * 1.12, rr * 1.5, 12), xf(x, y + hh + rr * 0.72, z), _c2.getHex());
    }
    setClass(CLS.ground);
    const m = finish(B, MAT.v, 0, null);
    group.add(m);
  }

  await markStage("11. 森林");
  // ══ 11. 森林 ══════════════════════════════════════════════════
  // 四种树模板，几千棵按簇播撒。
  // 树冠读成「一串绿气球」的原因是两处，分开治：
  // ① 每个瓣都是标准球面，叠多少个，剪影仍是几段圆弧相切——顶点得按噪声推出球面；
  // ② 明暗是逐瓣烤的，六个瓣就有六条亮带，各亮各的。
  //    改成整冠共用一个光照模型（顶亮底暗），冠才是一个整体而不是一串球。
  {
    const crownGeo = (s, hex, rr, det = 1) => {
      const g = new THREE.IcosahedronGeometry(s, det);
      const p = g.attributes.position, nrm = g.attributes.normal;
      const col = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      // det=0（20 面/瓣）时顶点太少，同样的 ±17% 半径扰动会撑出尖角多面体；
      // 噪幅收到 0.24，剪影才回得去「球」。det≥1 顶点密，原幅度照样是鼓包。
      const amp = det === 0 ? 0.24 : 0.34;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const l = Math.hypot(x, y, z) || 1;
        // 两个平面噪声拼成准 3D：叶簇是「鼓包」，不是棱面。
        // 频率压到 1.1 左右——再高就成了花菜（一层细密的小疙瘩），
        // 吉卜力的冠是「几个大团」。
        const n = fbm(x / s * 1.1 + 21.3, z / s * 1.1 - 8.1, 2) * 0.62
                + fbm(y / s * 1.2 - 5.7, x / s * 1.2 + 13.9, 2) * 0.38;
        const k = s * (1 + (n - 0.5) * amp);
        const px = (x / l) * k, py = (y / l) * k * 0.94, pz = (z / l) * k;
        p.setXYZ(i, px, py, pz);
        // 平滑法线：二十面体是非索引几何，原生法线是**面法线**（flat），
        // 一瓣冠就是二十块各朝一边的平片——低面数时棱角特别硬，这也是
        // 「树变不圆了」的一半。改成径向法线后每瓣是一个光滑球，明暗随
        // 鼓包起伏，面数一点没多。y 轴压扁 0.94，法线按椭球的取法除回来。
        const nx = px, ny = py / 0.8836, nz = pz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nrm.setXYZ(i, nx / nl, ny / nl, nz / nl);
        c.setHex(hex).multiplyScalar(rr.range(0.93, 1.07));
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      // RNG 补位：全场只有这一条流，而顶点数随 det 变（det=0 60 个 / det=1
      // 240 个 / det=2 540 个），rr 的抽取次数也就跟着变——整片森林会重掷，
      // 布局一变，「换了 det 所以变快」就分不清是不是撞上了更好的构图。
      // 补到 240 次（det=1 的顶点数），换档时下游序列一格不挪。
      // 现在桌面 det=1（抽 240）、手机 det=0（抽 60 + 补 180）——两边抽数
      // 相同，所以「Mac 树更圆」不是换了一套森林，而是同一座森林换了冠瓣。
      for (let i = p.count; i < 240; i++) rr.range(0.93, 1.07);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g;
    };

    // 整冠烤一次明暗。模板是几千棵共用的，实例只能靠 yaw 和明度抖动区分，
    // 所以竖向是主力（一冠只有一条「上亮下暗」），横向只留一点点——
    // 实例随机转向，横向给大了会有一半的树「背着太阳亮」。
    const crownShade = new THREE.Color(0x33506b); // 冷影，和全场暖阳冷影同一套
    const shadeCrown = (geo) => {
      const p = geo.attributes.position, nr = geo.attributes.normal, col = geo.attributes.color;
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const cx = (bb.min.x + bb.max.x) * 0.5;
      const cz = (bb.min.z + bb.max.z) * 0.5;
      const cy = bb.min.y + (bb.max.y - bb.min.y) * 0.55;
      const span = Math.max(1, bb.max.y - bb.min.y);
      const midY = bb.min.y + span * 0.5;
      // 缝隙 AO：离冠心越近的顶点越是被别的瓣压在里侧，那是两团之间的暗沟。
      // 没有它，几个亮瓣挤在一起会糊成一片平的绿；有了它才有「团与团之间」。
      let maxR = 1;
      for (let i = 0; i < p.count; i++) {
        const r = Math.hypot(p.getX(i) - cx, p.getY(i) - midY, p.getZ(i) - cz);
        if (r > maxR) maxR = r;
      }
      const c = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const t = clamp((p.getY(i) - bb.min.y) / span, 0, 1);
        // 「朝上度」：法线的 y 分量。它绕竖轴旋转不变，所以随机转向的实例都不会
        // 背着太阳亮；同时每个鼓包的上表面自然亮、侧面自然暗——顶视才看得出体积。
        const up = clamp(nr.getY(i) * 0.5 + 0.5, 0, 1);
        const dx = p.getX(i) - cx, dy = p.getY(i) - cy, dz = p.getZ(i) - cz;
        const l = Math.hypot(dx, dy, dz) || 1;
        const lit = clamp(0.5 + 0.6 * (dx * sunDir.x + dy * sunDir.y + dz * sunDir.z) / l, 0, 1);
        const rr = clamp((Math.hypot(dx, p.getY(i) - midY, dz) / maxR - 0.34) / 0.66, 0, 1);
        // 末尾那个系数是整幅的「不许进高光区」：叶色乘到亮部就被 filmic 压平了，
        // 冠里再怎么分明暗也看不见。压到中间调，明暗差才有地方显示。
        const v = (0.62 + 0.38 * t) * (0.66 + 0.42 * up) * (0.70 + 0.30 * rr)
                * (0.92 + 0.14 * lit) * 0.60;
        c.fromBufferAttribute(col, i).multiplyScalar(v);
        c.lerp(crownShade, (1 - lit) * 0.12 * (1 - t * 0.6)); // 背光掺一点空气色
        col.setXYZ(i, c.r, c.g, c.b);
      }
      col.needsUpdate = true;
      return geo;
    };

    const treeGeos = [];
    for (let v = 0; v < 4; v++) {
      const parts = [];
      // 树干压到 4~6：杆子留太长，一排树就是一堆「插着绿帽子的棍子」
      const trunkH = vrng.range(4.2, 6.4);
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(vrng.range(-1.2, 1.2), trunkH * 0.55, vrng.range(-1.2, 1.2)),
        new THREE.Vector3(vrng.range(-2.4, 2.4), trunkH, vrng.range(-2.4, 2.4)),
      ]);
      parts.push({ geo: taperTube(c, vrng.range(1.6, 2.4), 0.8, 6, 6, P.bark), cls: CLS.wood });
      const crownY = trunkH * 0.86;
      const leaf = [P.leafA, P.leafB, P.leafC, P.leafD, P.leafE];
      // 冠分层：底宽、中收、顶小。列 = [环半径, 层高, 瓣数, 压扁]。
      // 只叠一层的话，剪影永远是一坨；三层才读得出「有冠、有顶」。
      const TIERS = [
        [[10.4, 0, 5, 0.70], [7.2, 6.4, 3, 0.82], [4.2, 11.4, 1, 0.90]],                     // 圆墩大冠
        [[8.2, 0, 4, 0.66], [6.8, 5.2, 3, 0.78], [5.0, 10.4, 2, 0.86], [3.0, 15.4, 1, 0.92]], // 高瘦
        [[11.4, 0, 5, 0.74], [6.2, 4.8, 2, 0.86]],                                            // 低扁宽冠
        [[9.2, 0, 4, 0.68], [6.6, 5.6, 3, 0.80], [3.8, 10.2, 1, 0.88]],                       // 中冠
      ][v];
      const crownParts = [];
      for (const [rad, dy, n, flat] of TIERS) {
        const a0 = vrng.range(0, TAU);
        for (let b = 0; b < n; b++) {
          // 每层第一瓣压在正中，其余绕环；环半径也抖，免得摆成一圈等距的球
          const a = a0 + (b / n) * TAU + vrng.range(-0.4, 0.4);
          const rr = b === 0 ? rad * vrng.range(0, 0.3) : rad * vrng.range(0.6, 1.12);
          // 树冠做大：吉卜力的树是要「压过房子」的，冠幅小于屋顶就读成灌木。
          const s = rad * vrng.range(0.64, 0.88);
          crownParts.push({
            // 冠瓣细分按设备给（buildWorld 的 treeDet）：桌面 1、手机 0。
            // 这一档树占全场三角的大头，20 面/瓣（det=0）省下的 1.24M 面在
            // 手机上是 8ms，但桌面上三角本来就不是瓶颈——用户原话「Mac 上
            // 树还是不圆呀，手机可以不圆」：桌面分辨率高、看得清剪影，手机
            // 一冠不足一个指甲盖，棱角根本不可见。
            geo: crownGeo(s, leaf[Math.floor(vrng.range(0, 5))], vrng, treeDet),
            cls: CLS.foliage,
            m: xf(
              Math.cos(a) * rr,
              crownY + dy + vrng.range(-1.0, 1.0) - rr * 0.10,
              Math.sin(a) * rr,
              vrng.range(0, TAU), vrng.range(0, TAU), vrng.range(0, TAU),
              1, flat, 1,
            ),
          });
        }
      }
      parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage });
      treeGeos.push(template(parts));
    }

    // ── 近景树：另一档模板 ──────────────────────────────────────
    // r < 340 的树会被长焦拉近了看（「滚轮变焦看清村镇」是这条片子的硬需求）。
    // 远景那套「一根弯杆 + 几团冠」拉到十几米就露出本相：杆是杆、冠是冠，
    // 冠瓣还是一颗颗棱角球。近景另做：主干分叉出三四根支干顶进冠里，
    // 冠瓣细分抬一档、瓣数减少（大团比碎团更像树），冠型三分层不变。
    const treeGeosNear = [];
    for (let v = 0; v < 3; v++) {
      const parts = [];
      const trunkH = vrng.range(6.0, 8.4);
      const trunk = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(vrng.range(-0.9, 0.9), trunkH * 0.5, vrng.range(-0.9, 0.9)),
        new THREE.Vector3(vrng.range(-1.8, 1.8), trunkH, vrng.range(-1.8, 1.8)),
      ]);
      parts.push({ geo: taperTube(trunk, vrng.range(1.9, 2.5), 0.9, 7, 7, P.bark), cls: CLS.wood });
      // 支干从主干中上段长出去：起点必须在**主干曲线上取点**，
      // 否则枝干根部会悬在树干旁边，近看就是一根断枝。
      const nBr = vrng.int(3, 4);
      for (let b = 0; b < nBr; b++) {
        const p0 = trunk.getPointAt(vrng.range(0.40, 0.66));
        const a = (b / nBr) * TAU + vrng.range(-0.5, 0.5);
        const out = vrng.range(3.2, 5.6);
        const up = vrng.range(3.0, 5.0);
        const c = new THREE.CatmullRomCurve3([
          p0.clone(),
          new THREE.Vector3(p0.x + Math.cos(a) * out * 0.5, p0.y + up * 0.55, p0.z + Math.sin(a) * out * 0.5),
          new THREE.Vector3(p0.x + Math.cos(a) * out, p0.y + up, p0.z + Math.sin(a) * out),
        ]);
        parts.push({ geo: taperTube(c, vrng.range(0.80, 1.15), 0.24, 5, 5, P.bark), cls: CLS.wood });
      }
      const crownY = trunkH * 0.90;
      const leaf = [P.leafA, P.leafB, P.leafC, P.leafD, P.leafE];
      const crownParts = [];
      const TIERS = [
        [[8.6, 0, 4, 0.68], [5.4, 7.2, 3, 0.84], [2.8, 13.0, 1, 0.94]],
        [[10.2, 0, 4, 0.74], [6.0, 6.0, 2, 0.86]],
        [[7.4, 0, 3, 0.66], [5.6, 6.4, 3, 0.82], [3.4, 12.2, 1, 0.92]],
      ][v];
      for (const [rad, dy, n, flat] of TIERS) {
        const a0 = vrng.range(0, TAU);
        for (let b = 0; b < n; b++) {
          const a = a0 + (b / n) * TAU + vrng.range(-0.4, 0.4);
          const rr = b === 0 ? rad * vrng.range(0, 0.3) : rad * vrng.range(0.6, 1.12);
          const s = rad * vrng.range(0.64, 0.88);
          crownParts.push({
            geo: crownGeo(s, leaf[Math.floor(vrng.range(0, 5))], vrng, 2),
            cls: CLS.foliage,
            m: xf(
              Math.cos(a) * rr,
              crownY + dy + vrng.range(-1.0, 1.0) - rr * 0.10,
              Math.sin(a) * rr,
              vrng.range(0, TAU), vrng.range(0, TAU), vrng.range(0, TAU),
              1, flat, 1,
            ),
          });
        }
      }
      parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage });
      treeGeosNear.push(template(parts));
    }

    // 模板烘焙封装成函数：随机抽取全部走传入 rng，色板参数化。给西侧秋林
    // 烘第二套模板用（fork 子流 + 秋色板）——主世界的模板仍走上面的内联
    // 抽取（与序列定义锁定），互不引用对方的随机数。
    const bakeTrees = (rng, leafHexes) => {
      const far = [];
      for (let v = 0; v < 4; v++) {
        const parts = [];
        // 树干压到 4~6：杆子留太长，一排树就是一堆「插着绿帽子的棍子」
        const trunkH = rng.range(4.2, 6.4);
        const c = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(rng.range(-1.2, 1.2), trunkH * 0.55, rng.range(-1.2, 1.2)),
          new THREE.Vector3(rng.range(-2.4, 2.4), trunkH, rng.range(-2.4, 2.4)),
        ]);
        parts.push({ geo: taperTube(c, rng.range(1.6, 2.4), 0.8, 6, 6, P.bark), cls: CLS.wood });
        const crownY = trunkH * 0.86;
        const leaf = leafHexes;
        // 冠分层：底宽、中收、顶小。列 = [环半径, 层高, 瓣数, 压扁]。
        // 只叠一层的话，剪影永远是一坨；三层才读得出「有冠、有顶」。
        const TIERS = [
          [[10.4, 0, 5, 0.70], [7.2, 6.4, 3, 0.82], [4.2, 11.4, 1, 0.90]],                     // 圆墩大冠
          [[8.2, 0, 4, 0.66], [6.8, 5.2, 3, 0.78], [5.0, 10.4, 2, 0.86], [3.0, 15.4, 1, 0.92]], // 高瘦
          [[11.4, 0, 5, 0.74], [6.2, 4.8, 2, 0.86]],                                            // 低扁宽冠
          [[9.2, 0, 4, 0.68], [6.6, 5.6, 3, 0.80], [3.8, 10.2, 1, 0.88]],                       // 中冠
        ][v];
        const crownParts = [];
        for (const [rad, dy, n, flat] of TIERS) {
          const a0 = rng.range(0, TAU);
          for (let b = 0; b < n; b++) {
            // 每层第一瓣压在正中，其余绕环；环半径也抖，免得摆成一圈等距的球
            const a = a0 + (b / n) * TAU + rng.range(-0.4, 0.4);
            const rr = b === 0 ? rad * rng.range(0, 0.3) : rad * rng.range(0.6, 1.12);
            // 树冠做大：吉卜力的树是要「压过房子」的，冠幅小于屋顶就读成灌木。
            const s = rad * rng.range(0.64, 0.88);
            crownParts.push({
              geo: crownGeo(s, leaf[Math.floor(rng.range(0, 5))], rng),
              cls: CLS.foliage,
              m: xf(
                Math.cos(a) * rr,
                crownY + dy + rng.range(-1.0, 1.0) - rr * 0.10,
                Math.sin(a) * rr,
                rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU),
                1, flat, 1,
              ),
            });
          }
        }
        parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage });
        far.push(template(parts));
      }

      // ── 近景树：与主世界近景同一档（带枝干），只换叶色板 ─────────
      const near = [];
      for (let v = 0; v < 3; v++) {
        const parts = [];
        const trunkH = rng.range(6.0, 8.4);
        const trunk = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(rng.range(-0.9, 0.9), trunkH * 0.5, rng.range(-0.9, 0.9)),
          new THREE.Vector3(rng.range(-1.8, 1.8), trunkH, rng.range(-1.8, 1.8)),
        ]);
        parts.push({ geo: taperTube(trunk, rng.range(1.9, 2.5), 0.9, 7, 7, P.bark), cls: CLS.wood });
        // 支干从主干中上段长出去：起点必须在**主干曲线上取点**，
        // 否则枝干根部会悬在树干旁边，近看就是一根断枝。
        const nBr = rng.int(3, 4);
        for (let b = 0; b < nBr; b++) {
          const p0 = trunk.getPointAt(rng.range(0.40, 0.66));
          const a = (b / nBr) * TAU + rng.range(-0.5, 0.5);
          const out = rng.range(3.2, 5.6);
          const up = rng.range(3.0, 5.0);
          const c = new THREE.CatmullRomCurve3([
            p0.clone(),
            new THREE.Vector3(p0.x + Math.cos(a) * out * 0.5, p0.y + up * 0.55, p0.z + Math.sin(a) * out * 0.5),
            new THREE.Vector3(p0.x + Math.cos(a) * out, p0.y + up, p0.z + Math.sin(a) * out),
          ]);
          parts.push({ geo: taperTube(c, rng.range(0.80, 1.15), 0.24, 5, 5, P.bark), cls: CLS.wood });
        }
        const crownY = trunkH * 0.90;
        const leaf = leafHexes;
        const crownParts = [];
        const TIERS = [
          [[8.6, 0, 4, 0.68], [5.4, 7.2, 3, 0.84], [2.8, 13.0, 1, 0.94]],
          [[10.2, 0, 4, 0.74], [6.0, 6.0, 2, 0.86]],
          [[7.4, 0, 3, 0.66], [5.6, 6.4, 3, 0.82], [3.4, 12.2, 1, 0.92]],
        ][v];
        for (const [rad, dy, n, flat] of TIERS) {
          const a0 = rng.range(0, TAU);
          for (let b = 0; b < n; b++) {
            const a = a0 + (b / n) * TAU + rng.range(-0.4, 0.4);
            const rr = b === 0 ? rad * rng.range(0, 0.3) : rad * rng.range(0.6, 1.12);
            const s = rad * rng.range(0.64, 0.88);
            crownParts.push({
              geo: crownGeo(s, leaf[Math.floor(rng.range(0, 5))], rng, 2),
              cls: CLS.foliage,
              m: xf(
                Math.cos(a) * rr,
                crownY + dy + rng.range(-1.0, 1.0) - rr * 0.10,
                Math.sin(a) * rr,
                rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU),
                1, flat, 1,
              ),
            });
          }
        }
        parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage });
        near.push(template(parts));
      }
      return { far, near };
    };
    // 西侧秋林的模板：fork 子流 + 秋色板。烘在 stage 11 一起（同一批几何
    // 缓存），西侧树簇段用。
    const vrngAF = vrng.fork(5105);
    const { far: treeGeosAF, near: treeGeosAFNear } = bakeTrees(vrngAF,
      [P.leafF, P.leafG, P.leafH, P.leafI, P.leafJ]);

    // ── 远树简化档（r > 700m）──────────────────────────────────
    // 700m 外一棵树在画面上只有十几像素高，一朵冠就是几个色块，却还在画
    // 八团冠 + 六段杆。这一档只留「一根三段杆 + 两三团冠」，约七十面。
    //
    // 关键：这套模板用 **fork 出来的独立 RNG** 建，一次都不碰主流的抽取
    // 次数；选哪套也按坐标算、不抽 rng。所以位置/朝向/色相逐棵不变，只有
    // >700m 那批换了几何——变快了就是变快了，不会混进「撞上更好的构图」。
    const treeGeosFar2 = [];
    {
      const frng = rng.fork(9902);
      const leaf = [P.leafA, P.leafB, P.leafC, P.leafD, P.leafE];
      for (let v = 0; v < 2; v++) {
        const parts = [];
        const trunkH = frng.range(4.4, 6.2);
        const c = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(frng.range(-0.8, 0.8), trunkH * 0.55, frng.range(-0.8, 0.8)),
          new THREE.Vector3(frng.range(-1.4, 1.4), trunkH, frng.range(-1.4, 1.4)),
        ]);
        parts.push({ geo: taperTube(c, frng.range(1.7, 2.3), 0.7, 3, 4, P.bark), cls: CLS.wood });
        const crownParts = [];
        // 冠幅要对得上远景那套（环半径 10.4 / 7.2 / 4.2），否则远树会突然变小
        const N = v === 0 ? 3 : 2;
        const a0 = frng.range(0, TAU);
        for (let b = 0; b < N; b++) {
          const a = a0 + (b / N) * TAU + frng.range(-0.4, 0.4);
          const rr = b === 0 ? 0 : 6.6;
          const s = frng.range(7.0, 9.2);
          crownParts.push({
            geo: crownGeo(s, leaf[Math.floor(frng.range(0, 5))], frng, treeDet),
            cls: CLS.foliage,
            m: xf(
              Math.cos(a) * rr,
              trunkH * 0.86 + frng.range(-1.0, 1.0) - rr * 0.10,
              Math.sin(a) * rr,
              frng.range(0, TAU), frng.range(0, TAU), frng.range(0, TAU),
              1, 0.76, 1,
            ),
          });
        }
        parts.push({ geo: shadeCrown(template(crownParts)), cls: CLS.foliage });
        treeGeosFar2.push(template(parts));
      }
    }

    const B = cellBatch(500);
    // 树冠单独一批（描边粗一点，剪影更清楚）
    const L = newBatch();
    // 逐棵的色相偏移：林子要从黄绿摆到深蓝绿，一片全是同一个绿也假
    const treeTint = new THREE.Color();
    const TINT_WARM = new THREE.Color(0.86, 0.99, 0.90);
    const TINT_COOL = new THREE.Color(0.78, 0.96, 1.04);
    let count = 0;
    // pools/tints：另一套模板池（西侧秋林）。传了 pools，「近景」判据的中心
    // 也跟着 pools.cx/cz 走——r<340 贴脸看的那档模板对西谷同样必要。
    // 主世界调用不传（默认 null），判定中心=原点、绿板池，行为与原先逐位一致。
    const putTree = (x, z, sMul = 1, rng = vrng, pools = null, tints = null) => {
      const y = heightAt(x, z);
      if (y < 10) return;
      // 近处的树换用带枝干的近景模板；远处的仍用便宜的那一档
      const pcx = pools ? pools.cx : 0, pcz = pools ? pools.cz : 0;
      const near = (x - pcx) * (x - pcx) + (z - pcz) * (z - pcz) < 340 * 340;
      const pool = near ? (pools ? pools.near : treeGeosNear) : (pools ? pools.far : treeGeos);
      const g = pool[rng.int(0, pool.length - 1)];
      const s = rng.range(0.8, 1.5) * sMul * (near ? 1.05 : 1);
      const m = xf(x, y - 0.8, z, 0, rng.range(0, TAU), 0, s, s * rng.range(0.86, 1.16), s);
      treeTint.copy(tints ? tints[0] : TINT_COOL).lerp(tints ? tints[1] : TINT_WARM, rng.range(0, 1));
      const mul = rng.range(0.84, 1.12);
      if (estateAt(x, z) > 0) return;
      // （旧狗舍角的墙外排除圈已删——狗舍进院后 estateAt 的 12m 缓冲全覆盖，
      // 不再需要；判据若放回来也必须在所有 rng 抽取之后，不动主随机序列。）
      // 700m 外换简化几何。之前门槛压到过 340m，省 101k 面（≈0.65ms），但
      // 340–700m 是航线中景：那批树从 8 团冠缩成 2–3 团，剪影一眼就从圆墩
      // 变成了「一两颗球插根棍」。用户原话「树都砍成不是圆圆的了」，门槛回滚，
      // 这笔帧时间不要了。挑哪套按坐标算、不抽 rng——这里多抽一次就把下游
      // 整片森林挪位了；上面那些 vrng 抽取一个不少，位置/朝向/色相逐棵不变。
      // far2 简化档只按「距主世界原点」判定（pools=null 的主世界调用）。
      // 圈外世界（传 pools 的西秋林/北湖林）距原点 5km+，一律会被换成主
      // 世界绿叶简化几何——秋模板的橙红金就没了。它们只在玩家翻山进圈后
      // 才进视野，LOD 意义小：传 pools 的调用保持完整模板。
      const far2 = !pools && x * x + z * z > 700 * 700;
      const gUse = far2
        ? treeGeosFar2[Math.abs(Math.round(x * 13 + z * 7)) % treeGeosFar2.length]
        : g;
      addGeoVC(B, gUse, m, mul, treeTint);
      count++;
    };
    // 簇：往地形色里那片「林地深绿」上聚。随便撒的话，树会散在田中央，
    // 读起来像草地上摆了盆栽——树得连成片，才叫森林。
    const woodMask = (x, z) => fbm(x * 0.0013 + 9.4, z * 0.0013 - 3.1, 3) - 0.55;
    for (let ci = 0; ci < 110; ci++) {
      let cx = 0, cz = 0, best = -1;
      for (let k = 0; k < 4; k++) {
        const a = vrng.range(0, TAU);
        const rad = 240 + Math.pow(vrng.range(0, 1), 0.8) * 1550;
        const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
        const m = woodMask(x, z) + vrng.range(-0.05, 0.05);
        if (m > best) { best = m; cx = x; cz = z; }
      }
      if (heightAt(cx, cz) < 14) continue;
      const nTrees = vrng.int(10, 34);
      const spread = vrng.range(50, 130);
      for (let t = 0; t < nTrees; t++) {
        const ta = vrng.range(0, TAU);
        const tr = Math.pow(vrng.range(0, 1), 0.6) * spread;
        putTree(cx + Math.cos(ta) * tr, cz + Math.sin(ta) * tr);
      }
    }
    // 田边的树篱行：一排树沿地界站着，乡野的纵深全靠它们
    {
      const N = Math.ceil(1500 / FCELL);
      const tmp = {};
      for (let gx = -N; gx <= N; gx++) {
        for (let gz = -N; gz <= N; gz++) {
          if (hash2(gx * 19 + 3, gz * 23 + 11) > 0.34) continue;
          const c = fieldCell(gx, gz, tmp);
          // RNG 敏感：命中时整段跳过下面的 putTree（连同一串 vrng 抽取），
          // 会改变之后所有树与民居的序列。当前布局 205 个候选格 0 触发；
          // 改 SITE / FCELL 后必须重新复算。
          if (estateAt(c.cx, c.cz) > 0) continue;
          if (Math.hypot(c.cx, c.cz) > 1500) continue;
          if (woodMask(c.cx, c.cz) > 0.06) continue;
          const cos = Math.cos(c.ang), sin = Math.sin(c.ang);
          const seg = Math.max(2, Math.round(c.w / 34));
          for (const side of [-0.5, 0.5]) {
            for (let k = 0; k < seg; k++) {
              const lx = ((k + 0.5) / seg - 0.5) * c.w;
              const lz = side * c.d;
              putTree(c.cx + cos * lx + sin * lz, c.cz - sin * lx + cos * lz, 0.9);
            }
          }
        }
      }
    }
    // 零星孤树
    for (let i = 0; i < 260; i++) {
      const a = vrng.range(0, TAU);
      const rad = 230 + Math.pow(vrng.range(0, 1), 0.75) * 1750;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      putTree(x, z, vrng.range(0.7, 1.15));
    }
    // 谷地的树：山那头的林子是「几小片」，不是大森林——隐秘谷的密度感
    // 应该比主世界安静。6 簇绕谷心散开（垭口方向留出进谷的视线走廊），
    // 每簇 30 棵高斯散布，putTree 自带落水判断。随机走 vrngV 子流，
    // 不移位主世界的森林布局。
    {
      const vrngV = vrng.fork(5103);
      for (let cI = 0; cI < 6; cI++) {
        const ca = (cI / 6) * TAU + 0.55 + vrngV.range(-0.2, 0.2);
        const crd = vrngV.range(500, 1150);
        const cx = VALLEY.x + Math.cos(ca) * crd, cz = VALLEY.z + Math.sin(ca) * crd;
        const nT = vrngV.int(24, 38);
        for (let k = 0; k < nT; k++) {
          const gx = cx + vrngV.range(-130, 130) + vrngV.range(-60, 60);
          const gz = cz + vrngV.range(-130, 130) + vrngV.range(-60, 60);
          putTree(gx, gz, vrngV.range(0.75, 1.2), vrngV);
        }
      }
    }
    // 西侧秋林：满坡的橙红金。8 簇绕西谷散开（丘上不撒——城堡要立在秋色
    // 之上而非树冠之中），每簇 30~46 棵。走 fork(5106) 子流 + 秋模板池。
    {
      const vrngW = vrng.fork(5106);
      const AUTUMN_POOLS = { far: treeGeosAF, near: treeGeosAFNear, cx: WEST.x, cz: WEST.z };
      // 秋林的冷暖域：冷端往红里偏、暖端往金里偏——同一片林子里
      // 「这棵偏红、那棵偏金」的层次，与主世界绿林的冷暖对位相同。
      const AUTUMN_TINTS = [
        new THREE.Color(0.90, 0.82, 1.02),
        new THREE.Color(1.04, 0.96, 0.86),
      ];
      let placedC = 0, guard = 0;
      while (placedC < 12 && guard++ < 60) {
        const ca = (placedC / 12) * TAU + 0.3 + vrngW.range(-0.25, 0.25);
        const crd = vrngW.range(420, 1250);
        const cx = WEST.x + Math.cos(ca) * crd, cz = WEST.z + Math.sin(ca) * crd;
        if (Math.hypot(cx - WHILL.x, cz - WHILL.z) < 150) continue;   // 城堡平台不撒，丘坡可以有树
        const nT = vrngW.int(46, 72);
        for (let k = 0; k < nT; k++) {
          const gx = cx + vrngW.range(-150, 150) + vrngW.range(-80, 80);
          const gz = cz + vrngW.range(-150, 150) + vrngW.range(-80, 80);
          // 城堡→东脚落点带的视线走廊不撒树（簇中心排除圈外仍会散进树，落地镜头要见堡）
          if (gx > -5260 && gx < -4600 && Math.abs(gz - WHILL.z) < 240) continue;
          putTree(gx, gz, vrngW.range(0.95, 1.45), vrngW, AUTUMN_POOLS, AUTUMN_TINTS);
        }
        placedC++;
      }
    }
    // 北侧湖庄的树：中绿深绿的主色（科莫湖的山坡林）。8 簇绕湖心散开，
    // 庄园丘上不撒（别墅要立在草坪与柏树之间而非树冠之中），湖面树自动
    // 被 putTree 的落水判断跳过。走 fork(5108) 子流 + 主世界绿模板池。
    {
      const vrngC = vrng.fork(5108);
      const COMO_POOLS = { far: treeGeos, near: treeGeosNear, cx: COMO.x, cz: COMO.z };
      const DEEP_TINTS = [
        new THREE.Color(0.86, 0.98, 0.90),
        new THREE.Color(1.02, 1.05, 0.86),
      ];
      let placedC = 0, guard = 0;
      while (placedC < 8 && guard++ < 40) {
        const ca = (placedC / 8) * TAU + 0.75 + vrngC.range(-0.25, 0.25);
        const crd = vrngC.range(380, 1250);
        const cx = COMO.x + Math.cos(ca) * crd, cz = COMO.z + Math.sin(ca) * crd;
        if (Math.hypot(cx - CVILLA.x, cz - CVILLA.z) < 260) continue;   // 庄园丘与礁石半岛不撒（柏树归丘、半岛归别墅），湖畔可以有树
        if (Math.hypot(cx - CHILL.x, cz - CHILL.z) < 150) continue;   // 城堡平台不撒（同 9.6 西谷粒度），丘坡可以有树
        const nT = vrngC.int(40, 64);
        for (let k = 0; k < nT; k++) {
          const gx = cx + vrngC.range(-150, 150) + vrngC.range(-80, 80);
          const gz = cz + vrngC.range(-150, 150) + vrngC.range(-80, 80);
          // 城堡→湖畔落点带的视线走廊不撒树（同西谷粒度，落地镜头要见堡）
          if (gz > -6540 && gz < -6020 && Math.abs(gx - CHILL.x) < 240) continue;
          // 北岸落地机位（2026-11 探针实测落点 1014,-5346，侧扫产物）→ 城堡丘
          // 的视线带不撒树：鸟前景—湖中景—堡远景的构图带，不清则树冠挡死
          {
            const bdx = CHILL.x - 1014, bdz = CHILL.z + 5346;
            const bt = Math.max(0, Math.min(1, ((gx - 1014) * bdx + (gz + 5346) * bdz) / (bdx * bdx + bdz * bdz)));
            if (Math.hypot(gx - (1014 + bdx * bt), gz - (-5346 + bdz * bt)) < 250) continue;
          }
          putTree(gx, gz, vrngC.range(0.9, 1.4), vrngC, COMO_POOLS, DEEP_TINTS);
        }
        placedC++;
      }
    }
    // 树同理：描边壳会整体偏离，交给雾与色块分层
    // 分格后每格各自剔除、各自投阴影：主 pass 与阴影 pass 都只处理看得见的那些。
    group.add(finishCells(B, MAT.v, 0, null));
    // 注：树冠已在同一批次里（顶点色区分），L 留作扩展位

    // 城堡里那棵大树：拉普达式的城市之树
    const treeB = newBatch();
    const bx = -78, bz = 44;
    const by = KEEP_Y + 5;
    const trunk = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bx, by - 4, bz),
      new THREE.Vector3(bx + 4, by + 30, bz + 3),
      new THREE.Vector3(bx + 9, by + 62, bz + 6),
    ]);
    setClass(CLS.wood);
    addGeo(treeB, taperTube(trunk, 13, 5, 14, 14, P.bark), xf(0, 0, 0), null);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.4;
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(bx + Math.cos(a) * 4, by + 10, bz + Math.sin(a) * 4),
        new THREE.Vector3(bx + Math.cos(a) * 16, by + 2, bz + Math.sin(a) * 16),
        new THREE.Vector3(bx + Math.cos(a) * 30, by - 4, bz + Math.sin(a) * 30),
      ]);
      addGeo(treeB, taperTube(c, 5, 1.8, 7, 7, P.barkDark), xf(0, 0, 0), null);
    }
    const crown = new THREE.Vector3(bx + 9, by + 66, bz + 6);
    const bigCrown = [];
    for (let i = 0; i < 34; i++) {
      const a = vrng.range(0, TAU);
      const rr = Math.pow(vrng.range(0, 1), 0.6) * 40;
      const s = vrng.range(8, 15) * (1 - rr / 90);
      bigCrown.push({
        geo: crownGeo(s, [P.leafA, P.leafB, P.leafC, P.leafD][Math.floor(vrng.range(0, 4))], vrng),
        m: xf(crown.x + Math.cos(a) * rr, crown.y + vrng.range(-8, 14) - rr * 0.24, crown.z + Math.sin(a) * rr,
          vrng.range(0, 3), vrng.range(0, 3), 0, 1, 0.78, 1),
      });
    }
    // 这棵是能贴脸看的特写件，明暗更得是整冠一条线
    setClass(CLS.foliage);
    addGeo(treeB, shadeCrown(template(bigCrown)), xf(0, 0, 0), null);
    setClass(CLS.ground);
    group.add(finish(treeB, MAT.v, 1.006, outlineMat));
  }

  await markStage("12. 风车");
  // ══ 12. 风车 ══════════════════════════════════════════════════
  {
    setClass(CLS.stone);
    const B = newBatch();
    const spots = [[0.9, 720], [2.7, 1060], [4.4, 880], [5.6, 1420], [1.9, 1640]];
    for (const [a, rad] of spots) {
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = heightAt(x, z);
      if (y < 20) continue;
      const s = vrng.range(0.85, 1.15);
      const h = 30 * s;
      cyl(B, 4 * s, 6 * s, h, 12, x, y + h / 2 - 2, z, P.stone);
      cyl(B, 6.4 * s, 6.4 * s, 1.4, 12, x, y + h - 2.6, z, P.trim);
      addTiledRoof(B, x, z, y + h - 2, 6.4 * s, 8 * s, P.roofBlue, 5, 18);
      const rotor = new THREE.Group();
      rotor.position.set(x, y + h + 1.4 * s, z);
      rotor.rotation.y = -a;
      const hub = new THREE.Group();
      hub.position.set(0, 0, 5.6 * s);
      for (let i = 0; i < 4; i++) {
        const arm = new THREE.Group();
        arm.rotation.z = (i / 4) * TAU;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(1.9 * s, 13 * s, 0.55 * s), toon(P.trim));
        blade.position.y = 6.6 * s;
        blade.castShadow = true;
        arm.add(blade);
        hub.add(arm);
      }
      rotor.add(hub);
      group.add(rotor);
      windmills.push(hub);
    }
    // 风车撒到 r=1.6km，描边壳绕世界原点放大 1.005 在这里就是 8m 错位，
    // 会在地面上留下一片深蓝色薄板。这一批不描边。
    group.add(finish(B, MAT.v, 0, null));
    setClass(CLS.ground);
  }

  await markStage("13. 旗");
  // ══ 13. 旗 ════════════════════════════════════════════════════
  {
    const spots = [[0, keepTop + 2, 0, 1.25], [-150, KEEP_Y + 62, 0, 0.7], [150, KEEP_Y + 58, 0, 0.7]];
    for (const [x, y, z, s] of spots) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.42 * s, 0.42 * s, 26 * s, 8), toon(P.trim));
      pole.position.set(x, y + 13 * s, z);
      pole.castShadow = true;
      group.add(pole);
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(11 * s, 7 * s, 10, 4), MAT.flag);
      cloth.position.set(x + 5.6 * s, y + 20 * s, z);
      cloth.castShadow = false;
      group.add(cloth);
      flags.push({ mesh: cloth, base: cloth.position.clone(), phase: vrng.range(0, 6.28), s });
    }
  }

  await markStage("14. 湖边小屋与小码头");
  // ══ 14. 湖边小屋与小码头 ══════════════════════════════════════
  {
    const B = newBatch();
    // 沿湖岸找一块够平的地方
    for (let i = 0; i < 16; i++) {
      const a = vrng.range(0, TAU);
      const rad = vrng.range(680, 960);
      const x = LAKE.x + Math.cos(a) * rad, z = LAKE.z + Math.sin(a) * rad;
      const y = heightAt(x, z);
      if (y < 12 || y > 60) continue;
      addHouse(B, x, z, y - 0.6, a + vrng.range(-0.4, 0.4),
        vrng.range(9, 13), vrng.range(8, 11), vrng.range(8, 12), P.trim,
        vrng.chance(0.5) ? P.roof : P.roofBlue);
    }
    // 湖边的农舍离原点 2.5km，同样不能描边（见风车那条）
    group.add(finish(B, MAT.v, 0, null));
  }

  await markStage("12. 城堡庄园（Site C, 210°）");
  // ══ 12. 城堡庄园（Site C, 210°）═══════════════════════════════
  const H = {
    newBatch, addGeo, addGeoVC, box, xf, cyl, coneGeo, archGeo, finish,
    setClass, CLS, P, heightAt,
  };
  const estate = buildEstate({ H, MAT, outlineMat, rng });
  group.add(estate.group);

  // 城堡占位：脚下一带最高的建筑上表面（m）。main.js 拿它做两件事——
  // 飞行时把鸟抬到「建筑顶 + 净空」之上，俯冲时把下探深度收在屋顶之上。
  //
  // 庄园的建筑顶也并进这一个函数里（不另开一条查询路径）：castleTopAt 是
  // 「脚下最高实体面」的唯一口径，飞行净空、俯冲限位、落点判定、地面反照率
  // 全都读它，多开一条路就一定会有一处漏接。estate.topAt 在园外返回 -1e9。
  const castleTopAt = (x, z) => {
    let top = -1e9;
    for (const v of castleVolumes) {
      if (v.ring) {
        const d = Math.hypot(x, z);
        if (d >= v.ring[0] && d <= v.ring[1] && v.top > top) top = v.top;
      } else {
        const dx = x - v.x, dz = z - v.z;
        if (dx * dx + dz * dz <= v.r * v.r && v.top > top) top = v.top;
      }
    }
    const e = estate.topAt(x, z);
    return e > top ? e : top;
  };

  // 步行口径的城堡占位（main.js 的 walkBlocked / groundAt 读它）：圆柱类
  // 占位用 walkR（建筑实际包络 + 几米），没填的（主世界塔/环/主堡）退回
  // 净空 r——主世界的「被挡处」就是墙根，视觉成立，行为不变。ring（主世界
  // 院墙带）原样保留：那道墙本来就该挡人。estate 室内地坪不并进来：室内
  // 放行走的是 walkBlocked 里 estate.contains 那一条，与净空占位无关。
  const castleWalkAt = (x, z) => {
    let top = -1e9;
    for (const v of castleVolumes) {
      if (v.ring) {
        const d = Math.hypot(x, z);
        if (d >= v.ring[0] && d <= v.ring[1] && v.top > top) top = v.top;
      } else {
        const r = v.walkR ?? v.r;
        const dx = x - v.x, dz = z - v.z;
        if (dx * dx + dz * dz <= r * r && v.top > top) top = v.top;
      }
    }
    return top;
  };

  // ── 地面反照率（只给「主角脚下的反射色」用）───────────────────
  // 不参与渲染，也不追求精确：只回答「鸟底下这一片大概是什么颜色」。
  // 主角朝下的那一半吃到的是这层反光——飞过湖面偏青、掠过城堡偏沙、
  // 压过林梢偏深绿，同一个模型才会像「在这片天地里」而不是贴上去的。
  // 用的是地形顶点着色那套色，只是省掉了噪声细节（一帧只取一个点）。
  const _cForestB = new THREE.Color(0x43743c);
  const _cGrassB = new THREE.Color(P.meadowA);
  const _cDryB = new THREE.Color(0xb3b878);
  const _cSandB = new THREE.Color(P.sand);
  const _cRockB = new THREE.Color(P.rock);
  const _cWaterB = new THREE.Color(0x6ea6b0);
  const _cStoneB = new THREE.Color(0xe0d2b4);
  function bounceAt(x, z, out) {
    const y = heightAt(x, z);
    if (y < WATER_Y + 0.6) {
      out.copy(_cWaterB);
    } else if (castleTopAt(x, z) > y + 2) {
      out.copy(_cStoneB);                       // 城堡石墙、台面、塔身
    } else {
      out.copy(_cGrassB);
      const fm = forestAt(x, z);
      if (fm > 0) out.lerp(_cForestB, fm * 0.85);
      const farm = farmAt(x, z, 0.9, y);
      if (farm > 0.02) out.lerp(_cDryB, farm * 0.6);
      if (y > 120) out.lerp(_cRockB, smoothstep(y, 120, 160) * 0.5);
      if (y < 2.6) out.lerp(_cSandB, smoothstep(2.6, 0.3, y) * 0.5);
    }
    return out;
  }

  return {
    group,
    windmills,
    flags,
    uniforms: WU,       // main.js 每帧推进 uTime：云影与涟漪都靠它
    // 主角每帧推进（替代裸 copy）：uHero 跟随 + 拖尾落点记录/衰减。
    // 移动 ≥0.45m 记一个新点（权重 1.0），所有点每帧按 1.8s 半衰——
    // 走过的痕迹停留 ~2s 弹回；站立时不记新点，uHero 当前点单独
    // 保证脚边草持续分开。
    heroTick(pos, dt) {
      WU.uHero.value.copy(pos);
      const trail = WU.uHeroTrail.value;
      const decay = Math.pow(0.5, Math.max(dt, 0) / 1.8);
      for (let i = 0; i < trail.length; i++) trail[i].w *= decay;
      if (heroLast.distanceTo(pos) >= 0.45) {
        heroLast.copy(pos);
        let bi = 0, bw = Infinity;
        for (let i = 0; i < trail.length; i++) {
          if (trail[i].w < bw) { bw = trail[i].w; bi = i; }
        }
        trail[bi].set(pos.x, pos.y, pos.z, 1.0);
      }
    },
    waterY: WATER_Y,
    // 湖心坐标：开场「去某地」与飞行日志的地标表要它，别在别处抄一份。
    lake: LAKE,
    // 三个圈外世界的圆心：「去某地」的观赏环绕它们铺开，地标 x/z 就用圆心
    // （nearestRingPoint 的 canDrop 会自动筛掉湖面/丘顶建筑上空的点，
    //  把鸟落在环上那一段能站人的草地）。
    valley: VALLEY,     // 东湖村：谷地小镇 + 小湖
    valleyTown: VTOWN,  // 东湖村的小镇中心（「去东湖村」地标用它找环点）
    westhill: WHILL,    // 茜色谷：丘顶白城堡（正面朝垭口）
    como: COMO,         // 北汀湖庄：湖 + 庄园别墅 + 白城堡
    // 圈外地标的**落点锚**：nearestRingPoint 按锚点找最近能站人的环点，
    // 锚在哪一侧决定落在哪一侧——湖心/丘心当锚会落在丘顶背面或建筑占位边。
    // 北汀湖庄：南岸（主世界侧）——落地镜头朝湖，别墅群与白城堡在湖对岸；
    // 茜色谷：丘东 500m（垭口侧）——城堡正面朝东，落地仰看的是正面不是坡背。
    // face：落地机头的朝向目标（jumpToPlace 用）——锚点只管「落在哪一侧」，
    // 机头朝向由 face 定。圈外三个地标的 face 都指向丘心主景：环上挑出的
    // 环点可能在锚点的任一侧（westglow 环西端比锚更靠丘），不设 face 时
    // 机头朝锚=可能背对城堡，gEl 采样也跟着采反方向。
    // 北汀湖庄锚放北岸东北段干草坡（COMO.x+394, COMO.z+700）：锚在湖心正北
    // 时环点前方 12-45m 压水线，buildDropRoute 侧扫会把机头翻到背对主景的
    // 方向（headAz 117° 背湖背堡）——锚即 2026-11 探针实测落点，环点落在
    // 岸上干地，face 方向不触水，侧扫不触发，机头保持朝城堡丘。
    northShore: { x: COMO.x + 394, z: COMO.z + 700, face: { x: CHILL.x, z: CHILL.z } },
    westFront: { x: WHILL.x + 500, z: WHILL.z, face: { x: WHILL.x, z: WHILL.z } },
    // 北湖庄的丘顶白城堡（新天鹅堡第二个实例）的**落点锚位**：丘前草坡，
    // 正面正南方（城堡 ry 朝湖即朝南）——按它找环点命中丘前段，落地仰看
    // 正面。石造占位 r85 内的点 canDrop 会筛掉，不会落进城堡里。
    schloss: {
      x: CHILL.x,
      z: CHILL.z + 380,
      face: { x: CHILL.x, z: CHILL.z },
    },
    heightAt,
    // 院子草：{ mesh, bound }。顶点着色器在相机距离 > bound.far 时把整根草
    // 塌成退化三角形（画面上早就一个像素都不剩），但实例照样要过顶点着色器；
    // 拿 bound 里的圆盘在 CPU 侧判定「整片都不在塌缩带内」，整个 draw 跳过。
    yardGrass,
    // 院子草的现场建 / 拆（设置面板开关）。ensure 是幂等的：已经存在时直接返回。
    ensureYardGrass,
    dropYardGrass,
    // 院子里挡路的地物（井 / 马厩 / 草垛）：落地后走路用，别让鸟穿过去。
    yardBlocks,
    // 近山的解析剖面（圆锥近似，偏保守）：main.js 用它算「山体净空」，
    // heightAt 只管地形，这两层山是独立的网格，地形函数里查不到。
    ridgePeaks: nearPeaks,
    castleTopAt,
    castleWalkAt,
    estate,
    bounceAt,
    // 看点：既要在城堡塔尖，也要把山脚的镇子带进画面
    focus: new THREE.Vector3(0, KEEP_Y + 62, 0),
    peak: keepTop,
  };
}
