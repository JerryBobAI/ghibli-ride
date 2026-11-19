// 单张对比：node tools/visual-diff.mjs a.png b.png [--json]
// 阈值和 visual-shot.mjs 共用同一套环境变量，超了退出码 1。
import { readFileSync } from 'node:fs';
import { decodePng, diffImages } from './png-io.mjs';

export const LIMITS = {
  mean: parseFloat(process.env.VISUAL_MEAN_MAX || '1.0'),
  p99: parseFloat(process.env.VISUAL_P99_MAX || '24'),
  badFrac: parseFloat(process.env.VISUAL_BAD_MAX || '0.01'),
};

export function verdict(m) {
  return m.mean <= LIMITS.mean && m.p99 <= LIMITS.p99 && m.badFrac <= LIMITS.badFrac;
}

export function fmt(m) {
  return `mean ${m.mean.toFixed(3)}  p99 ${m.p99}  p99.9 ${m.p999}  max ${m.max}  坏点 ${(m.badFrac * 100).toFixed(3)}%`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , fa, fb, ...rest] = process.argv;
  if (!fa || !fb) {
    console.error('usage: node tools/visual-diff.mjs <a.png> <b.png> [--json]');
    process.exit(2);
  }
  const m = diffImages(decodePng(readFileSync(fa)), decodePng(readFileSync(fb)));
  if (rest.includes('--json')) console.log(JSON.stringify(m));
  else console.log(`${fmt(m)}  ${verdict(m) ? 'OK' : 'FAIL'}`);
  process.exit(verdict(m) ? 0 : 1);
}
