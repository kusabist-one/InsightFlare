#!/usr/bin/env bash
# Runs the wrangler that the production worktree has installed, in the current
# directory. Saves installing a second copy for the add-ons.
# Usage (inside an add-on folder): ../ops/wrangler.sh secret put NAME
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="$OPS_DIR/../../InsightFlare/node_modules/wrangler/bin/wrangler.js"
if [ ! -f "$BIN" ]; then
  echo "wrangler not found. Run 'pnpm install' in ../InsightFlare first." >&2
  exit 1
fi
exec node "$BIN" "$@"
