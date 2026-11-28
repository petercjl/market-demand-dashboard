#!/usr/bin/env bash
set -euo pipefail
exec systemctl --user start business-api-login.service
