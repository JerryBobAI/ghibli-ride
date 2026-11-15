# 番外 11 · 季节 / 天气 / 光照预设 — 设计文档

- 日期：2026-11-15
- 作用域：`demos/11-ghibli-ride/`（骑着大鸟飞过城堡）
- 状态：待评审

## 1. 背景与目标

`demos/11-ghibli-ride` 目前只有一套固定氛围：盛夏午后、晴、暖金阳光。本轮把它扩成一套
**可切换的气候系统**：

- **四季**：春 / 夏 / 秋 / 冬
- **天气**：晴 / 阴 / 雨 / 雪
- **光照**：午后 / 黄金时刻

三个维度**不做全组合**，按「画面能不能读出季节 + 天气」筛出 20 套合法预设
（矩阵见 §4.6），切换时 2.5s 平滑过渡。目标是让同一座城堡在不同季节和天气下
读起来是「不同的画」，而不是同一张图加滤镜。

成功标准：

1. 夏·晴·午后与改造前逐帧基本一致（基线回归）。
2. 任意预设组合可通过 URL 复现同一帧，可直接截图验收。
3. 秋天地面金黄、树冠转橙红；冬天屋顶与石墙积雪、湖面结冰、树冠变暗——三者可辨。
4. 新增开销：draw call +2 以内，不在现有帧时间上产生可感知退化。

## 2. 非目标

- 不做连续太阳轨迹 / 昼夜循环 / 星空夜景（本轮只两档光照）。
- 不做几何级季节变化：不落叶、不堆雪、不缩树冠、不换树模板。
- 不做天气音效（雨声 / 风声）与 BGM 联动。
- 不改飞行动线与现有交互手感。
- 不为季节重建世界几何。

## 3. 现状约束（设计必须绕开的坑）

1. **颜色是建模时烘进顶点色的**。`world.js` 的 `addGeo` / `addGeoVC` 把颜色写进
   `B.col`，`finish()` 只输出 `pos/nor/col` 三列。因此：
   - 没有任何「这是什么材质」的运行时信息 → 必须新增顶点属性。
   - 不能靠材质颜色换季（所有东西共用一个 `MAT.v`）。
2. **世界材质共用一份 shader**。`MAT.terrain` / `MAT.v` / `MAT.mountain`（`solid`）/
   `MAT.water` 都由 `patchWorld()` 的 `onBeforeCompile` 注入，`mode` 分支不同、
   但 `WORLD_HEAD` 共用。季节分级应放在这里，一处覆盖地形、建筑、树、山、水。
3. **`uSunDir` 有多份副本**：`skyMat.uniforms`、`WU.uSunDir`（`clone()`）、
   光柱 `uSunDir`（`clone()`）、`backRim.uSunW`、`cloudRim.uSunW`。换光照方向时
   必须让它们指向同一个 `Vector3`，否则光柱、云影、逆光边不在一个太阳下。
4. **水面反射的天空色是写死的夏天蓝**（`world.js` `mode === 'water'` 里的
   `skyR` 两常量）。季节 / 黄金时刻不同步时，会出现「地是冬天、湖是夏天」。
5. **云的明暗是烘进顶点色的**（`makeCloudGeo` 按建模时太阳方向算 shade）。
   运行时不能重新受光，只能做色调分级。
6. **截图必须是 `t` 的纯函数**。`?shot&t=N` 路径 `dt = 0`，所有状态直接取 `t`。
   粒子位置必须闭式，过渡在截图路径下必须瞬时完成，否则同一 URL 出不同帧。
7. **缓存**：`index.html` 的 `main.js?v=` 与 `main.js` 的 `world.js?v=` 必须随改动递增。

## 4. 数据模型

新文件 `demos/11-ghibli-ride/climate.js`：**纯数据 + 插值**，不 import three，
不认识场景对象。它只回答「这一帧各参数应该是多少」。

### 4.1 三张表

```js
// 颜色一律 vec3（线性空间 0..1），距离单位米。
SEASONS = {
  spring: { leafColor, leafMix, dullMix, groundColor, groundMix, snow, ice,
            sunElDelta, skyZenithMul, skyHorizonMul },
  summer: { ... },   // 基线：所有 mix 为 0
  autumn: { ... },
  winter: { ... },
};

WEATHER = {
  clear:    { cloudGrey, skyGrey, sunDim, fogNearMul, fogFarMul,
              wet, wind, rain, snowfall },   // rain / snowfall = 粒子强度 0..1
  overcast: { ... },
  rain:     { ... },
  snow:     { ... },
};

LIGHT = {
  afternoon: { sunAz, sunEl, sunColor, sunIntensity,
               zenith, horizon, below, sunHalo,
               hemiSky, hemiGround, hemiIntensity,
               fillColor, fillIntensity,
               fogColor, fogNear, fogFar },
  golden:    { ... },
};
```

### 4.2 组合规则

`compose(season, weather, light) → params`（扁平对象，无嵌套）：

1. 以 `SEASONS[season]` 为基色。
2. `WEATHER[weather]` 做乘性调制：`sunIntensity *= sunDim`、`fogFar *= fogFarMul`、
   云色向灰混合 `cloudGrey`、天空去饱和 `skyGrey`。
3. `LIGHT[light]` 覆盖太阳方位 / 色温 / 天空三色 / 雾色；季节的 `sunElDelta`
   叠加到太阳高度上，结果钳到 ≥ 1°（winter + golden 原本会落到地平线下）。
4. **地面积雪只由季节决定**：`groundSnow = season.snow`；`weather.snowfall` 只控制
   空中的雪粒子强度。春天叠加「雪」天气时画面会飘雪但地面不积雪——这是有意的，
   避免「下一阵雪就满地白」的廉价感。

`compose` 是纯函数，QA 可单独调用断言。

### 4.3 过渡器

`ClimateDriver`：

- `set(dim, name, { instant })`：`dim ∈ {season, weather, light}`。
- 默认 2.5s，`smoothstep` 曲线；同一时间只允许一个维度在切（切季期间再切天气，
  先把当前插值结果冻结为新的起点）。
- 每帧输出 `{ current: params }`；`apply()` 只读这一份。
- `?shot` 下 `instant = true`：直接取目标值，保证复现。

### 4.4 入口

- URL：`?season=winter&weather=snow&light=golden`（缺省：`summer / clear / afternoon`）。
- 键盘：`Digit1..4` 选四季，`Digit5` 循环天气，`Digit6` 切光照。
  现有按键只占 WASD / 方向键 / QE / Space / Shift / L，数字键空闲。
- HUD：右上角新增气候胶囊（见 §7）。
- 调试：`window.__climate = { params, set, cycle }`。

### 4.5 初始参数基线

颜色写成 sRGB 十六进制（`THREE.Color` 读取时自动转到线性工作空间），
数值是**实现起点**，验收时按截图微调。

**季节**

| 季节 | leafColor | leafMix | dullMix | groundColor | groundMix | snow | ice | sunElDelta |
|------|-----------|---------|---------|-------------|-----------|------|-----|------------|
| 春 | `#a9d46e` | 0.55 | 0 | `#b5cf72` | 0.45 | 0 | 0 | +2° |
| 夏 | `#74b25f` | 0 | 0 | `#8fbd6a` | 0 | 0 | 0 | 0 |
| 秋 | `#d4742e` | 0.78 | 0.15 | `#c9a24a` | 0.62 | 0 | 0 | −4° |
| 冬 | `#5f6f63` | 0.55 | 0.55 | `#dfe6ee` | 0.20 | 1.0 | 1.0 | −10° |

**天气**

| 天气 | cloudGrey | skyGrey | sunDim | fogNearMul | fogFarMul | wet | wind | rain | snowfall |
|------|-----------|---------|--------|------------|-----------|-----|------|------|----------|
| 晴 | 0 | 0 | 1.00 | 1.00 | 1.00 | 0 | 1.0 | 0 | 0 |
| 阴 | 0.55 | 0.40 | 0.55 | 0.85 | 0.80 | 0 | 1.4 | 0 | 0 |
| 雨 | 0.75 | 0.60 | 0.30 | 0.75 | 0.55 | 0.8 | 2.0 | 1 | 0 |
| 雪 | 0.50 | 0.35 | 0.55 | 0.70 | 0.55 | 0 | 1.2 | 0 | 1 |

**光照**

| 光照 | sunDir（归一化） | sunColor | sunIntensity | zenith | horizon | below |
|------|------------------|----------|--------------|--------|---------|-------|
| 午后 | `(-0.52, 0.34, -0.78)` | `#ffe4ab` | 3.35 | `(0.022, 0.105, 0.46)` | `(0.44, 0.66, 0.87)` | `(0.60, 0.73, 0.85)` |
| 黄金时刻 | `(-0.86, 0.16, -0.42)` | `#ffb066` | 2.90 | `(0.06, 0.09, 0.30)` | `(0.95, 0.60, 0.36)` | `(0.72, 0.62, 0.58)` |

| 光照 | hemiSky / hemiGround / 强度 | fillColor / 强度 | fogColor | fogNear / fogFar |
|------|------------------------------|------------------|----------|------------------|
| 午后 | `#a8d4ff` / `#6d7cab` / 0.88 | `#9fd0ff` / 0.75 | `#a6c6e6` | 1100 / 6200 |
| 黄金时刻 | `#ffc7a0` / `#5a5470` / 0.70 | `#ffb37a` / 0.45 | `#d9a888` | 900 / 5200 |

其余初值：`uSnowUp = 0.35`，冬季 `uSnowLine = 900`（米，世界高度），
黄金时刻 `uSunK = 0.9`。

**收口微调（2026-11-15，验收后定稿值）**：

- 天空季节乘子（`compose` 在 `towardGrey` 之后逐分量相乘）：
  春 `(1.00,1.01,1.00)/(1.00,1.00,1.00)`、夏 `[1,1,1]`（恒等，保基线）、
  秋 `(1.08,0.99,0.90)/(1.10,0.97,0.86)`、冬 `(0.97,1.00,1.04)/(0.98,1.02,1.06)`
  （顺序为 `skyZenithMul / skyHorizonMul`）。
- 树冠换季公式：`uLeafColor * clamp(0.45 + 3.2 * luma, 0.0, 1.6)`，
  不再直接乘 `luma`（会把线性季节色再压暗一个量级，秋叶成暗赭褐）。
- 冻湖冰色：`mix(vec3(0.52, 0.71, 0.87), vec3(0.70, 0.83, 0.94), clamp(dot(Nw, uSunDir), 0.0, 1.0))`，
  比雪色 `(0.86, 0.90, 0.96)` 明显偏蓝，远景湖面才能从雪地里分出来。

### 4.6 合法组合表（20 套）

筛选标准：读起来像 bug、或与另一套重复的组合砍掉。

**季节 × 天气（保留 12，砍 4）**

|      | 晴 | 阴 | 雨 | 雪 |
|------|----|----|----|----|
| 春 | 必做 | 保留 | 必做 | 砍 |
| 夏 | 必做（基线） | 保留 | 必做 | 砍 |
| 秋 | 必做 | 保留 | 必做 | 砍 |
| 冬 | 必做 | 保留 | 砍 | 必做 |

砍掉的四套与理由：

- **春·雪**：地面积雪只由季节决定（§4.2），绿树 + 飘雪读成「粒子穿模」；
  不做「倒春寒薄雪」的额外分支。
- **夏·雪**：不合理。
- **秋·雪**：与冬·雪画面几乎一样，多一套只多一份验收成本。
- **冬·雨**：冻雨需要「湿雪地 + 雨丝」，雪面湿反光不自然，雨丝在白雪上对比太低。

**光照配对**

- 午后：12 套全开。
- 黄金时刻：只配 **晴 / 阴**（8 套）。雨雪时 `sunDim` 已压到 0.30～0.55，
  日盘被天气吃掉，读不出「时刻」。
- 切到雨 / 雪时若当前是黄金时刻，**自动回午后**，并用 toast 说明一句。

合计 12 + 8 = **20 套**。

**入口约束**

- UI 只展示当前季节的合法天气、以及合法天气下的可选光照。
- **URL 不校验**：非法组合照常渲染，便于美术阶段试验；文档与验收只认本表。
- 季节切换时，若当前天气在新季节不合法（如 冬·雨 → 春），天气自动落到 `晴`。

## 5. 世界侧改造（`world.js`）

### 5.1 顶点类别

批次从三列扩到四列：

```js
newBatch() → { pos: [], nor: [], col: [], cls: [] }
```

`addGeo` / `addGeoVC` 增加可选参数 `cls`，缺省取模块级 `CUR_CLS`；
`finish()` 写 `aCls` 属性（`Float32BufferAttribute`，1 分量）。

类别枚举：

| 值 | 名称 | 覆盖 |
|---|------|------|
| 0 | ground | 地形、农田、草地、路面、岸线 |
| 1 | foliage | 树冠、树篱、灌木 |
| 2 | stone | 城墙、城堡、民居墙体、岩石、井 |
| 3 | roof | 屋顶、塔尖 |
| 4 | wood | 树干、木构件、码头、栅栏 |
| 5 | mountain | 远山山体 |
| 6 | accent | 旗帜、花圃、彩色装饰（不参与季节改色） |

实现方式：在 `world.js` 各建造块前 `setClass(CLS.ground)` 等；`addHouse` 内部对
墙体 / 屋顶 / 门框分别切类别。类别只影响季节分级，不影响几何与批次数量。

### 5.2 共用 shader 的季节分级

`WORLD_HEAD` 增加：

```glsl
attribute float aCls;
varying float vCls;
uniform float uLeafMix, uDullMix, uGroundMix;
uniform vec3  uLeafColor, uGroundColor;
uniform float uSnow, uSnowUp;
uniform float uWet;
```

在 `#include <color_fragment>` 之后、云影之前插入分级（只改 `diffuseColor.rgb`，
不改几何与光照）：

```glsl
float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));

// 树叶：用原亮度保留明暗，色相换到季节色。秋天橙红、冬天压暗去饱和。
if (vCls > 0.5 && vCls < 1.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, uLeafColor * clamp(0.45 + 3.2 * luma, 0.0, 1.6), uLeafMix);
  diffuseColor.rgb = mix(diffuseColor.rgb, luma * vec3(0.62, 0.68, 0.64), uDullMix);
}
// 地面 / 农田：夏天不动，秋天转金，春天转嫩绿。
if (vCls < 0.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, luma * uGroundColor, uGroundMix);
}
// 积雪：朝上的面才接雪；树冠权重 0.55（留住树形），旗帜 = 0。
float up = smoothstep(uSnowUp - 0.15, uSnowUp + 0.10, vWNrm.y);
float snowW = uSnow * up * snowClassWeight(vCls);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.96), snowW);
// 湿：只压地面 / 石 / 瓦，压暗并轻微加饱和。
diffuseColor.rgb *= mix(1.0, 0.82, uWet * wetClassWeight(vCls));
```

树冠换色式为 §4.5 收口微调后的验收定稿值（保亮度形式）；旧的
`luma * uLeafColor` 会把线性季节色再压暗一个量级，已否决。

类别权重（`snowClassWeight` / `wetClassWeight`）：

| 类别 | 积雪权重 | 湿度权重 |
|------|----------|----------|
| ground | 1.00 | 1.00 |
| foliage | 0.55 | 0.20 |
| stone | 1.00 | 0.80 |
| roof | 1.00 | 0.80 |
| wood | 0.80 | 0.60 |
| mountain | 1.00 | 0.50 |
| accent | 0 | 0 |

- `terrain` 模式当前没有 `vWNrm`（只有 `solid` 有）。积雪需要朝上度，
  **给 terrain 模式也输出世界法线**（`vWNrm`），代价可忽略。
- 山体（`vCls ≈ 5`）额外按世界高度压雪线：`snowW *= smoothstep(uSnowLine - 60.0,
  uSnowLine, vWPos.y)`；`snowLine` 属于 `SEASONS`（冬天 900、其余三季 4000），
  由 `compose` 写进 `uSnowLine`，不归光照档管。
- 所有 uniform 都由 `main.js` 每帧写入 `world.uniforms`，世界着色器不自己推时间。

### 5.3 水面：随天空走 + 冻湖

`mode === 'water'` 分支：

- 把写死的 `skyR` 两常量换成 `uSkyLow` / `uSkyHigh` 两个 uniform，
  由当前天空的地平线色 / 天顶色驱动。黄金时刻湖面自然变成暖色。
- 新增 `uIce`：
  - 涟漪斜率 `sx/sz *= (1.0 - 0.92 * uIce)`；
  - 菲涅耳权重 `fres *= (1.0 - 0.70 * uIce)`；
  - 太阳碎光 `gl *= (1.0 - uIce)`；
  - 底色向冰色 `mix(vec3(0.52, 0.71, 0.87), vec3(0.70, 0.83, 0.94),
    clamp(dot(Nw, uSunDir), 0.0, 1.0))` 混合（§4.5 定稿值，比雪色明显偏蓝）；
  - 叠一层低频噪声裂纹（阈值很窄），只在 `uIce > 0.5` 时可见。
- 结冰不新增几何，也不改 `MAT.water` 的 draw call。

### 5.4 世界 uniform 清单（`WU` 扩展）

在现有 `uTime / uSunDir / uCloud` 基础上增加：

```js
uLeafMix, uLeafColor, uDullMix, uGroundMix, uGroundColor,
uSnow, uSnowUp, uSnowLine, uWet, uIce, uSkyLow, uSkyHigh
```

`uSunDir` 改为**共享引用**：`main.js` 持有的同一个 `Vector3` 同时给天空、光柱、
逆光边、云边光、世界云影，不再 `clone()`。

## 6. 大气与天气

### 6.1 天空

现有 `skyMat` 保留，新增 `uOvercast`（0..1）与 `uSunK`：

- 日盘与日晕 `*= uSunK`（阴 / 雨 / 雪压暗，黄金时刻略降）。
- `uOvercast` 做两件事：
  1. 天空去饱和并向灰蓝混合；
  2. 在地平线上方刷一层**低云层**（两倍频滚动 value noise），阴 / 雨 / 雪时可见。
     不新增几何与 draw call，仍然只有天空球一次绘制。

### 6.2 光照

`sun` / `HemisphereLight` / `fill` 的颜色与强度全部来自 `params`：

- `sunDir` 由 `sunAz / sunEl` 每帧写入共享 `Vector3`；`sun.position = sunDir * 900`。
- 阴影相机参数不变；黄金时刻太阳低，阴影自然拉长。
- `backRim` / `cloudRim` / 光柱的 `uSunW` 必须同步（共享引用后自动成立）。

### 6.3 雾

`scene.fog.color / near / far` 每帧从 `params` 写。规则：

- 雾色跟随天空地平线色（现状约定「雾色 = 地平线色」保持不变）。
- 雨 / 雪把 `far` 收到约 60%，`near` 同比前移；阴天轻微收。

### 6.4 云

云仍是烘死顶点色的网格，只加一层运行时色调：

- `cloudMat` 的 `onBeforeCompile` 增加 `uCloudTint`（乘性）与 `uCloudGrey`
  （向灰紫混合）。阴 / 雨把云压灰压暗；黄金时刻染暖。
- **限制**：云的明暗面不会随太阳方向重算。黄金时刻靠整体色调表达，
  不做「云换一面受光」。这条写进文档，不当作 bug。

### 6.5 雨 / 雪粒子（新文件 `weather-fx.js`）

一个 `WeatherFX` 类，内含两套系统，各 1 次 draw call：

- **雨**：实例化四边形（约 6000 实例），顶点着色器把四边形沿**屏幕空间速度方向**
  拉长成雨丝，带风偏角；低透明度冷灰白，近处稍亮。
- **雪**：`Points`（约 4000 点），圆形软边点精灵，下落速度慢，叠加正弦横向漂移。
- **确定性**：每个实例的初始位置由构造时的独立 `RNG(seed)` 生成；任意时刻位置是
  `f(seed, index, t)` 的闭式解，shader 里用 `mod()` 绕相机包围盒取模，不做 CPU 端累积。
- **绕相机**：包围盒（约 260 × 180 × 260m）锚定相机，粒子在盒内取模，
  保证任何机位都有雨雪，且相机移动时密度稳定。
- **强度**：`uIntensity ∈ [0,1]` 同时控制整体透明度与「密度阈值」
  （`hash(index) < intensity` 才绘制），过渡时平滑淡入淡出。
- **风力**：`uWind` 控制雨丝斜角与雪的横向漂移；与旗帜 / 风车的现有时钟共用 `t`。

## 7. 交互（`main.js` + `index.html`）

- 右上角在「跟回」按钮下方（`top: 166px`）增加一个胶囊：
  `☀ 夏 · 晴 · 午后`。点击展开一个小面板，三行圆角 chip：
  - 季节：春 / 夏 / 秋 / 冬
  - 天气：晴 / 阴 / 雨 / 雪
  - 光照：午后 / 黄金时刻
- 切换时复用现有 `.hud-mode` toast 提示（例如「冬天 · 雪 · 黄金时刻」）。
- 键盘：`1-4` / `5` / `6`，见 §4.4。
- 面板样式沿用现有 HUD：半透明深底 + `backdrop-filter: blur(14px)` +
  `border-radius: 999px`，不引入新配色变量。
- URL 参数优先于默认值；面板初始状态与之同步。

## 8. 确定性与截图

- 所有气候状态与粒子位置都是 `t` 的纯函数；过渡在 `?shot` 下瞬时完成。
- 截图脚本继续用 `tools/shot.mjs`，URL 形如：
  `demos/11-ghibli-ride/index.html?season=winter&weather=snow&light=golden&shot&t=8`。
- `shot.mjs` 当前是字符串拼接 `+ '?shot&t='`，路径里若已带 query 会拼出两个 `?`。
  本轮把它改成 `URL.searchParams.set('shot', '')` / `set('t', T)`——
  对所有现有调用向后兼容，同时支持气候参数。
- `window.__climate.params` 暴露当前合成参数，便于探针断言。

## 9. 验收

### 9.1 基线回归

`summer / clear / afternoon / t=8` 必须与改造前截图（`/tmp/ghibli-baseline.png`）
肉眼无差异；允许过渡器初值带来的极小数值差，但天空、雾、地表色调不得改变。

### 9.2 截图矩阵

| # | 季节 | 天气 | 光照 | 检查点 |
|---|------|------|------|--------|
| 1 | 夏 | 晴 | 午后 | 基线回归 |
| 2 | 春 | 晴 | 午后 | 嫩绿地表、树冠偏黄绿 |
| 3 | 秋 | 晴 | 午后 | 农田金黄、树冠橙红、天空偏暖 |
| 4 | 冬 | 晴 | 午后 | 屋顶/石墙积雪、树冠变暗、太阳低 |
| 5 | 冬 | 雪 | 午后 | 雪粒子、雾收近、湖面结冰 |
| 6 | 夏 | 雨 | 午后 | 雨丝、地面压暗、天空灰、湖面涟漪 |
| 7 | 春 | 阴 | 午后 | 软光、阴影变淡、云压灰 |
| 8 | 春 | 晴 | 黄金时刻 | 太阳低、暖色天空、湖面暖反射 |
| 9 | 秋 | 晴 | 黄金时刻 | 金叶 + 逆光、天空暖灰 |
| 10 | 冬 | 阴 | 黄金时刻 | 低日穿过阴云、雪地不过曝 |

另做一次交互回归：URL 直开的表外组合（如「冬·雨」）绕过 `sanitize`，
不会被自动改写；从**合法**组合切到非法组合时才会回落——例如
`?season=autumn&weather=rain` 下 `set('season','winter')`，冬不支持雨，
天气落到「晴」；在雨天 `set('light','golden')`，光照回「午后」。

### 9.3 调试视图

临时开关 `window.__climateDebug = 'class'`：把 `aCls` 渲成纯色
（ground 绿 / foliage 橙 / stone 灰 / roof 红 / wood 棕 / mountain 紫 / accent 黄），
用于逐类核查类别是否标错。验收完成后默认关闭，代码保留为调试钩子。

### 9.4 性能

- draw call 增量 ≤ 2（雨、雪各一次；天空仍是同一次绘制）。
- 1600×1000 headless 截图耗时与基线同量级；不新增逐帧 CPU 分配
  （`apply()` 只写已有 uniform / 材质字段，不 `new` 对象）。

## 10. 文件清单

新增：

- `demos/11-ghibli-ride/climate.js` — 三张表 + `compose` + `ClimateDriver`
- `demos/11-ghibli-ride/weather-fx.js` — 雨 / 雪粒子
- `docs/superpowers/specs/2026-11-15-ghibli-seasons-weather-design.md` — 本文档

修改：

- `demos/11-ghibli-ride/world.js` — `cls` 批次列、`setClass`、`finish` 写 `aCls`、
  shader 季节分级、水面天空色 / 结冰、`WU` 扩展、`uSunDir` 去 clone
- `demos/11-ghibli-ride/main.js` — 气候驱动与 `apply`、天空 `uOvercast`、
  光照 / 雾 / 云同步、键盘与 HUD 接线、`window.__climate`
- `demos/11-ghibli-ride/index.html` — 气候胶囊与面板样式、`main.js?v=` 递增
- `tools/shot.mjs` — URL query 用 `searchParams` 合并（向后兼容）
- `docs/09-toon-ride.md` — 新增「13. 季节、天气与光照」章节，更新参数表

## 11. 风险与对策

| 风险 | 对策 |
|------|------|
| 顶点类别误标（雪落在旗帜上、屋顶不积雪） | 类别常量 + 建造函数内显式 `setClass`；`__climateDebug='class'` 逐类截图核查 |
| shader 分支变多影响性能 | 分级只有几次 `mix`，无额外纹理采样；必要时改成权重混合 |
| 云的受光方向无法随光照重算 | 明确为限制：只做色调分级，不做重新受光 |
| 切换过渡期间各系统不同步 | 所有参数只经 `compose → lerp → apply` 一条路径，`apply` 内禁止写死数值 |
| 水面反射与天空不同步 | 写死的 `skyR` 必须换成 uniform，验收单列「湖面跟天空」检查点 |
| 截图不可复现 | 粒子闭式、`?shot` 过渡瞬时、`t` 驱动；URL 参数合并要避免双 `?` |
| 切换季节时当前天气不合法 | 自动落到「晴」并 toast；光照若为黄金时刻且新天气是雨/雪，同时回「午后」 |
| 非法组合由 URL 直开时画面难看 | 不作为验收项；UI 不提供入口，文档标注「仅试验」 |
| 浏览器缓存旧 JS | `main.js?v=` 与 `world.js?v=` 同步递增 |

## 12. 实施顺序（供计划阶段展开）

1. `climate.js` 数据表 + `compose` + `ClimateDriver`（纯逻辑，可先单测式断言）。
2. `world.js` 顶点类别 + `__climateDebug='class'` 调试着色（先验证类别标对）。
3. 共用 shader 季节分级 + `WU` 扩展 + 水面天空色 / 结冰。
4. 天空 / 光照 / 雾 / 云接入 `apply`，跑通「夏晴午后」基线回归与秋 / 冬静态帧。
5. `weather-fx.js` 雨雪粒子 + 风力 + 确定性检查。
6. HUD 面板 / 键盘 / URL 接线与过渡。
7. 截图矩阵验收、性能核查、`docs/09-toon-ride.md` 补章。

## 13. 修订记录

- 2026-11-15：初稿。确定预设切换形态、顶点类别 + 运行时分级、4×4×2 组合、
  两套光照、非目标与验收矩阵。
- 2026-11-15：§4.2 太阳仰角下限钳到 1°（winter + golden 原为 −0.5°）。
- 2026-11-15：§4.5 收口微调：补 `skyZenithMul` / `skyHorizonMul`、树冠换色公式
  改为保亮度形式、冻湖冰色压蓝；§5.2 / §5.3 正文同步为定稿值。
- 2026-11-15：§9.2 交互回归示例按 §4.6 组合表修正（春支持雨，示例改为
  `?autumn&rain → set('season','winter')` 回落 `clear`）。
