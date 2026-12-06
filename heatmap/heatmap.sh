#!/usr/bin/env bash
# Settings for the heatmap add-on, in one place.
# Usage: insight-addons/heatmap/heatmap.sh <command>
#
#   status                  registered sites, and pages with data (last 30 days)
#   add-site HOST [SITE_ID] let pages on HOST send data (e.g. www.example.com);
#                           SITE_ID links it to a Kusabist Insight site (see link)
#   link HOST SITE_ID       people who may see that site in Kusabist Insight may
#                           see this host's heatmaps (SITE_ID = siteId in its tag)
#   unlink HOST             only administrators may see this host's heatmaps
#   remove-site HOST        stop accepting data from HOST; what was recorded stays
#   purge-site HOST         remove HOST and delete everything recorded for it
#   tag                     print the script tag to put on a site
#   open                    open the dashboard in the browser
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
WORKER_URL="$(sed -n 's/^# ops:health = \(.*\)\/health$/\1/p' wrangler.toml | head -1)"

view_token() {
  local token
  token="$(sed -n 's/^VIEW_TOKEN=//p' .prod.vars 2>/dev/null | tr -d '"' | head -1)"
  if [ -z "$token" ]; then
    echo "VIEW_TOKEN が heatmap/.prod.vars にありません。" >&2
    exit 1
  fi
  printf '%s' "$token"
}
# Sends a request to the Worker; the token goes through stdin, not the arguments.
worker() { # <method> <path>
  printf 'header = "Authorization: Bearer %s"\n' "$(view_token)" |
    curl -sS --max-time 60 -X "$1" --config - "$WORKER_URL$2"
}
host_arg() {
  if [ -z "${1:-}" ]; then
    echo "ホスト名を付けます（例：www.example.com）。" >&2
    exit 1
  fi
  # Accept a pasted URL as well: keep only the host name.
  local host
  host="$(printf '%s' "$1" | sed -E 's#^https?://##; s#[/:].*$##' | tr '[:upper:]' '[:lower:]')"
  if ! printf '%s' "$host" | grep -Eq '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'; then
    echo "ホスト名として読めません：$1（例：www.example.com）" >&2
    exit 1
  fi
  printf '%s' "$host"
}
show() {
  python3 -c '
import json, sys
d = json.load(sys.stdin)
if d.get("error"): print(d["error"]); sys.exit(1)
print(sys.argv[1] % d)' "$1"
}

site_arg() {
  if ! printf '%s' "${1:-}" | grep -Eq '^[A-Za-z0-9_-]{1,64}$'; then
    echo "サイトの ID を付けます。Kusabist Insight のタグの siteId= のうしろの値です。" >&2
    exit 1
  fi
  printf '%s' "$1"
}

cmd="${1:-status}"
case "$cmd" in
status)
  worker GET /api/pages | python3 -c '
import json, sys
d = json.load(sys.stdin)
print("登録してあるサイト:")
if not d["sites"]: print("  （なし）heatmap.sh add-site で登録します")
for host in d["sites"]:
    pages = [p for p in d["pages"] if p["host"] == host]
    print("  %s  ページ %d、表示 %d、クリック %d（直近 %d 日）" % (host, len(pages), sum(p["views"] for p in pages), sum(p["clicks"] for p in pages), d["days"]))
    link = d.get("links", {}).get(host)
    print("    見られる人: %s" % ("Insight のサイト %s を見られる人" % link if link else "管理者だけ（heatmap.sh link でひも付けます）"))
    for p in pages[:10]:
        print("    %-40s 表示 %6d  クリック %6d" % (p["path"], p["views"], p["clicks"]))
    if len(pages) > 10: print("    … ほか %d ページ（heatmap.sh open で全部見られます）" % (len(pages) - 10))'
  ;;
add-site)
  host="$(host_arg "${2:-}")"
  site=""
  if [ -n "${3:-}" ]; then site="&site=$(site_arg "$3")"; fi
  worker PUT "/api/sites?host=$host$site" | show "登録しました：%(host)s"
  echo "このサイトの全ページに、次のタグを入れます。"
  echo "  <script src=\"$WORKER_URL/h.js\" defer></script>"
  echo "www のあり・なしは別のホストです。両方で開けるサイトは、両方を登録します。"
  ;;
link)
  host="$(host_arg "${2:-}")"
  site="$(site_arg "${3:-}")"
  worker PUT "/api/sites?host=$host&site=$site" | show "ひも付けました：%(host)s → %(siteId)s"
  echo "Kusabist Insight でこのサイトを見られる人が、このホストのヒートマップも見られます。"
  ;;
unlink)
  host="$(host_arg "${2:-}")"
  worker PUT "/api/sites?host=$host&site=" | show "ひも付けを外しました：%(host)s（管理者だけが見られます）"
  ;;
remove-site)
  host="$(host_arg "${2:-}")"
  worker DELETE "/api/sites?host=$host" | show "受け付けをやめました：%(host)s（記録は残っています。消すには purge-site）"
  ;;
purge-site)
  host="$(host_arg "${2:-}")"
  printf '%s の記録をすべて消します。元に戻せません。よければ、ホスト名をもう一度入力してください: ' "$host"
  read -r confirm
  if [ "$confirm" != "$host" ]; then
    echo "一致しませんでした。何も消していません。" >&2
    exit 1
  fi
  worker DELETE "/api/sites?host=$host&purge=1" | show "消しました：%(host)s"
  ;;
tag)
  echo "<script src=\"$WORKER_URL/h.js\" defer></script>"
  ;;
open)
  # Logs this browser in for 30 days; the Worker then drops the token from the address.
  open "$WORKER_URL/?token=$(view_token)"
  ;;
help | -h | --help)
  sed -n '2,14p' "$DIR/heatmap.sh" | sed 's/^# \{0,1\}//'
  ;;
*)
  echo "知らないコマンドです: $cmd" >&2
  sed -n '3,14p' "$DIR/heatmap.sh" | sed 's/^# \{0,1\}//' >&2
  exit 1
  ;;
esac
