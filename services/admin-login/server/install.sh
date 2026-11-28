#!/usr/bin/env bash
set -euo pipefail
umask 077

dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
config_home=${XDG_CONFIG_HOME:-"$HOME/.config"}
if [[ $config_home != /* || $config_home == *$'\n'* || $config_home == *$'\r'* || $dir == *$'\n'* || $dir == *$'\r'* ]]; then
  printf 'Use absolute deployment paths without line breaks.\n' >&2
  exit 1
fi
units="$config_home/systemd/user"
env_file="$config_home/market-insights/verification.env"
display_unit=business-api-display.service
web_unit=business-api-login.service
for unit in "$display_unit" "$web_unit"; do
  state=$(systemctl --user show --property=LoadState --value "$unit") || [[ $state == not-found ]]
  if [[ -e $units/$unit || -L $units/$unit || $state != not-found ]]; then
    printf 'Unit already exists: %s\n' "$unit" >&2
    exit 1
  fi
done
mkdir -p "$units" "$(dirname -- "$env_file")"
quote() {
  local value=$1
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  printf '"%s"' "${value//%/%%}"
}
install_unit() {
  local unit=$1 description=$2 script=$3 dependency=${4:-}
  local stage
  stage=$(mktemp "$units/.market-verification.XXXXXX")
  {
    printf '[Unit]\nDescription=%s\n' "$description"
    if [[ -n $dependency ]]; then printf 'Requires=%s\nAfter=%s\n' "$dependency" "$dependency"; fi
    printf '\n[Service]\nExecStart=:%s\n' "$(quote "$dir/$script")"
    printf 'EnvironmentFile=-%s\nRestart=on-failure\nRestartSec=2\nUMask=0077\n' "${env_file//%/%%}"
    if [[ -n $dependency ]]; then printf '\n[Install]\nWantedBy=default.target\n'; fi
  } > "$stage"
  ln -T "$stage" "$units/$unit"
  rm -f -- "$stage"
}
install_unit "$display_unit" 'Market verification display' run-display.sh
install_unit "$web_unit" 'Market verification bridge' run-verification.sh "$display_unit"
systemctl --user daemon-reload
systemctl --user enable "$web_unit"
printf 'Installed display and verification units. Environment file: %s\n' "$env_file"
