#!/bin/zsh
# ghibli-ride 验证单一入口（三层编排，各层可独立启用）
# 用法：bash tools/verify.sh [--visual] [--dist]
#   （无参数）只跑①单元层（秒级）
#   --visual  加②视觉基线对比（8 机位逐像素，分钟级）
#   --dist    加③ dist 组装 + 产物冒烟（发布前）
# 退出码：任一层失败即非零。
cd "$(dirname "$0")/.."
FAIL=0

echo '── ① 单元层 node --test ──'
npm test --silent || FAIL=1

if [ "$1" = "--visual" ] || [ "$2" = "--visual" ]; then
  echo '── ② 视觉基线（8 机位逐像素） ──'
  npm run shots --silent || FAIL=1
fi

if [ "$1" = "--dist" ] || [ "$2" = "--dist" ]; then
  echo '── ③ dist 组装 + 冒烟 ──'
  node tools/build-dist.mjs || FAIL=1
  node tools/smoke-dist.mjs || FAIL=1
fi

[ $FAIL -eq 0 ] && echo 'VERIFY-PASS' || echo 'VERIFY-FAIL'
exit $FAIL
