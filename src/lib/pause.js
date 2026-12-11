// 暂停：冻结世界、压暗画面、中央播放键。点画面 / Esc / Enter / Space 恢复。
//
// 做法参照 pov-ride-world，但这里有两处本页特有的事实，不能照抄：
//
// 1) 渲染循环的挂起不是本模块独占的（书房覆盖层也会挂）——boot.js 里按
//    理由记挂起，这里是 'pause' 那一份；
// 2) 配乐块与环境音块**各自**有「切回前台自动恢复」的逻辑，暂停界面还在
//    时它们会把声音垫回来。所以音频不在这里直接碰 <audio> / AudioContext，
//    只调用两个块自己的 hold()/release()，让它们带着内部状态一起让路。
//
// 自动暂停有两条路，macOS 上缺一不可：
//   - visibilitychange → hidden：切标签页、最小化、锁屏；
//   - window blur：Cmd+Tab 切到别的 App。这时标签页仍然「可见」，浏览器
//     不会触发 hidden——只挂 visibilitychange 的话，声音会一直放着。
// 切回来不自动恢复：回来那一刻用户还没准备好接管镜头，停在这由他按一下。
// 可见性监听挂在 window 捕获阶段——必须比配乐块自己的 visibilitychange
// （document 冒泡）先拿到事件，否则它先把 BGM 停了，hold() 记不到状态。

import { onKeydown, LAYER } from './keybus.js?v=20261119b';
import { t } from './i18n.js?v=20261201a';

const STYLE_ID = 'pause-style';
const CSS = `
.pause-fx {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  /* 中景经常是亮草地/水面，薄薄一层压不下去，「已暂停」三个字会读不出来：
     底色给到能压住白天的亮度，再在中心留一点光，避免整屏发死。 */
  background:
    radial-gradient(ellipse at 50% 46%, rgba(14, 18, 26, 0.42), rgba(8, 10, 14, 0.62) 72%);
  color: #f5f1e6;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.28s ease;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  -webkit-user-select: none;
}
.pause-fx[hidden] { display: none; }
.pause-fx.on { opacity: 1; }
/* 暂停时 HUD 全让路：压暗层上面再压一层按钮行，读起来像另一套界面。
   过渡写在两边都生效的地方——只写在 .is-paused 里的话，恢复那一刻类
   一摘，过渡也跟着没了，HUD 是「弹」回来的。 */
.hud { transition: opacity 0.25s ease; }
body.is-paused .hud { opacity: 0; }
body.is-paused .hud,
body.is-paused .hud * { pointer-events: none; }
.pause-play {
  width: 92px;
  height: 92px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(245, 241, 230, 0.62);
  background: rgba(16, 20, 28, 0.5);
  color: inherit;
  display: grid;
  place-items: center;
  cursor: pointer;
  box-shadow: 0 0 0 6px rgba(245, 241, 230, 0.06), 0 14px 40px rgba(0, 0, 0, 0.28);
  transition: transform 0.18s ease, background 0.18s ease, border-color 0.18s ease;
}
.pause-play:hover,
.pause-play:focus-visible {
  transform: scale(1.05);
  background: rgba(34, 40, 52, 0.62);
  border-color: rgba(255, 255, 255, 0.88);
  outline: none;
}
.pause-play svg { width: 32px; height: 32px; fill: currentColor; margin-left: 5px; }
.pause-hint {
  margin: 0;
  font-size: 13.5px;
  letter-spacing: 0.22em;
  opacity: 0.92;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.5);
}
.pause-sub {
  margin: -10px 0 0;
  font-size: 11.5px;
  letter-spacing: 0.1em;
  opacity: 0.56;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.45);
}
@media (max-width: 560px) {
  .pause-play { width: 76px; height: 76px; }
  .pause-play svg { width: 26px; height: 26px; }
  .pause-hint { font-size: 12px; }
}
`;

function installStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

export function createPause({ canPause = () => true, canAutoPause } = {}) {
  // 自动暂停比手动宽一点：面板开着也算「人走了」（切回来照样在暂停界面），
  // 但采集/录制/书房/全屏画这些有自己状态机的时候仍然不碰。
  const autoOk = canAutoPause || canPause;
  installStyle();

  const root = document.createElement('div');
  root.className = 'pause-fx';
  root.id = 'pause-fx';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t('已暂停'));
  root.innerHTML = `
    <button class="pause-play" type="button" aria-label="${t('继续飞行')}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 4.8 19 12 7.5 19.2Z"/></svg>
    </button>
    <p class="pause-hint">${t('已暂停')}</p>
    <p class="pause-sub">${t('点击画面继续')}</p>`;
  document.body.appendChild(root);

  let paused = false;
  let reason = '';

  const freeze = () => {
    window.__bgm?.hold();
    window.__ambience?.hold?.();
    window.__demo?.suspendLoop('pause');
  };
  const thaw = () => {
    window.__demo?.resumeLoop('pause');
    window.__bgm?.release();
    window.__ambience?.release?.();
  };

  const pause = (why = 'manual', { auto = false } = {}) => {
    if (paused || !(auto ? autoOk() : canPause())) return false;
    paused = true;
    reason = why;
    freeze();
    document.body.classList.add('is-paused');
    root.hidden = false;
    // 先撤 hidden 再加类：同一次布局里换，transition 才有起点
    requestAnimationFrame(() => root.classList.add('on'));
    return true;
  };

  const resume = () => {
    if (!paused) return false;
    paused = false;
    reason = '';
    thaw();
    document.body.classList.remove('is-paused');
    root.classList.remove('on');
    // 和点按的动效一起收；淡出的 280ms 里遮罩仍在，不接 pointer-events 也无妨
    setTimeout(() => { if (!paused) root.hidden = true; }, 300);
    window.__ambience?.ui?.('tap', { k: 2 });
    return true;
  };

  const toggle = () => (paused ? resume() : pause('manual'));

  // 遮罩整片可点：暂停中这层就是唯一的交互面，点哪儿都是「继续」
  root.addEventListener('click', () => resume());

  onKeydown(LAYER.pause, (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!paused) {
      if (e.code !== 'Escape') return;
      if (!pause('esc')) return;
      e.preventDefault();
      return;
    }
    // 暂停中除恢复键外全吞：驾驶键、气候键、截图键都不该在冻结的画面上生效
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') resume();
  });

  // 捕获阶段：抢在各音频块自己的可见性恢复之前
  window.addEventListener('visibilitychange', () => {
    if (document.hidden) pause('hidden', { auto: true });
  }, true);

  // 失焦（Cmd+Tab / 点别的窗口）：延迟一拍再判断——焦点挪进同源 iframe
  // （书房、钢琴、星夜）也会让窗口触发 blur，那不是「人走了」。这时候
  // activeElement 是 iframe，或 hasFocus() 仍然成立。
  window.addEventListener('blur', () => {
    setTimeout(() => {
      const ae = document.activeElement;
      if (ae && ae.tagName === 'IFRAME') return;
      if (document.hasFocus()) return;
      pause('blur', { auto: true });
    }, 120);
  });

  const api = {
    get paused() { return paused; },
    get reason() { return reason; },
    pause, resume, toggle,
  };
  window.__pause = api;
  return api;
}
