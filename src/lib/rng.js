// 确定性随机 —— 技能纪律 1：所有随机过 RNG(seed)，禁 Math.random()
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function RNG(seed = 1) {
  const base = seed >>> 0;
  const next = mulberry32(base);
  return {
    seed: base,
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length) % arr.length],
    sign: () => (next() < 0.5 ? -1 : 1),
    chance: (p) => next() < p,
    gauss: () => {
      let u = 0;
      let v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    // 子流：同一 seed 下不同模块互不干扰
    fork: (tag = 0) => RNG((Math.imul(base, 1664525) + 1013904223 + Math.imul(tag, 2654435761)) >>> 0),
  };
}
