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
    overview: { eye: [55, 245], h: 190, look: [55, 55], lh: 122, fov: 52 },
    gate: { eye: [55, -95], h: 175, look: [55, 30], lh: 126, fov: 50 },
    court: { eye: [55, 88], h: 130.5, look: [55, 28], lh: 131, fov: 55 },
    service: { eye: [55, 178], h: 132, look: [55, 112], lh: 119, fov: 55 },
    aerial: { eye: [-35, 215], h: 210, look: [55, 55], lh: 120, fov: 50 },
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
