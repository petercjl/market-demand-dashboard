#!/usr/bin/env bash
set -euo pipefail
umask 077
dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
exec "${NODE_BIN:-node}" "$dir/business-api.mjs"
