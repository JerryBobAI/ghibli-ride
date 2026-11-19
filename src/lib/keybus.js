// 页面级键盘路由 —— 全页只有这一个 keydown 监听。
//
// 之前每加一个快捷键就在自己的作用域里 addEventListener('keydown')：谁先注册
// 谁先跑、capture 与 bubble 混着用，同一个 Esc 会被好几处同时响应（设置面板
// 和说明卡一起关掉），想确认「某个键有没有被别处占掉」得翻遍整份 main.js。
// 这里把「优先级 + 有没有被上面吃掉」收成一条链：
//
//   - 数字小的先拿到事件；
//   - 处理者调了 preventDefault() / stopPropagation() 就算「我吃了」，
//     链上后面的处理者不再被调用——Escape 因此天然是「只关最上面那一层」；
//   - 只想旁听的（音效提示）传 { always: true }，任何时候都跑；
//   - 返回值是注销函数：全屏画、动态面板这类「开着才管键盘」的用它收尾。
//
// 监听挂在 window 的**捕获**阶段：按键要在到达焦点元素之前决定拦不拦，
// 否则 Space 会顺手「点」一下当前聚焦的 HUD 按钮。启动页（index.html 内联
// 脚本）不在这条链上——它在模块加载失败时也得能用。

export const LAYER = {
  sfx: 1,          // 纯音效旁观，永远最先跑、从不拦截
  pause: 3,        // 暂停：开暂停只认 Esc，暂停中除恢复键全吞
  cineLock: 5,     // 录制/倒计时：除了 Esc 全吞
  overlay: 10,     // 全屏画（琴房/星夜）：只吃 Esc
  capture: 20,     // 截图 P / 配乐 M
  drive: 30,       // 驾驶键、L/T/F/E/I/O/R/空格
  climate: 40,     // 数字键 1-6
  settings: 50,    // 设置面板
  climatePanel: 55,// 气候面板
  help: 60,        // 说明卡
  land: 65,        // 落地面板
};

const handlers = [];
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', (e) => {
    // 快照：处理者可能在回调里注销自己（关面板 = 解绑）
    for (const h of handlers.slice()) {
      if (!h.always && (e.defaultPrevented || e.cancelBubble)) return;
      h.fn(e);
    }
  }, true);
}

// priority 用 LAYER 里的常量；同一个键想独占就记得 preventDefault。
export function onKeydown(priority, fn, { always = false } = {}) {
  install();
  const rec = { priority, fn, always };
  handlers.push(rec);
  handlers.sort((a, b) => a.priority - b.priority);
  return () => {
    const i = handlers.indexOf(rec);
    if (i >= 0) handlers.splice(i, 1);
  };
}
