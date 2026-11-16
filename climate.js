// 季节 / 天气 / 光照的纯数据与插值。
// 不 import three：这里只回答「这一帧参数应该是多少」，应用交给 main.js。
// 颜色统一转成线性空间的 [r,g,b]——shader 里的顶点色本来就是线性的。

export const CLS = Object.freeze({
  ground: 0, foliage: 1, stone: 2, roof: 3, wood: 4, mountain: 5, accent: 6,
});

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
// three 的 Color 读 hex 时会把 sRGB 转到线性；这里手算同一公式，
// 保证与原 new THREE.Color(0x...) 数值一致——基线回归靠这一条。
const hex = (s) => {
  const n = parseInt(s.slice(1), 16);
  return [s2l(((n >> 16) & 255) / 255), s2l(((n >> 8) & 255) / 255), s2l((n & 255) / 255)];
};
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const mul3 = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
// 色偏叠两层（季节 × 光照）再叠天气，乘积会跑到单层之外：冬季 × 黄金时刻
// 的暗部蓝算出来是 1.198，配上 splitK=1 就是一片紫。每通道钳在 ±12%——
// 单层最大也就 1.10，这个上限只拦「叠加」，不影响任何单层设计值。
const tint3 = (a, b, c) => {
  const m = mul3(mul3(a, b), c);
  return [Math.min(1.12, Math.max(0.90, m[0])),
    Math.min(1.12, Math.max(0.90, m[1])),
    Math.min(1.12, Math.max(0.90, m[2]))];
};
const towardGrey = (c, k) => { const g = luma(c); return mix3(c, [g, g, g], k); };

// skyZenithMul / skyHorizonMul：给天空做季节色偏。只靠太阳高度不够——
// 秋分的「暖」是天空本身偏橙，不是太阳压低就能出来的。
// 夏季两项必须恒等 [1,1,1]：基线回归全靠这条。
//
// grade* 是**成片调色**（分离调色 + 饱和度/提亮/曝光），跟上面那些材质级
// 参数分工不同：材质级改的是「这一帧世界长什么样」，分级改的是「这台摄影机
// 怎么记录它」。同理，夏季 / 晴空 / 午后三行的 grade 全是恒等值，改分级之前
// 的截图逐像素可复现。
//   gradeShadow/gradeHigh —— 暗部与亮部的乘性色偏，[1,1,1] 表示不染
//   gradeSplit            —— 两种色偏的混入强度（0 = 整段旁路）
//   gradeSat              —— 乘在 uSaturation 上的倍率
//   gradeLift             —— 加在 uFade 上的抬黑量（胶片雾感）
//   gradeExposure         —— 乘在 uExposure 上的倍率
const GR = (s, h, split, sat = 1, lift = 0, exposure = 1) =>
  ({ gradeShadow: s, gradeHigh: h, gradeSplit: split, gradeSat: sat, gradeLift: lift, gradeExposure: exposure });
const G_ID = GR([1, 1, 1], [1, 1, 1], 0);

export const SEASONS = {
  spring: { leafColor: hex('#a9d46e'), leafMix: 0.55, dullMix: 0, groundColor: hex('#b5cf72'),
    groundMix: 0.45, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: 2,
    skyZenithMul: [1.00, 1.01, 1.00], skyHorizonMul: [1.00, 1.00, 1.00],
    charMul: [1.005, 1.015, 0.985],
    // 新芽的季节：暗部偏冷的青、亮部偏亮的黄绿，整体略提亮
    ...GR([0.975, 1.000, 1.035], [1.020, 1.012, 0.975], 0.42, 1.02, 0.00, 1.01) },
  summer: { leafColor: hex('#74b25f'), leafMix: 0, dullMix: 0, groundColor: hex('#8fbd6a'),
    groundMix: 0, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: 0,
    skyZenithMul: [1, 1, 1], skyHorizonMul: [1, 1, 1],
    charMul: [1, 1, 1], ...G_ID },
  autumn: { leafColor: hex('#d4742e'), leafMix: 0.78, dullMix: 0.15, groundColor: hex('#c9a24a'),
    groundMix: 0.62, groundSnow: 0, ice: 0, snowLine: 4000, sunElDelta: -4,
    skyZenithMul: [1.08, 0.99, 0.90], skyHorizonMul: [1.10, 0.97, 0.86],
    charMul: [1.10, 0.915, 0.775],
    // 秋分已经是低角度的暖光，分级只把「暖」往两端推：亮部琥珀、暗部棕
    ...GR([1.025, 0.995, 0.955], [1.055, 1.000, 0.900], 0.55, 1.03, 0.07, 0.99) },
  winter: { leafColor: hex('#5f6f63'), leafMix: 0.55, dullMix: 0.55, groundColor: hex('#dfe6ee'),
    groundMix: 0.20, groundSnow: 1, ice: 1, snowLine: 900, sunElDelta: -10,
    skyZenithMul: [0.97, 1.00, 1.04], skyHorizonMul: [0.98, 1.02, 1.06],
    charMul: [0.945, 1.000, 1.065],
    // 雪景的冷是「蓝影 + 近中性高光」：亮部不染暖，否则雪读成脏黄
    ...GR([0.955, 0.990, 1.070], [1.000, 1.010, 1.050], 0.50, 0.95, 0.12, 1.02) },
};

export const WEATHER = {
  clear:    { cloudGrey: 0,    skyGrey: 0,    sunDim: 1.00, fogNearMul: 1.00, fogFarMul: 1.00, wet: 0,   wind: 1.0, rain: 0, snowfall: 0, ...G_ID },
  // 阴天：对比和饱和都往下压，暗部抬起来一点，是把「光变平」这件事也写进分级
  overcast: { cloudGrey: 0.55, skyGrey: 0.40, sunDim: 0.55, fogNearMul: 0.85, fogFarMul: 0.80, wet: 0,   wind: 1.4, rain: 0, snowfall: 0,
    ...GR([0.985, 0.995, 1.025], [1, 1, 1], 0.30, 0.96, 0.10, 0.99) },
  rain:     { cloudGrey: 0.75, skyGrey: 0.60, sunDim: 0.30, fogNearMul: 0.75, fogFarMul: 0.55, wet: 0.8, wind: 2.0, rain: 1, snowfall: 0,
    ...GR([0.965, 0.995, 1.060], [1, 1, 1], 0.40, 0.90, 0.20, 0.97) },
  snow:     { cloudGrey: 0.50, skyGrey: 0.35, sunDim: 0.55, fogNearMul: 0.70, fogFarMul: 0.55, wet: 0,   wind: 1.2, rain: 0, snowfall: 1,
    ...GR([0.970, 0.995, 1.055], [1, 1, 1], 0.35, 0.95, 0.14, 1.00) },
};

export const LIGHT = {
  afternoon: {
    sunDir: [-0.52, 0.34, -0.78],
    sunColor: hex('#ffe4ab'), sunHalo: [3.2, 2.35, 1.45], sunIntensity: 3.35, sunK: 1.0,
    zenith: [0.022, 0.105, 0.46], horizon: [0.44, 0.66, 0.87], below: [0.60, 0.73, 0.85],
    hemiSky: hex('#a8d4ff'), hemiGround: hex('#6d7cab'), hemiIntensity: 0.88,
    fillColor: hex('#9fd0ff'), fillIntensity: 0.75,
    fogColor: hex('#a6c6e6'), fogNear: 1100, fogFar: 6200,
    waterSkyLow: [0.72, 0.83, 0.94], waterSkyHigh: [0.36, 0.58, 0.84],
    cloudTint: [1.0, 1.0, 1.0],
    ...G_ID,
  },
  golden: {
    sunDir: [-0.86, 0.16, -0.42],
    sunColor: hex('#ffb066'), sunHalo: [3.4, 1.60, 0.75], sunIntensity: 2.90, sunK: 0.9,
    zenith: [0.06, 0.09, 0.30], horizon: [0.95, 0.60, 0.36], below: [0.72, 0.62, 0.58],
    hemiSky: hex('#ffc7a0'), hemiGround: hex('#5a5470'), hemiIntensity: 0.70,
    fillColor: hex('#ffb37a'), fillIntensity: 0.45,
    fogColor: hex('#d9a888'), fogNear: 900, fogFar: 5200,
    waterSkyLow: [0.98, 0.72, 0.48], waterSkyHigh: [0.42, 0.44, 0.62],
    cloudTint: [1.12, 0.86, 0.70],
    // 黄金时刻是分离调色最该出手的时候：光本身已经很暖，分级负责把
    // 「暖」压在亮部、把「冷」推给暗部，中调不乱动
    ...GR([0.930, 0.960, 1.120], [1.100, 1.010, 0.875], 0.70, 1.04, 0.05, 1.00),
  },
};

// UI 只给合法组合；URL 不拦，便于美术阶段试验。
export const ALLOWED_WEATHER = {
  spring: ['clear', 'overcast', 'rain'],
  summer: ['clear', 'overcast', 'rain'],
  autumn: ['clear', 'overcast', 'rain'],
  winter: ['clear', 'overcast', 'snow'],
};
export const ALLOWED_LIGHT = {
  clear: ['afternoon', 'golden'],
  overcast: ['afternoon', 'golden'],
  rain: ['afternoon'],
  snow: ['afternoon'],
};

// 只认自有键：真值判断会把 constructor / __proto__ 这类原型链成员当成已知键，
// 随后 compose 里读到 undefined 的叶色数组，整页直接白屏。
const known = (table, key) => typeof key === 'string' && Object.hasOwn(table, key);

// set() 入参校验用的维度表。原型链上的键同样不算维度。
const DIM_TABLE = { season: SEASONS, weather: WEATHER, light: LIGHT };

export function sanitize({ season = 'summer', weather = 'clear', light = 'afternoon' } = {}) {
  const s = known(SEASONS, season) ? season : 'summer';
  const w = ALLOWED_WEATHER[s].includes(weather) ? weather : 'clear';
  const l = ALLOWED_LIGHT[w].includes(light) ? light : 'afternoon';
  return { season: s, weather: w, light: l };
}

export function compose(season, weather, light) {
  const S = SEASONS[season], W = WEATHER[weather], L = LIGHT[light];
  // 季节只改太阳高度，方位不动：sin(el) 加 delta，再按原方位重建单位向量。
  const len = Math.hypot(L.sunDir[0], L.sunDir[1], L.sunDir[2]);
  // 下限 1°：winter + golden 减完是 −0.5°，太阳落到地平线以下，
  // 直射光从下方打亮屋顶背面，画面会读成「天黑了」。钳住即可，其余组合
  // 最低也有约 9.9°（winter + afternoon），不受影响。
  const el = Math.max(Math.asin(L.sunDir[1] / len) + (S.sunElDelta * Math.PI) / 180,
    Math.PI / 180);
  const az = Math.atan2(L.sunDir[0], L.sunDir[2]);
  const flat = Math.cos(el);
  const sunDir = [Math.sin(az) * flat, Math.sin(el), Math.cos(az) * flat];

  return {
    season, weather, light,
    // 天空与光照
    sunDir,
    sunColor: [...L.sunColor],
    sunHalo: [...L.sunHalo],
    sunIntensity: L.sunIntensity * W.sunDim,
    sunK: L.sunK * (1 - W.skyGrey * 0.5),
    // 先按天气去饱和，再叠季节色偏：顺序反过来会把季节色也算进灰，
    // 秋冬的天空就被洗成同一片中性蓝。below 跟 zenith/horizon 同源即可，
    // 不额外给乘子——地平线以下的颜色只在镜面倒影里露一小条。
    zenith: mul3(towardGrey(L.zenith, W.skyGrey), S.skyZenithMul),
    horizon: mul3(towardGrey(L.horizon, W.skyGrey), S.skyHorizonMul),
    below: towardGrey(L.below, W.skyGrey),
    hemiSky: [...L.hemiSky],
    hemiGround: [...L.hemiGround],
    hemiIntensity: L.hemiIntensity * (1 + W.skyGrey * 0.15),
    fillColor: [...L.fillColor],
    fillIntensity: L.fillIntensity,
    fogColor: towardGrey(L.fogColor, W.skyGrey * 0.6),
    fogNear: L.fogNear * W.fogNearMul,
    fogFar: L.fogFar * W.fogFarMul,
    // 季节
    leafColor: [...S.leafColor],
    leafMix: S.leafMix,
    // 主角的季节色偏（乘性）。世界靠 leafMix/groundMix 换材质色，主角只有这一个钩子。
    charMul: [...S.charMul],
    dullMix: S.dullMix,
    groundColor: [...S.groundColor],
    groundMix: S.groundMix,
    groundSnow: S.groundSnow,
    ice: S.ice,
    snowUp: 0.35,
    snowLine: S.snowLine,
    // 天气
    cloudTint: [...L.cloudTint],
    cloudGrey: W.cloudGrey,
    overcast: W.skyGrey,
    wet: W.wet,
    wind: W.wind,
    rain: W.rain,
    snowfall: W.snowfall,
    // 水面反射的天空色（替换旧代码里写死的两组常量）
    waterSkyLow: [...L.waterSkyLow],
    waterSkyHigh: [...L.waterSkyHigh],
    // 成片调色：三个维度是三种「滤镜片」，色偏按分量相乘（叠两层胶片），
    // 强度相加后钳住——单层 0.55 已经够，两层叠到 1 就过。
    gradeShadow: tint3(S.gradeShadow, L.gradeShadow, W.gradeShadow),
    gradeHigh: tint3(S.gradeHigh, L.gradeHigh, [1, 1, 1]),
    gradeSplit: Math.min(1, S.gradeSplit + L.gradeSplit + W.gradeSplit),
    gradeSat: S.gradeSat * L.gradeSat * W.gradeSat,
    gradeLift: S.gradeLift + L.gradeLift + W.gradeLift,
    gradeExposure: S.gradeExposure * L.gradeExposure * W.gradeExposure,
  };
}

// 稳态零分配；切换过渡期（约 2.5s）会为每个字段分配临时对象/数组。
export function lerpParams(a, b, k) {
  const out = {};
  for (const key of Object.keys(b)) {
    const av = a[key], bv = b[key];
    if (typeof bv === 'number') out[key] = av + (bv - av) * k;
    else if (Array.isArray(bv)) out[key] = bv.map((v, i) => av[i] + (v - av[i]) * k);
    else out[key] = bv;
  }
  return out;
}

export class ClimateDriver {
  constructor(combo = {}, { check = true } = {}) {
    // URL 只认已知键、不校验合法组合（便于美术试验表外组合）；
    // UI 的 set() 仍走 sanitize，保证界面上切不出非法组合。
    this.combo = check ? sanitize(combo) : {
      season: known(SEASONS, combo.season) ? combo.season : 'summer',
      weather: known(WEATHER, combo.weather) ? combo.weather : 'clear',
      light: known(LIGHT, combo.light) ? combo.light : 'afternoon',
    };
    this.params = compose(this.combo.season, this.combo.weather, this.combo.light);
    this.from = this.params;
    this.to = this.params;
    this.dur = 2.5;
    this.clock = 0;
    this.k = 1;
  }

  set(dim, name, { instant = false } = {}) {
    // window.__climate.set 是 QA API：少传 name 或拼错维度/取值时，若直接交给
    // sanitize 会被静默展开成默认值，把被测状态重置掉——比失败更难排查。
    // 校验只看 name 是否属于它自己的维度表；跨维度的合法回落仍由 sanitize 处理。
    const table = Object.hasOwn(DIM_TABLE, dim) ? DIM_TABLE[dim] : null;
    if (!table || !known(table, name)) return this.params;
    this.combo = sanitize({ ...this.combo, [dim]: name });
    const target = compose(this.combo.season, this.combo.weather, this.combo.light);
    if (instant) {
      this.params = target;
      this.from = target;
      this.to = target;
      this.clock = 0;
      this.k = 1;
      return this.params;
    }
    this.from = this.params;
    this.to = target;
    this.clock = 0;
    this.k = 0;
    return this.params;
  }

  update(dt) {
    if (this.k >= 1) return this.params;
    this.clock += dt;
    this.k = Math.min(1, this.clock / this.dur);
    const e = this.k * this.k * (3 - 2 * this.k);
    this.params = lerpParams(this.from, this.to, e);
    return this.params;
  }
}
