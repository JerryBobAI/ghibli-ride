// 从水下看水面：斯涅尔窗 + 全内反射 + 波纹阳光闪烁。
// 法线来自解析多层波梯度（不建 RT，开销只在本材质内）。
import * as THREE from 'three';
import { shared, MEDIA, WATER_GLSL, SURFACE_Y } from './water.js?v=20261118e';

export function buildWaterSurface(scene) {
  const geo = new THREE.PlaneGeometry(140, 140, 64, 64);
  geo.rotateX(Math.PI / 2);   // 法线朝下（从下往上看）

  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uTime;
      varying vec3 vWp;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        // 顶点级大波（细节在片元用梯度补）
        wp.y += sin(wp.x * 0.42 + uTime * 1.05) * 0.055
              + sin(wp.z * 0.71 - uTime * 1.45) * 0.038;
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      ${MEDIA}
      varying vec3 vWp;

      float clamp01(float x) { return clamp(x, 0.0, 1.0); }
      float sstep(float a, float b, float x) { float t = clamp01((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }

      float h12(vec2 p) {
        p = fract(p * vec2(0.1031, 0.1030));
        p += dot(p, p.yx + 33.33);
        return fract((p.x + p.y) * p.x);
      }
      float vn2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h12(i), h12(i + vec2(1, 0)), u.x),
                   mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), u.x), u.y);
      }

      // 多层方向波的水平梯度（法线扰动）
      // 纯方向波在掠射视角下压成平行条纹（百叶窗感）；domain warp 把相位揉乱
      // 才读成「水面碎光网」。warp 必须比波长慢，否则碎成噪点。
      vec2 waveGrad(vec2 p, float t) {
        // warp 幅度要大步长要碎：低幅 warp + 少八度时，掠射角下整片压成
        // 等距同心环（泳池砖缝），这是仰拍视角「假」最大的来源
        vec2 w = vec2(vn2(p * 0.37 + t * 0.07), vn2(p * 0.31 - t * 0.05 + 17.0)) - 0.5;
        vec2 w2 = vec2(vn2(p * 1.10 - t * 0.13 + 5.0), vn2(p * 0.95 + t * 0.11 - 3.0)) - 0.5;
        p += w * 4.4 + w2 * 1.1;
        vec2 g = vec2(0.0);
        vec2 d1 = vec2(0.94, 0.34);
        vec2 d2 = vec2(-0.52, 0.85);
        vec2 d3 = vec2(0.20, -0.98);
        vec2 d4 = vec2(-0.88, -0.47);
        vec2 d5 = vec2(0.63, -0.78);
        vec2 d6 = vec2(-0.28, 0.96);
        g += d1 * cos(dot(d1, p) * 3.7 + t * 1.15) * 0.085;
        g += d2 * cos(dot(d2, p) * 5.6 + t * 1.75) * 0.075;
        g += d3 * cos(dot(d3, p) * 9.4 - t * 2.3) * 0.062;
        g += d4 * cos(dot(d4, p) * 13.7 + t * 3.1) * 0.048;
        g += d5 * cos(dot(d5, p) * 21.0 - t * 3.9) * 0.030;
        g += d6 * cos(dot(d6, p) * 31.0 + t * 4.7) * 0.018;
        return g;
      }

      vec3 waterInscatter(vec3 ro, vec3 rd, float d) {
        vec3 absorb = 1.0 - exp(-SIGT * d);
        float depth = max(SURF_Y - (ro.y + rd.y * d * 0.5), 0.0);
        float light = exp(-0.095 * depth) * 1.24;
        light *= 1.0 + 0.80 * pow(max(dot(rd, uSunDir), 0.0), 2.2);
        return WCOL * absorb * light;
      }

      void main() {
        vec3 v = vWp - uCamPos;
        float d = length(v);
        vec3 V = v / max(d, 1e-4);
        vec2 g = waveGrad(vWp.xz, uTime);
        // 远处压平梯度（防闪烁）
        g *= sstep(150.0, 26.0, d) * 0.70 + 0.30;
        vec3 n = normalize(vec3(g.x, -1.0, g.y));

        // 从水下几乎水平地看水面：视锥内全是反射/窗内混合的亮青，
        // 波面坡度只调明暗（亮斑=朝太阳的波面）。横条纹感来自纯方向波，
        // 这里加一组正交小波打碎它，读起来才是「水面碎光」不是百叶窗。
        float slope = g.x * 0.55 - g.y * 0.84;
        // 波峰白帽：只有坡度大的波面才发白，基础面保持青蓝
        // 梯度总量只有 ±0.28（六层 cos 振幅和的 0.87 投影），阈值必须落在分布内部：
        // 旧阈值 0.05–0.34 把 flake 全压在 0.02 以下，pow 2.6 后恒等于零 ——
        // 这就是水面「一张均匀青纸、没有一块白」的数学原因（p90 只有 0.635，参考图 0.786）
        // 乘一层中频噪声再阈值化：只按 abs(slope) 取值，白帽沿方向波的等值线
        // 长成一条条连续白丝带（像水母触须）；真实水皮的白是波峰被碎波切开的斑块
        float chopN = 0.55 + 0.95 * vn2(vWp.xz * 2.2 + vec2(uTime * 0.31, -uTime * 0.23));
        // 用梯度的**模**而不是某个方向的投影：投影是标量场，阈值化后必然长成
        // 一组等距平行弧线（掠射下就是「泳池顶棚的百叶窗」）。模是各向同性的，
        // 阈值化出的是不规则的斑块，才是水皮被碎波切开的样子
        float flake = smoothstep(0.05, 0.26, length(g) * chopN);
        // 大尺度斑块：纯方向波在掠射下压成等距亮带，需要噪声打散成「水皮碎光」
        // 0.43 的斑块频率在 6m 处是 2.3m 的大团 → 读成「天上的云」。
        // 水面碎光的最小可视尺度 ~20cm，把斑块频率提到 1.15 才够细
        float patchy = 0.78 + 0.44 * vn2(vWp.xz * 1.15 + vec2(uTime * 0.10, -uTime * 0.07));
        // 细碎波纹网：从水下看水面是「一片片亮青波面」，不是一张均匀的蓝纸。
        // 周期 ~35cm，比方向波短一档，专门打散大块亮带的规则感
        float ripple = vn2(vWp.xz * 5.2 + vec2(uTime * 0.22, -uTime * 0.16)) * 0.60
                     + vn2(vWp.xz * 12.0 - vec2(uTime * 0.33, uTime * 0.25)) * 0.40;
        // 参考图的水面是亮青底 + 大量白帽，不是深蓝：底色 R 通道必须过 0.10，
        // 只靠 G/B 撑起来的纯青即使亮度够，读起来也是「深蓝塑料皮」
        // B 通道要撑到 1.0 以上：base 后面还要乘 0.22–0.58，暗部实测 B 比参考图低 19，
        // 整片读成青绿而不是浅海的青蓝，饱和度也一起掉
        // 深水蓝 → 浅海青：规格是「清澈蓝绿」，纯蓝通道顶到 0.94 又只有 0.22 的
        // 暗端系数时，整片水面是泳池顶棚的深海军蓝，和「阳光透下来的浅海」差一个色相
        // 斯涅尔窗里看到的是**折射下来的天光**，是亮青白，不是蓝。
        // 旧底色 (0.12,0.40,0.92) 的 G/B 只有 0.43，再乘 0.42 的暗端系数后
        // 只剩 (0.05,0.17,0.39)——蓝通道一枝独秀，这就是「水面太蓝」的来源。
        // 新底色把 G 提到 B 的 0.7–0.83（青），R 提到 0.24–0.39（浅海不发黑）
        vec3 base = mix(vec3(0.24, 0.56, 0.72), vec3(0.44, 0.80, 0.92), smoothstep(0.30, 0.70, ripple));
        // 明暗对比是水面的主体结构，不是亮度：slope 系数从 0.26 提到 0.80，
        // 波面明暗差拉到 2 倍 —— 参考图水面 p50 只有 0.425，靠的就是大片暗波面
        // 系数按亮度直方图定，不是按观感：参考图上部是「37% 暗波面 + 长亮尾」的
        // 双峰分布，我们是 77% 挤在中间调 —— 中间调堆积就是「平涂」的数学生成式
        // 系数必须让低端留在正数：slope 最低 -0.28，0.22+1.30*slope 会取负，
        // 负色在输出端被 clamp 成 0，于是波谷是一片纯黑——那正是「泳池顶棚」的
        // 高反差网纹来源。抬到 0.42 起、斜率权重降到 0.95 后，水面成了亮青底上的
        // 波面起伏，而不是黑底上的白线网
        base *= (0.42 + 0.95 * slope) * patchy;
        // 白帽的位置必须由**低频波群**决定，不能由坡度等值线决定：
        // 对 abs(slope) 取阈值，白永远长成沿梯度走的细等值线（血管网 / 铝箔褶皱）；
        // 真实水面的白是整片波群翻白的块面。1.5 周期的噪声在 11m 处约 0.67m
        // 一个斑，屏幕上 60–80px，和参考图的白块同量级。
        float capZone = smoothstep(0.40, 0.76, vn2(vWp.xz * 1.5 + vec2(uTime * 0.12, -uTime * 0.08)));
        // 形状交给低频块面（capZone），浓淡交给坡度（flake）—— 但 flake 必须
        // 重新阈值化：只做线性权重时 capZone 内处处 0.35 起步，白帽面积冲到 31%
        float capM = capZone * smoothstep(0.22, 0.88, flake) * 1.30;
        // 白必须是暖白（R 也到 1）：纯青白加到青底上仍然读作蓝
        vec3 cap = vec3(1.00, 0.99, 0.96) * (capM * 1.60 + pow(flake, 3.0) * 0.05);
        // 白帽按波群聚散：等密度撒白会读成噪点，参考图是成片翻白的波群
        cap *= 0.50 + 0.78 * patchy;
        // 半亮波面：参考图水面不是「青底 + 纯白帽」的二值，中间还有一层浅青亮面
        // （直方图 0.6–0.9 占 16%，我们只有 5%）。少了这层，白帽就从暗底里硬跳出来
        // 放开 capZone 限制：只挂在白帽区里，0.7–0.9 这档仍然只有 2%（参考 12%），
        // 整片水面就成了「暗底 + 孤立白斑」的高反差剪影，少了波面渐亮的那层
        vec3 lift = vec3(0.58, 0.88, 0.98) * smoothstep(0.15, 0.60, flake) * 0.48;
        vec3 sky = base + lift + cap;

        // 太阳：折射方向的高光 + 波面镜面闪烁
        vec3 rr = refract(V, n, 1.33);
        float sd = max(dot(rr, uSunDir), 0.0);
        // 太阳盘必须收紧：指数 60 的瓣在 10° 张角内全 >0.9，画出来是一团糊白，
        // 比参考图里的「小太阳 + 星芒」大一倍以上
        sky += vec3(1.0, 0.97, 0.88) * (pow(sd, 260.0) * 11.0 + pow(sd, 2000.0) * 34.0);
        vec3 R2 = reflect(V, n);
        sky += vec3(1.0, 0.98, 0.9) * pow(max(dot(R2, uSunDir), 0.0), 420.0) * 7.0;

        // 斯涅尔窗：近垂直（cosT→1）在窗**内**，看到折射进来的天光，最亮；
        // 越过临界角（水→空气 48.6°，cos≈0.66）进全内反射，只剩下方礁体的倒影，
        // 更暗也更偏绿。旧式 1 - sstep(0.40,0.92,cosT)*0.72 方向是反的——
        // 它把最亮的窗内压到 0.28、掠射留 1.0，等于把天光压成深蓝，
        // 这才是「透光不自然」的数学来源。
        float cosT = clamp01(dot(V, -n));
        float win = sstep(0.26, 0.74, cosT);
        // 落差只留一点点：掠射区紧贴着远景水体，压太狠就在地平线上压出一条
        // 深蓝带（实测该带 R 掉到 48、饱和 0.79）。层次交给 sky 自己的
        // 亮暗分布和 farFog 的垂直梯度，这里只做 8% 的窗内外区分
        float dark = mix(0.92, 1.04, win);
        // 窗外是水下倒影（偏绿的漫射，没有天光），窗内是天光本色
        vec3 tint = mix(vec3(0.92, 0.97, 0.99), vec3(1.0), win);

        vec3 c = sky * dark * tint;
        // 视线穿过水到水面的介质衰减。系数从 0.20 收到 0.12：40m 处
        // exp(-SIGT*8) 会把红再砍 34%，薄薄一层水不该有这么大的蓝移
        c = c * exp(-SIGT * d * 0.12) + waterInscatter(uCamPos, V, d) * 0.10;
        // 远处（掠射）水面必须融进同一片水体雾色，否则平面远边会在画面上留一条硬横线
        // 混合起点必须推到中远距离：旧版 11m 起混，我们的机位水面最近就在 11m，
        // 等于整片水面都被雾色替换成平涂 —— 白帽刚加上就被洗掉了
        c = mix(c, farFog(V), sstep(24.0, 70.0, d));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = SURFACE_Y;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}

// 无限远背景：远处介质色（与雾同式，接缝不可见）
export function buildBackdrop(scene) {
  const geo = new THREE.SphereGeometry(320, 24, 16);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */`
      varying vec3 vWp;
      void main() { vWp = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0); }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      ${WATER_GLSL}
      varying vec3 vWp;
      void main() {
        vec3 rd = normalize(vWp - uCamPos);
        gl_FragColor = vec4(farFog(rd), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
