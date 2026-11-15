# 渲染管线踩坑记录（跨场景复用）

> 2026-11-14 建立。这些坑在 10 个场景里通用，新场景直接照此规避。

## 1. Uchimura filmic 曲线的符号

`S = P - (P - S1) * exp(CP * (x - S0))`，其中 `CP = -C2/P` 本身为负。
**不能**写成 `exp(-CP * ...)`——那样高光段会发散成负色，`clamp` 后整片死黑。
症状：过曝区域变成纯黑块或青蓝色块，且形状像几何轮廓。

参数：`P=1, a=1, m=0.22, l=0.4, c=1.33, b=0`。

## 2. GLSL `smoothstep(edge0, edge1, x)` 必须 edge0 < edge1

规范要求 `edge0 < edge1`，反向时结果未定义。ANGLE/Metal 后端会给出错误值。
需要「反向渐变」时写 `1.0 - smoothstep(lo, hi, x)`，不要写 `smoothstep(hi, lo, x)`。
症状：整个半球被错误分支覆盖成暗色。

## 3. 大指数 `pow(sd, 900.0)` 在背光面可能产生 NaN

`sd = 0` 时部分后端出 NaN，经 bloom 的 mipmap 扩散成大片黑区。
太阳盘用 `smoothstep(0.99955, 0.99992, sd)`，光晕用 `exp2(-(1.0-sd) * k)`，全程有限。

## 4. 截图必须持续出帧

`renderer.setAnimationLoop(null)` 后一次性 `render()`，CDP `Page.captureScreenshot`
常常拿到已清空的 backbuffer（黑图）。capture 模式保持 rAF 持续渲染**同一固定帧**，
并给 `preserveDrawingBuffer: true`。

## 5. 颜色管理：全部收在管线内

- `renderer.outputColorSpace = LinearSRGBColorSpace`
- `renderer.toneMapping = NoToneMapping`
- 场景在 linear HDR 工作
- 最后一段 FilmPass 手动 `linearToSRGB()` 后直接输出

不要在 FilmPass 里再 `#include <colorspace_fragment>`，会二次编码变亮。

## 6. 调试流程（实测优先，不靠猜）

`tools/shot.mjs` 支持 `--evalFile=/tmp/x.js` 在页面就绪后执行表达式并截图，
用于逐项排除：`vDir` 可视化 → `dot` 可视化 → uniform 值 dump → 材质替换。

这次定位「蘑菇」用了 6 轮：
`vDir` 正常 → 排除几何 → `dot(dir, 0,0,-1)` 异常 → 发现是 tonemap 把正值压成负值时，
才回头检查曲线符号。**先怀疑后处理，再怀疑场景。**

## 7. 自动漂移 + OrbitControls：用 `touched` 闸门，别每帧绝对赋值

场景里的「闲置时相机缓慢漂移」如果写成每帧 `camera.position = basePos + drift`，
用户拖动之后松手，下一帧就会被写回 `basePos`——表现是「一松手就重置」，而拖拽本身是好的。

正确的做法是给漂移一个一次性开关：

```js
let touched = false;
controls.addEventListener('start', () => { active = true; touched = true; });
if (!touched && !ctx.isCapture) { /* 原来的漂移代码 */ }
```

**闸门必须写在漂移外面**，不能靠「拖完把偏移量存下来再叠加」——OrbitControls 自己就在改
`camera.position`，两套写入源会打架。用户一旦接管视角，漂移就该永久停掉。

## 8. 加载遮罩的 `visibility` 过渡会吃掉 0.7 秒指针事件

```css
.loader { transition: opacity 0.7s ease, visibility 0.7s; }   /* visibility 可过渡 */
body.ready .loader { opacity: 0; visibility: hidden; }
```

`visibility` 是过渡属性，`ready` 之后的 0.7 秒内遮罩**仍然是 visible、仍然全屏接收指针事件**，
画布上的 `pointerdown` 全被它接走。用户打开页面就拖会完全没反应，还很难复现。

修法是补一条不可过渡的属性：`body.ready .loader { pointer-events: none; }`。

排查手法：`document.elementFromPoint(x, y)` 直接告诉你命中的是谁。

## 9. `window.__ready` 只在 capture 分支置位

`boot()` 只在 `?shot` 的 capture 分支里 `setTimeout(500)` 设 `window.__ready`，
交互模式下它**永远不会置位**。用 `window.__ready` 做冒烟测试会把 10 个页面全判成未就绪。

就绪信号统一用：

```js
!!window.__demo && document.body.classList.contains('ready')
```

## 10. `--eval` 遇到引号静默失败，一律用 `--evalFile`

CDP 的 `Runtime.evaluate` 在表达式含引号时可能返回 `Uncaught`（`lineNumber: 0`），
`tools/shot.mjs --eval` 不会报错，截图照常出——于是你以为改动生效了，其实没有。
调试表达式一律写进文件走 `--evalFile`，错误会浮出来。

## 11. 常见量化指标

- 目标帧时间 16.7ms，连续 2 帧 > 19.5ms 才降档（见 `src/lib/quality.js`）
- 截图基线 1400×880 @ DPR 1，DPR 上限 2
- 典型参数：exposure 0.8-1.2，contrast 1.05-1.15，saturation 1.05-1.2
