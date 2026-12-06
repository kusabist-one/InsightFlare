#!/usr/bin/env bash
# Deploys one add-on Worker from the addons worktree and checks it.
# Usage: insight-addons/ops/deploy-addon.sh <folder>      e.g. weekly-report
#
# The add-on's wrangler.toml may carry two comment lines that this script reads:
#   # ops:secrets = NAME_A NAME_B     secrets that must exist on the Worker
#   # ops:health = https://…/health   URL that must answer 200 after the deploy
#   # ops:d1 = database-name          D1 database whose migrations/ are applied first
set -euo pipefail

OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
ADDONS_DIR="$(cd "$OPS_DIR/.." && pwd)"
name="${1:-}"
if [ -z "$name" ] || [ ! -f "$ADDONS_DIR/$name/wrangler.toml" ]; then
  echo "Usage: deploy-addon.sh <folder>. Add-ons here:" >&2
  for f in "$ADDONS_DIR"/*/wrangler.toml; do echo "  $(basename "$(dirname "$f")")" >&2; done
  exit 1
fi
cd "$ADDONS_DIR/$name"
wrangler() { "$OPS_DIR/wrangler.sh" "$@"; }
setting() { sed -n "s/^# ops:$1 = //p" wrangler.toml | head -1; }

if [ -n "$(git status --porcelain -- .)" ]; then
  echo "Note: $name has uncommitted changes; what is deployed will differ from the branch."
fi

# Migrations go first so that the new code never meets an old schema.
database="$(setting d1)"
if [ -n "$database" ]; then
  echo "==> Applying D1 migrations to $database"
  CI=true wrangler d1 migrations apply "$database" --remote
fi

echo "==> Deploying $name"
wrangler deploy

missing=""
required="$(setting secrets)"
if [ -n "$required" ]; then
  echo "==> Checking secrets"
  present="$(wrangler secret list)"
  for secret in $required; do
    if ! printf '%s' "$present" | grep -q "\"$secret\""; then missing="$missing $secret"; fi
  done
fi

health="$(setting health)"
if [ -n "$health" ]; then
  echo "==> Checking $health"
  sleep 3
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$health")"
  if [ "$code" != "200" ]; then
    echo "Health check answered $code (expected 200)." >&2
    exit 1
  fi
fi

if [ -n "$missing" ]; then
  echo "Deployed, but these secrets are not set:$missing" >&2
  echo "Set each with: (cd $name && ../ops/wrangler.sh secret put <NAME>)" >&2
  exit 1
fi
echo "Deployed $name ($(git rev-parse --short HEAD))."
