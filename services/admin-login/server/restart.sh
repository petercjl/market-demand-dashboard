#!/usr/bin/env bash
set -euo pipefail
exec systemctl --user restart business-api-login.service
