// 零依赖 PNG 解码：只为了逐像素对比截图，不引依赖。
// 支持 Chrome 截图会产出的那一种：8bit、非隔行、RGB(2) 或 RGBA(6)、五种 filter。
import { inflateSync } from 'node:zlib';

const SIG = 0x89504e47;

export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== SIG) throw new Error('不是 PNG');
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`不支持的 PNG: depth=${bitDepth} type=${colorType} interlace=${interlace}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const rgb = Buffer.alloc(width * height * 3);
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    raw.copy(cur, 0, rp, rp + stride);
    rp += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = cur[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 255; break;
        case 2: v = (v + b) & 255; break;
        case 3: v = (v + ((a + b) >> 1)) & 255; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
          break;
        }
        default: throw new Error(`坏 filter ${filter}（第 ${y} 行）`);
      }
      cur[x] = v;
    }
    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const d = (y * width + x) * 3;
      rgb[d] = cur[s];
      rgb[d + 1] = cur[s + 1];
      rgb[d + 2] = cur[s + 2];
    }
    prev.set(cur);
  }
  return { width, height, rgb };
}

// 逐像素取三通道最大差，返回分位数与坏点比例。
// mean 对大面积细微色偏敏感，p99 管局部结构（树影、描边）动没动，
// 坏点比例（d > 16）管「有一块真的变了」。
export function diffImages(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`尺寸不同: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const n = a.width * a.height;
  const hist = new Uint32Array(256);
  let sum = 0;
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const d0 = Math.abs(a.rgb[j] - b.rgb[j]);
    const d1 = Math.abs(a.rgb[j + 1] - b.rgb[j + 1]);
    const d2 = Math.abs(a.rgb[j + 2] - b.rgb[j + 2]);
    const d = d0 > d1 ? (d0 > d2 ? d0 : d2) : d1 > d2 ? d1 : d2;
    hist[d]++;
    sum += d;
  }
  const at = (q) => {
    const target = q * n;
    let acc = 0;
    for (let d = 0; d < 256; d++) {
      acc += hist[d];
      if (acc >= target) return d;
    }
    return 255;
  };
  let bad = 0;
  for (let d = 17; d < 256; d++) bad += hist[d];
  let max = 0;
  for (let d = 255; d > 0; d--) if (hist[d]) { max = d; break; }
  return { mean: sum / n, p99: at(0.99), p999: at(0.999), max, badFrac: bad / n };
}
