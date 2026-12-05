#!/usr/bin/env bash
# Runs wrangler in the current directory. On this machine it is the copy that
# the production worktree has installed, so the add-ons need no second install.
# In CI, where that worktree does not exist, the same version comes from npm.
# Usage (inside an add-on folder): ../ops/wrangler.sh secret put NAME
set -euo pipefail
WRANGLER_VERSION="4.152.0"
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="$OPS_DIR/../../InsightFlare/node_modules/wrangler/bin/wrangler.js"
if [ -f "$BIN" ]; then
  exec node "$BIN" "$@"
fi
if [ -n "${CI:-}" ]; then
  exec npx --yes "wrangler@$WRANGLER_VERSION" "$@"
fi
echo "wrangler not found. Run 'pnpm install' in ../InsightFlare first." >&2
exit 1
