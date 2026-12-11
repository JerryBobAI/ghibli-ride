// 垂直深潜转场 —— 飞行世界与珊瑚海之间唯一的过场，同时也是水下世界的加载页。
//
// 两个世界各有自己的 tonemap 管线（Uchimura vs ACES），合不到一个场景里；
// 而水下世界整段构建约 2.6s、退出即释放，所以「换世界」天然是一次重新加载。
// 与其让浏览器白屏，不如把这段构建时间做成一次下潜：暖色天空被深海吞没，
// 光柱从水面斜插下来，气泡往上跑。方向和「潜下去」一致，加载感就消失了。
//
// 跨页面存活靠 sessionStorage：点「潜水」时写一个标记再跳转，落地页读到标记
// 就把遮罩先铺上（早于第一帧，不会白闪），构建完再把它推走。

import { t } from '../src/lib/i18n.js?v=20261201a';

const KEY = 'ghibli:sea-transition';
const STYLE_ID = 'sea-transition-style';

const CSS = `
.sea-transition {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  overflow: hidden;
  color: #f4f1e8;
  background: linear-gradient(180deg,
    #ffe9c2 0%,
    #f7dcae 9%,
    #cfe2d6 20%,
    #7dc6d0 36%,
    #2f93b4 56%,
    #12556f 77%,
    #061e2c 100%);
  transform: translateY(-100%);
  transition: transform 1.05s cubic-bezier(0.72, 0, 0.28, 1);
  will-change: transform;
  contain: strict;
  touch-action: none;
  cursor: default;
}
/* 上浮时方向反过来：深海从底下退走，暖色从天上落下来 */
.sea-transition[data-dir="out"] {
  background: linear-gradient(0deg,
    #ffe9c2 0%,
    #f7dcae 9%,
    #cfe2d6 20%,
    #7dc6d0 36%,
    #2f93b4 56%,
    #12556f 77%,
    #061e2c 100%);
  transform: translateY(100%);
}
.sea-transition.is-shown { transform: translateY(0); }
/* 跨页接力的第二段：上一页已经把遮罩推到满屏，落地这页直接就是终点位，不重播 */
.sea-transition.is-instant { transition: none; }
/* 就绪态：整块遮罩变成「轻触继续」。这一下点击是必需的——浏览器只允许在
   用户手势里起 AudioContext，天空的风声和琶音全靠它。 */
.sea-transition.is-ready { cursor: pointer; }
/* 就绪提示会压在渐变最亮的下半段（浅青→米白），白字在那儿根本读不出来，
   所以给它自己一块深色胶囊。 */
.sea-transition.is-ready .sea-transition-status {
  color: #fff;
  font-size: 12px;
  letter-spacing: 0.22em;
  padding: 9px 20px 9px 22px;
  border-radius: 999px;
  background: rgba(4, 26, 38, 0.42);
  box-shadow: 0 2px 16px rgba(4, 24, 36, 0.22);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  animation: sea-tap-pulse 2.4s ease-in-out infinite;
}
@keyframes sea-tap-pulse {
  0%, 100% { opacity: 0.72; }
  50%      { opacity: 1; }
}
.sea-transition.is-ready .sea-transition-bar > i {
  background: rgba(255, 255, 255, 1);
  box-shadow: 0 0 12px rgba(255, 255, 255, 0.6);
}
.sea-transition.is-gone { transform: translateY(100%); }
.sea-transition[data-dir="out"].is-gone { transform: translateY(-100%); }

/* 水面 —— 顶上一道细亮线，暗示「这里是海面」 */
.sea-transition-surface {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: rgba(255, 255, 255, 0.55);
  filter: blur(1px);
  opacity: 0.7;
}

/* 光柱：从水面斜插下来，只在上半段可见（深了就没有光了） */
.sea-transition-shafts {
  position: absolute;
  inset: 0;
  mask-image: linear-gradient(180deg, #000 0%, #000 42%, transparent 78%);
  -webkit-mask-image: linear-gradient(180deg, #000 0%, #000 42%, transparent 78%);
  pointer-events: none;
}
.sea-transition-shafts i {
  position: absolute;
  top: -12%;
  width: var(--w);
  height: 92%;
  background: linear-gradient(180deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.30) 26%,
    rgba(255, 255, 255, 0.16) 62%,
    rgba(255, 255, 255, 0) 100%);
  filter: blur(11px);
  transform: skewX(-7deg);
  animation: sea-shaft-sway var(--dur) ease-in-out infinite alternate;
  animation-delay: var(--delay);
}
@keyframes sea-shaft-sway {
  from { transform: skewX(-7deg) translateX(-9px) scaleY(1); opacity: 0.55; }
  to   { transform: skewX(-4deg) translateX(13px) scaleY(1.08); opacity: 0.95; }
}

/* 气泡：少量大气泡，密度低才不吵 */
.sea-transition-bubbles { position: absolute; inset: 0; pointer-events: none; }
.sea-transition-bubbles i {
  position: absolute;
  bottom: -8%;
  width: var(--s);
  height: var(--s);
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.42);
  background: radial-gradient(circle at 34% 30%, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.05) 62%);
  animation: sea-bubble-rise var(--dur) linear infinite;
  animation-delay: var(--delay);
  opacity: 0;
}
@keyframes sea-bubble-rise {
  0%   { transform: translate3d(0, 0, 0) scale(0.7); opacity: 0; }
  12%  { opacity: 0.85; }
  70%  { opacity: 0.6; }
  100% { transform: translate3d(var(--drift), -108vh, 0) scale(1.15); opacity: 0; }
}

.sea-transition-ui {
  position: relative;
  z-index: 2;
  text-align: center;
  padding: 0 24px;
  text-shadow: 0 1px 18px rgba(4, 24, 36, 0.45);
}
.sea-transition-kicker {
  margin: 0 0 18px;
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: rgba(255, 247, 232, 0.78);
}
.sea-transition-title {
  margin: 0;
  font-size: clamp(30px, 5.4vw, 58px);
  font-weight: 500;
  letter-spacing: 0.22em;
  text-indent: 0.22em;
  color: #fffaf0;
}
.sea-transition-lead {
  margin: 16px 0 0;
  font-size: 13px;
  letter-spacing: 0.16em;
  color: rgba(244, 241, 232, 0.8);
}
.sea-transition-meta {
  margin-top: clamp(38px, 9vh, 84px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
/* 1px 细进度线：太粗会像下载条，细线才读得出「还在铺」而不是「卡住了」 */
.sea-transition-bar {
  display: block;
  width: clamp(160px, 22vw, 240px);
  height: 1px;
  background: rgba(255, 255, 255, 0.2);
  overflow: hidden;
}
.sea-transition-bar > i {
  display: block;
  height: 100%;
  width: 0%;
  background: rgba(255, 255, 255, 0.92);
  transition: width 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}
.sea-transition-status {
  font-size: 11px;
  letter-spacing: 0.2em;
  color: rgba(244, 241, 232, 0.72);
  font-variant-numeric: tabular-nums;
}

@media (prefers-reduced-motion: reduce) {
  .sea-transition { transition-duration: 0.35s; }
  .sea-transition-shafts i,
  .sea-transition-bubbles i { animation: none; }
  .sea-transition-bubbles i { opacity: 0.4; }
  .sea-transition.is-ready .sea-transition-status { animation: none; opacity: 1; }
}
`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

// 固定种子的伪随机：每次下潜的气泡/光柱位置一致，不会有「这次布局不一样」的突兀
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const COPY = {
  in: {
    kicker: 'GHIBLI RIDE · DESCENT',
    title: t('潜入珊瑚海'),
    lead: t('光会先到，回声随后'),
    status: t('正在下潜'),
  },
  out: {
    kicker: 'GHIBLI RIDE · ASCENT',
    title: t('浮出水面'),
    lead: t('风还在，云也没散'),
    status: t('正在上浮'),
  },
};

/**
 * 建一个转场遮罩。调用方负责 show() → setStage() → exit()。
 * @param {'in'|'out'} dir in = 从天空潜进海里，out = 从海里升回天空
 * @param {{instant?: boolean, copy?: object}} opts
 *   instant = 落地页直接铺满，不播入场动画
 *   （跳转前那一页已经把遮罩推上来了，这边再播一次会看出「推了两次」）
 *   copy = 逐字段覆盖文案表（kicker/title/lead/status），湖庄入口用
 *   「走进湖庄」替换潜海文案——潜海的「潜入珊瑚海」大字在走进别墅时
 *   显示语义错位。
 */
export function createDiveTransition(dir = 'in', opts = {}) {
  ensureStyle();
  const copy = { ...(COPY[dir] || COPY.in), ...(opts.copy || {}) };
  const rnd = seeded(dir === 'out' ? 9137 : 4271);

  const el = document.createElement('div');
  el.className = 'sea-transition' + (opts.instant ? ' is-instant is-shown' : '');
  el.dataset.dir = dir;
  el.setAttribute('aria-hidden', 'true');

  const shafts = [];
  const SHAFT_N = 5;
  for (let i = 0; i < SHAFT_N; i++) {
    const w = 48 + rnd() * 92;
    const left = 6 + rnd() * 84;
    shafts.push(
      `<i style="left:${left.toFixed(1)}%;--w:${w.toFixed(0)}px;` +
        `--dur:${(7 + rnd() * 6).toFixed(1)}s;--delay:${(-rnd() * 6).toFixed(1)}s"></i>`
    );
  }
  const bubbles = [];
  const BUBBLE_N = 13;
  for (let i = 0; i < BUBBLE_N; i++) {
    const s = 5 + rnd() * 15;
    bubbles.push(
      `<i style="left:${(4 + rnd() * 92).toFixed(1)}%;--s:${s.toFixed(0)}px;` +
        `--dur:${(6.5 + rnd() * 7).toFixed(1)}s;--delay:${(-rnd() * 10).toFixed(1)}s;` +
        `--drift:${((rnd() - 0.5) * 70).toFixed(0)}px"></i>`
    );
  }

  el.innerHTML =
    `<div class="sea-transition-surface"></div>` +
    `<div class="sea-transition-shafts">${shafts.join('')}</div>` +
    `<div class="sea-transition-bubbles">${bubbles.join('')}</div>` +
    `<div class="sea-transition-ui">` +
    `<p class="sea-transition-kicker">${copy.kicker}</p>` +
    `<h2 class="sea-transition-title">${copy.title}</h2>` +
    `<p class="sea-transition-lead">${copy.lead}</p>` +
    `<div class="sea-transition-meta">` +
    `<span class="sea-transition-bar"><i></i></span>` +
    `<span class="sea-transition-status">${copy.status}</span>` +
    `</div></div>`;

  document.body.appendChild(el);
  const bar = el.querySelector('.sea-transition-bar > i');
  const statusEl = el.querySelector('.sea-transition-status');
  let gone = false;
  let ready = false;
  let onTap = null;

  // 就绪后整块遮罩就是一颗按钮。用 pointerdown 而不是 click：手势解锁音频要求
  // 事件处在用户激活（user activation）窗口里，pointerdown 比 click 更早也最稳。
  el.addEventListener('pointerdown', (e) => {
    if (!ready || !onTap || gone) return;
    e.preventDefault();
    const fn = onTap;
    onTap = null;      // 一次性：连点时别把回调放两遍
    fn();
  });

  // 第一帧后再加类，否则浏览器会把「初始 transform」和「目标 transform」
  // 合并成一帧，动画直接跳过
  const raf = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));

  const api = {
    el,
    /** 铺上来。direction 决定从哪一边推入。 */
    show() {
      api.setStage(copy.status, 0);
      raf(() => el.classList.add('is-shown'));
      return api;
    },
    /** 构建进度：label 是当前阶段的文案，frac 0..1 */
    setStage(label, frac = 0) {
      if (bar) bar.style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
      if (statusEl && label) statusEl.textContent = label;
      return api;
    },
    /**
     * 切成「就绪态」：进度条走满、文案换成提示、整块遮罩可点。
     * 用在跨页落地上——世界已经建好，剩下的只是等一次用户手势来起音频。
     */
    markReady(label) {
      ready = true;
      el.classList.add('is-ready');
      api.setStage(label || t('轻触继续'), 1);
      return api;
    },
    /** 注册就绪后的点击回调。只保留最后一个。 */
    onTap(cb) {
      onTap = typeof cb === 'function' ? cb : null;
      return api;
    },
    /** 推走并移除。resolve 在动画结束后。 */
    exit() {
      if (gone) return Promise.resolve();
      gone = true;
      return new Promise((res) => {
        // is-instant 的本意只是「落地页别再播一遍入场」，但它连 transform 的
        // 过渡一起关掉了——退场于是变成硬切：满屏渐变「啪」地消失，读起来
        // 就是转场末尾闪一下。摘掉类、同步回流一次，让 1.05s 的滑动重新生效，
        // 两个方向都以「推走」收尾。
        if (el.classList.contains('is-instant')) {
          el.classList.remove('is-instant');
          void el.offsetHeight;
        }
        el.classList.add('is-gone');
        setTimeout(() => {
          el.remove();
          res();
        }, 1100);
      });
    },
    /** 立刻拆掉，不留 DOM */
    dispose() {
      gone = true;
      el.remove();
    },
  };
  return api;
}

/** 记录「接下来这一跳是去水下 / 回天空」，跳转前调用 */
export function markTransition(dir) {
  try { sessionStorage.setItem(KEY, dir); } catch { /* 隐私模式下没有存储，退化成本页遮罩 */ }
}

/** 读出并清掉标记。页面落地时调用一次。 */
export function consumeTransition() {
  try {
    const v = sessionStorage.getItem(KEY);
    if (v) sessionStorage.removeItem(KEY);
    return v === 'in' || v === 'out' ? v : null;
  } catch {
    return null;
  }
}
