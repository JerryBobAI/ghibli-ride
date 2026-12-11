// 飞行日志的两张脸：落地结算卡与嵌在设置「存档」页里的今日流水 / 旅行护照。
// 结算卡**不再随降落自动弹**（降落本来就是连续的事，卡片打断驾驶），入口
// 只有两个：存档页里点某一趟飞行，或 QA 的 __journal.simulateLanding。
//
// 数据全在 journal.js，这里只负责画。样式骨架在 index.html：结算卡在
// #journal-pop，流水与护照分别写进 #j-today / #j-pass（页签与显示由
// main.js 的设置模块管）。

import { onKeydown, LAYER } from './keybus.js?v=20261119b';
import {
  STAMP_DEFS, STAMP_GROUPS, fmtDist, fmtDur, fmtDurShort,
} from './journal.js?v=20261119b';
import { SEASON_LABEL, WEATHER_LABEL, LIGHT_LABEL } from './capture-routes.js?v=20261134n';
import { t } from './i18n.js?v=20261201a';

const STAMP_BY_ID = new Map(STAMP_DEFS.map((s) => [s.id, s]));
const CLIMATE = (c) => (c
  ? [SEASON_LABEL[c.season], WEATHER_LABEL[c.weather], LIGHT_LABEL[c.light]].filter(Boolean).join(' · ')
  : '');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
));

export function createJournalUI({ journal } = {}) {
  const pop = document.getElementById('journal-pop');
  const todayPane = document.getElementById('j-today');
  const passPane = document.getElementById('j-pass');

  let popTimer = 0;
  let popUnkey = null;

  // ── 结算卡 ────────────────────────────────────────────────────
  const hidePop = () => {
    clearTimeout(popTimer);
    popTimer = 0;
    popUnkey?.();
    popUnkey = null;
    if (pop) pop.hidden = true;
  };

  const showLanding = ({ entry, today }) => {
    if (!pop || !entry) return;
    // 结算卡优先：设置（存档页）正开着也先收起，别让两层 Esc 打架。
    window.__settings?.toggle?.(false);
    document.getElementById('jp-n').textContent = String(today?.count ?? 1);
    document.getElementById('jp-dist').textContent = fmtDist(entry.dist);
    document.getElementById('jp-sec').textContent = fmtDurShort(entry.sec);
    document.getElementById('jp-alt').textContent = `${Math.round(entry.maxAlt)} m`;
    document.getElementById('jp-cli').textContent = CLIMATE(entry.climate);
    // 这一趟进过圈的地标（城堡 / 庄园 / 湖畔 / 风车田）。老记录没有这个字段，
    // 空着就整行藏掉，不留一条横线。
    const pl = document.getElementById('jp-places');
    if (pl) {
      const names = (entry.places || []).map((id) => STAMP_BY_ID.get(id)?.label).filter(Boolean);
      pl.textContent = names.length ? t('去过：{n}', { n: names.join(' · ') }) : '';
      pl.hidden = !names.length;
    }
    const st = document.getElementById('jp-stamps');
    const names = (entry.stamps || []).map((id) => STAMP_BY_ID.get(id)?.label).filter(Boolean);
    if (names.length) {
      st.textContent = t('新邮戳：{n}', { n: names.join(' · ') });
      st.hidden = false;
    } else {
      st.hidden = true;
    }
    pop.hidden = false;
    requestAnimationFrame(() => pop.classList.add('is-on'));
    popUnkey = onKeydown(LAYER.overlay, (e) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      hidePop();
    });
    popTimer = setTimeout(hidePop, 7000);
  };

  // ── 存档页内容 ────────────────────────────────────────────────
  const renderToday = () => {
    if (!todayPane) return;
    const sum = journal.todaySummary();
    const head = sum.count
      ? t('{date} · {count} 趟 · {dist} · {dur} · 点一趟看结算卡', { date: sum.date, count: sum.count, dist: fmtDist(sum.dist), dur: fmtDur(sum.sec) })
      : t('{date} · 今天还没有飞行', { date: sum.date });
    // data-i 存的是 entries 里的原始下标（渲染是倒序的，不能拿行号当索引）
    const rows = sum.entries.map((e, i) => {
      const places = (e.places || []).map((id) => STAMP_BY_ID.get(id)?.label).filter(Boolean);
      return `<li class="is-tappable"><button class="j-row" type="button" data-i="${i}"
          aria-label="${esc(t('看这一趟的结算卡：{t}', { t: e.t }))}">
        <b>${esc(e.t)}</b>
        <span>${t('{d} · {s} · 最高 {a} m', { d: fmtDist(e.dist), s: fmtDurShort(e.sec), a: Math.round(e.maxAlt) })}</span>
        <i>${esc([CLIMATE(e.climate), places.join(' · ')].filter(Boolean).join(' · '))}</i>
      </button></li>`;
    }).reverse().join('');
    todayPane.innerHTML = `<p class="j-sum">${esc(head)}</p>`
      + (rows ? `<ul class="j-list">${rows}</ul>` : '');
  };

  const renderPassport = () => {
    if (!passPane) return;
    const p = journal.passport;
    const groups = STAMP_GROUPS.map((g) => {
      const chips = STAMP_DEFS.filter((s) => s.group === g.id).map((s) => {
        const day = p.stamps[s.id];
        return `<span class="j-stamp${day ? ' is-on' : ''}" title="${esc(day || (s.hint && t(s.hint)) || t('还没点亮'))}">
          <b>${esc(s.label)}</b>
          <i>${esc(day || '?')}</i>
        </span>`;
      }).join('');
      return `<div class="j-grp"><p class="j-grp-k">${esc(g.label)}</p><div class="j-stamps">${chips}</div></div>`;
    }).join('');
    passPane.innerHTML = `
      <div class="j-totals">
        <span><i>${t('总里程')}</i><b>${fmtDist(p.dist)}</b></span>
        <span><i>${t('总时长')}</i><b>${fmtDur(p.sec)}</b></span>
        <span><i>${t('飞行')}</i><b>${t('{c} 趟', { c: p.flights })}</b></span>
        <span><i>${t('首飞')}</i><b>${esc(p.since || '—')}</b></span>
      </div>${groups}`;
  };

  const refresh = () => { renderToday(); renderPassport(); };
  refresh();   // 先画出空态：设置面板一打开就有一整页，不闪白

  // 结算卡的唯一入口：存档页「今日」里点某一趟。降落不再自动弹卡，
  // 但记录照旧——想回看就去设置里点。
  todayPane?.addEventListener('click', (e) => {
    const row = e.target.closest?.('.j-row');
    if (!row || !todayPane.contains(row)) return;
    const sum = journal.todaySummary();
    const entry = sum.entries[Number(row.dataset.i)];
    if (entry) showLanding({ entry, today: sum });
  });

  // 结算卡上的「查看日志」：打开设置 → 存档页 → 今日。设置可能还没初始化，
  // 用 window 把手（main.js 里那套 __settings 在模块末尾挂上）。
  document.getElementById('jp-open')?.addEventListener('click', () => {
    hidePop();
    window.__settings?.toggle?.(true);
    window.__settings?.setTab?.('archive');
    document.getElementById('ja-today')?.click();
  });

  return {
    showLanding,
    refresh,
    hidePop,
    get popOpen() { return !!pop && pop.hidden === false; },
  };
}
