// 珊瑚海的声场：全部合成，不引外部素材（和天空侧的环境音同一套纪律）。
//
// 场景是**浅海**：光能照到底、水是透的、礁石上一半是亮的。声场必须跟这个
// 走——早先写成了「深潜」的声音（55Hz 长垫 + 90Hz 棕噪轰鸣），耳朵落进
// 一口黑井里，画面却是明亮的浅海，两边互相拆台。现在的主层是**浪**：
// 缓慢涌起、带着白色高光的浪峰、退下去的水声；低频只留一点点体积感。
//
// 平台边界：整页跳转之后新文档没有用户激活，带声的 AudioContext 只能在
// 第一次手势里建起来。所以这里不摆「轻触开声」的按钮，挂窗口级捕获监听，
// 谁先碰一下谁点开——玩家进海底的第一件事就是拖动视角，听感上就是自动响。
// （程序里自己 dispatch 一个 PointerEvent 没用：合成事件的 isTrusted 是
// false，浏览器不认它为用户激活，play() 照样被拒。）

const SOUND_KEY = 'ghibli-ride.sound.v2';

/** 尊重天空页设置里的总开关与环境音开关（localStorage 跨页共享） */
function allowed() {
  try {
    const v = JSON.parse(localStorage.getItem(SOUND_KEY) || '{}');
    if (v && v.master === false) return false;
    if (v && v.amb === false) return false;
  } catch { /* 隐私模式：按默认开 */ }
  return true;
}

/** 配乐有自己的开关（设置里的「背景音乐」），与环境音分开 */
function musicAllowed() {
  try {
    const v = JSON.parse(localStorage.getItem(SOUND_KEY) || '{}');
    if (v && v.master === false) return false;
    if (v && v.bgm === false) return false;
  } catch { /* 隐私模式：按默认开 */ }
  return true;
}

export function createSeaAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const GESTURES = ['pointerdown', 'touchstart', 'keydown'];
  // 声明放最前：api 的 getter 与下面所有分支都可能先于 build 用到它
  const musEl = document.getElementById('bgm-sea');
  const api = {
    dispose,
    fadeOut,
    get state() { return ctx ? ctx.state : 'none'; },
    get muted() { return muted; },
    get music() { return { on: !!musEl && !musEl.paused, t: +(musEl?.currentTime ?? 0).toFixed(1), rs: musEl?.readyState ?? -1 }; },
    // 真机/headless QA：浪的包络是时间上的量，截图看不出来，只能读增益曲线
    levels: () => ({
      master: +(master?.gain.value ?? 0).toFixed(4),
      wave: +(waveGain?.gain.value ?? 0).toFixed(4),
      spray: +(sprayGain?.gain.value ?? 0).toFixed(4),
      music: +(musGain?.gain.value ?? 0).toFixed(4),
      elVol: +(musEl?.volume ?? 0).toFixed(4),
    }),
  };
  if (!AC) return api;

  let ctx = null;
  let master = null;
  let muted = !allowed();
  let disposed = false;
  let fading = false;        // 上浮时已经在往 0 走：别再排新的浪和气泡
  let bubbleTimer = 0;
  let waveTimer = 0;

  // ── 配乐 ────────────────────────────────────────────────────────
  // 合成声场是「介质」，这一段才是「曲子」：两页共用的 <audio id="bgm-sea">。
  // 走 WebAudio（createMediaElementSource）而不是元素音量——iOS 上
  // HTMLMediaElement.volume 只读，音量只能由 GainNode 说了算。
  // 同样的启动纪律：整页跳转后没有用户激活，play() 必须落在手势里；
  // 而数据不能等到那一下再下，进页就开始预取（元素 + fetch→blob）。
  const MUS_LEVEL = 0.44;        // 压在水流和气泡下面，是「背景」不是主角
  const MUS_FADE = 2.6;          // 进海底的淡入比天空更慢一点
  let musGain = null;
  let musWanted = musicAllowed();
  let musStarting = false;

  const MUS_ELEM = 0.42;          // 没有音频图可接时，元素自己该放多响
  const routeMusic = () => {
    if (!musEl || !ctx || musGain) return;
    try {
      const src = ctx.createMediaElementSource(musEl);
      musGain = ctx.createGain();
      musGain.gain.value = 0.0001;
      src.connect(musGain).connect(ctx.destination);
      // 音量交给 GainNode 之后，元素这一级必须回到 1，否则两处相乘
      try { musEl.volume = 1; } catch { /* iOS 只读 */ }
    } catch { /* 已经接过一次，或浏览器不支持 */ }
  };

  const startMusic = async () => {
    if (!musEl || !musWanted || disposed || musStarting || fading) return;
    if (!musEl.paused) return;
    musStarting = true;
    try {
      await musEl.play();
    } catch {
      // 没有激活：留着监听，下一次手势再试
      musStarting = false;
      return;
    }
    musStarting = false;
    routeMusic();
    if (musGain) {
      const t = ctx.currentTime;
      musGain.gain.cancelScheduledValues(t);
      musGain.gain.setValueAtTime(Math.max(0.0001, musGain.gain.value), t);
      musGain.gain.exponentialRampToValueAtTime(MUS_LEVEL, t + MUS_FADE);
    } else {
      // 环境音关掉时没有音频图可接，元素直接出声：音量只能靠元素自己
      // （iOS 上它是只读的，那就保持默认电平）。
      try { musEl.volume = MUS_ELEM; } catch { /* iOS 只读 */ }
    }
    // 两条路都就绪了就撤监听
    if (muted || (ctx && ctx.state === 'running')) removeGestures();
  };

  // 预取：元素流式 + 整段 blob 兜底。进页就跑，世界构建那几秒正好用掉。
  // 与天空页同一套理由——iOS 的 <audio>.preload 不可靠，tap 才下就来不及。
  const warmMusic = () => {
    if (!musEl || !musWanted || disposed || !musEl.paused) return;
    if (musEl.readyState < 2) {
      musEl.preload = 'auto';
      try { musEl.load(); } catch { /* 无所谓 */ }
    }
    const src = musEl.querySelector('source[type="audio/mp4"]')?.getAttribute('src');
    if (!src) return;
    fetch(src).then((r) => (r.ok ? r.blob() : null)).then((blob) => {
      if (!blob || disposed || !musWanted || !musEl.paused) return;
      if (musEl.currentSrc.startsWith('blob:')) return;
      musEl.src = URL.createObjectURL(blob);
      musEl.preload = 'auto';
      try { musEl.load(); } catch { /* 无所谓 */ }
    }).catch(() => {});
  };
  setTimeout(warmMusic, 400);
  // 尽力而为的自动起播。下潜这一跳是**用户点出来的**，部分环境（桌面 Chrome、
  // 部分安卓）会把这份激活带进新文档；iOS Safari 不会——那里这一下必然被
  // 拒，什么都不会发生，退回手势那条路（下面的捕获监听）。
  // 被拒的 Promise 由 startMusic 自己吞掉，不在这里加 try。
  setTimeout(() => { if (!disposed) startMusic(); }, 900);

  // 峰值。浪是主层，所以整张图比从前亮、但整体还是要比天空更「厚」一点，
  // 否则画面在水下、耳朵却在岸上。
  const LEVEL = 0.52;

  // 棕噪（低频重）留给「水底下那层体积感」，浪和浪花用粉噪/白噪。
  const noiseBuffer = (seconds, kind) => {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    if (kind === 'white') {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      return buf;
    }
    if (kind === 'pink') {
      // Paul Kellet 的粉噪滤波器：每倍频程能量相同，听感上「平」，
      // 这正是海浪那种没有明显音高的沙沙声。
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
      return buf;
    }
    // 棕噪：低频重、高频少
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    }
    return buf;
  };

  // 浪与浪花两条增益：包络由调度器写，节点在 build 里建
  let waveGain = null;
  let sprayGain = null;

  const build = () => {
    if (ctx || disposed || !AC) return !!ctx;
    try { ctx = new AC(); } catch { return false; }
    master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);

    const loopOf = (buf) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start();
      return s;
    };
    const pink = noiseBuffer(4, 'pink');
    const white = noiseBuffer(3, 'white');
    const brown = noiseBuffer(3, 'brown');

    // ① 浪（主层）：粉噪掐掉 140Hz 以下和 2.6kHz 以上的两端，只留中间那段
    //    「沙——」的质感，再用一条慢包络把它推上去、放下来。周期 4~8 秒，
    //    每个浪的高点都不一样，听起来才不像循环。
    const waveHP = ctx.createBiquadFilter();
    waveHP.type = 'highpass';
    waveHP.frequency.value = 140;
    waveHP.Q.value = 0.5;
    const waveLP = ctx.createBiquadFilter();
    waveLP.type = 'lowpass';
    waveLP.frequency.value = 2600;
    waveLP.Q.value = 0.4;
    waveGain = ctx.createGain();
    waveGain.gain.value = 0.0001;
    loopOf(pink).connect(waveHP).connect(waveLP).connect(waveGain).connect(master);

    // ② 浪花：白噪的高频带，在浪峰后一点点闪一下。浅海最抓耳朵的就是这层
    //    碎白的「哗」。压得很低，它是浪的装饰不是独立声部。
    const sprayBP = ctx.createBiquadFilter();
    sprayBP.type = 'bandpass';
    sprayBP.frequency.value = 3400;
    sprayBP.Q.value = 0.8;
    sprayGain = ctx.createGain();
    sprayGain.gain.value = 0.0001;
    loopOf(white).connect(sprayBP).connect(sprayGain).connect(master);

    // ③ 低频：只要「有体积」就够了。65/98Hz 两条正弦，比从前的 55/82.5/110
    //    三条矮得多，也不再有 90Hz 的棕噪轰鸣——那是深海的形状。
    const padLP = ctx.createBiquadFilter();
    padLP.type = 'lowpass';
    padLP.frequency.value = 190;
    padLP.Q.value = 0.6;
    const padG = ctx.createGain();
    padG.gain.value = 0.34;
    padLP.connect(padG).connect(master);
    for (const [f, g] of [[65, 0.34], [98, 0.15]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f + (Math.random() - 0.5) * 0.5;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(padLP);
      o.start();
    }
    // 0.06Hz 的呼吸：让这层体积感自己慢慢涨落
    const breathe = ctx.createOscillator();
    breathe.frequency.value = 0.06;
    const breatheG = ctx.createGain();
    breatheG.gain.value = 0.09;
    breathe.connect(breatheG).connect(padG.gain);
    breathe.start();

    // ④ 水流：棕噪过带通，中心频率被一条 0.05Hz 的 LFO 慢慢扫。抬到 900Hz
    //    一带——浅海的水是「流过去」，不是深海的「压下来」。
    const curBP = ctx.createBiquadFilter();
    curBP.type = 'bandpass';
    curBP.frequency.value = 900;
    curBP.Q.value = 0.6;
    const curG = ctx.createGain();
    curG.gain.value = 0.05;
    loopOf(brown).connect(curBP).connect(curG).connect(master);
    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.05;
    const sweepG = ctx.createGain();
    sweepG.gain.value = 300;
    sweep.connect(sweepG).connect(curBP.frequency);
    sweep.start();

    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(0.0001, t);
    master.gain.exponentialRampToValueAtTime(LEVEL, t + 3.2);

    // 第一个浪不用等太久：进海底 0.6s 就该听到水在动
    waveTimer = setTimeout(wave, 600);
    scheduleBubble();
    return true;
  };

  // 浪的包络：涌起（1.0~2.2s）→ 落下（2.2~3.8s），峰高每浪不同。
  // 相邻的浪允许重叠：真实的海本来就没有「一拍一拍」的边界。
  const wave = () => {
    if (!ctx || muted || disposed || fading) return;
    const t = ctx.currentTime + 0.05;
    const amp = 0.10 + Math.random() * 0.12;
    const rise = 1.0 + Math.random() * 1.2;
    const fall = 2.2 + Math.random() * 1.6;
    try {
      waveGain.gain.cancelScheduledValues(t);
      waveGain.gain.setValueAtTime(Math.max(0.0001, waveGain.gain.value), t);
      waveGain.gain.linearRampToValueAtTime(amp, t + rise);
      waveGain.gain.linearRampToValueAtTime(0.0008, t + rise + fall);
      // 浪花比浪峰晚一点点
      const st = t + rise * 0.85;
      sprayGain.gain.cancelScheduledValues(st);
      sprayGain.gain.setValueAtTime(0.0004, st);
      sprayGain.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.02, st + 0.45);
      sprayGain.gain.exponentialRampToValueAtTime(0.0004, st + 1.5);
    } catch { /* 上下文已经关了 */ }
    waveTimer = setTimeout(wave, 3800 + Math.random() * 4200);
  };

  // ⑤ 气泡：频率向上滑的极短正弦。浅海比深海热闹，间隔更短、音更高。
  const bubble = () => {
    if (!ctx || muted || disposed || fading) return;
    const t = ctx.currentTime + 0.02;
    const f0 = 520 + Math.random() * 900;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * (1.6 + Math.random() * 0.6), t + 0.07);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.028 + Math.random() * 0.026, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0002, t + 0.1);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 0.14);
  };
  const scheduleBubble = () => {
    bubbleTimer = setTimeout(() => { bubble(); scheduleBubble(); }, 600 + Math.random() * 2400);
  };

  // 配乐**先**由自动起播那条路（没有上下文、元素自己出声）放出来的话，
  // 第一次手势建好图之后要把它接进 GainNode——否则淡出、静音、音量控制
  // 在这条路上全是断的。接的时候从当前电平（MUS_ELEM）滑到目标，
  // 不能从 0.0001 起：那一瞬的「掉下去再涨回来」比不接还明显。
  const ensureRouted = () => {
    if (!musEl || musEl.paused || musGain || !ctx) return;
    routeMusic();
    if (!musGain) return;
    try {
      const t = ctx.currentTime;
      musGain.gain.cancelScheduledValues(t);
      musGain.gain.setValueAtTime(MUS_ELEM, t);
      musGain.gain.exponentialRampToValueAtTime(MUS_LEVEL, t + 0.9);
    } catch { /* 上下文已经关了 */ }
  };

  const removeGestures = () => {
    for (const ev of GESTURES) window.removeEventListener(ev, onGesture, true);
  };
  const onGesture = () => {
    if (disposed) return;
    // 环境音和配乐各有关闭的可能，谁在等就为谁留着手势：
    // 环境音关掉时不必建噪声图，配乐就直接由元素出声（没有 GainNode 可接）。
    let ambOk = muted;
    if (!muted) {
      if (!build()) { removeGestures(); return; }
      // 手势里 resume 才不会被自动播放策略拒绝
      if (ctx.state === 'suspended') ctx.resume()?.catch?.(() => {});
      ambOk = ctx.state === 'running';
    }
    // play() 必须在手势的同步栈里发出（异步的只是「等它兑现」）
    if (musWanted) {
      startMusic();
      // 已经在放（自动起播成功的那条路）：把元素接进刚建好的图
      ensureRouted();
    } else if (musEl && !musEl.paused) {
      try { musEl.pause(); } catch { /* 已停 */ }
    }
    if (ambOk && (!musWanted || (musEl && !musEl.paused) || !musEl)) removeGestures();
  };
  for (const ev of GESTURES) window.addEventListener(ev, onGesture, { passive: true, capture: true });

  document.addEventListener('visibilitychange', () => {
    if (!ctx || disposed) return;
    if (document.hidden) ctx.suspend()?.catch?.(() => {});
    else if (!muted && !fading) ctx.resume()?.catch?.(() => {});
  });

  /**
   * 上浮（或任何要离开这一页）时先把声音交出去：在 ms 内把配乐和环境音一起
   * 拉到 0。跳转必须等这个淡出走完——遮罩滑上去要 1.1s，正好用它。
   * 返回 Promise，到点兑现（调用方据此决定何时 dispose / 跳页）。
   */
  function fadeOut(ms = 1100) {
    if (disposed) return Promise.resolve();
    fading = true;
    removeGestures();
    clearTimeout(bubbleTimer);
    clearTimeout(waveTimer);
    const sec = Math.max(0.05, ms / 1000);
    const done = new Promise((res) => setTimeout(res, ms + 30));
    if (ctx) {
      try {
        const t = ctx.currentTime;
        if (master) {
          master.gain.cancelScheduledValues(t);
          master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
          master.gain.exponentialRampToValueAtTime(0.0001, t + sec);
        }
        if (musGain) {
          musGain.gain.cancelScheduledValues(t);
          musGain.gain.setValueAtTime(Math.max(0.0001, musGain.gain.value), t);
          musGain.gain.exponentialRampToValueAtTime(0.0001, t + sec);
        }
      } catch { /* 上下文已经关了 */ }
    }
    // 没有音频图的那条路（环境音关掉、只有元素在放）：桌面/安卓上 volume
    // 可写，就用 rAF 淡；iOS 只读，那就只能等 dispose 直接停。
    if (musEl && !musEl.paused && !musGain) {
      const from = musEl.volume;
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / ms);
        try { musEl.volume = Math.max(0, from * (1 - k)); } catch { /* iOS 只读 */ }
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    return done;
  }

  /** 上浮离开时调用：先淡出再关上下文，别让深海在跳转的那一拍被硬切断 */
  function dispose(fade = 0.9) {
    if (disposed) return;
    disposed = true;
    fading = true;
    removeGestures();
    clearTimeout(bubbleTimer);
    clearTimeout(waveTimer);
    // 配乐跟着一起收：先淡 GainNode（有图时），到点再 pause
    if (musGain && ctx) {
      try {
        const t = ctx.currentTime;
        musGain.gain.cancelScheduledValues(t);
        musGain.gain.setValueAtTime(Math.max(0.0001, musGain.gain.value), t);
        musGain.gain.exponentialRampToValueAtTime(0.0001, t + fade);
      } catch { /* 上下文已经关了 */ }
    }
    if (musEl) setTimeout(() => { try { musEl.pause(); } catch { /* 已停 */ } }, musGain ? fade * 1000 + 120 : 0);
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
      master.gain.exponentialRampToValueAtTime(0.0001, t + fade);
      setTimeout(() => { try { ctx.close(); } catch { /* 已关 */ } }, fade * 1000 + 150);
    } catch {
      try { ctx.close(); } catch { /* 已关 */ }
    }
  }

  return api;
}
