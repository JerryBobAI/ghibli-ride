// 地标表与「最近环点」：开场「去某地」的落点、飞行日志与护照的邮戳共用一份。
//
// 纯数据 + 纯数学，不 import THREE：单测可以直接喂合成坐标。
// 坐标由调用方注入（world.js 的 lake / estate-data 的 SITE_CENTER /
// 第一座风车的世界坐标），这里不抄第二份。

// 半径 = 邮戳判定圈：鸟的水平距离进圈就算「到过」。城堡山体大、湖面宽，
// 所以这两个给的圈明显更宽。
import { t } from './i18n.js?v=20261201a';

export function makePlaces({ lake, siteCenter, windmill, schloss, eastvale, westglow, northlake }) {
  const list = [
    { id: 'castle', label: t('城堡'), blurb: t('绕回塔尖，看晨光落在石墙上'), x: 0, z: 0, radius: 600 },
    { id: 'estate', label: t('庄园'), blurb: t('贴着院墙转一圈，看新修的石造庭院'), x: siteCenter.x, z: siteCenter.z, radius: 450 },
    { id: 'lake', label: t('湖畔'), blurb: t('压到水面上方，水线就在翅膀底下'), x: lake.x, z: lake.z, radius: 900 },
  ];
  if (windmill) {
    list.push({ id: 'windmill', label: t('风车田'), blurb: t('顺着田埂数风车，叶片一直在转'), x: windmill.x, z: windmill.z, radius: 450 });
  }
  // 北湖庄的丘顶白城堡：落点锚在丘前草坡（world.js 给成品坐标，正面朝湖
  // 即朝南），落地仰看城堡正面；塔楼群浮在林线上方。
  // 落地机头的朝向目标（world.js 各锚点的 face 透传）：锚点只管「落在哪
  // 一侧」，机头朝主景才让停机位（鸟后方）看到城堡/湖。world 不给 face 时
  // jumpToPlace 退回锚点方向。
  const withFace = (anchor) => (anchor?.face ? { face: anchor.face } : {});
  if (schloss) {
    list.push({
      id: 'schloss', label: t('白城堡'),
      blurb: t('落在丘前草坡，仰看塔楼浮在林线上方'),
      x: schloss.x, z: schloss.z, radius: 450,
      ...withFace(schloss),
    });
  }
  // 三个圈外世界：各有专属观赏环（main.js RING_SPECS 里的 far 环），跳转后
  // 环上 canDrop 自动挑能站人的那段草地就地降落——湖面/丘顶建筑上空的点
  // 会被筛掉，落下来一定踩在草地/田埂上。
  if (eastvale) {
    list.push({
      id: 'eastvale', label: t('东湖村'),
      blurb: t('翻进谷地，落在村口的田埂上看小镇'),
      // 谷心到村口田埂落点段 ~530m，圈窄了邮戳盖不住落点
      x: eastvale.x, z: eastvale.z, radius: 700,
    });
  }
  if (westglow) {
    list.push({
      id: 'westglow', label: t('茜色谷'),
      blurb: t('落在丘前草坡上，仰看白城堡的正面'),
      x: westglow.x, z: westglow.z, radius: 500,
      ...withFace(westglow),
    });
  }
  if (northlake) {
    list.push({
      id: 'northlake', label: t('北汀湖庄'),
      blurb: t('绕湖一圈，别墅群与白城堡同框'),
      x: northlake.x, z: northlake.z, radius: 700,
      ...withFace(northlake),
    });
  }
  return list;
}

// 环采样表里找离 (x, z) 最近的一点。rings 是 main.js 的 rings：
// 每项 { pos: Float32Array(512*3), tan: Float32Array(512*3), … }。
// 返回 { ring, u, x, z, dist, tx, tz }；u 是等弧长比例，切线是水平分量（未归一）。
// accept(x, z, tx, tz) 可选：落地点要能站人时，把水面 / 屋顶的采样点筛掉。
export function nearestRingPoint(rings, x, z, accept = null) {
  let best = null;
  for (let r = 0; r < rings.length; r++) {
    const pos = rings[r]?.pos;
    if (!pos) continue;
    const tan = rings[r].tan;
    const n = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const px = pos[i * 3];
      const pz = pos[i * 3 + 2];
      if (accept && !accept(px, pz, tan ? tan[i * 3] : 0, tan ? tan[i * 3 + 2] : 0)) continue;
      const dx = px - x;
      const dz = pz - z;
      const d = dx * dx + dz * dz;
      if (!best || d < best.d2) {
        best = {
          ring: r, u: i / n, d2: d, i, px, pz,
          tx: tan ? tan[i * 3] : 0, tz: tan ? tan[i * 3 + 2] : 0,
        };
      }
    }
  }
  if (!best) return null;
  return {
    ring: best.ring, u: best.u, x: best.px, z: best.pz,
    dist: Math.sqrt(best.d2), tx: best.tx, tz: best.tz,
  };
}

// 让镜头正对目标的 viewYaw 偏移。相机的机位是绕鸟旋转的，转 `viewYaw`
// 等于把视线从鸟的前进方向转过去——所以这个角就是「前进方向 → 目标方向」。
//
// 方向约定按 three 的 applyAxisAngle(+Y, a)：x' = x cos a + z sin a。
// 代入 fwd=(0,0,1)、target=(1,0,0) 应得 a=+π/2；下面的 atan2 给出的正是它。
export function faceYaw(tx, tz, dx, dz) {
  const tl = Math.hypot(tx, tz) || 1;
  const dl = Math.hypot(dx, dz) || 1;
  const fx = tx / tl, fz = tz / tl;
  const ux = dx / dl, uz = dz / dl;
  return Math.atan2(fz * ux - fx * uz, fx * ux + fz * uz);
}
