#!/usr/bin/env bash
set -euo pipefail
dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
exec "${NODE_BIN:-node}" "$dir/market-dashboard.mjs"
