// 飞行日志与旅行护照：纯数据层。
//
// 这里只管「记什么、怎么存、怎么算」，不碰 DOM——面板与结算卡在
// journal-ui.js，采样循环在 main.js。单测（tools/journal.test.mjs）直接喂
// 合成时钟与内存 storage。
//
// 两把键：
//   journal  —— 按本地自然日分桶的流水（今日页）
//   passport —— 累计与首见邮戳（单一事实源；今日汇总现算，不存第二份）

import { t } from './i18n.js?v=20261201a';

export const JOURNAL_KEY = 'ghibli-ride.journal.v1';
export const PASSPORT_KEY = 'ghibli-ride.passport.v1';
export const MAX_DAYS = 30;
export const MAX_PER_DAY = 20;

// 「首见」邮戳。顺序就是面板里的展示顺序，分组给 UI 画小标题。
export const STAMP_DEFS = Object.freeze([
  { id: 'castle', group: 'place', label: t('城堡') },
  { id: 'estate', group: 'place', label: t('庄园') },
  { id: 'lake', group: 'place', label: t('湖畔') },
  { id: 'windmill', group: 'place', label: t('风车田') },
  { id: 'cloud', group: 'alt', label: t('云端'), hint: t('飞到 500m 以上') },
  { id: 'spring', group: 'season', label: t('春') },
  { id: 'summer', group: 'season', label: t('夏') },
  { id: 'autumn', group: 'season', label: t('秋') },
  { id: 'winter', group: 'season', label: t('冬') },
  { id: 'rain', group: 'weather', label: t('雨') },
  { id: 'snow', group: 'weather', label: t('雪') },
  { id: 'golden', group: 'light', label: t('黄金时刻'), hint: t('切到黄金时刻') },
]);

export const STAMP_GROUPS = Object.freeze([
  { id: 'place', label: t('地点') },
  { id: 'alt', label: t('高度') },
  { id: 'season', label: t('季节') },
  { id: 'weather', label: t('天气') },
  { id: 'light', label: t('光照') },
]);

const STAMP_IDS = new Set(STAMP_DEFS.map((s) => s.id));

const pad2 = (n) => String(n).padStart(2, '0');

// 本地自然日键。跨午夜当场落进新的一天，不需要定时器。
export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function fmtClock(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtDist(m) {
  const v = Number.isFinite(m) ? Math.max(0, m) : 0;
  if (v >= 10000) return `${(v / 1000).toFixed(0)} km`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)} km`;
  return `${Math.round(v)} m`;
}

export function fmtDur(sec) {
  const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return t('{h} 小时 {m} 分', { h, m });
  if (m) return t('{m} 分 {r} 秒', { m, r });
  return t('{r} 秒', { r });
}

// 结算卡 / 列表里的紧凑写法：1 小时说成 1 小时，不拖一串秒。
export function fmtDurShort(sec) {
  const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  if (s >= 3600) return t('{h} 小时 {m} 分', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  if (s >= 60) return t('{m} 分', { m: Math.floor(s / 60) });
  return t('{s} 秒', { s });
}

// 一帧位移超过这个值就按瞬移处理（开场落点、QA 传送都不该算里程）。
const TELEPORT_M = 80;
// 时间步长上限：切回前台 / 断点调试回来的大 dt 不计时。
const MAX_DT = 0.35;

function normJournal(raw) {
  const out = { days: {} };
  if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return out;
  for (const [key, list] of Object.entries(raw.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Array.isArray(list)) continue;
    out.days[key] = list.filter((e) => e && typeof e === 'object')
      .slice(-MAX_PER_DAY)
      .map((e) => ({
        t: typeof e.t === 'string' ? e.t : '',
        dist: Number(e.dist) || 0,
        sec: Number(e.sec) || 0,
        maxAlt: Number(e.maxAlt) || 0,
        climate: e.climate && typeof e.climate === 'object'
          ? { season: e.climate.season, weather: e.climate.weather, light: e.climate.light }
          : null,
        places: Array.isArray(e.places) ? e.places.filter((id) => typeof id === 'string') : [],
        stamps: Array.isArray(e.stamps) ? e.stamps.filter((id) => STAMP_IDS.has(id)) : [],
      }));
  }
  return out;
}

function normPassport(raw) {
  const out = { stamps: {}, dist: 0, sec: 0, flights: 0, since: null };
  if (!raw || typeof raw !== 'object') return out;
  if (raw.stamps && typeof raw.stamps === 'object') {
    for (const [id, day] of Object.entries(raw.stamps)) {
      if (STAMP_IDS.has(id) && typeof day === 'string') out.stamps[id] = day;
    }
  }
  out.dist = Math.max(0, Number(raw.dist) || 0);
  out.sec = Math.max(0, Number(raw.sec) || 0);
  out.flights = Math.max(0, Math.floor(Number(raw.flights) || 0));
  out.since = typeof raw.since === 'string' ? raw.since : null;
  return out;
}

export function createJournal({ storage = globalThis.localStorage, now = () => new Date() } = {}) {
  const read = (key, fallback) => {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  };

  // 读一次就留在内存里：隐私模式下 getItem 会抛，写入也会抛——全部操作照常
  // 进行，只是关页即失。比每帧 try/catch 一遍干净。
  let journal = normJournal(read(JOURNAL_KEY));
  let passport = normPassport(read(PASSPORT_KEY));

  const save = (key, value) => {
    try { storage?.setItem(key, JSON.stringify(value)); } catch { /* 禁用 localStorage：内存态 */ }
  };

  const trimDays = () => {
    const keys = Object.keys(journal.days).sort();
    while (keys.length > MAX_DAYS) {
      delete journal.days[keys.shift()];
    }
  };

  // 见即点亮：地点进圈、高度过线、当前气候。只在新邮戳出现时才写盘。
  // 返回本次新点亮的 id（结算卡用它报「新邮戳」）。
  const touchStamps = ({ places = [], climate = null, alt = 0 } = {}) => {
    const day = dateKey(now());
    const got = [];
    const add = (id) => {
      if (!STAMP_IDS.has(id) || passport.stamps[id]) return;
      passport.stamps[id] = day;
      got.push(id);
    };
    for (const id of places) add(id);
    if (alt >= 500) add('cloud');
    if (climate) {
      add(climate.season);
      if (climate.weather === 'rain' || climate.weather === 'snow') add(climate.weather);
      if (climate.light === 'golden') add('golden');
    }
    if (got.length) save(PASSPORT_KEY, passport);
    return got;
  };

  const recordFlight = ({ dist, sec, maxAlt, climate, places, stamps, at = now() }) => {
    const key = dateKey(at);
    const entry = {
      t: fmtClock(at),
      dist: Math.round(Number(dist) || 0),
      sec: Math.round(Number(sec) || 0),
      maxAlt: Math.round(Number(maxAlt) || 0),
      climate: climate
        ? { season: climate.season, weather: climate.weather, light: climate.light }
        : null,
      places: Array.isArray(places) ? [...places].filter((id) => STAMP_IDS.has(id)) : [],
      stamps: Array.isArray(stamps) ? stamps.filter((id) => STAMP_IDS.has(id)) : [],
    };
    const list = journal.days[key] || (journal.days[key] = []);
    list.push(entry);
    if (list.length > MAX_PER_DAY) list.splice(0, list.length - MAX_PER_DAY);
    trimDays();
    save(JOURNAL_KEY, journal);

    passport.dist += entry.dist;
    passport.sec += entry.sec;
    passport.flights += 1;
    if (!passport.since) passport.since = key;
    save(PASSPORT_KEY, passport);
    return { entry, today: todaySummary() };
  };

  const todaySummary = () => {
    const key = dateKey(now());
    const entries = journal.days[key] || [];
    return {
      date: key,
      count: entries.length,
      dist: entries.reduce((a, e) => a + e.dist, 0),
      sec: entries.reduce((a, e) => a + e.sec, 0),
      entries: entries.slice(),
    };
  };

  const clearAll = () => {
    journal = { days: {} };
    passport = { stamps: {}, dist: 0, sec: 0, flights: 0, since: null };
    try {
      storage?.removeItem(JOURNAL_KEY);
      storage?.removeItem(PASSPORT_KEY);
    } catch { /* 内存态直接丢 */ }
  };

  return {
    get journal() { return journal; },
    get passport() { return passport; },
    touchStamps,
    recordFlight,
    todaySummary,
    clearAll,
  };
}

// 一趟飞行的采样状态机。tick 每帧调；落地的那一帧把总结交给 onLand。
export function createTracker(journal, { places = [], onLand = null, minSec = 15, minDist = 500 } = {}) {
  let armed = false;
  let wasAir = false;
  let sec = 0;
  let dist = 0;
  let maxAlt = 0;
  let last = null;             // 上一帧位置，{x,y,z}
  let seen = new Set();        // 本趟进过圈的地标 id
  let stamps = [];             // 本趟新点亮的邮戳（结算卡上报）
  let stampAcc = 0;

  const reset = () => {
    sec = 0; dist = 0; maxAlt = 0; last = null;
    seen = new Set(); stamps = []; stampAcc = 0;
  };

  const markSeen = (x, z, y, climate) => {
    for (const p of places) {
      if (Math.hypot(x - p.x, z - p.z) <= p.radius) seen.add(p.id);
    }
    for (const id of journal.touchStamps({ places: [...seen], climate, alt: y })) {
      // 同一次 touch 会把已点亮的全量传进去，所以只收「这次新出现的」。
      if (!stamps.includes(id)) stamps.push(id);
    }
  };

  return {
    get armed() { return armed; },
    get state() {
      return {
        armed, wasAir,
        dist: Math.round(dist),
        sec: Math.round(sec),
        maxAlt: Math.round(maxAlt),
        places: [...seen],
        stamps: [...stamps],
      };
    },
    // 开场卡关掉之后才开始记账：问「想怎么飞」的那几十秒不算飞行。
    arm() { armed = true; reset(); wasAir = true; },
    disarm() { armed = false; reset(); },

    tick({ x, y, z, phase, halted, climate, dt }) {
      if (!armed) return;
      const air = phase !== 'ground';

      if (!wasAir && air) { reset(); wasAir = true; return; }
      if (wasAir && !air) {
        wasAir = false;
        const flight = { dist, sec, maxAlt, climate, places: [...seen], stamps: [...stamps] };
        reset();
        // 短跳不记账：落地又马上起飞 / 只挪了两步不算一趟。
        if (flight.sec >= minSec || flight.dist >= minDist) {
          const out = journal.recordFlight(flight);
          onLand?.(out);
        }
        return;
      }
      if (!air || halted) return;

      const step = Number.isFinite(dt) ? Math.min(dt, MAX_DT) : 0;
      if (step <= 0) return;
      sec += step;
      if (y > maxAlt) maxAlt = y;
      if (last) {
        const d = Math.hypot(x - last.x, y - last.y, z - last.z);
        if (d <= TELEPORT_M) dist += d;
      }
      last = { x, y, z };

      stampAcc += step;
      if (stampAcc >= 1) { stampAcc = 0; markSeen(x, z, y, climate); }
    },
  };
}
