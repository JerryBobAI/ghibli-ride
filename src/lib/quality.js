// 技能「质量自适应」：像素预算恒定，帧时间连续超阈值才降档，避免抖动式反复横跳。
//
// 两种模式：
//  · upscale: true（默认，桌面用）—— 慢就降、够快再升。要求 cap 高于 min 才有意义；
//    cap === min 时行为等同锁死。
//  · upscale: false（手机用）—— **只降不升**：从原生像素比起跑，一个完整窗口内
//    平均帧时长持续超标才降一档，降过就锁死。手机 GPU 会热降频，能升回来也不该
//    在「降 → 变快 → 升 → 又慢」之间来回抖：每次改像素比都要重建整条后处理的
//    render target，画面上就是一闪一闪。宁可少一档清晰度，也不要画面打摆子。
export function createGovernor(renderer, opts = {}) {
  const {
    cap = Math.min(window.devicePixelRatio || 1, 2),
    min = 0.8,
    targetMs: target0 = 16.7,
    upshiftFrames = 150,
    // 只降不升档的判据：先空跑 warmupMs（首帧的着色器编译、纹理上传全在这里面，
    // 拿它当负荷会一进场景就砍分辨率），之后每个 windowMs 收一个平均帧时长。
    upscale = true,
    warmupMs = 2500,
    windowMs = 1000,
    downRatio = 1.18,
    stepRatio = 0.84,
    maxDrops = 3,
  } = opts;

  // 隔帧配平时「一帧占几个刷新周期」是常态，16.7ms 的固定目标会把 25/33ms 的
  // 正常节奏判成超时，一路砍到最低分辨率。由 boot 按当前倍数喂进真实预算。
  let targetMs = target0;
  let dpr = cap;
  let slowStreak = 0;
  let fastStreak = 0;
  let last = 0;
  let locked = false;
  // 只降不升档的账面
  let ranMs = 0;
  let winT = 0;
  let winSum = 0;
  let winN = 0;
  let drops = 0;

  renderer.setPixelRatio(dpr);

  function apply() {
    renderer.setPixelRatio(dpr);
    if (typeof renderer.__onPixelRatioChange === 'function') renderer.__onPixelRatioChange();
  }

  return {
    get dpr() {
      return dpr;
    },
    get drops() {
      return drops;
    },
    get mode() {
      return upscale ? 'up-down' : 'down-only';
    },
    // 已经砍到最低分辨率：boot 的隔帧配平靠这个判断「降画质救不回来了，
    // 该降帧率了」。
    get atFloor() {
      return dpr <= min + 1e-3;
    },
    lock() {
      locked = true;
    },
    // 隔帧配平时把目标换成「倍数 × 刷新周期」，否则正常的 25/33ms 节奏会被
    // 当成超时反复降档。
    setTarget(ms) {
      if (ms > 0) targetMs = ms;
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

      if (!upscale) {
        ranMs += ms;
        if (ranMs < warmupMs) return;
        winT += ms;
        winSum += ms;
        winN++;
        if (winT < windowMs) return;
        const avg = winSum / winN;
        winT = 0;
        winSum = 0;
        winN = 0;
        if (avg > targetMs * downRatio && dpr > min + 1e-3 && drops < maxDrops) {
          dpr = Math.max(min, Math.round(dpr * stepRatio * 10) / 10);
          drops++;
          apply();
          // 降够了就彻底停手：再触发只会多几次重建闪烁，救不回观感
          if (drops >= maxDrops) locked = true;
        }
        return;
      }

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
      ranMs = 0;
      winT = 0;
      winSum = 0;
      winN = 0;
    },
  };
}
