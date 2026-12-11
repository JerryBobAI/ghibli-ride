// 开场模式选择 + 首次引导。
//
// 启动页退场后问一次「今天想怎么飞」：自由飞 / 沿航线 / 去某地。选完就
// 不再出现（一次标签页会话只问一次；从水下回来也不重复问）。引导条是另一件
// 事：第一次打开时给三行操作提示，之后永不再弹。
//
// 这里只负责界面与选择结果，不碰飞行器——回调交给 main.js。

import { onKeydown, LAYER } from './keybus.js?v=20261119b';
import { t } from './i18n.js?v=20261201a';

const SESSION_KEY = 'ghibli-ride.intro.done';
const GUIDE_KEY = 'ghibli-ride.guide.v1';

const sessionHas = () => {
  try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch { return false; }
};
const sessionMark = () => {
  try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* 隐私模式：每次问，无害 */ }
};
const guideSeen = () => {
  try { return localStorage.getItem(GUIDE_KEY) === '1'; } catch { return false; }
};
const guideMark = () => {
  try { localStorage.setItem(GUIDE_KEY, '1'); } catch { /* 关页即忘 */ }
};

const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';

const GUIDE_KB = [
  t('W A S D / 方向键 驾驶 · Q E 升降 · 空格俯冲'),
  t('点 / 按住身子加速 · 点翼转弯 · 拖动转视野'),
  t('L 降落 · T 起飞 · Esc 暂停 · i 操作说明'),
];
const GUIDE_TOUCH = [
  t('左指拖 升降 / 转弯 · 右指拖 转视野'),
  t('右指长按加速 · 双击收翅减速'),
  t('点「降落」落地 · 落地后左指拖走路'),
];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
));

export function createIntro({ routes = [], places = [], ver = 'dev', enabled = true, onFree, onRoute, onPlace } = {}) {
  const gate = document.getElementById('mode-gate');
  const list = document.getElementById('mg-list');
  const sub = document.getElementById('mg-sub');
  const back = document.getElementById('mg-back');
  const guide = document.getElementById('intro-guide');
  if (!gate || !list || !sub) {
    return { maybeShow: () => false, showGuide: () => false, close: () => {}, get open() { return false; } };
  }

  let open = false;
  let subMode = null;
  let unkey = null;
  let guideTimer = 0;
  let guideOff = null;

  const closeSub = () => {
    subMode = null;
    sub.hidden = true;
    sub.innerHTML = '';
    back.hidden = true;
    list.hidden = false;
  };

  const close = () => {
    if (!open) return;
    open = false;
    gate.classList.remove('is-on');
    gate.hidden = true;
    closeSub();
    unkey?.();
    unkey = null;
    sessionMark();
  };

  const pickRoute = (route) => { close(); onRoute?.(route); };
  const pickPlace = (place) => { close(); onPlace?.(place); };

  // 缩略图与「降落到」面板同源：航线图是起手第一眼（tools/route-thumbs.mjs
  // 批量生成），地标图复用降落的到达第一眼（assets/landing/）。图缺失时
  // onerror 藏掉，行退回纯文字不破版。
  const thumb = (src) => `<img src="${esc(src)}?v=${esc(ver)}" alt="" loading="lazy"
    onerror="this.style.display='none'">`;

  const showRoutes = () => {
    subMode = 'route';
    list.hidden = true;
    back.hidden = false;
    sub.hidden = false;
    sub.innerHTML = `<p class="mg-sub-k">${t('选一条航线，从它的机位起手')}</p>
      <div class="mg-sub-list">${routes.map((r, i) => `
        <button class="mg-row" type="button" data-route="${esc(r.id)}">
          ${thumb(`assets/routes/${esc(r.id)}.jpg`)}
          <span class="mg-txt"><b>${esc(r.name)}</b>
            <span>${esc(r.blurb)}</span>
            <i>${esc(r.climateLabel || '')}</i>
          </span>
        </button>`).join('')}</div>`;
    sub.querySelectorAll('[data-route]').forEach((b) => {
      b.addEventListener('click', () => {
        const r = routes.find((x) => x.id === b.dataset.route);
        if (r) pickRoute(r);
      });
    });
  };

  const showPlaces = () => {
    subMode = 'place';
    list.hidden = true;
    back.hidden = false;
    sub.hidden = false;
    sub.innerHTML = `<p class="mg-sub-k">${t('落在那附近，镜头正对它')}</p>
      <div class="mg-sub-list">${places.map((p) => `
        <button class="mg-row" type="button" data-place="${esc(p.id)}">
          ${thumb(`assets/landing/${esc(p.id)}.jpg`)}
          <span class="mg-txt"><b>${esc(p.label)}</b>
            <span>${esc(p.blurb)}</span>
          </span>
        </button>`).join('')}</div>`;
    sub.querySelectorAll('[data-place]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = places.find((x) => x.id === b.dataset.place);
        if (p) pickPlace(p);
      });
    });
  };

  list.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      const mode = b.dataset.mode;
      if (mode === 'free') { close(); onFree?.(); }
      else if (mode === 'route') showRoutes();
      else if (mode === 'place') showPlaces();
    });
  });
  back?.addEventListener('click', closeSub);

  const showGate = () => {
    open = true;
    gate.hidden = false;
    // 下一帧再加 is-on：hidden 元素上的 transition 不会起跑。
    requestAnimationFrame(() => gate.classList.add('is-on'));
    unkey = onKeydown(LAYER.overlay, (e) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (subMode) { closeSub(); return; }
      // 没选就走默认：自由飞。
      close();
      onFree?.();
    });
    return true;
  };

  const maybeShow = () => {
    if (!enabled || open || sessionHas()) return false;
    return showGate();
  };

  // 手动重开（HUD 的「模式」）：不看会话标记，想换就换。
  const openGate = () => {
    if (!enabled || open) return false;
    return showGate();
  };

  const hideGuide = () => {
    clearTimeout(guideTimer);
    guideTimer = 0;
    guideOff?.();
    guideOff = null;
    if (!guide) return;
    guide.classList.remove('is-on');
    setTimeout(() => { if (!guide.classList.contains('is-on')) guide.hidden = true; }, 600);
  };

  // 只弹一次：标记在显示时就落盘——看过一半关掉也算看过，别反复打扰。
  const showGuide = () => {
    if (!enabled || !guide || guideSeen()) return false;
    guideMark();
    const touch = matchMedia(TOUCH_QUERY).matches;
    const lines = touch ? GUIDE_TOUCH : GUIDE_KB;
    guide.innerHTML = lines.map((s) => `<p>${esc(s)}</p>`).join('');
    guide.hidden = false;
    requestAnimationFrame(() => guide.classList.add('is-on'));
    guideTimer = setTimeout(hideGuide, 10000);
    const once = (e) => {
      if (e.type === 'keydown' && (e.metaKey || e.ctrlKey || e.altKey)) return;
      hideGuide();
    };
    window.addEventListener('keydown', once, { capture: true, once: true });
    window.addEventListener('pointerdown', once, { capture: true, once: true });
    guideOff = () => {
      window.removeEventListener('keydown', once, true);
      window.removeEventListener('pointerdown', once, true);
    };
    return true;
  };

  return {
    maybeShow,
    openGate,
    showGuide,
    close,
    get open() { return open; },
    get guideVisible() { return !!guide && !guide.hidden; },
  };
}
