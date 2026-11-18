// 水下介质：吸收/散射/雾 + 太阳穿透 + 焦散，全部材质共用同一份 GLSL 常量。
// 物理骨架：物体色 exp(-SIGT*d) + 单次散射入射光（解析，不步进）。
// 反照率进顶点色，光照全在这里算——水下没有 IBL，介质就是环境光。
import * as THREE from 'three';

export const SURFACE_Y = 8.4;          // 水面高度（m）；海床 y≈0 → 水深 8.4m（规格 8–10m）

export const shared = {
  uTime:   { value: 0 },
  uCamPos: { value: new THREE.Vector3() },
  // 指向太阳。规格是「正午阳光自正上方穿入」：仰角 70°，略偏前方偏右。
  // 仰角直接决定光柱的倾斜度——22° 时折射后离垂 44°，柱几乎是斜飞的；
  // 70° 折射后离垂约 16°，才是参考图那种近乎垂直的光带
  uSunDir: { value: new THREE.Vector3(0.20, 0.94, -0.28).normalize() },
};

// 介质常数：一处标定处处生效，禁止在别的文件写副本
export const MEDIA = /* glsl */`
  const float SURF_Y = ${SURFACE_Y.toFixed(2)};
  // 消光（吸收+散射）逐通道：红光吸收远强于蓝绿，这是水下色偏的物理来源。
  // 0.078 时 10m 处红只剩 46%，白沙在礁丘外圈整片转青——规格要求能见度 15m 以上，
  // 0.052 对应 15m 处红仍有 46%，沙才保得住白。
  const vec3 SIGT = vec3(0.052, 0.031, 0.026);
  // 直射阳光穿水衰减（取比物体消光柔和：参考图珊瑚受光面仍是暖色）。
  // 太阳近乎垂直后 path ≈ 水深（原来的斜射是 2.7 倍水深），系数必须同比回落，
  // 否则 8.4m 深的海床会白得发灰
  const vec3 KD   = vec3(0.038, 0.030, 0.025);
  // 水体散射色（决定远处雾色——参考图远景是明亮青蓝，不是灰）
  const vec3 WCOL = vec3(0.032, 0.190, 0.352);
  // 太阳色：正午顶光比低角度太阳白得多，暖偏要收到很轻，否则白沙读成米黄。
  // 光程从斜射的 16.8m 缩到 8.9m 后透过率涨了 1.4 倍，SUNC 必须同比压回来，
  // 否则从上方俯瞰时整片沙超过 ACES 的滚降区，画面直接白屏
  const vec3 SUNC = vec3(2.30, 2.14, 1.96);

  // 远处极限雾色：水面远边与背景球必须用同一式，否则平面边界会以硬横线暴露。
  // 放在 MEDIA 里是因为水面材质只引 MEDIA，不引整包 WATER_GLSL。
  vec3 farFog(vec3 rd) {
    float yMid = uCamPos.y + rd.y * 20.0;
    // 垂直梯度要够陡：浅海「透光」的读感一半来自抬头亮、俯视暗的连续过渡。
    // 0.10 的衰减常数在 20m 采样点上只差 2 倍，整片水体读成一块平涂。
    float light = exp(-0.095 * max(SURF_Y - yMid, 0.0)) * 1.24;
    // 太阳方向的散射光晕要宽而不锐：3 次幂只照亮 20° 张角，画面上是一团集中亮斑；
    // 参考图是整个朝太阳的半边水体一起亮，2.2 次幂才铺得开
    light *= 1.0 + 0.80 * pow(max(dot(rd, uSunDir), 0.0), 2.2);
    light *= 1.0 + 0.50 * clamp(rd.y, 0.0, 1.0);
    return WCOL * (1.0 - exp(-SIGT * 40.0)) * light;
  }
`;

// 共享工具 + 雾 + 焦散
export const WATER_GLSL = /* glsl */`
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  ${MEDIA}

  float clamp01(float x) { return clamp(x, 0.0, 1.0); }
  float sstep(float a, float b, float x) { float t = clamp01((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }

  // 到达高度 y 的直射阳光（沿太阳路径穿过水柱的衰减 + 轻微暖化）
  vec3 sunLight(float y) {
    float path = max(SURF_Y - y, 0.0) / max(uSunDir.y, 0.25);
    return SUNC * exp(-KD * path);
  }

  // 单次散射入射光（解析）：视线穿过水体时积累的散射色
  // 中点深度近似光照，朝水面方向更亮，前向散射（朝太阳）更强
  vec3 waterInscatter(vec3 ro, vec3 rd, float d) {
    vec3 absorb = 1.0 - exp(-SIGT * d);
    // 中点深度必须夹住：不夹时远处会一路推到水面以下 → 雾色熄灭
    float yMid = ro.y + rd.y * min(d, 40.0) * 0.5;
    float depth = max(SURF_Y - yMid, 0.0);
    // 必须与 farFog 同一式：两者算的是同一片水体的散射色，配方不一致会露出接缝
    float light = exp(-0.095 * depth) * 1.24;
    light *= 1.0 + 0.80 * pow(max(dot(rd, uSunDir), 0.0), 2.2);   // 前向散射光晕
    light *= 1.0 + 0.50 * clamp01(rd.y);                          // 抬头更亮（离水面近）
    return WCOL * absorb * light;
  }

  // 物体颜色 → 水下观感
  vec3 underwater(vec3 c, vec3 wp) {
    vec3 v = wp - uCamPos;
    float d = length(v);
    vec3 rd = v / max(d, 1e-4);
    return c * exp(-SIGT * d) + waterInscatter(uCamPos, rd, d);
  }

  // ---- 焦散：解析水纹场，沿太阳方向投影到海床 ----
  // 脊线型（warp 后的 sin·sin 取 1-|v| 的高次幂）：得到细亮网线，
  // 阈值化的匀质噪声只会糊成柔斑，不像水透镜聚焦。
  float causticNet(vec2 uv, float t) {
    vec2 p = uv * 6.2831853;
    // 只留低幅 warp：warp 与波长同量级时脊线会被揉成软斑，网就没了
    p += vec2(sin(p.y * 1.7 + t * 0.55), cos(p.x * 1.9 - t * 0.45)) * 0.42;
    float a = sin(p.x * 2.6 + sin(p.y * 1.55 + t * 0.8) * 1.1);
    float b = sin(p.y * 2.3 + sin(p.x * 1.35 - t * 0.7) * 1.1);
    float a2 = sin(p.x * 5.1 - sin(p.y * 3.2 - t * 1.0) * 1.2);
    float b2 = sin(p.y * 4.6 + sin(p.x * 2.9 + t * 1.2) * 1.2);
    // abs(a*b) 可以因浮点舍入微超 1 → 负底数的 pow 是 NaN，clamp 后整片饱和成白
    // 幂次决定亮线宽度：太高会读成金属网，照片里是宽亮格+暗缝
    return pow(max(1.0 - abs(a * b), 0.0), 8.0) * 0.70
         + pow(max(1.0 - abs(a2 * b2), 0.0), 14.0) * 0.30;
  }

  // 世界坐标处的焦散强度：沿太阳方向把点投影到水面
  // 远处淡出：网纹周期小于像素时只会闪，不如融回漫反射。
  // 距离阈值只是粗滤——真正决定会不会走样的是「一个水纹周期占几个像素」，
  // 所以另按屏幕空间导数 fwidth 淡出。只靠距离门的话，高处俯视 20m 外的沙面
  // 会织出一整片斜向摩尔纹（灯芯绒），跟距离无关。
  float causticAt(vec3 wp, vec2 scale) {
    vec2 q = wp.xz + uSunDir.xz * ((SURF_Y - wp.y) / max(uSunDir.y, 0.25));
    // 全局低频扭曲：不扭曲时整片沙是等距菱形网，一眼是程序贴图。
    // 真实浅海的焦散格大小随水深和波群变化，同一个尺度铺满全场反而不像水
    q += vec2(sin(q.y * 0.31 + 2.1), cos(q.x * 0.27 - 1.3)) * 0.55;
    vec2 ua = q / scale.x;
    vec2 ub = q.yx / scale.y + 0.37;
    // 高频项最细周期 ≈ 0.196 uv，低频项 ≈ 0.43 uv；各按自己的奈奎斯特淡出
    float fa = 1.0 - sstep(0.055, 0.150, max(fwidth(ua.x), fwidth(ua.y)));
    float fb = 1.0 - sstep(0.120, 0.330, max(fwidth(ub.x), fwidth(ub.y)));
    float a = causticNet(ua, uTime * 0.5 + 11.0) * fa;
    float b = causticNet(ub, uTime * 0.41 + 4.0) * fb;
    // 大尺度强弱调制：真实焦散网被水面波群切成强弱不匀的块；
    // 一格一格等亮的网纹读起来像织物，这是「沙面像布」的主因
    float modu = 0.22 + 1.00 * (0.5 + 0.5 * sin(q.x * 0.52 + 1.7) * sin(q.y * 0.41 - 0.9))
                      * (0.5 + 0.5 * sin(q.y * 0.23 - 2.1));
    float d = length(wp - uCamPos);
    return clamp((a * 0.90 + b * 0.40) * modu * 1.30, 0.0, 1.7) * (1.0 - sstep(9.0, 26.0, d));
  }
`;

// 通用场景材质：顶点色 albedo + 顶点 AO + 程序细节法线 + 水下光照
export function makeMaterial(opts = {}) {
  const uniforms = {
    ...shared,
    uDetailScale: { value: opts.detailScale ?? 6.0 },
    uDetailAmp:   { value: opts.detailAmp ?? 0.22 },
    uSpec:        { value: opts.spec ?? 0.12 },
    uWrap:        { value: opts.wrap ?? 0.28 },
    uTint:        { value: new THREE.Color(opts.tint ?? 0xffffff) },
    uCaustic:     { value: opts.caustic ?? 1.0 },
    // 注意：传数组时要展开，Vector2([a,b], 3.1) 会把数组当 x → NaN → 焦散整片饱和
    uCausticScale: { value: new THREE.Vector2(...(opts.causticScale ?? [1.15, 3.1])) },
    // 珊瑚息肉：近景沿枝面撒浅色小点。参考图近景的辨识度一半来自这层
    // 「枝上密布白点」，纯 albedo 噪声给不出（噪声是明暗，息肉是「亮斑」）
    uPolyps: { value: opts.polyps ?? 0.0 },
    // 顶点色量化量程的还原系数。默认 1.0（Float32 顶点色原样用）；
    // reef 把顶点色存成 Uint8（0-2 映射到 0-255）传 2.0 还原
    uVCol: { value: opts.vcol ?? 1.0 },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexColors: true,
    vertexShader: /* glsl */`
      attribute float aAO;
      uniform float uVCol;
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vAO;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vCol = color * uVCol;
        vAO = aAO;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      ${WATER_GLSL}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vAO;
      uniform float uDetailScale;
      uniform float uDetailAmp;
      uniform float uSpec;
      uniform float uWrap;
      uniform vec3 uTint;
      uniform float uCaustic;
      uniform vec2 uCausticScale;
      uniform float uPolyps;

      float h13(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float vnoise3(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        vec3 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(h13(i), h13(i + vec3(1,0,0)), u.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), u.x), u.y),
          mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), u.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), u.x), u.y),
          u.z);
      }

      void main() {
        vec3 n = normalize(vN);
        vec3 alb = vCol * uTint;
        // 相机距离只算一次，下面三层高频细节共用（这个材质是整片礁的填充率大头）
        float dCam = length(vWp - uCamPos);
        // 微结构（珊瑚虫颗粒级明暗）：只动反照率；远处淡出，否则变成逐像素噪闪
        float microFade = 1.0 - sstep(2.5, 7.0, dCam);
        if (microFade > 0.002) alb *= mix(1.0, 0.86 + 0.24 * vnoise3(vWp * 95.0), microFade);
        // 息肉颗粒：小尺度「凸起亮斑」而不是明暗噪声。周期 ~5mm（vWp*190），
        // 3mm 级在 2m 处就落到一个像素以下，会变成闪点，所以按距离淡出。
        // 关键有两层：① 阈值化而不是渐变——噪声的明暗读不成「凸起」；
        // ② 同时扰法线，只改颜色会读成贴在枝上的贴纸。参考图近景的辨识度
        // 一半来自这层密布浅色颗粒。
        if (uPolyps > 0.001) {
          float pFade = 1.0 - sstep(3.0, 9.0, dCam);
          if (pFade > 0.001) {
            vec3 pp = vWp * 240.0;
            float pn = vnoise3(pp);
            float pn2 = vnoise3(pp * 1.73 + 11.0);
            // 阈值要窄：宽阈值下相邻格连成一片，读成大块迷彩；窄阈值才是
            // 一颗颗孤立的小凸起（参考图的息肉是点阵，不是斑块）
            float nub = smoothstep(0.58, 0.66, pn) * 0.80 + smoothstep(0.63, 0.71, pn2) * 0.28;
            nub = clamp(nub, 0.0, 1.0) * uPolyps * pFade;
            // 浅色颗粒取「本枝色提亮 + 少量中性白」：紫枝出浅丁香、橙枝出浅杏，
            // 全部统一成一个色会像撒了层粉
            vec3 pale = mix(alb * 1.65 + vec3(0.30, 0.28, 0.30), vec3(0.90, 0.87, 0.84), 0.34);
            alb = mix(alb, pale, nub * 0.74);
            vec3 p1 = normalize(cross(n, vec3(0.0, 1.0, 0.0001)));
            vec3 p2 = cross(n, p1);
            float pe = 0.40;
            vec3 g = vec3(vnoise3(pp + vec3(pe, 0.0, 0.0)) - pn,
                          vnoise3(pp + vec3(0.0, pe, 0.0)) - pn,
                          vnoise3(pp + vec3(0.0, 0.0, pe)) - pn);
            n = normalize(n + (p1 * dot(g, p1) + p2 * dot(g, p2)) * nub * 2.6);
          }
        }

        // 程序细节法线（双尺度：珊瑚虫颗粒 + 大尺度起伏）。
        // 远处枝梢在屏上只剩几像素，高频法线在那儿只会闪成噪点，按距离淡出并整段早退。
        float dFade = 1.0 - sstep(10.0, 18.0, dCam);
        if (uDetailAmp > 0.001 && dFade > 0.002) {
          vec3 p = vWp * uDetailScale;
          float e = 0.25;
          float h0 = vnoise3(p);
          float hx = vnoise3(p + vec3(e, 0, 0));
          float hy = vnoise3(p + vec3(0, e, 0));
          float hz = vnoise3(p + vec3(0, 0, e));
          vec3 t1 = normalize(cross(n, vec3(0.0, 1.0, 0.001)));
          vec3 t2 = normalize(cross(n, t1));
          n = normalize(n - (t1 * (hx - h0) + t2 * (hy - h0) + cross(t1, t2) * (hz - h0) * 0.5) * uDetailAmp * dFade);
        }

        vec3 L = uSunDir;
        vec3 V = normalize(uCamPos - vWp);
        vec3 H = normalize(V + L);
        vec3 E = sunLight(vWp.y);

        // 焦散只调制直射项（阴影里自动没有焦散）；26m 外 causticAt 内部已淡出到 0，整段跳过
        float ca = (uCaustic > 0.001 && dCam < 26.0) ? causticAt(vWp, uCausticScale) * uCaustic : 0.0;
        float ndl = dot(n, L);
        float diff = (1.0 - uWrap) * max(ndl, 0.0) + uWrap;

        // 天光：半球权重 + 深度衰减
        float up = n.y * 0.5 + 0.5;
        float depthF = exp(-0.085 * max(SURF_Y - vWp.y, 0.0));
        // 天光偏青蓝但权重压低：amb 压过直射会把珊瑚洗成青绿（参考图受光面仍是暖色）
        vec3 amb = vec3(0.34, 0.44, 0.50) * depthF * (0.45 + 0.55 * up * up) * 0.34;

        vec3 c = alb * (E * diff * (0.62 + 0.72 * ca) + amb) * vAO;
        // 背光透射：太阳在珊瑚后方时，枝条边缘透出暖亮（浅海珊瑚的半透光）
        float back = pow(max(dot(-V, L), 0.0), 2.5);
        c += alb * E * back * 0.28 * vAO;
        // 侧向散射：竖直面被水体染青
        c += WCOL * depthF * (1.0 - abs(n.y)) * 0.10;
        // 高光（珊瑚湿润表面）
        c += E * pow(clamp01(dot(n, H)), 64.0) * uSpec * (0.6 + ca);
        // 焦散在漫反射面上的提亮（沙地网纹的主要来源）
        c += alb * ca * E * 0.42 * clamp01(n.y);

        gl_FragColor = vec4(underwater(c, vWp), 1.0);
      }
    `,
  });
}
