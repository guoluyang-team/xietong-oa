#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  printf '%s\n' '此脚本用于 Apple Silicon Mac。其他平台请使用 docker compose 或配置已有 MySQL。'
  exit 1
fi
mkdir -p .runtime
if [ ! -x .runtime/mysql-9.7.1-macos15-arm64/bin/mysqld ]; then
  # 新版本发布后，MySQL 会把旧版本从 Downloads 移到 archives；archives 地址长期有效，与 CI 使用同一地址。
  curl -fL --retry 2 https://cdn.mysql.com/archives/mysql-9.7/mysql-9.7.1-macos15-arm64.tar.gz -o .runtime/mysql.tar.gz
  test "$(md5 -q .runtime/mysql.tar.gz)" = 60840ed22f6d15e97fce0b6b5f1cb831
  tar -xzf .runtime/mysql.tar.gz -C .runtime
fi
printf '%s\n' '本地 MySQL 二进制已准备。运行 npm run dev 即可初始化隔离的数据目录。'
