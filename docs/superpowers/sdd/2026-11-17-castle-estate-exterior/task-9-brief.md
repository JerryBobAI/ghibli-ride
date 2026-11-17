### Task 9: `castleTopAt` 合并、步行碰撞与 QA 把手

**Files:**
- Modify: `world.js`（`estateTopAt`、`castleTopAt` 合并、return 暴露）
- Modify: `main.js`（`walkBlocked`、`window.__estate`）

**Interfaces:**
- Consumes: `estateTopAtSite`、`estateBlocked`、`worldToSite`。
- Produces:
  - `castleTopAt` 覆盖庄园建筑顶（飞行净空/落点判断自动生效）
  - `walkBlocked` 覆盖庄园院墙/挡土墙/建筑/井/水塔
  - `window.__estate.state()` / `teleportSite(x, y, h)`

- [ ] **Step 1: `world.js` 加 `estateTopAt` 并合并**

在 `castleTopAt` 定义前加：

```js
  const estateTopAt = (x, z) => {
    const p = worldToSite(x, z);
    return estateTopAtSite(p.x, p.y);
  };
```

把 `castleTopAt` 末尾改成：

```js
    const e = estateTopAt(x, z);
    return e > top ? e : top;
```

import 补：

```js
import {
  estateGroundAt, estateAt, worldToSite, estateTopAtSite,
} from './estate-data.js?v=20261130j';
```

- [ ] **Step 2: `main.js` 步行碰撞**

`walkBlocked` 里加：

```js
      if (world.estate.blocked(x, z)) return true;
```

`groundAt` 不用改：`castleTopAt` 已合并庄园屋顶；台地高度由 `heightAt` 提供。

- [ ] **Step 3: `window.__estate`**

在 `window.__world = world;` 之后加：

```js
    window.__estate = {
      ...world.estate,
      state: () => ({
        onEstate: world.estate.contains(bird.position.x, bird.position.z, 0),
        blocked: world.estate.blocked(bird.position.x, bird.position.z),
        top: world.estate.topAt(bird.position.x, bird.position.z),
        ground: world.heightAt(bird.position.x, bird.position.z),
      }),
      teleportSite(sx, sy, h = 40) {
        const p = world.estate.siteToWorld(sx, sy);
        bird.position.set(p.x, world.heightAt(p.x, p.z) + h, p.z);
      },
    };
```

- [ ] **Step 4: headless 功能检查**

```bash
node tools/shot.mjs 'index.html?pose=overview&light=golden&season=summer&weather=clear' \
  /tmp/estate-qa/task9-state.png --t=0 \
  --eval='(()=>{const e=window.__estate;const s=(x,y)=>{const p=e.siteToWorld(x,y);return {blocked:e.blocked(p.x,p.z),top:e.topAt(p.x,p.z),ground:window.__world.heightAt(p.x,p.z)}};return {main:s(55,19),court:s(55,60),wall:s(30,42),stair:s(55,45),gate:s(55,0)}})()'
```

Expected：

```json
{
  "main": { "blocked": true, "top": 143.4, "ground": 128.5 },
  "court": { "blocked": false, "top": -1000000000, "ground": 124.5 },
  "wall": { "blocked": true, "top": -1000000000, "ground": 124.5 },
  "stair": { "blocked": false, "top": -1000000000, "ground": 126.5 },
  "gate": { "blocked": false, "top": -1000000000, "ground": 128.5 }
}
```

`top` 的 `-1e9` 在 JSON 里会显示成 `-1000000000`，正常。

- [ ] **Step 5: 提交**

```bash
git add world.js main.js
git commit -m "feat(estate): 庄园屋顶并入净空、步行碰撞与 QA 把手" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

