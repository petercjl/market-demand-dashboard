#!/usr/bin/env bash
set -euo pipefail
umask 077

dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
state=${MARKET_VERIFY_STATE:-"${BUSINESS_API_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/business-api}"}
key=${MARKET_VERIFY_KEY_FILE:-"$state/login-key"}
port=${MARKET_VERIFY_PORT:-15972}
web=${MARKET_NOVNC_ROOT:-/usr/share/novnc}
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]]
test -f "$key" && test ! -L "$key"
test -f "$web/vnc.html"
export PYTHONPATH="$dir${PYTHONPATH:+:$PYTHONPATH}"
exec "${MARKET_WEBSOCKIFY_BIN:-websockify}" "--web=$web" --web-auth \
  --auth-plugin=login_auth.LoginAuth "--auth-source=$key" "--unix-target=$state/login.vnc" "127.0.0.1:$port"
