// 航线俯视图（shot.mjs 的 --evalFile 注入脚本）
// 用法：node tools/shot.mjs 'index.html?nosplash' /tmp/rings-map.png --evalFile=tools/rings-map.js --w=1600 --h=1000
//
// 正交相机垂直下看 + DOM 覆盖层标注：四圈航线、方向箭头、控制点编号、地标、
// 1km 网格、比例尺、指北。坐标一律世界 x/z（米），上 = 北（−Z），右 = 东（+X）。
// 说明：
// - 世界相机是透视的，这里直接改写 projectionMatrix 成正交（逆阵同步写，否则
//   管线按逆投影还原视深，景深会发疯）。
// - 天空球半径 3000，机位压在 2900 以下，不然整屏背景空掉。
// - 云不吃雾的（beltMat）与带 userData.rim 的云、光柱、日月都要关：俯视图里是杂物。
(() => {
  const d = window.__demo, c = d.controller, cam = d.camera, scene = d.scene;
  if (!d || !c || !c.rings) return 'no rings handle';
  c.update = () => {};
  c.bird.visible = false;
  scene.traverse((o) => {
    const m = o.material;
    if (!o.isMesh || !m) return;
    if (m.fog === false) o.visible = false;
    else if (m.userData && m.userData.rim) o.visible = false;
  });
  scene.fog.near = 1e9; scene.fog.far = 1e9 + 1;

  const W = innerWidth, H = innerHeight;
  const hh = 2700, hw = hh * W / H;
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

  const FONT = '13px "PingFang SC","Hiragino Sans GB",sans-serif';
  const FONT_S = '11px "PingFang SC","Hiragino Sans GB",sans-serif';
  const FONT_T = '600 20px "PingFang SC","Hiragino Sans GB",sans-serif';
  const COLOR = { castle: '#e8830c', lake: '#0aa6ad', outer: '#2f5fe0', estate: '#c22f9c' };
  const rings = c.rings;
  const specOf = (key) => c.ringSpecs.find((s) => s.key === key);

  // 1) 千米网格
  g.strokeStyle = 'rgba(20,40,70,.13)';
  g.lineWidth = 1;
  g.font = FONT_S; g.fillStyle = 'rgba(20,40,70,.45)';
  for (let x = -4000; x <= 4000; x += 1000) {
    g.beginPath(); g.moveTo(px(x), 0); g.lineTo(px(x), H); g.stroke();
    g.fillText(`${x}`, px(x) + 3, H - 34);
  }
  for (let z = -3000; z <= 3000; z += 1000) {
    g.beginPath(); g.moveTo(0, py(z)); g.lineTo(W, py(z)); g.stroke();
    g.fillText(`${z}`, W - 60, py(z) - 4);
  }

  // 2) 航线
  for (const ring of rings) {
    const pos = ring.pos;
    g.strokeStyle = COLOR[ring.key];
    g.lineWidth = 4.5;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < pos.length; i += 3) {
      const x = px(pos[i]), y = py(pos[i + 2]);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.6)';
    g.lineWidth = 1.3;
    g.stroke();
  }

  // 3) 方向箭头（每圈 4 个）
  for (const ring of rings) {
    const pos = ring.pos, tan = ring.tan;
    for (const i of [64, 192, 320, 448]) {
      const x = px(pos[i * 3]), y = py(pos[i * 3 + 2]);
      const tx = tan[i * 3], tz = tan[i * 3 + 2];
      const L = Math.hypot(tx, tz) || 1;
      const dx = tx / L * 10, dy = tz / L * 10;
      const nx = -dy, ny = dx;
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x - dx * 0.35 + nx * 0.6, y - dy * 0.35 + ny * 0.6);
      g.lineTo(x - dx * 0.35 - nx * 0.6, y - dy * 0.35 - ny * 0.6);
      g.closePath();
      g.fillStyle = COLOR[ring.key]; g.fill();
      g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 1.1; g.stroke();
    }
  }

  // 4) 控制点 + 编号
  for (const ring of rings) {
    const spec = specOf(ring.key);
    if (!spec) continue;
    g.font = FONT_S;
    spec.pts.forEach(([x, z], i) => {
      const sx = px(x), sy = py(z);
      g.beginPath(); g.arc(sx, sy, 4.2, 0, Math.PI * 2);
      g.fillStyle = '#fff'; g.fill();
      g.lineWidth = 2; g.strokeStyle = COLOR[ring.key]; g.stroke();
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.9)';
      g.strokeText(`${i + 1}`, sx + 7, sy - 6);
      g.fillStyle = COLOR[ring.key];
      g.fillText(`${i + 1}`, sx + 7, sy - 6);
    });
  }

  // 5) 庭院圈（庄园中心 r=190 的降落环绕）
  const est = window.__world.estate;
  const EC = est.siteToWorld(55, 77.5);
  const R_EST = 190;
  g.setLineDash([9, 7]);
  g.lineWidth = 3.5;
  g.strokeStyle = COLOR.estate;
  g.beginPath();
  g.ellipse(px(EC.x), py(EC.z), R_EST * perM, R_EST * perM, 0, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);

  // 6) 航线名（挂在离城堡最远那一点外侧）
  for (const ring of rings) {
    const spec = specOf(ring.key);
    const pos = ring.pos;
    let bi = 0, bd = -1;
    for (let i = 0; i < pos.length; i += 3) {
      const dd = pos[i] * pos[i] + pos[i + 2] * pos[i + 2];
      if (dd > bd) { bd = dd; bi = i; }
    }
    let x = px(pos[bi]) + 18, y = py(pos[bi + 2]) + 10;
    g.font = FONT;
    const t1 = `${ring.label} · ${(ring.len / 1000).toFixed(2)} km`;
    const t2 = `顶点 ${spec ? spec.pts.length : '?'} · 基面 ${spec ? spec.base : '?'}m · 净空 ${spec ? spec.clear : '?'}m`;
    const w = Math.max(g.measureText(t1).width, g.measureText(t2).width) + 20;
    x = Math.min(x, W - w - 8);
    y = Math.max(70, Math.min(y, H - 56));
    g.fillStyle = 'rgba(255,255,255,.92)';
    g.strokeStyle = COLOR[ring.key];
    g.lineWidth = 2;
    g.beginPath(); g.roundRect(x, y - 24, w, 44, 7);
    g.fill(); g.stroke();
    g.fillStyle = COLOR[ring.key];
    g.font = FONT;
    g.fillText(t1, x + 9, y - 6);
    g.fillStyle = 'rgba(30,40,55,.75)';
    g.font = FONT_S;
    g.fillText(t2, x + 9, y + 10);
  }
  {
    const x = px(EC.x) + R_EST * perM + 14, y = py(EC.z) + R_EST * perM + 26;
    g.fillStyle = 'rgba(255,255,255,.92)';
    g.strokeStyle = COLOR.estate; g.lineWidth = 2;
    g.beginPath(); g.roundRect(x, y - 22, 214, 62, 7); g.fill(); g.stroke();
    g.fillStyle = COLOR.estate; g.font = FONT;
    g.fillText('庭院圈（降落环绕）', x + 8, y - 4);
    g.fillStyle = 'rgba(30,40,55,.75)'; g.font = FONT_S;
    g.fillText('半径 190 m · 圆心 = 宅院中心', x + 8, y + 12);
    g.fillText(`世界坐标 (${Math.round(EC.x)}, ${Math.round(EC.z)})`, x + 8, y + 26);
  }

  // 7) 地标
  const mark = (x, z, name, dx = 10, dy = -10) => {
    const sx = px(x), sy = py(z);
    g.strokeStyle = '#1d3348'; g.lineWidth = 2;
    g.beginPath(); g.arc(sx, sy, 6, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(sx - 10, sy); g.lineTo(sx + 10, sy);
    g.moveTo(sx, sy - 10); g.lineTo(sx, sy + 10); g.stroke();
    g.font = '600 13px "PingFang SC","Hiragino Sans GB",sans-serif';
    g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,255,255,.92)';
    g.strokeText(name, sx + dx, sy + dy);
    g.fillStyle = '#16273a';
    g.fillText(name, sx + dx, sy + dy);
  };
  mark(0, 0, '城堡', 12, 22);
  mark(EC.x, EC.z, '庄园', 12, 40);
  mark(-1202, 916, '湖', 12, 40);

  // 8) 比例尺 / 指北 / 标题 / 图例
  const sbW = 1000 * perM;
  const sby = H - 40;
  g.strokeStyle = '#16273a'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(24, sby); g.lineTo(24 + sbW, sby);
  g.moveTo(24, sby - 6); g.lineTo(24, sby + 6);
  g.moveTo(24 + sbW, sby - 6); g.lineTo(24 + sbW, sby + 6); g.stroke();
  g.font = FONT_S; g.fillStyle = '#16273a';
  g.fillText('1 km', 24 + sbW / 2 - 12, sby - 10);

  g.beginPath(); g.moveTo(W - 40, 92); g.lineTo(W - 40, 52);
  g.lineTo(W - 47, 64); g.moveTo(W - 40, 52); g.lineTo(W - 33, 64); g.stroke();
  g.font = '600 14px "PingFang SC","Hiragino Sans GB",sans-serif';
  g.fillText('北', W - 48, 112);

  g.font = FONT_T; g.fillStyle = '#16273a';
  g.fillText('航线俯视图', 24, 40);
  g.font = FONT_S; g.fillStyle = 'rgba(22,39,58,.72)';
  g.fillText('正交俯视 · 上=北(−Z) · 右=东(+X) · 网格 1 km · 白点编号 = ringSpecs 控制点序号 · 箭头 = 飞行方向', 24, 60);

  const items = [
    ...rings.map((r2) => {
      const sp = specOf(r2.key);
      return [COLOR[r2.key], r2.label, `${(r2.len / 1000).toFixed(2)} km · ${sp ? sp.pts.length : '?'} 点`];
    }),
    [COLOR.estate, '庭院圈（降落环绕）', 'r=190 m'],
  ];
  const lx = 24, ly = 84;
  const lw = 306, lh = 16 + items.length * 24;
  g.fillStyle = 'rgba(255,255,255,.88)';
  g.beginPath(); g.roundRect(lx, ly, lw, lh, 8); g.fill();
  g.font = FONT_S;
  items.forEach(([col, name, sub], i) => {
    const yy = ly + 18 + i * 24;
    g.strokeStyle = col; g.lineWidth = 4;
    g.beginPath(); g.moveTo(lx + 12, yy - 4); g.lineTo(lx + 34, yy - 4); g.stroke();
    g.fillStyle = '#16273a';
    g.fillText(name, lx + 42, yy);
    g.fillStyle = 'rgba(22,39,58,.62)';
    g.fillText(sub, lx + 196, yy);
  });

  return { W, H, hh, hw, rings: rings.map((r2) => r2.key) };
})();
