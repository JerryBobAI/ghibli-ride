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
    // 琴房：站在东门口朝西墙看（2D 钢琴画在那儿），查画和房间的比例
    music: { eye: [24.2, 59], h: gy + 2.3, look: [12.7, 59], lh: gy + 2.6, fov: 58 },
    // 琴房内台阶上：更近的半侧视角，查画框的厚度与透视
    musicNear: { eye: [18.5, 62], h: gy + 2.0, look: [12.7, 57.5], lh: gy + 2.5, fov: 62 },
    // 画框近景：站在画前 3m，查线稿细节和比例
    musicClose: { eye: [16.2, 59.6], h: gy + 2.0, look: [12.7, 59], lh: gy + 2.1, fov: 45 },
    // 走到画跟前站定（人眼高）：整幅入画，像在屋里看一幅挂画
    musicView: { eye: [15.9, 59], h: gy + 2.3, look: [12.7, 59], lh: gy + 2.35, fov: 68 },
    // 再近一步细看：只留画面中间那一块，查纸质、线稿和琴凳的透视
    musicInspect: { eye: [14.1, 59], h: gy + 2.2, look: [12.7, 58.7], lh: gy + 2.2, fov: 54 },
    // 右墙（y0）那幅《星月夜》：站在屋子中间正对它
    musicStarry: { eye: [19, 58.6], h: gy + 2.2, look: [19, 52.8], lh: gy + 1.9, fov: 60 },
    // 站在门口看两幅画：西墙钢琴 + 右墙星月夜
    musicBoth: { eye: [24, 62.5], h: gy + 2.3, look: [16, 55.5], lh: gy + 2.0, fov: 68 },
    // 立牌摆法：站在门口看屋里的那块「2D 琴」
    musicStand: { eye: [24.2, 59], h: gy + 2.2, look: [17.2, 59], lh: gy + 1.1, fov: 55 },
    // 立牌近景：站在立牌前 3m
    musicStandClose: { eye: [20.3, 59.4], h: gy + 1.8, look: [17.2, 59], lh: gy + 1.0, fov: 48 },
    // 平铺：站在门口（人眼高）低头看地上那块「琴」
    musicFloor: { eye: [23.5, 59], h: gy + 2.3, look: [17.6, 59], lh: gy + 0.6, fov: 62 },
    // 平铺俯视：偏上方一点，查画面朝向对不对
    musicFloorTop: { eye: [17.6, 61.5], h: gy + 5.2, look: [17.6, 59], lh: gy + 0.6, fov: 55 },
    // 平铺侧看：从屋子北边贴着地面掠过去，查「是一层纸」会不会露馅
    musicFloorSide: { eye: [18.5, 65], h: gy + 1.7, look: [17.6, 59], lh: gy + 0.65, fov: 62 },
    // 狗舍角（东墙外裙边）：站在墙外草坡看狗屋+小屋正面。h 以裙边顶
    // （gy−1.2）为基准再抬 2m ≈ gy+0.8，别用院内口径否则浮在半空。
    doghouse: { eye: [113.5, 48.5], h: gy + 0.8, look: [122.5, 60.5], lh: gy - 0.2, fov: 55 },
    // 院内越墙视角：站在游戏厅东北侧院内草坪（避开 (80,46) 的院树），
    // 视线 (90,42)→(124,58) 在游戏厅（y 52~64）北墙外沿擦过，越东墙看狗舍角。
    doghouseOverWall: { eye: [90, 42], h: gy + 6, look: [124, 58], lh: gy + 1, fov: 55 },
    // 俯瞰整个狗舍角 + 东墙：查组与墙、游戏厅的关系和排除圈里的植被空洞。
    doghouseAerial: { eye: [98, 20], h: gy + 52, look: [125, 58], lh: gy, fov: 52 },
    // 泰迪狗特写：站在狗脸延长线上迎面看（狗脸 site 西南 (-0.71,0.7)，
    // 从狗位 (118.7,59.4) 沿脸向后退 5m）。h/lh 按裙边顶（gy−1.2）口径。
    poodleNear: { eye: [115.2, 62.9], h: gy + 1.1, look: [118.7, 59.4], lh: gy - 0.35, fov: 40 },
  };
  const q = poses[pose] || poses.overview;
  const e = p(...q.eye);
  const t = p(...q.look);
  d.camera.fov = q.fov;
  d.camera.updateProjectionMatrix();
  d.camera.position.set(e.x, q.h, e.z);
  d.camera.lookAt(t.x, q.lh, t.z);
  const waitMs = /^music/.test(pose) ? 4200 : 500;
  return new Promise((resolve) => setTimeout(() => resolve({
    pose,
    calls: d.renderer.info.render.calls,
    tris: d.renderer.info.render.triangles,
    // 泰迪狗朝向读数：狗脸是局部 +X，世界方向 = 世界矩阵第一列 (e[0], e[2])；
    // 世界位置 = 平移列 (e[12], e[14])（position 是容器局部坐标，喂
    // worldToSite 会得到垃圾，要喂世界坐标）。
    poodle: w.estate.poodleRoot ? (() => {
      const root = w.estate.poodleRoot;
      root.updateWorldMatrix(true, false);
      const e = root.matrixWorld.elements;
      const p = w.estate.worldToSite(e[12], e[14]);
      return {
        site: [p.x.toFixed(1), p.y.toFixed(1)],
        face: [e[0].toFixed(2), e[2].toFixed(2)],
        ry: root.rotation.y.toFixed(2),
      };
    })() : null,
  }), waitMs));
})()
