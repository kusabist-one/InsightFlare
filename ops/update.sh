#!/usr/bin/env bash
# Brings production up to date with upstream, deploys, then pushes.
# Usage: insight-addons/ops/update.sh [ref]
#   ref  what to update to: an upstream tag (v0.8.0) or upstream/main (default)
set -euo pipefail

OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$OPS_DIR/../../InsightFlare"
ref="${1:-upstream/main}"

if [ -n "$(git status --porcelain)" ]; then
  echo "Uncommitted changes; commit or stash them first." >&2
  exit 1
fi

echo "==> Fetching upstream"
git fetch upstream --tags

# main stays an exact copy of upstream so that it never conflicts.
git switch main
git merge --ff-only upstream/main
git push origin main

git switch production
before="$(git rev-parse HEAD)"
echo "==> Merging $ref into production"
git merge --no-edit "$ref"

if [ "$before" = "$(git rev-parse HEAD)" ]; then
  echo "Already up to date with $ref."
  exit 0
fi

echo "==> $(git rev-list --count "$before"..HEAD) new commits, new migrations:"
git diff --name-only --diff-filter=A "$before" HEAD -- migrations | sed 's/^/    /'

if ! "$OPS_DIR/deploy.sh"; then
  echo "Deploy failed. production is merged locally but not pushed." >&2
  echo "Fix and rerun insight-addons/ops/deploy.sh, or undo with: git reset --hard $before" >&2
  exit 1
fi

git push origin production
