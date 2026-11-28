#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
component=${1:-}
case "$component" in
  dashboard)
    unit=market-dashboard.service
    entry=market-dashboard.mjs
    description='Market dashboard'
    ;;
  data)
    unit=business-api.service
    entry=business-api.mjs
    description='Market data API'
    ;;
  *)
    printf 'Usage: %s dashboard|data\n' "$0" >&2
    exit 2
    ;;
esac

node=$(command -v "${NODE_BIN:-node}")
if [[ $node != /* ]] || ! "$node" -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; then
  printf 'An absolute path to Node.js 22 or newer is required. Set NODE_BIN if needed.\n' >&2
  exit 1
fi
config_home=${XDG_CONFIG_HOME:-"$HOME/.config"}
if [[ $config_home != /* || $config_home == *$'\n'* || $config_home == *$'\r'* ]]; then
  printf 'XDG_CONFIG_HOME must be an absolute path without line breaks.\n' >&2
  exit 1
fi
directory="$config_home/systemd/user"
config="$config_home/market-insights/$component.env"
target="$directory/$unit"
load_state=$(systemctl --user show --property=LoadState --value "$unit") || [[ $load_state == not-found ]]
if [[ -e $target || -L $target || $load_state != not-found ]]; then
  printf 'Unit already exists: %s\n' "$unit" >&2
  exit 1
fi
mkdir -p "$directory" "$(dirname -- "$config")"

quote_systemd() {
  local value=$1
  if [[ $value == *$'\n'* || $value == *$'\r'* ]]; then return 1; fi
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  value=${value//%/%%}
  printf '"%s"' "$value"
}

stage=$(mktemp "$directory/.market-unit.XXXXXX")
trap 'rm -f -- "$stage"' EXIT
{
  printf '[Unit]\nDescription=%s\n\n[Service]\n' "$description"
  printf 'ExecStart=:%s %s\n' "$(quote_systemd "$node")" "$(quote_systemd "$root/services/$component/$entry")"
  printf 'EnvironmentFile=-%s\n' "${config//%/%%}"
  printf 'Restart=on-failure\nRestartSec=3\nUMask=0077\n\n[Install]\nWantedBy=default.target\n'
} > "$stage"
ln -T "$stage" "$target"
systemctl --user daemon-reload
systemctl --user enable "$unit"
printf 'Installed %s. Optional environment file: %s\n' "$unit" "$config"
