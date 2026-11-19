// 珊瑚丛布点的单一事实源：reef.js 建几何、seabed.js 烘地面接触阴影都读这里。
// 只产布点（位置/尺度/朝向/色板/形态），几何细节用各自的 rng，互不干扰。
import { mulberry32, fbm } from './rng.js?v=20261118f';
import { heightAt } from './seabed.js?v=20261118f';

const SEED = 7741;
export const PAL_KEYS = ['purple', 'pink', 'orange', 'amber', 'cream', 'violet', 'rose', 'olive', 'tan', 'teal'];
export const FORM_KEYS = ['staghorn', 'bushy', 'finger'];

// 近景：相机 (0.15,1.35,2.95) 看 (0.05,-0.18,-2.20)、FOV74 —— 底边地面交点 z≈1.4，
// 画面中心打在 z≈-1.9。丛必须从 z≈2 起铺，否则前景全是空沙（布点先算相机底边）。
const FG = [
  [-1.10, 0.10, 2.09, 0.4, 'rose', 'bushy'],
  [-2.20, -0.30, 2.43, 1.9, 'pink', 'bushy'],
  [0.30, 0.00, 1.97, 0.8, 'amber', 'bushy'],
  [1.30, -0.30, 2.17, 2.2, 'cream', 'staghorn'],
  [2.30, 0.10, 2.01, 1.1, 'amber', 'bushy'],
  [-2.80, -1.00, 2.25, 3.1, 'pink', 'bushy'],
  [-1.80, -1.10, 2.17, 2.0, 'violet', 'bushy'],
  [-1.05, 1.25, 3.30, 2.6, 'purple', 'staghorn'],   // hero 紫鹿角（画面中左，最大主体）
  [0.60, -1.20, 2.25, 1.5, 'orange', 'bushy'],
  [1.60, -1.50, 2.51, 0.5, 'cream', 'staghorn'],
  [2.80, -1.70, 2.17, 2.9, 'amber', 'staghorn'],
  [3.80, -2.20, 2.01, 1.2, 'cream', 'staghorn'],
  [-3.60, -2.00, 2.17, 0.6, 'rose', 'bushy'],
  [-2.60, -2.60, 2.01, 1.7, 'purple', 'bushy'],
  [-1.20, -2.60, 2.43, 2.5, 'pink', 'bushy'],
  [0.00, -2.80, 2.25, 1.0, 'orange', 'bushy'],
  [1.20, -3.10, 2.43, 2.8, 'violet', 'bushy'],
  [2.40, -3.60, 2.25, 0.35, 'amber', 'staghorn'],
  [-0.80, -4.20, 2.17, 1.7, 'purple', 'staghorn'],
  [0.80, -4.80, 2.25, 2.4, 'cream', 'staghorn'],
  [-2.40, -4.60, 2.01, 0.9, 'pink', 'bushy'],
  [2.00, -5.40, 2.17, 3.0, 'orange', 'bushy'],
  [-3.40, -5.20, 2.01, 1.3, 'violet', 'bushy'],
  [3.20, -6.20, 2.01, 2.1, 'amber', 'staghorn'],
  [0.40, -6.40, 2.17, 0.7, 'rose', 'bushy'],
  [-1.40, -6.80, 2.01, 2.6, 'purple', 'staghorn'],
  // 相机脚下前景（画面下缘的近丛，挡住空沙）
  [0.95, 1.55, 2.05, 1.4, 'pink', 'bushy'],
  [-1.70, 1.95, 2.20, 2.0, 'orange', 'bushy'],
  [-3.30, 1.05, 2.10, 2.6, 'violet', 'bushy'],
  [4.30, 1.75, 1.90, 1.1, 'rose', 'bushy'],
  [4.30, 0.65, 2.10, 2.2, 'pink', 'bushy'],
  [3.95, 1.95, 2.05, 0.6, 'cream', 'finger'],
  [1.35, 2.55, 2.30, 1.8, 'purple', 'bushy'],
  [1.55, 2.45, 1.95, 0.9, 'violet', 'bushy'],
  [-0.40, 2.60, 1.85, 2.4, 'rose', 'bushy'],
  // 中景补缝（z -2.5..-6 的空沙）
  [-4.90, -3.20, 2.10, 1.3, 'violet', 'bushy'],
  [4.70, -3.90, 2.05, 2.7, 'amber', 'bushy'],
  [-2.00, -3.70, 2.00, 0.6, 'cream', 'staghorn'],
  [3.60, -3.10, 2.15, 1.9, 'pink', 'bushy'],
  [-4.20, -4.80, 2.05, 2.2, 'orange', 'bushy'],
  [1.60, -4.30, 2.10, 0.4, 'violet', 'bushy'],
  [-0.20, -5.60, 2.00, 1.6, 'amber', 'staghorn'],
  [4.90, -5.80, 2.00, 0.9, 'purple', 'bushy'],
  [-4.80, -6.30, 2.00, 2.5, 'pink', 'bushy'],
  [2.20, -2.10, 1.85, 1.8, 'rose', 'bushy'],
  [-1.40, -2.20, 1.80, 3.0, 'amber', 'bushy'],
  [4.10, -2.60, 1.75, 0.7, 'violet', 'bushy'],
  [-4.60, -2.30, 1.80, 1.5, 'orange', 'bushy'],
  [0.90, -3.40, 1.75, 2.2, 'cream', 'finger'],
  // v46 暴露的中景裸沙（画面中部/中左）补植
  [-1.30, -2.55, 2.35, 2.8, 'teal', 'bushy'],
  [0.35, -3.05, 2.30, 1.4, 'tan', 'bushy'],
  [-2.90, -1.55, 2.20, 0.3, 'olive', 'bushy'],
  [2.05, -1.85, 2.15, 2.0, 'pink', 'bushy'],
  [-0.35, -1.30, 2.20, 1.1, 'violet', 'bushy'],
  [1.15, -0.55, 2.10, 2.6, 'olive', 'finger'],
  [-2.35, -0.35, 2.15, 0.8, 'tan', 'bushy'],
  [3.55, -1.35, 2.05, 1.6, 'teal', 'bushy'],
  // 正前方视线通道补植（参考图中央没有大空地；只留右下白沙道）
  [-0.90, -1.90, 2.60, 1.3, 'orange', 'bushy'],
  [0.60, -2.50, 2.70, 2.1, 'amber', 'bushy'],
  [-1.70, -3.40, 2.45, 0.6, 'cream', 'finger'],
  [0.20, -4.30, 2.60, 1.8, 'pink', 'bushy'],
  [-0.50, -5.30, 2.55, 2.7, 'violet', 'bushy'],
  [1.50, -5.90, 2.50, 0.9, 'rose', 'bushy'],
  [-2.30, -4.90, 2.40, 1.5, 'amber', 'finger'],
  [-0.10, -2.90, 2.35, 2.3, 'purple', 'staghorn'],
  [1.10, -3.60, 2.30, 0.4, 'cream', 'bushy'],
  [0.30, 2.35, 2.35, 1.2, 'orange', 'bushy'],
  [1.60, 2.20, 2.45, 2.6, 'pink', 'bushy'],
  [-3.00, -3.90, 1.80, 0.9, 'pink', 'bushy'],
  [3.00, -4.60, 1.75, 2.6, 'amber', 'finger'],
  [-1.00, -5.00, 1.80, 1.2, 'violet', 'bushy'],
  [5.60, -4.40, 1.90, 0.3, 'rose', 'bushy'],
  [-5.80, -4.00, 1.85, 2.1, 'purple', 'bushy'],
  [2.00, -6.60, 1.80, 1.9, 'pink', 'finger'],
  [-2.60, -6.80, 1.75, 0.4, 'cream', 'bushy'],
  // 前景地毯（z 3→-1 铺满，参考图相机脚下全是珊瑚；正前方留出视线通道）
  [-2.05, 2.75, 3.04, 0.7, 'pink', 'bushy'],
  [2.35, 2.85, 2.97, 1.5, 'amber', 'bushy'],
  [-3.55, 2.35, 2.84, 2.3, 'violet', 'bushy'],
  [3.80, 2.45, 2.84, 0.2, 'rose', 'bushy'],
  [-1.35, 2.30, 2.70, 1.1, 'cream', 'finger'],
  [-2.60, 1.75, 2.90, 2.9, 'orange', 'bushy'],
  [-4.30, 1.55, 2.77, 0.9, 'pink', 'bushy'],
  [5.10, 1.95, 2.70, 2.6, 'violet', 'bushy'],
  [-1.10, 1.20, 2.77, 1.6, 'amber', 'staghorn'],
  [0.35, 1.05, 2.63, 2.4, 'rose', 'bushy'],
  [-3.95, 0.75, 2.63, 1.3, 'orange', 'bushy'],
  [-5.35, 1.05, 2.70, 2.1, 'cream', 'bushy'],
  [5.85, 1.10, 2.63, 0.3, 'amber', 'bushy'],
  [-2.30, 0.45, 2.77, 2.7, 'purple', 'bushy'],
  [1.30, 0.35, 2.56, 1.0, 'violet', 'finger'],
  [-4.80, 0.10, 2.63, 0.5, 'amber', 'bushy'],
  [0.10, 0.55, 2.50, 2.2, 'cream', 'bushy'],
  [-1.95, -0.60, 2.70, 1.4, 'rose', 'bushy'],
  [2.15, -0.75, 2.63, 2.0, 'cream', 'staghorn'],
  [-4.10, -1.10, 2.56, 0.8, 'violet', 'bushy'],
  [-0.30, -1.75, 2.56, 2.5, 'amber', 'bushy'],
  [-5.60, -1.85, 2.56, 1.2, 'rose', 'bushy'],
  [5.60, -2.20, 2.50, 2.8, 'violet', 'bushy'],
];

// ---- 礁石群（bommie）----
// 参考图里珊瑚不是直接铺在平沙上：底下是一堆「带呼吸孔的石头」——块状石珊瑚
// 死后留下的孔洞岩体，隆起成丘，顶面和被缘再长满活珊瑚。它们是礁盘的结构骨架，
// 没有这层，珊瑚丛就像插在白沙上的花束。
// 每项：{ x, z, r, h, y0 }  r = 水平半径，h = 岩顶高出沙面的高度，y0 = 脚下沙面高度
const BOMMIE_HAND = [
  // [x, z, r, h]
  // ---- 近场礁脊 ----
  // 参考图的基底是「带孔礁岩堆成坡、珊瑚长在岩上层层叠起来」，不是平沙上插花。
  // 这几座压在近景珊瑚毯底下：一是把平面顶出起伏，二是让落在丘顶的丛有落脚的岩面
  // （colonyLayout 会把它们抬到 bommieTopAt）。高度压在 0.5–1.0m：
  // 再高就会把前景丛整个埋进石头里，只露一截梢。
  [-4.40,  1.55, 1.00, 0.54],
  [ 3.15,  1.95, 0.92, 0.48],
  [-3.05,  0.15, 1.10, 0.60],
  [ 2.05, -0.55, 1.15, 0.64],
  [-2.25, -1.30, 1.30, 0.74],
  [ 0.85, -1.85, 1.40, 0.82],
  [-4.55, -2.35, 1.25, 0.68],
  [ 3.45, -2.80, 1.50, 0.88],
  [-0.65, -3.35, 1.65, 0.96],
  [-3.30, -3.65, 1.55, 0.90],
  [ 1.85, -4.35, 1.60, 0.92],
  [-5.00,  0.60, 1.25, 0.62],
  [ 4.90,  1.30, 1.05, 0.55],
  [-3.20, -4.60, 1.15, 0.62],
  [-1.60, -6.80, 1.55, 0.85],
  [ 4.60, -7.90, 1.30, 0.72],
  [ 0.40, -9.60, 1.95, 1.05],
  [-5.60, -10.40, 1.70, 0.95],
  [ 7.00, -12.50, 2.10, 1.10],
  [-2.40, -14.00, 2.35, 1.25],
  [ 3.20, -16.50, 2.60, 1.35],
  [-8.50, -16.00, 2.30, 1.20],
  [ 10.50, -18.00, 2.40, 1.15],
  [-12.00, -21.00, 2.60, 1.30],
  [ 1.00, -23.00, 3.00, 1.50],
  [-16.50, -19.00, 2.40, 1.15],
  [ 15.00, -22.00, 2.80, 1.35],
  [-10.00, -3.00, 1.40, 0.70],
  [ 9.50, -4.50, 1.60, 0.80],
  [-14.00, -7.50, 1.80, 0.85],

  // ---- 礁丘群：大小错落 ----
  // 上面那批礁脊压在 0.5–1.0m，只负责把地面顶出起伏；要读出「丘」，
  // 必须出现体量差一个数量级的个体：主峰 2.5m 级、次峰 1.5–2m 级、小丘 1m 级，
  // 位置互相错开，从任何环飞角度都能看到至少两组不同高度的丘叠在雾里。
  // 近场（z > -2）一律不加高丘：默认机位眼高只有 1.7m，
  // 一堵 2.5m 的石墙会把前景珊瑚毯整片挡掉。
  [-1.90,  -6.20, 2.90, 2.55],   // 主峰
  // 次峰走团块状（lumpy）试验：位置够近、体量够大，一眼能看出形态差别
  [ 2.95,  -8.60, 2.30, 1.95, 1],   // 次峰 · 团块状珊瑚
  [-5.20,  -4.40, 1.75, 1.35],   // 中丘
  [ 5.60,  -5.30, 1.55, 1.20],   // 中丘
  [ 0.90,  -3.95, 1.10, 0.95],   // 小丘
  [-3.60,  -9.10, 1.45, 1.10],   // 小丘
  [ 8.60, -12.80, 2.70, 1.90],   // 远景主峰
  [-9.80, -15.80, 2.60, 1.75],   // 远景次峰
  [13.20,  -9.40, 2.05, 1.30],
  [-13.40,  -8.20, 1.80, 1.15],
];

export function bommieLayout() {
  // 独立 RNG 流：加礁石不能重掷已调好的珊瑚布点
  const rng = mulberry32(SEED + 137);
  const out = BOMMIE_HAND.map(([x, z, r, h, lumpy]) => ({
    x, z, r, h, y0: heightAt(x, z),
    rotY: rng() * 6.2831853,
    pal: Math.floor(rng() * 4),
    // 大丘的呼吸孔要更深更黑：珊瑚裹满之后，浅麻点状的凹坑在缝隙里完全读不出来
    hero: h >= 1.7,
    // 整丘换成团块状珊瑚（见 reef.js growLumpy）
    lumpy: !!lumpy,
    lod: 'near',
  }));
  // 外围：相机能走到 x±16 / z -26，核心区之外要有结构把远景撑住，
  // 否则走到边缘看出去是一片空沙平原
  let n = 0, g = 0;
  while (n < 56 && g++ < 6000) {
    const x = (rng() - 0.5) * 66;
    const z = 15 - rng() * 58;                              // +15 .. -43
    if (Math.abs(x) < 19 && z > -28 && z < 12) continue;     // 核心区已手摆
    if (fbm(x * 0.06 + 5, z * 0.06 - 3, SEED + 151, 3) < 0.38) continue;  // 斑块门：礁石也成簇
    const r = 1.6 + rng() * 2.2;
    out.push({
      x, z, r, h: r * (0.40 + rng() * 0.18), y0: heightAt(x, z),
      rotY: rng() * 6.2831853, pal: Math.floor(rng() * 4), lod: 'far',
    });
    n++;
  }
  return out;
}

// 礁石顶面高度：珊瑚种在顶上、相机钳制都要用同一个近似（椭球顶 + 幂次压平）
export function bommieTopAt(x, z, list) {
  let top = -1e9;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const dx = x - b.x, dz = z - b.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > b.r * b.r) continue;
    const t = 1 - d2 / (b.r * b.r);
    const yy = b.y0 + b.h * Math.pow(t, 0.55);
    if (yy > top) top = yy;
  }
  return top;
}

// 礁丘群里的「大丘」：近景 lod 且岩顶 1.7m 以上——就是 BOMMIE_HAND 末尾那四座
// 2.55 / 1.95 / 1.90 / 1.75 的主次峰。它们走整丘裹珊瑚，不再顶面撒几丛。
function isHeroRock(b) { return b.lod !== 'far' && b.h >= 1.7; }

// 椭球顶剖面 y = y0 + h(1-u²)^0.55 的斜率 dy/du（u = 水平距 / 半径）。
// 指数 < 1 在 u→1 处斜率发散，必须钳住，否则撒点的权重表直接是 Infinity。
function domeSlope(b, u) {
  const uu = Math.min(u, 0.97);
  const t = Math.max(1e-3, 1 - uu * uu);
  return -b.h * 0.55 * Math.pow(t, -0.45) * 2 * uu / b.r;
}

// 每项：{ x, z, scale, rotY, pal, form, light, r }
// r = 水平半径（阴影用）；约为 scale × 0.26（枝丛展开半径的保守值）
export function colonyLayout() {
  const rng = mulberry32(SEED);
  const out = [];
  for (const [x, z, s, rot, pal, form] of FG) {
    out.push({ x, z, scale: s, rotY: rot, pal, form, light: 1.0, r: s * 0.26 });
  }

  // 礁石表先算出来：近景珊瑚毯要按「是否落在丘顶」抬高，不能长在沙面高度
  const rocks = bommieLayout();

  // 近场珊瑚毯：参考图前景是从画底铺到中景的连续珊瑚，不是沙地里孤立的几丛。
  // 独立 RNG 流：加毯子不能重掷已经调好的中远景布点。
  const near = mulberry32(SEED + 5);
  // 近景色权重：参考图脚下是成片的橄榄/青绿/浅褐珊瑚，粉橙紫只作点缀
  const NEAR_PAL = ['olive', 'teal', 'tan', 'cream', 'olive', 'pink', 'orange',
                    'purple', 'amber', 'teal', 'violet', 'rose', 'olive', 'pink'];
  // 参考图前景是**连成一片**的珊瑚毯：丛与丛互相压住，几乎看不到沙。
  // 靠加数量做无缝太贵（每丛多 40k 顶点），正确杠杆是改尺度——覆盖率 ∝ 半径²，
  // 丛数反而可以从 155 降到 108 而覆盖更满。
  let n = 0, ng = 0;
  while (n < 108 && ng++ < 9000) {
    const x = (near() - 0.5) * 16;
    const z = 2.55 - near() * 5.2;
    if (x > 2.4 && z < -0.4) continue;                       // 右下白沙块留出来
    if (x > 1.95 && x < 3.30 && z > 0.90 && z < 1.95) continue;  // 近景白沙滩（参考图右下）
    // hero 紫鹿角占位圆必须小：半径 1.4 会在它周围留出一圈裸沙，
    // 正好落在默认机位正下方，是「前景露出大片沙」的主因
    if (Math.hypot(x + 1.05, z - 1.25) < 0.95) continue;
    const s = 2.6 + near() * 1.5;
    const rot = near() * 6.28;
    const pal = NEAR_PAL[Math.floor(near() * NEAR_PAL.length)];
    const form = FORM_KEYS[Math.floor(near() * FORM_KEYS.length)];
    // 落在礁丘上的丛直接长到岩顶（略下陷 4% 埋住基部）：整排丛就会被顶到
    // 不同高度，读成「一层一层长在礁坡上」；留在沙面的才铺底
    const top = bommieTopAt(x, z, rocks);
    const y = top > -1e8 ? top - 0.04 * s : undefined;
    out.push({ x, z, scale: s, rotY: rot, pal, form, light: 0.99, r: s * 0.26, y });
    n++;
  }

  let placed = 0, guard = 0;
  while (placed < 320 && guard++ < 5000) {
    const x = (rng() - 0.5) * 36;
    const z = -6 - rng() * 7.5;
    const s = 2.0 + rng() * 1.5;
    const rot = rng() * 6.28;
    const pal = PAL_KEYS[Math.floor(rng() * PAL_KEYS.length)];
    const form = FORM_KEYS[Math.floor(rng() * FORM_KEYS.length)];
    if (x > 2.1 && z > -7.0) continue;   // 右下沙道留白（参考图只有一小片白沙）
    // 落在礁丘上的丛要抬到岩顶，否则整丛被丘体吃掉，丘顶只剩光石头
    const top = bommieTopAt(x, z, rocks);
    out.push({ x, z, scale: s, rotY: rot, pal, form, light: 0.96, r: s * 0.26,
               y: top > -1e8 ? top - 0.04 * s : undefined });
    placed++;
  }

  placed = 0; guard = 0;
  while (placed < 620 && guard++ < 12000) {
    const x = (rng() - 0.5) * 46;
    const z = -13 - rng() * 13;
    const s = 2.2 + rng() * 2.0;
    const rot = rng() * 6.28;
    const pal = PAL_KEYS[Math.floor(rng() * PAL_KEYS.length)];
    const form = FORM_KEYS[Math.floor(rng() * FORM_KEYS.length)];
    const topFar = bommieTopAt(x, z, rocks);
    out.push({ x, z, scale: s, rotY: rot, pal, form, light: 0.92, r: s * 0.26,
               y: topFar > -1e8 ? topFar - 0.04 * s : undefined });
    placed++;
  }

  // ---- 外圈裙带 ----
  // 相机可达范围放开到 x±16 / z -26..+10 之后，原来的布点（近场 z 2.5、远景到 z -24）
  // 就成了「一个小盆景」。裙带负责把视野一直铺到雾里，否则走动到边上就是空沙平原。
  // 独立 RNG 流 + fbm 斑块门：真实礁盘是「丛—沙道—丛」，不是均匀撒籽。
  const outer = mulberry32(SEED + 71);
  let on = 0, og = 0;
  while (on < 1100 && og++ < 60000) {
    const x = (outer() - 0.5) * 56;
    const z = 17 - outer() * 56;                      // +17 .. -39
    if (Math.abs(x) < 8.5 && z < 5 && z > -30) continue;   // 核心区已手工调过，不重复铺
    if (fbm(x * 0.055 + 11, z * 0.055 + 7, SEED + 81, 3) < 0.30) continue;  // 斑块门：留沙道
    const s = 1.9 + outer() * 1.7;
    const rot = outer() * 6.28;
    const pal = PAL_KEYS[Math.floor(outer() * PAL_KEYS.length)];
    const form = FORM_KEYS[Math.floor(outer() * FORM_KEYS.length)];
    out.push({ x, z, scale: s, rotY: rot, pal, form, light: 0.94, r: s * 0.26, lod: 'skirt' });
    on++;
  }

  // ---- 礁石顶上的珊瑚 ----
  // 参考图的结构是「带孔石丘 + 顶面覆盖珊瑚」，不是平沙上插丛。
  // 这些丛带 y（岩顶高度），growColony 见到 y 就不再查 heightAt，
  // 直接长在石头上；略微下陷 5% 让基部埋进岩面，不出现悬空圈。
  const onRock = mulberry32(SEED + 211);
  const ROCK_PAL = ['olive', 'teal', 'tan', 'pink', 'purple', 'orange', 'cream', 'rose',
                    'violet', 'olive', 'pink', 'amber'];
  for (const b of rocks) {
    const far = b.lod === 'far';
    // 有体量的近景石丘都交给下面的「裹珊瑚」流程：这里的撒点只落丘顶圆盘，
    // 侧壁永远是光石头——站在丘背后平视时，正对镜头那一面完全没有珊瑚
    const big = !far && b.h >= 0.8;
    // 参考图的石丘是被珊瑚盖住的，不是点缀几丛：近景丘 3–6 丛，且偏冠部
    // 远景丘也至少 2 丛：只种 1 丛时，20m 外看过去是一片「光石头平原」
    const cnt = far ? 2 : 6 + Math.floor(onRock() * 4);
    for (let i = 0; i < cnt; i++) {
      const a = onRock() * 6.2831853;
      const rr = b.r * (0.06 + onRock() * 0.64);
      const x = b.x + Math.cos(a) * rr;
      const z = b.z + Math.sin(a) * rr;
      const top = bommieTopAt(x, z, rocks);
      if (top < -1e8) continue;
      const s = (far ? 1.5 : 1.25) + onRock() * 1.55;
      const rot = onRock() * 6.2831853;
      const pal = ROCK_PAL[Math.floor(onRock() * ROCK_PAL.length)];
      const form = FORM_KEYS[Math.floor(onRock() * FORM_KEYS.length)];
      // 随机数照摇完再跳过：后面还有几十座丘共用这条流，提前 continue 会把
      // 它们的花纹和朝向全部重掷
      if (big) continue;
      out.push({
        x, z, scale: s, rotY: rot, pal, form,
        light: far ? 0.94 : 1.0, r: s * 0.26, y: top - 0.05 * s,
        lod: far ? 'skirt' : null,
      });
    }
  }

  // ---- 石丘：整座丘裹满珊瑚 ----
  // 参考图的礁丘不是「顶上插几丛」：从丘顶到丘脚，岩面被珊瑚一丛压一丛地包住，
  // 只在缝隙里露出带呼吸孔的岩。三件事缺一不可：
  //   ① 撒点按**实际表面积**加权。丘腰那圈环带的表面积远大于丘顶圆盘，
  //      按圆盘均布撒点会全堆在顶上，侧壁仍是光石头；
  //   ② 丛随坡面外倾（tilt）：45°+ 的坡腰上竖着长的丛会被上方岩体整个吞掉；
  //   ③ 大丘的体量按参考图放大到 0.9–1.5m（scale 3.4–4.8）——覆盖率 ∝ 半径²，
  //      丛做大了数量就能降下来，顶点预算反而更省。
  const hero = mulberry32(SEED + 313);
  // 色比按参考图配：紫是**主角但不是底**——整座丘如果一半是紫，会读成一株大紫珊瑚。
  // 参考图里紫/粉约占四成，剩下是金褐、橄榄绿、橙，岩缝里的橄榄绿把紫衬出来。
  const HERO_PAL = ['amber', 'purple', 'olive', 'pink', 'amber', 'tan', 'pink', 'teal',
                    'orange', 'violet', 'olive', 'rose', 'cream', 'amber', 'pink',
                    'purple', 'orange', 'olive'];
  const FAN_PAL = ['purple', 'violet', 'purple', 'pink', 'pink'];
  // 团块状丘的色板：参考图里那种整头滨珊瑚是金褐/橄榄/米黄的低饱和色，
  // 不给紫——紫的分枝形态和「一坨石头」放在一起会把团块读成花椰菜
  const LUMPY_PAL = ['amber', 'tan', 'olive', 'cream', 'amber', 'olive', 'tan', 'amber'];
  for (const b of rocks) {
    if (b.lod === 'far' || b.h < 0.8) continue;
    const heroBig = isHeroRock(b);
    // 表面积权重表：w(u) ∝ u·√(1+(dy/du)²)，u = 水平距 / 半径
    const W = [];
    let wsum = 0;
    for (let i = 0; i <= 32; i++) {
      const u = (i / 32) * 0.97;
      const dy = domeSlope(b, u);
      const w = u * Math.sqrt(1 + dy * dy);
      wsum += w;
      W.push(wsum);
    }
    const pickU = () => {
      const r = hero() * wsum;
      let lo = 0, hi = W.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (W[mid] < r) lo = mid + 1; else hi = mid;
      }
      return (lo / 32) * 0.97;
    };
    // 大丘按面积铺满；中小丘沿用原来每座 6–9 丛的量，只是换个撒法
    // 团块丘：一头团块的世界直径就有 1.2–1.8m，覆盖同样面积只要三分之一的数量
    const lumpy = !!b.lumpy;
    const n = lumpy ? Math.round(b.r * b.r * 2.2)
                    : heroBig ? Math.round(b.r * b.r * 6.5)
                              : Math.max(5, Math.round(b.r * b.r * 2.6));
    for (let i = 0; i < n; i++) {
      const u = pickU();
      const a = hero() * 6.2831853;
      const d = u * b.r;
      const x = b.x + Math.cos(a) * d;
      const z = b.z + Math.sin(a) * d;
      const top = bommieTopAt(x, z, rocks);
      if (top < -1e8) continue;
      // 坡越陡，丛越顺着法线歪出去；丘顶的丛仍然立着长
      const tilt = Math.min(0.78, Math.atan(Math.abs(domeSlope(b, u))) * 0.62);
      // 主扇：参考图里挺出轮廓的那几丛大鹿角，是整座丘的视觉锚点
      const fan = heroBig && !lumpy && hero() < 0.15;
      // 体量跟丘的半径走，但**不加丛数**：覆盖面积 ∝ 尺度²，而顶点数只跟枝数有关——
      // 把丛做大是唯一不花预算的加密手段
      // lumpy 的 scale 乘的是局部半径 ~0.6，1.2–1.8 即世界半径 0.7–1.1m
      const s = lumpy ? 1.20 + hero() * 0.55
                      : fan ? 3.6 + hero() * 1.2
                            : heroBig ? 2.4 + hero() * 1.2
                                      : 1.5 + b.r * 0.35 + hero() * 0.9;
      out.push({
        x, z, scale: s, rotY: hero() * 6.2831853,
        pal: lumpy ? LUMPY_PAL[Math.floor(hero() * LUMPY_PAL.length)]
                   : fan ? FAN_PAL[Math.floor(hero() * FAN_PAL.length)]
                         : HERO_PAL[Math.floor(hero() * HERO_PAL.length)],
        form: lumpy ? 'lumpy'
                    : fan ? 'staghorn' : FORM_KEYS[Math.floor(hero() * FORM_KEYS.length)],
        // 团块下沉 0.16s：石珊瑚是从岩里长出来的，盆底悬空会露出黑缝
        light: 1.0, r: s * (lumpy ? 0.62 : 0.26), y: top - (lumpy ? 0.16 : 0.05) * s,
        tilt, ox: Math.cos(a), oz: Math.sin(a),
      });
    }
  }
  return out;
}
