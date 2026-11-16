// 精选巡航路线：每条是「环 + 起点弧长 + 机位预设 + 气候」打包成的一段
// 10 秒成片。数据是纯常量，不依赖 THREE，也不读页面状态——单测和 QA 都能
// 直接 import。
//
// u 是等弧长比例，0 = 环的第一个控制点。录制取 [u, u + 10/LAP] 这一段，
// LAP = 64 秒，所以一程约占整圈的 15.6%。hero 是海报帧在成片里的秒数。

export const CINE_PRE_SEC = 3;   // 点击路线后的倒计时 / 预滚
export const CINE_DUR_SEC = 10;  // 成片固定时长

// 气候标签的唯一来源：主界面胶囊 / toast 与路线卡角标共用，避免两处文案
// 各改各的。main.js 直接从本模块 import。
export const SEASON_LABEL = Object.freeze({ spring: '春', summer: '夏', autumn: '秋', winter: '冬' });
export const WEATHER_LABEL = Object.freeze({ clear: '晴', overcast: '阴', rain: '雨', snow: '雪' });
export const LIGHT_LABEL = Object.freeze({ afternoon: '午后', golden: '黄金时刻' });

const route = (def) => Object.freeze({
  ...def,
  climate: Object.freeze(def.climate),
});

// 八条首发路线，覆盖三条环与四季。u / yaw / hero 会按 headless 截图验收
// 再微调——这里先给一组能开机的估计值。
export const CAPTURE_ROUTES = Object.freeze([
  route({
    id: 'castle-lift',
    name: '云隙光抬头',
    blurb: '镜头抬向太阳，光扇和云隙铺满上半屏',
    ring: 0,
    u: 0.808,
    hero: 5.0,
    yaw: -0.197,
    climate: { season: 'autumn', weather: 'clear', light: 'golden' },
  }),
  route({
    id: 'castle-morning',
    name: '晨光绕堡',
    blurb: '贴着城堡草地圈东侧滑过，主堡和远山一起入画',
    ring: 0,
    u: 0.965,
    hero: 4.8,
    yaw: 0,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
  }),
  route({
    id: 'lake-low',
    name: '湖面低飞',
    blurb: '压着湖圈西侧低飞，水面反光从机腹下掠过',
    ring: 1,
    u: 0.52,
    hero: 5.2,
    yaw: 0,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
  }),
  route({
    id: 'lake-golden',
    name: '金湖回望',
    blurb: '右侧机位看湖，黄昏把水面染成金色',
    ring: 1,
    u: 0.19,
    hero: 4.6,
    yaw: 1.374,
    climate: { season: 'autumn', weather: 'clear', light: 'golden' },
  }),
  route({
    id: 'castle-rain',
    name: '春雨绕堡',
    blurb: '雨幕里贴着城堡滑过，屋檐、村道和远湖一起入画',
    ring: 0,
    u: 0.95,
    hero: 4.4,
    yaw: 0,
    climate: { season: 'spring', weather: 'rain', light: 'afternoon' },
  }),
  route({
    id: 'outer-ridge',
    name: '湖湾远山',
    blurb: '大圈北段掠过湖湾，山脊和草甸在远处铺开',
    ring: 2,
    u: 0.06,
    hero: 5.0,
    yaw: 0,
    climate: { season: 'summer', weather: 'overcast', light: 'afternoon' },
  }),
  route({
    id: 'outer-castle',
    name: '远堡湖光',
    blurb: '大圈南段回望远堡，湖面与草甸一路铺到天边',
    ring: 2,
    u: 0.44,
    hero: 5.4,
    yaw: 1.374,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
  }),
  route({
    id: 'winter-loop',
    name: '雪原绕堡',
    blurb: '冬季绕城堡草地圈，雪原一路铺到山脚',
    ring: 0,
    u: 0.25,
    hero: 4.8,
    yaw: 1.374,
    climate: { season: 'winter', weather: 'clear', light: 'afternoon' },
  }),
]);

const BY_ID = new Map(CAPTURE_ROUTES.map((r) => [r.id, r]));

// 只认自有键：URL / QA 传 __proto__ 之类的字符串时返回 null，不要拿到
// Object 原型上的成员。
export function routeById(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) return null;
  return BY_ID.get(id) || null;
}

export function climateLabel(entry) {
  const c = entry?.climate;
  if (!c) return '';
  return [SEASON_LABEL[c.season], WEATHER_LABEL[c.weather], LIGHT_LABEL[c.light]]
    .filter(Boolean).join(' · ');
}
