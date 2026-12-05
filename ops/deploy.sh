#!/usr/bin/env bash
# Builds the checked-out production branch and deploys it to Cloudflare.
# Usage: insight-addons/ops/deploy.sh
# Expects the production worktree at ../InsightFlare, next to this worktree.
set -euo pipefail

BASE_URL="https://insight.kusabist.one"
D1_NAME="insightflare"

OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$OPS_DIR/../../InsightFlare"

branch="$(git branch --show-current)"
if [ "$branch" != "production" ]; then
  echo "Run this on the production branch (now: ${branch:-detached})." >&2
  exit 1
fi

wrangler() { node node_modules/wrangler/bin/wrangler.js "$@"; }

echo "==> Installing dependencies"
pnpm install --frozen-lockfile

# The build applies D1 migrations, which cannot be undone by deploying an older
# version. Record where the database stood so it can be restored (30 days).
echo "==> Recording the D1 restore point"
bookmark="$(wrangler d1 time-travel info "$D1_NAME" 2>&1 |
  sed -n "s/.*current bookmark is '\([^']*\)'.*/\1/p")"
if [ -z "$bookmark" ]; then
  echo "Could not read the D1 bookmark; stopping before any migration." >&2
  exit 1
fi
mkdir -p logs
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) commit=$(git rev-parse --short HEAD) bookmark=$bookmark" \
  >>logs/kusabist-deploy.log
echo "    $bookmark"
echo "    restore: wrangler d1 time-travel restore $D1_NAME --bookmark=$bookmark"

# The project's build and deploy scripts only run for the "cf" target when
# they detect Cloudflare's build environment. CLOUDFLARE_BUILD_ID is one of the
# markers they look for; setting it lets the same scripts run from this machine.
export CLOUDFLARE_BUILD_ID="local-manual"
export CI="true"

# The migration step's first call to Cloudflare sometimes fails with "fetch
# failed" before anything is applied. Building again is safe: migrations that
# were already applied are skipped.
echo "==> Building (applies D1 migrations)"
if ! pnpm run build; then
  echo "==> Build failed; trying once more in 10 seconds"
  sleep 10
  pnpm run build
fi

# Retries without Analytics Engine by itself while the account has it disabled.
echo "==> Deploying"
pnpm run deploy

echo "==> Checking $BASE_URL"
sleep 5
root="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE_URL/")"
login="$(curl -sL -o /dev/null -w '%{http_code}' --max-time 20 "$BASE_URL/")"
script="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE_URL/script.js")"
echo "    / -> $root, login page -> $login, /script.js without siteId -> $script"
if [ "$root" != "307" ] || [ "$login" != "200" ] || [ "$script" != "400" ]; then
  echo "Unexpected responses (expected 307, 200, 400). Check the deployment." >&2
  exit 1
fi
echo "Deployed $(git rev-parse --short HEAD)."
