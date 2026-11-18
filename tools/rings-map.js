// 世界总览俯视图（shot.mjs 的 --evalFile 注入脚本）
// 用法：node tools/shot.mjs 'index.html?nosplash' docs/diagrams/flight-rings-overview.png \
//         --evalFile=tools/rings-map.js --w=2400 --h=2400
//
// 正交相机垂直下看 + DOM 覆盖层标注：五圈航线、方向箭头、控制点编号、地标、
// 1km 网格、比例尺、指北、飞行边界 r=4km、近山/远山环带。
// 坐标一律世界 x/z（米），上 = 北（−Z），右 = 东（+X），视野半高 5.8km（含群山）。
// 说明：
// - 世界相机是透视的，这里直接改写 projectionMatrix 成正交（逆阵同步写，否则
//   管线按逆投影还原视深，景深会发疯）。
// - 写完之后必须把 camera.updateProjectionMatrix 掐掉：主循环每帧按相机高度
//   调 camera.far，一次 updateProjectionMatrix() 就把透视投影重建回来——
//   实测表现为「图看着正常但只有 ~2.7km 视野、群山全在画外」。
// - 天空球半径 3000，机位压在 2900 以下，不然整屏背景空掉。
// - 世界几何只铺到 r≈5km，外面没有东西：黑底改成深海蓝（借 fog.color 的构造器
//   取 THREE.Color），一眼能看出「这是世界之外」而不是渲染坏了。
// - 云不吃雾的（beltMat）与带 userData.rim 的云、光柱、日月都要关：俯视图里是杂物。
(() => {

  const d = window.__demo, c = d.controller, cam = d.camera, scene = d.scene;
  c.update = () => {};
  c.bird.visible = false;
  // 俯视图里关掉景深：正交相机 + 2900m 机位，CoC 会把整个远景糊成一片，
  // 连地形以外的背景都被"拖"成绿色斑块（之前误以为场里还有一片地）。
  if (d.pipeline && d.pipeline.dofPass) d.pipeline.dofPass.enabled = false;
  scene.traverse((o) => {
    const m = o.material;
    if (!o.isMesh || !m) return;
    if (m.fog === false) o.visible = false;
    else if (m.userData && m.userData.rim) o.visible = false;
  });
  scene.fog.near = 1e9; scene.fog.far = 1e9 + 1;
  // 5000m 以外世界没有几何、天空球又被隐藏，不设底色就是纯黑（像渲染坏了）。
  // 借 fog.color 的构造器拿 THREE.Color，免去跨模块拿 THREE。
  scene.background = new (scene.fog.color.constructor)(0x224a63);

  const W = innerWidth, H = innerHeight;
  const hh = 5800, hw = hh * W / H;
  const cx = 0, cz = 100;
  cam.position.set(cx, 2900, cz);
  cam.rotation.set(-Math.PI / 2, 0, 0);
  const e = cam.projectionMatrix.elements;
  const l = -hw, r = hw, t = hh, b = -hh, n = 1, f = 60000;
  e[0] = 2 / (r - l); e[1] = 0; e[2] = 0; e[3] = 0;
  e[4] = 0; e[5] = 2 / (t - b); e[6] = 0; e[7] = 0;
  e[8] = 0; e[9] = 0; e[10] = -2 / (f - n); e[11] = 0;
  e[12] = -(r + l) / (r - l); e[13] = -(t + b) / (t - b); e[14] = -(f + n) / (f - n); e[15] = 1;
  const ie = cam.projectionMatrixInverse.elements;
  ie.fill(0);
  ie[0] = (r - l) / 2; ie[12] = (r + l) / 2;
  ie[5] = (t - b) / 2; ie[13] = (t + b) / 2;
  ie[10] = -(f - n) / 2; ie[14] = -(f + n) / 2;
  ie[15] = 1;
  // 主循环每帧按相机高度调 camera.far，并 updateProjectionMatrix() 重建透视——
  // 正交阵写进去下一帧就被打回原形（实测：画面只有 ~2.7km 视野，山环全在画外）。
  // 静态俯视图不需要那次重建，直接掐掉。
  cam.updateProjectionMatrix = () => {};

  for (const el of [...document.body.children]) {
    if (el.id !== 'scene') el.style.display = 'none';
  }

  const ov = document.createElement('canvas');
  ov.width = W; ov.height = H;
  Object.assign(ov.style, { position: 'fixed', left: '0', top: '0', pointerEvents: 'none', zIndex: '9' });
  document.body.appendChild(ov);
  const g = ov.getContext('2d');
  const px = (x) => (x - cx + hw) / (2 * hw) * W;
  const py = (z) => ((z - cz) + hh) / (2 * hh) * H;
  const perM = H / (2 * hh);

  const F = (s, w = 400) => `${w} ${s}px "PingFang SC","Hiragino Sans GB",sans-serif`;
  const FONT = F(16), FONT_S = F(13), FONT_T = F(28, 600), FONT_B = F(15, 600);
  const COLOR = { castle: '#e8830c', lake: '#0aa6ad', outer: '#2f5fe0', estate: '#c22f9c', huge: '#7a3fc4' };
  const LAND_COLOR = '#5b6b7d';   // 降落环绕单独一色，别和航线环的品红混
  const rings = c.rings;
  const specOf = (key) => c.ringSpecs.find((s) => s.key === key);

  // 1) 千米网格
  g.strokeStyle = 'rgba(20,40,70,.10)';
  g.lineWidth = 1;
  g.font = FONT_S; g.fillStyle = 'rgba(20,40,70,.42)';
  for (let x = -6000; x <= 6000; x += 1000) {
    g.beginPath(); g.moveTo(px(x), 0); g.lineTo(px(x), H); g.stroke();
    if (x % 2000 === 0) g.fillText(`${x / 1000}km`, px(x) + 4, H - 18);
  }
  for (let z = -6000; z <= 6000; z += 1000) {
    g.beginPath(); g.moveTo(0, py(z)); g.lineTo(W, py(z)); g.stroke();
    if (z % 2000 === 0) g.fillText(`${z / 1000}km`, W - 62, py(z) - 5);
  }

  // 2) 群山环带（世界几何：近山 3.0–3.7km、远山 4.2–5.6km，见 world.js ridge()）
  const band = (r0, r1, fill, edge, label, ang, sub) => {
    g.beginPath();
    g.arc(px(cx), py(cz), r1 * perM, 0, Math.PI * 2);
    g.arc(px(cx), py(cz), r0 * perM, 0, Math.PI * 2, true);
    g.closePath();
    g.fillStyle = fill; g.fill();
    g.setLineDash([2, 6]); g.lineWidth = 1.4; g.strokeStyle = edge;
    g.beginPath(); g.arc(px(cx), py(cz), r0 * perM, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(px(cx), py(cz), r1 * perM, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    const lx = px(cx + Math.cos(ang) * (r0 + r1) / 2);
    const ly = py(cz + Math.sin(ang) * (r0 + r1) / 2);
    g.textAlign = 'center';
    g.font = FONT_B;
    g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.85)';
    g.strokeText(label, lx, ly);
    g.fillStyle = '#3b4a5c'; g.fillText(label, lx, ly);
    if (sub) {
      g.font = FONT_S;
      g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,255,255,.8)';
      g.strokeText(sub, lx, ly + 17);
      g.fillStyle = 'rgba(45,60,78,.8)'; g.fillText(sub, lx, ly + 17);
    }
    g.textAlign = 'left';
  };
  band(3000, 3700, 'rgba(86,104,128,.10)', 'rgba(86,104,128,.45)', '近山环', -2.3, '3.0–3.7 km · 可飞（净空托过山脊）');
  band(4200, 5600, 'rgba(86,104,128,.06)', 'rgba(86,104,128,.28)', '远山环', 2.35, '4.2–5.6 km · 边界外，只可远观');

  // 3) 飞行边界 r=4000
  g.setLineDash([16, 10]);
  g.lineWidth = 3.5;
  g.strokeStyle = 'rgba(196,52,52,.85)';
  g.beginPath(); g.arc(px(cx), py(cz), 4000 * perM, 0, Math.PI * 2); g.stroke();
  g.setLineDash([]);
  {
    const bx = px(cx + 4000 * Math.SQRT1_2 * 0.99), by = py(cz + 4000 * Math.SQRT1_2 * 0.99);
    g.textAlign = 'left'; g.font = FONT_B;
    g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.9)';
    g.strokeText('飞行边界 r = 4.0 km', bx + 12, by - 10);
    g.fillStyle = 'rgba(170,40,40,.95)'; g.fillText('飞行边界 r = 4.0 km', bx + 12, by - 10);
    g.font = FONT_S;
    g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,255,255,.85)';
    g.strokeText('越过即回推 + 掰机头，toast「到头了 · 前面是群山」', bx + 12, by + 8);
    g.fillStyle = 'rgba(120,40,40,.85)'; g.fillText('越过即回推 + 掰机头，toast「到头了 · 前面是群山」', bx + 12, by + 8);
  }

  // 4) 航线
  for (const ring of rings) {
    const pos = ring.pos;
    g.strokeStyle = COLOR[ring.key];
    g.lineWidth = 6;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < pos.length; i += 3) {
      const x = px(pos[i]), y = py(pos[i + 2]);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.65)';
    g.lineWidth = 1.6;
    g.stroke();
  }

  // 5) 方向箭头（每圈 4 个）
  for (const ring of rings) {
    const pos = ring.pos, tan = ring.tan;
    for (const i of [64, 192, 320, 448]) {
      const x = px(pos[i * 3]), y = py(pos[i * 3 + 2]);
      const tx = tan[i * 3], tz = tan[i * 3 + 2];
      const L = Math.hypot(tx, tz) || 1;
      const dx = tx / L * 14, dy = tz / L * 14;
      const nx = -dy, ny = dx;
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x - dx * 0.35 + nx * 0.8, y - dy * 0.35 + ny * 0.8);
      g.lineTo(x - dx * 0.35 - nx * 0.8, y - dy * 0.35 - ny * 0.8);
      g.closePath();
      g.fillStyle = COLOR[ring.key]; g.fill();
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.3; g.stroke();
    }
  }

  // 6) 控制点 + 编号
  for (const ring of rings) {
    const spec = specOf(ring.key);
    if (!spec) continue;
    g.font = FONT_S;
    spec.pts.forEach(([x, z], i) => {
      const sx = px(x), sy = py(z);
      g.beginPath(); g.arc(sx, sy, 5.4, 0, Math.PI * 2);
      g.fillStyle = '#fff'; g.fill();
      g.lineWidth = 2.4; g.strokeStyle = COLOR[ring.key]; g.stroke();
      g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.92)';
      g.strokeText(`${i + 1}`, sx + 9, sy - 8);
      g.fillStyle = COLOR[ring.key];
      g.fillText(`${i + 1}`, sx + 9, sy - 8);
    });
  }

  // 7) 降落环绕（进庄园用，不是巡航环）
  const est = window.__world.estate;
  const EC = est.siteToWorld(55, 77.5);
  const R_EST = 190;
  g.setLineDash([9, 7]);
  g.lineWidth = 4;
  g.strokeStyle = LAND_COLOR;
  g.beginPath();
  g.ellipse(px(EC.x), py(EC.z), R_EST * perM, R_EST * perM, 0, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);

  // 8) 航线名。五条环的「离城堡最远点」全挤在西南，标签会叠成一摞；
  //    给每条环指定一个出标方向，取环上离该方向最近的点当引线锚点。
  const LABEL_DIR = {
    castle: [1, 0.25], lake: [-0.85, 0.62], outer: [0.1, 1],
    estate: [-0.95, -0.35], huge: [-0.3, -1],
  };
  for (const ring of rings) {
    const spec = specOf(ring.key);
    const pos = ring.pos;
    const [ux, uz] = LABEL_DIR[ring.key] || [1, 0];
    const ul = Math.hypot(ux, uz) || 1;
    let bi = 0, bd = -2;
    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - 0, dz = pos[i + 2] - 100;
      const dl = Math.hypot(dx, dz) || 1;
      const dd = (dx / dl) * (ux / ul) + (dz / dl) * (uz / ul);
      if (dd > bd) { bd = dd; bi = i; }
    }
    const ox = pos[bi] - 0, oz = pos[bi + 2] - 100;
    const L = Math.hypot(ox, oz) || 1;
    const ax = px(pos[bi]), ay = py(pos[bi + 2]);
    const t1 = `${ring.label} · ${(ring.len / 1000).toFixed(2)} km`;
    const t2 = `顶点 ${spec ? spec.pts.length : '?'} · 基面 ${spec ? spec.base : '?'} m · 净空 ${spec ? spec.clear : '?'} m`;
    g.font = FONT;
    const w = Math.max(g.measureText(t1).width, g.measureText(t2).width) + 22;
    let x = ax + ox / L * 42 + 6, y = ay + oz / L * 42 + 6;
    if (ox < 0) x -= w;
    x = Math.max(10, Math.min(x, W - w - 10));
    y = Math.max(56, Math.min(y, H - 30));
    g.strokeStyle = COLOR[ring.key]; g.lineWidth = 1.6; g.globalAlpha = 0.8;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(ox < 0 ? x + w : x, y - 6); g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,.93)';
    g.strokeStyle = COLOR[ring.key];
    g.lineWidth = 2.2;
    g.beginPath(); g.roundRect(x, y - 28, w, 52, 8);
    g.fill(); g.stroke();
    g.fillStyle = COLOR[ring.key];
    g.font = FONT;
    g.fillText(t1, x + 10, y - 8);
    g.fillStyle = 'rgba(30,40,55,.75)';
    g.font = FONT_S;
    g.fillText(t2, x + 10, y + 11);
  }
  {
    const x = px(EC.x) + 26, y = py(EC.z) + 16;
    g.fillStyle = 'rgba(255,255,255,.93)';
    g.strokeStyle = LAND_COLOR; g.lineWidth = 2.2;
    g.beginPath(); g.roundRect(x, y - 24, 250, 66, 8); g.fill(); g.stroke();
    g.fillStyle = LAND_COLOR; g.font = FONT;
    g.fillText('降落环绕（进庄园）', x + 9, y - 5);
    g.fillStyle = 'rgba(30,40,55,.75)'; g.font = FONT_S;
    g.fillText('半径 190 m · 圆心 = 宅院中心', x + 9, y + 14);
    g.fillText(`世界坐标 (${Math.round(EC.x)}, ${Math.round(EC.z)})`, x + 9, y + 30);
  }

  // 9) 地标
  const mark = (x, z, name, dx = 12, dy = 26) => {
    const sx = px(x), sy = py(z);
    g.strokeStyle = '#1d3348'; g.lineWidth = 2;
    g.beginPath(); g.arc(sx, sy, 7, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(sx - 12, sy); g.lineTo(sx + 12, sy);
    g.moveTo(sx, sy - 12); g.lineTo(sx, sy + 12); g.stroke();
    g.font = FONT_B;
    g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.92)';
    g.strokeText(name, sx + dx, sy + dy);
    g.fillStyle = '#16273a';
    g.fillText(name, sx + dx, sy + dy);
  };
  mark(0, 0, '城堡', 12, 26);
  mark(EC.x, EC.z, '庄园', 16, 50);
  mark(-1202, 916, '湖', 12, 50);

  // 10) 比例尺 / 指北 / 标题 / 图例
  const sbW = 2000 * perM;
  const sby = H - 46;
  g.strokeStyle = '#16273a'; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(30, sby); g.lineTo(30 + sbW, sby);
  g.moveTo(30, sby - 8); g.lineTo(30, sby + 8);
  g.moveTo(30 + sbW / 2, sby - 5); g.lineTo(30 + sbW / 2, sby + 5);
  g.moveTo(30 + sbW, sby - 8); g.lineTo(30 + sbW, sby + 8); g.stroke();
  g.font = FONT_S; g.fillStyle = '#16273a';
  g.fillText('1 km', 30 + sbW / 4 - 12, sby - 14);
  g.fillText('2 km', 30 + sbW / 2 + 8, sby - 14);

  g.beginPath(); g.moveTo(W - 52, 108); g.lineTo(W - 52, 58);
  g.lineTo(W - 61, 74); g.moveTo(W - 52, 58); g.lineTo(W - 43, 74); g.stroke();
  g.font = FONT_B;
  g.fillText('北', W - 63, 132);

  g.font = FONT_T; g.fillStyle = '#16273a';
  g.fillText('世界总览 · 航线与群山', 30, 52);
  g.font = FONT_S; g.fillStyle = 'rgba(22,39,58,.75)';
  g.fillText('正交俯视 · 上=北(−Z) · 右=东(+X) · 网格 1 km · 深蓝 = 世界边界外（无地形）· 白点编号 = 控制点序号', 30, 76);

  const items = [
    ...rings.map((r2) => {
      const sp = specOf(r2.key);
      return [COLOR[r2.key], r2.label, `${(r2.len / 1000).toFixed(2)} km · ${sp ? sp.pts.length : '?'} 点`];
    }),
    [LAND_COLOR, '降落环绕（进庄园）', 'r = 190 m'],
  ];
  const lx = 30, ly = 100;
  const lw = 420, lh = 18 + items.length * 28 + 2 * 26;
  g.fillStyle = 'rgba(255,255,255,.9)';
  g.beginPath(); g.roundRect(lx, ly, lw, lh, 10); g.fill();
  g.font = FONT_S;
  items.forEach(([col, name, sub], i) => {
    const yy = ly + 22 + i * 28;
    g.strokeStyle = col; g.lineWidth = 5;
    g.beginPath(); g.moveTo(lx + 14, yy - 4); g.lineTo(lx + 42, yy - 4); g.stroke();
    g.fillStyle = '#16273a';
    g.fillText(name, lx + 52, yy);
    g.fillStyle = 'rgba(22,39,58,.62)';
    g.fillText(sub, lx + 250, yy);
  });
  {
    const yy = ly + 22 + items.length * 28 + 8;
    g.strokeStyle = 'rgba(196,52,52,.85)'; g.lineWidth = 3;
    g.setLineDash([10, 6]);
    g.beginPath(); g.moveTo(lx + 14, yy - 4); g.lineTo(lx + 42, yy - 4); g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#16273a'; g.font = FONT_S;
    g.fillText('飞行边界', lx + 52, yy);
    g.fillStyle = 'rgba(150,40,40,.9)';
    g.fillText('r = 4.0 km', lx + 250, yy);
    const yy2 = yy + 26;
    g.strokeStyle = 'rgba(86,104,128,.5)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(lx + 14, yy2 - 4); g.lineTo(lx + 42, yy2 - 4); g.stroke();
    g.fillStyle = '#16273a';
    g.fillText('群山环带', lx + 52, yy2);
    g.fillStyle = 'rgba(45,60,78,.75)';
    g.fillText('近山 3.0–3.7 · 远山 4.2–5.6 km', lx + 250, yy2);
  }
  return { ok: true, hh, hw };
})();
