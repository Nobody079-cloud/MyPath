#!/bin/zsh
set -e
cd -- "$(dirname "$0")/.."
exec python3 scripts/storage.py choose "$@"
