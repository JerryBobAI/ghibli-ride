// 技能「质量自适应」：像素预算恒定，帧时间连续超阈值才降档，避免抖动式反复横跳。
export function createGovernor(renderer, opts = {}) {
  const {
    cap = Math.min(window.devicePixelRatio || 1, 2),
    min = 0.8,
    targetMs = 16.7,
    upshiftFrames = 150,
  } = opts;

  let dpr = cap;
  let slowStreak = 0;
  let fastStreak = 0;
  let last = 0;
  let locked = false;

  renderer.setPixelRatio(dpr);

  function apply() {
    renderer.setPixelRatio(dpr);
    if (typeof renderer.__onPixelRatioChange === 'function') renderer.__onPixelRatioChange();
  }

  return {
    get dpr() {
      return dpr;
    },
    lock() {
      locked = true;
    },
    unlock() {
      locked = false;
    },
    // 每帧喂入真实帧时间（ms）
    tick(ms) {
      if (locked) return;
      // 与上一帧差值过大说明是切标签/首帧，忽略
      if (last > 0 && Math.abs(ms - last) > 120) {
        last = ms;
        return;
      }
      last = ms;

      if (ms > targetMs * 1.17) {
        slowStreak++;
        fastStreak = 0;
      } else if (ms < targetMs * 0.92) {
        fastStreak++;
        slowStreak = 0;
      } else {
        slowStreak = 0;
      }

      if (slowStreak >= 2 && dpr > min) {
        dpr = Math.max(min, dpr * 0.85);
        slowStreak = 0;
        apply();
      } else if (fastStreak >= upshiftFrames && dpr < cap) {
        dpr = Math.min(cap, dpr * 1.08);
        fastStreak = 0;
        apply();
      }
    },
    reset() {
      slowStreak = 0;
      fastStreak = 0;
      last = 0;
    },
  };
}
