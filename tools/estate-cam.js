(() => {
  const d = window.__demo;
  const w = window.__world;
  if (!d || !w || !w.estate) return 'no estate';
  // __demo 上没有 bird，鸟在 controller 的返回对象里。
  if (d.controller.bird) d.controller.bird.visible = false;
  d.controller.update = () => {};

  const pose = new URLSearchParams(location.search).get('pose') || 'overview';
  const p = (x, y) => w.estate.siteToWorld(x, y);
  const poses = {
    overview: { eye: [55, 245], h: 200, look: [55, 55], lh: 132, fov: 52 },
    // 站位贴到入口台阶脚下：y=-95 和 y=-52 都落在山脚镇子/林子里，视线全挡。
    // 台阶外侧的世界散布要到 Task 8 才排除，这里先取最近的可视点。
    gate: { eye: [55, -16], h: 139, look: [55, 8], lh: 133, fov: 58 },
    court: { eye: [55, 88], h: 133, look: [55, 28], lh: 136, fov: 55 },
    service: { eye: [55, 178], h: 135, look: [55, 112], lh: 132, fov: 55 },
    // eye 抬高到台阶栏板以上：原来的 129.6/131.0 会让两根斜放的栏板横穿画面。
    house: { eye: [55, 60], h: 140, look: [55, 12], lh: 136, fov: 55 },
    patio: { eye: [55, 50], h: 135, look: [55, 26], lh: 134, fov: 60 },
    aerial: { eye: [-35, 215], h: 215, look: [55, 55], lh: 132, fov: 50 },
    // 贴地掠看铺装：专门查院面共面闪烁（z-fighting）。
    paving: { eye: [37, 47], h: 129.2, look: [70, 80], lh: 128.55, fov: 60 },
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
