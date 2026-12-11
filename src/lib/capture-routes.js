// 精选巡航路线：每条是「环 + 起点弧长 + 机位预设 + 气候 + 节奏」打包成的
// 一段成片。数据是纯常量，不依赖 THREE，也不读页面状态——单测和 QA 都能
// 直接 import。
//
// u 是等弧长比例，0 = 环的第一个控制点。录制从 u 开始，飞过的弧长由
// dur（秒）与 pace（相对该环巡航地速的倍率）决定，形状由 speed 曲线给。
// hero 是海报帧在成片里的秒数。

import { t } from './i18n.js?v=20261201a';

export const CINE_PRE_SEC = 3;   // 点击路线后的倒计时 / 预滚
export const CINE_DUR_SEC = 10;  // 成片默认时长（每条路线可用 dur 覆盖）

// 速度曲线的形状：[[t01, k], …]，t01 是成片内的归一化时间，k 是相对倍率。
// 形状只决定「这十几秒里哪里慢、哪里快」，整体快慢由 pace 负责——所以
// 调形状不会改总里程，只会改里程的分布。段内用 smoothstep 插值，速度在
// 关键帧处导数为零，画面不会在拐点上「顿一下」。
export const SHAPE_EASE = Object.freeze([
  Object.freeze([0, 1.0]), Object.freeze([0.32, 0.78]),
  Object.freeze([0.72, 0.95]), Object.freeze([1, 1.28]),
]);
// 湖水路线：开场压得很慢，中段慢慢提起来，收尾再松一口。
export const SHAPE_HOVER = Object.freeze([
  Object.freeze([0, 0.88]), Object.freeze([0.4, 0.72]),
  Object.freeze([0.78, 1.02]), Object.freeze([1, 1.28]),
]);
// 大圈路线：本来地速就高，曲线压平一些，免得起手就冲太猛。
export const SHAPE_GLIDE = Object.freeze([
  Object.freeze([0, 1.05]), Object.freeze([0.34, 0.88]),
  Object.freeze([0.74, 0.98]), Object.freeze([1, 1.15]),
]);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// 形状在归一化时间 x 上的取值（纯函数，无副作用）。
export function shapeAt(speed, x) {
  const keys = speed && speed.length >= 2 ? speed : SHAPE_EASE;
  const f = clamp01(x);
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (f <= b[0] || i === keys.length - 1) {
      const span = b[0] - a[0] || 1;
      const k = clamp01((f - a[0]) / span);
      return a[1] + (b[1] - a[1]) * (k * k * (3 - 2 * k));
    }
  }
  return 1;
}

// 形状的平均值（积分）：512 点中点法，曲线平滑，误差在 1e-6 量级。
export function shapeMean(speed) {
  const N = 512;
  let sum = 0;
  for (let i = 0; i < N; i++) sum += shapeAt(speed, (i + 0.5) / N);
  return sum / N;
}

const MEAN_CACHE = new WeakMap();
const meanOf = (speed) => {
  const key = speed && speed.length >= 2 ? speed : SHAPE_EASE;
  let m = MEAN_CACHE.get(key);
  if (m === undefined) { m = shapeMean(key); MEAN_CACHE.set(key, m); }
  return m;
};

export const routeDur = (entry) => entry?.dur || CINE_DUR_SEC;

// 成片第 tSec 秒的「航线倍率」：吃 pace 的整体快慢与形状的局部节奏。
// k=1 就是该环在 1× 航线速度下的巡航地速。
export function speedAt(entry, tSec) {
  const dur = routeDur(entry);
  const shape = shapeAt(entry?.speed, (Number(tSec) || 0) / dur);
  return (entry?.pace || 1) * shape / meanOf(entry?.speed);
}

// 成片第 tSec 秒时，航线时钟累计走过多少秒——速度曲线的定积分。QA 的
// ?route= 定格路径用它，才能和实际录制落在同一帧；超出成片时长后按尾速
// 线性外推（截图可以多飞一点，但不能再跳）。
export function flightSecAt(entry, tSec) {
  const dur = routeDur(entry);
  const t = Math.max(0, Number(tSec) || 0);
  const tEnd = Math.min(t, dur);
  const N = 64;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const a = tEnd * i / N, b = tEnd * (i + 1) / N;
    sum += (speedAt(entry, a) + speedAt(entry, b)) * 0.5 * (b - a);
  }
  return t > dur ? sum + (t - dur) * speedAt(entry, dur) : sum;
}

// 气候标签的唯一来源：主界面胶囊 / toast 与路线卡角标共用，避免两处文案
// 各改各的。main.js 直接从本模块 import。
export const SEASON_LABEL = Object.freeze({ spring: t('春'), summer: t('夏'), autumn: t('秋'), winter: t('冬') });
export const WEATHER_LABEL = Object.freeze({ clear: t('晴'), overcast: t('阴'), rain: t('雨'), snow: t('雪') });
export const LIGHT_LABEL = Object.freeze({ afternoon: t('午后'), golden: t('黄金时刻') });

const route = (def) => Object.freeze({
  dur: CINE_DUR_SEC,
  pace: 1,
  speed: SHAPE_EASE,
  ...def,
  climate: Object.freeze(def.climate),
  ...(def.portrait ? { portrait: Object.freeze({ ...def.portrait }) } : {}),
});

// 竖屏（宽高比 < 1）的机位覆盖。three 的 fov 是竖直的，9:16 的水平视角只有
// 16:9 的约 60%：按横屏调的 yaw 会把城堡挤出画面（实测晨光绕堡、远堡湖光的
// 城堡整个掉出框）。所以每条路线可以单独给一组 { yaw, pitch, fov, u }；
// 没给的字段回落横屏值，fov 给 0 表示继续用设置里的基准焦距。
// u 也允许覆盖：竖屏取景需要时，可以从环上另一个位置起手飞同一段。
const PORTRAIT_MAX_ASPECT = 0.92;
export function viewFor(entry, aspect) {
  // pitch 横屏也能给：湖面低飞压低高度后城堡会顶上画框，必须往下压一点。
  const base = { yaw: entry?.yaw ?? 0, pitch: Number.isFinite(entry?.pitch) ? entry.pitch : 0, fov: 0, u: entry?.u ?? 0 };
  const p = entry?.portrait;
  if (!p || !(aspect > 0 && aspect < PORTRAIT_MAX_ASPECT)) return base;
  return {
    yaw: Number.isFinite(p.yaw) ? p.yaw : base.yaw,
    pitch: Number.isFinite(p.pitch) ? p.pitch : base.pitch,
    fov: Number.isFinite(p.fov) && p.fov > 0 ? p.fov : 0,
    u: Number.isFinite(p.u) ? p.u : base.u,
  };
}

// 八条首发路线，覆盖三条环与四季。u / yaw / hero 会按 headless 截图验收
// 再微调。dur 是成片秒数：慢镜 12~14 秒，常规 10 秒；pace 是相对该环
// 巡航地速的倍率（<1 更慢更从容，>1 补回被压慢的观感）。
// **数组顺序就是面板里的推荐序**（2026-11-16 按 hero 帧构图强度重排：
// 城堡 + 湖 + 远山俱全的排前面），不是按环或季节分组。
export const CAPTURE_ROUTES = Object.freeze([
  route({
    id: 'castle-morning',
    name: t('晨光绕堡'),
    blurb: t('贴着城堡草地圈东侧滑过，主堡和远山一起入画'),
    ring: 0,
    u: 0.965,
    hero: 4.8,
    yaw: 0,
    dur: 10,
    pace: 1,
    speed: SHAPE_EASE,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
    // 竖屏机位：竖屏里城堡会掉出左边，机位右转 23°，让主堡落在左三分之一
    portrait: { yaw: 0.408 },
  }),
  route({
    id: 'outer-castle',
    name: t('远堡湖光'),
    blurb: t('大圈南段回望远堡，湖面与草甸一路铺到天边'),
    ring: 2,
    u: 0.44,
    hero: 5.4,
    yaw: 1.374,
    dur: 10,
    pace: 0.84,
    speed: SHAPE_GLIDE,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
    // 竖屏机位：竖屏里城堡在框外右侧，机位左转 21°，隔湖回望的纵深才立得住
    portrait: { yaw: 1.014 },
  }),
  route({
    id: 'castle-lift',
    name: t('云隙光抬头'),
    blurb: t('镜头抬向太阳，主堡守在左侧，光扇铺满上半屏'),
    ring: 0,
    u: 0.808,
    hero: 5.0,
    // 横屏机位右转 29°：主堡从画外拉回左三分之一，太阳仍在右上
    yaw: 0.309,
    dur: 11,
    pace: 0.86,
    speed: SHAPE_EASE,
    climate: { season: 'autumn', weather: 'clear', light: 'golden' },
    // 竖屏机位：竖屏水平视角只有横屏的六成，再右转 16.8°
    portrait: { yaw: 0.602 },
  }),
  route({
    id: 'lake-low',
    name: t('湖面低飞'),
    blurb: t('压着湖面低飞，水光从机腹下掠过，城堡在左前方地平线上'),
    ring: 1,
    // 起点 u=0.85 在湖的西侧水面；hero 5.4s 时正飞在湖心上方
    u: 0.85,
    hero: 5.4,
    // 湖圈重塑后（2026-11-18 按示意图红圈重新描点）西侧这一段是整片开阔水面；
    // 机位在默认视角上再转 58°，主堡落在左上远处的地平线、河道斜穿画面右半
    yaw: 1.884,
    pitch: 0.175,
    dur: 13,
    // 湖圈现在一圈 7.3km（1× 巡航 202km/h），1.2 倍率读出来是「没速度」；
    // 1.7 → 平均 344km/h，配合压低到水面以上，前景才有掠过的风感
    pace: 1.7,
    speed: SHAPE_HOVER,
    climate: { season: 'summer', weather: 'clear', light: 'afternoon' },
    // 竖屏机位：横屏那条水平岸线在竖屏里会把下半屏留成一片空水，
    // 压低 8° 让河道斜穿画面，两岸一起入框。
    portrait: { yaw: 2.313, pitch: -0.14 },
  }),
  route({
    id: 'winter-loop',
    name: t('雪原绕堡'),
    blurb: t('冬季绕城堡草地圈，雪原一路铺到山脚'),
    ring: 0,
    u: 0.25,
    hero: 4.8,
    yaw: 1.374,
    dur: 11,
    pace: 0.9,
    speed: SHAPE_EASE,
    climate: { season: 'winter', weather: 'clear', light: 'afternoon' },
    // 竖屏机位：竖屏里城堡会掉出左边，机位右转 11.5°
    portrait: { yaw: 1.575 },
  }),
  route({
    id: 'lake-golden',
    name: t('金湖回望'),
    blurb: t('黄昏里越过秋林回望主堡，湖光在右侧铺开'),
    ring: 1,
    // 起点 u=0.90 在湖的西北角；hero 5.0s 时正回头朝东南看
    u: 0.9,
    hero: 5.0,
    // 湖圈重塑后这一段是「贴着西岸往北飞」，城堡在身后左手：
    // 机位在默认视角上回头 33°，主堡落左三分之一、湖光从前景铺到右侧河口
    yaw: 1.671,
    dur: 12,
    // 同上：湖圈一圈 7.3km，1.15 太温吞；1.5 → 平均 304km/h
    pace: 1.5,
    speed: SHAPE_HOVER,
    climate: { season: 'autumn', weather: 'clear', light: 'golden' },
    // 竖屏机位：再右转 16.4°，主堡留在左三分之一
    portrait: { yaw: 1.957 },
  }),
  route({
    id: 'castle-rain',
    name: t('春雨绕堡'),
    blurb: t('雨幕里贴着城堡滑过，屋檐、村道和远湖一起入画'),
    ring: 0,
    u: 0.95,
    hero: 4.4,
    yaw: 0,
    dur: 10,
    pace: 0.95,
    speed: SHAPE_EASE,
    climate: { season: 'spring', weather: 'rain', light: 'afternoon' },
    // 竖屏机位：竖屏里城堡会掉出左边，机位右转 22°
    portrait: { yaw: 0.382 },
  }),
  route({
    id: 'outer-ridge',
    name: t('湖湾远山'),
    blurb: t('大圈北段掠过湖湾，草甸一路铺到城堡脚下'),
    ring: 2,
    u: 0.06,
    hero: 5.0,
    // 横屏机位右转 64°：原机位只有连绵山壁，转过来是河湾 + 主堡，
    // 山脊退到左右两条边
    yaw: 1.117,
    dur: 10,
    pace: 0.8,
    speed: SHAPE_GLIDE,
    climate: { season: 'summer', weather: 'overcast', light: 'afternoon' },
    // 竖屏机位：再右转 14.7°，河湾与主堡一起进框
    portrait: { yaw: 1.374 },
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
