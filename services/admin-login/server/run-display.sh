#!/usr/bin/env bash
set -euo pipefail
umask 077

state=${MARKET_VERIFY_STATE:-"${BUSINESS_API_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/business-api}"}
display=${MARKET_VERIFY_DISPLAY:-:97}
authority=${MARKET_VERIFY_XAUTHORITY:-"$state/Xauthority"}
xauth=${MARKET_XAUTH_BIN:-xauth}
xvnc=${MARKET_XVNC_BIN:-Xvnc}
[[ $display =~ ^:[0-9]+$ ]]
mkdir -p "$state" "$(dirname -- "$authority")"
if [[ ! -e $authority && ! -L $authority ]]; then
  stage=$(mktemp "$(dirname -- "$authority")/.xauthority.XXXXXX")
  trap 'rm -f -- "$stage"' EXIT
  printf 'add %s MIT-MAGIC-COOKIE-1 %s\n' "$display" "$(openssl rand -hex 16)" |
    "$xauth" -q -f "$stage" source -
  ln -T "$stage" "$authority"
  rm -f -- "$stage"
  trap - EXIT
fi
test -f "$authority" && test ! -L "$authority"
exec "$xvnc" "$display" -auth "$authority" -nolisten tcp -geometry 1240x850 -depth 24 \
  -rfbport -1 -rfbunixpath "$state/login.vnc" -rfbunixmode 0600 -SecurityTypes None
