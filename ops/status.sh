#!/usr/bin/env bash
# Shows where everything stands: upstream, the branches, and what is deployed.
# Changes nothing except fetching from the remotes.
# Usage: insight-addons/ops/status.sh
set -uo pipefail

OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
ADDONS_DIR="$(cd "$OPS_DIR/.." && pwd)"
APP_DIR="$(cd "$ADDONS_DIR/../InsightFlare" && pwd)"
wrangler() { "$OPS_DIR/wrangler.sh" "$@"; }
unpushed() { # <dir> <branch>
  local dirty ahead
  dirty="$(git -C "$1" status --porcelain | wc -l | tr -d ' ')"
  ahead="$(git -C "$1" rev-list --count "origin/$2..$2" 2>/dev/null || echo '?')"
  echo "uncommitted files: $dirty, commits not pushed: $ahead"
}
deployed() { # <worker name>
  wrangler deployments status --name "$1" 2>&1 | sed -n 's/^Created: *//p;s/^Version(s): *//p' | paste -sd' ' -
}

git -C "$APP_DIR" fetch --quiet upstream --tags 2>/dev/null || echo "(could not fetch upstream)"
git -C "$APP_DIR" fetch --quiet origin 2>/dev/null || echo "(could not fetch origin)"

echo "== App (production) =="
echo "  commit:    $(git -C "$APP_DIR" log -1 --format='%h %s' production)"
echo "  local:     $(unpushed "$APP_DIR" production)"
behind="$(git -C "$APP_DIR" rev-list --count production..upstream/main)"
echo "  upstream:  $behind commits not merged yet (latest tag: $(git -C "$APP_DIR" describe --tags --match 'v*' --abbrev=0 upstream/main 2>/dev/null || echo none))"
if [ "$behind" != "0" ]; then
  git -C "$APP_DIR" log --format='             %h %s' production..upstream/main | head -10
  new_migrations="$(git -C "$APP_DIR" diff --name-only --diff-filter=A production...upstream/main -- migrations | wc -l | tr -d ' ')"
  echo "             new migrations: $new_migrations"
fi
echo "  last deploy by deploy.sh: $(tail -1 "$APP_DIR/logs/kusabist-deploy.log" 2>/dev/null | cut -d' ' -f1,2 || true)"
echo "  live:      $(deployed insightflare)"

echo "== Add-ons (addons) =="
echo "  commit:    $(git -C "$ADDONS_DIR" log -1 --format='%h %s')"
echo "  local:     $(unpushed "$ADDONS_DIR" addons)"
for toml in "$ADDONS_DIR"/*/wrangler.toml; do
  dir="$(dirname "$toml")"
  worker="$(sed -n 's/^name = "\(.*\)"/\1/p' "$toml" | head -1)"
  echo "  $(basename "$dir") -> $worker"
  echo "    live:    $(deployed "$worker")"
  required="$(sed -n 's/^# ops:secrets = //p' "$toml" | head -1)"
  if [ -n "$required" ]; then
    present="$(cd "$dir" && wrangler secret list 2>/dev/null)"
    line=""
    for secret in $required; do
      if printf '%s' "$present" | grep -q "\"$secret\""; then line="$line $secret=set"; else line="$line $secret=MISSING"; fi
    done
    echo "    secrets:$line"
  fi
done
