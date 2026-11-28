#!/usr/bin/env bash
set -euo pipefail

action=${1:-}
label=local.market-admin-login
domain="gui/$(id -u)"
directory=${MARKET_ADMIN_LAUNCH_AGENTS_DIR:-"$HOME/Library/LaunchAgents"}
plist="$directory/$label.plist"

case "$action" in
  start|restart) ;;
  *) printf 'Usage: %s start|restart\n' "$0" >&2; exit 2 ;;
esac
if [[ ! -f $plist ]]; then
  printf 'Run the admin login install.sh before starting the LaunchAgent.\n' >&2
  exit 1
fi
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  if [[ $action == restart ]]; then
    exec launchctl kickstart -k "$domain/$label"
  fi
  exec launchctl kickstart "$domain/$label"
fi
exec launchctl bootstrap "$domain" "$plist"
