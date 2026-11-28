#!/usr/bin/env bash
set -euo pipefail
exec systemctl --user start market-dashboard.service
