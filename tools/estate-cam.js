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
    // 狗舍跑场（四轮搬东南服务角 x92..106 y117..133，与客舍作伴）：站
    // 围栏正西看狗屋正面（狗屋 (99.35,130.05)，正面朝西）。院内口径 gy。
    doghouse: { eye: [88, 125], h: gy + 1.7, look: [99.35, 125.6], lh: gy + 1.1, fov: 52 },
    // 跑场门洞视角：贴着门洞（x=92, y 123..127）往里看狗屋和泰迪狗。
    doghouseOverWall: { eye: [93.2, 125], h: gy + 1.5, look: [99.8, 128], lh: gy + 1.1, fov: 55 },
    // 俯瞰跑场 + 东南服务角：查围栏闭合、与游乐区/客舍的间距、绿荫树。
    doghouseAerial: { eye: [70, 148], h: gy + 42, look: [99, 125], lh: gy, fov: 52 },
    // 泰迪狗特写：狗在 (96.7,127.4) 面朝正西（容器 rotY=-π/2 × facing=-π/2），
    // 机位站门洞内狗脸延长线上迎面看——退到门外会撞进南门柱的近景。
    poodleNear: { eye: [92.6, 127.4], h: gy + 1.4, look: [96.7, 127.4], lh: gy + 0.75, fov: 40 },
    // 喷泉广场：站轴线南段朝北，喷泉（(55,50) r3.8）+ 主宅正面同框。
    plaza: { eye: [55, 72], h: gy + 3.4, look: [55, 44], lh: gy + 3, fov: 55 },
    // 儿童游乐区（三轮轮换 x92..106 y98..114 东南原狗舍位）：站西南草坪
    // 斜看塔架（(96,102) 塔顶 4.6）+ 秋千 + 沙坑全景。
    playground: { eye: [84, 116], h: gy + 2.6, look: [99, 103], lh: gy + 1.8, fov: 55 },
    // 藤架餐区：站南侧轴线上看藤架（y 102..114）+ 长桌 + 吊椅。
    pergola: { eye: [32, 124], h: gy + 2.8, look: [31, 106], lh: gy + 1.6, fov: 55 },
    // 客舍：站西侧草坪迎面看正面（(98,140)，rotY=-π/2 朝西，屋脊 8.1）。
    // 三轮轮换搬进东南服务角原水塔位。
    cottage: { eye: [81, 145], h: gy + 2.6, look: [98, 140], lh: gy + 2.8, fov: 50 },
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
