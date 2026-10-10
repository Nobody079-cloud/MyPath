#!/bin/zsh
set -e
cd -- "$(dirname "$0")/.."
if [[ ! -d frontend/node_modules ]]; then
    echo '首次使用请先运行：npm --prefix frontend ci'
    read -r '?按回车关闭。'
    exit 1
fi
make run
