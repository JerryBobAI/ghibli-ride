### Task 2: `heightAt` 台地混合与农田/林地掩码

**Files:**
- Modify: `world.js:8-10`（import）
- Modify: `world.js:88-116`（`heightAt`）
- Modify: `world.js:157-169`（`forestAt` / `farmAt`）

**Interfaces:**
- Consumes: `estateGroundAt`、`estateAt`。
- Produces: 庄园轮廓内 `heightAt` 返回台地/坡道高度；庄园 +12m 内不再铺农田/森林。

- [ ] **Step 1: 加 import**

```js
import { estateGroundAt, estateAt, estatePathAt } from './estate-data.js?v=20261130j';
```

- [ ] **Step 2: `heightAt` 早退**

```js
export function heightAt(x, z) {
  const eg = estateGroundAt(x, z);
  if (eg !== null) return eg;
  const r = Math.hypot(x, z);
  // …以下保持原样
```

- [ ] **Step 3: `forestAt` / `farmAt` 掩码**

```js
function forestAt(x, z) {
  if (estateAt(x, z) > 0.01 || estatePathAt(x, z)) return 0;
  return clamp((fbm(x * 0.0013 + 9.4, z * 0.0013 - 3.1, 3) - 0.55) * 4.6, 0, 1);
}

function farmAt(x, z, ny, y) {
  if (estateAt(x, z) > 0.01 || estatePathAt(x, z)) return 0;
  const r = Math.hypot(x, z);
  // …以下保持原样
```

- [ ] **Step 4: 浏览器抽样验证**

启动预览服务器（若没在跑）：

```bash
node tools/serve.mjs 8900
```

另开一个 shell。Task 2 时 `world.estate` 还没建，eval 里用数据层同一套映射公式：

```bash
node tools/shot.mjs 'index.html?pose=overview' /tmp/estate-qa/task2-height.png --t=0 \
  --eval='(()=>{const w=window.__world;const C={x:Math.cos(210*Math.PI/180)*485.5,z:Math.sin(210*Math.PI/180)*485.5};const U={x:Math.cos(120*Math.PI/180),z:Math.sin(120*Math.PI/180)};const V={x:Math.cos(210*Math.PI/180),z:Math.sin(210*Math.PI/180)};const s=(x,y)=>({x:C.x+(x-55)*U.x+(y-77.5)*V.x,z:C.z+(x-55)*U.z+(y-77.5)*V.z});const g=(x,y)=>{const p=s(x,y);return w.heightAt(p.x,p.z)};return {upper:g(55,20),middle:g(55,70),lower:g(55,120),stair1:g(55,45),stair2:g(55,100.5),entry:g(55,-5.5),outside:g(55,-20)}})()'
```

Expected（打印在 `[eval]`）：

```json
{ "upper": 128.5, "middle": 124.5, "lower": 118, "stair1": 126.5, "stair2": 121.25, "entry": 129.35, "outside": 129.3 左右 }
```

`outside` 是自然坡（实测 210° 方向 r≈388 处 129.32），与台阶顶 130.2 接近——说明入口是「从环镇路走 8 级台阶下到上平台」，不是把山坡整片削平。

- [ ] **Step 5: 提交**

```bash
git add world.js
git commit -m "feat(estate): 台地标高接入 heightAt，庄园内排除农田与林地" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

