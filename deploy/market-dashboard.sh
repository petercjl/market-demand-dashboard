#!/usr/bin/env bash
set -euo pipefail
umask 077

component=${1:-dashboard}
revision=${2:-HEAD}
repo=$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify "${revision}^{commit}")

case "$component" in
  dashboard)
    destination="$HOME/.local/share/market-dashboard"
    source=services/dashboard
    service=market-dashboard.service
    files=(market-dashboard.mjs business-dashboard.html workbench.mjs pane-layout.mjs)
    health=("${MARKET_DASHBOARD_CHECK_URL:-http://127.0.0.1:18776/}")
    ;;
  api)
    destination="$HOME/.local/share/business-api"
    source=services/data
    service=business-api.service
    files=(business-api.mjs yuce-provider.mjs demand-filters.mjs)
    test -s "${WORKBENCH_QUERY_CONFIG:-$destination/workbench-query-config.json}"
    health=(--unix-socket "$HOME/.local/state/business-api/api.sock" http://localhost/health)
    ;;
  *)
    printf 'Usage: %s [dashboard|api] [git-revision]\n' "$0" >&2
    exit 2
    ;;
esac

if ! git -C "$repo" cat-file -e "$commit:$source/${files[0]}" 2>/dev/null; then
  source=.
fi
if [[ $component == dashboard ]] && git -C "$repo" cat-file -e "$commit:$source/keyword-trend.mjs" 2>/dev/null; then
  files+=(keyword-trend.mjs)
fi
if [[ $component == api ]] && git -C "$repo" cat-file -e "$commit:$source/report-tables.mjs" 2>/dev/null; then
  files+=(report-tables.mjs)
  test -s "${WORKBENCH_SOURCE_TEMPLATES:-$destination/workbench-source-templates.json}"
fi

systemctl --user cat "$service" >/dev/null
state="$HOME/.local/state/market-dashboard-deploy"
mkdir -p "$state"
exec 9>>"$state/deploy.lock"
flock -n 9

stage=$(mktemp -d "$destination/.release.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
for file in "${files[@]}"; do
  if [[ -e $destination/$file || -L $destination/$file ]]; then
    test -f "$destination/$file" && test ! -L "$destination/$file"
  fi
  git -C "$repo" show "$commit:${source#./}/$file" > "$stage/$file"
  test -s "$stage/$file"
  if [[ $file == *.mjs ]]; then node --check "$stage/$file"; fi
done

backup=$(mktemp -d "$state/$component-backup.XXXXXX")
for file in "${files[@]}"; do
  if [[ -f $destination/$file ]]; then
    stat -c '%a %s %n' "$destination/$file"
    cp -p "$destination/$file" "$backup/$file"
  fi
done
record="$state/$component.revision"
if [[ -e $record || -L $record ]]; then
  test -f "$record" && test ! -L "$record"
  cp -p "$record" "$backup/revision"
fi

healthy() {
  systemctl --user restart "$service" || return 1
  for attempt in {1..6}; do
    if curl -q --noproxy '*' --max-time 3 -fs -o /dev/null "${health[@]}" &&
      systemctl --user is-active --quiet "$service"; then
      return 0
    fi
    if [[ $attempt != 6 ]]; then sleep 1; fi
  done
  return 1
}

install_release() {
  for file in "${files[@]}"; do
    mv "$stage/$file" "$destination/$file" || return 1
  done
  healthy
}

if ! install_release; then
  for file in "${files[@]}"; do
    if [[ -f $backup/$file ]]; then
      cp -p "$backup/$file" "$stage/$file"
      mv "$stage/$file" "$destination/$file"
    else
      rm -f -- "$destination/$file"
    fi
  done
  if healthy; then
    printf 'Deployment failed. Restored the previous release from %s\n' "$backup" >&2
  else
    printf 'Deployment failed. Previous files restored, but the health check also failed. Backup: %s\n' "$backup" >&2
  fi
  exit 1
fi

printf '%s\n' "$commit" > "$stage/revision"
mv "$stage/revision" "$record"
printf 'Deployed %s at %s. Backup: %s\n' "$component" "$commit" "$backup"
