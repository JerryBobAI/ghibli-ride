// 确定性随机：mulberry32 + fork()。全项目禁 Math.random()（技能纪律 1）。
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function RNG(seed) {
  const f = mulberry32(seed);
  const r = {
    f,
    range(a, b) { return a + (b - a) * f(); },
    int(n) { return Math.floor(f() * n); },
    pick(arr) { return arr[Math.floor(f() * arr.length)]; },
    sign() { return f() < 0.5 ? -1 : 1; },
    gauss() {
      const u = Math.max(f(), 1e-7), v = f();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    // 派生独立子流：同一父种子下 fork 出来的子流互不干扰，
    // 这样给某处多摇一次随机数不会重掷别处布局（项目纪律：单条 RNG 流顺序）
    fork(salt) { return RNG((seed ^ Math.imul(salt + 1, 0x9E3779B1)) >>> 0); },
  };
  return r;
}
