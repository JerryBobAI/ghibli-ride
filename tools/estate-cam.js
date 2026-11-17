(() => {
  const d = window.__demo;
  const w = window.__world;
  if (!d || !w || !w.estate) return 'no estate';
  // __demo 上没有 bird，鸟在 controller 的返回对象里。
  if (d.controller.bird) d.controller.bird.visible = false;
  d.controller.update = () => {};

  const pose = new URLSearchParams(location.search).get('pose') || 'overview';
  const p = (x, y) => w.estate.siteToWorld(x, y);
  // 机位高度一律按「平台上面多少米」算：庄园搬家后平台只有 62m，
  // 写死绝对值会拍到天上。
  const gy = w.estate.groundY ?? 70;
  const poses = {
    overview: { eye: [55, 245], h: gy + 71.5, look: [55, 55], lh: gy + 3.5, fov: 52 },
    // 空地是敞开的，站位退到台阶脚下 y=-28 就能看见整个门楼。
    gate: { eye: [55, -28], h: gy + 3.5, look: [55, 8], lh: gy + 5.5, fov: 58 },
    court: { eye: [55, 88], h: gy + 4.5, look: [55, 28], lh: gy + 7.5, fov: 55 },
    service: { eye: [55, 178], h: gy + 6.5, look: [55, 112], lh: gy + 3.5, fov: 55 },
    // eye 抬高到台阶栏板以上，两根斜放的栏板才不会横穿画面。
    house: { eye: [55, 60], h: gy + 11.5, look: [55, 12], lh: gy + 7.5, fov: 55 },
    patio: { eye: [55, 50], h: gy + 6.5, look: [55, 26], lh: gy + 5.5, fov: 60 },
    aerial: { eye: [-35, 215], h: gy + 86.5, look: [55, 55], lh: gy + 3.5, fov: 50 },
    // 贴地掠看铺装：专门查院面共面闪烁（z-fighting）。
    paving: { eye: [37, 47], h: gy + 0.7, look: [70, 80], lh: gy + 0.05, fov: 60 },
    // 外墙近景（站在墙外看西墙）：查 8m 分段交界处的描边墨线。
    // 正对着看一道墙，画面里能横跨三四个分段；掠着看时接缝最扎眼。
    wall: { eye: [-30, 44], h: gy + 4.5, look: [0, 48], lh: gy + 6, fov: 55 },
    wallGraze: { eye: [-34, -6], h: gy + 11, look: [0, 58], lh: gy + 7, fov: 60 },
    // 贴着墙走那种近景：8m 分段的接缝（描边壳越界 1.2cm）只有这个距离才看得清。
    wallClose: { eye: [-6, 18], h: gy + 2, look: [0, 62], lh: gy + 2.5, fov: 60 },
  };
  const q = poses[pose] || poses.overview;
  const e = p(...q.eye);
  const t = p(...q.look);
  d.camera.fov = q.fov;
  d.camera.updateProjectionMatrix();
  d.camera.position.set(e.x, q.h, e.z);
  d.camera.lookAt(t.x, q.lh, t.z);
  return new Promise((resolve) => setTimeout(() => resolve({
    pose,
    calls: d.renderer.info.render.calls,
    tris: d.renderer.info.render.triangles,
  }), 500));
})()
