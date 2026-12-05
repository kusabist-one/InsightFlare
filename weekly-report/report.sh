#!/usr/bin/env bash
# Settings and manual runs for the weekly report, in one place.
# Usage: insight-addons/weekly-report/report.sh <command>
#
#   status              what is registered, and the latest reports
#   add-key [NAME]      register an API key (no NAME = the main key); the key is
#                       checked against Kusabist Insight before it is stored
#   remove-key NAME     stop reading that team
#   webhook             register where reports are sent, then send a test
#   remove-webhook      stop sending
#   test                send a report with made-up numbers to the webhook
#   run                 collect and send the real report now
#   open                open the report page in the browser
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
wrangler() { "$DIR/../ops/wrangler.sh" "$@"; }
setting() { sed -n "s/^$1 = \"\(.*\)\"/\1/p" wrangler.toml | head -1; }
INSIGHT_URL="$(setting INSIGHT_BASE_URL)"
WORKER_URL="$(sed -n 's/^# ops:health = \(.*\)\/health$/\1/p' wrangler.toml | head -1)"

view_token() {
  local token
  token="$(sed -n 's/^VIEW_TOKEN=//p' .prod.vars 2>/dev/null | tr -d '"' | head -1)"
  if [ -z "$token" ]; then
    echo "VIEW_TOKEN が weekly-report/.prod.vars にありません。" >&2
    exit 1
  fi
  printf '%s' "$token"
}
secret_names() { wrangler secret list | sed -n 's/.*"name": "\(.*\)".*/\1/p'; }
# Sends a request to the Worker; the token goes through stdin, not the arguments.
worker() { # <method> <path>
  printf 'header = "Authorization: Bearer %s"\n' "$(view_token)" |
    curl -sS --max-time 120 -X "$1" --config - "$WORKER_URL$2"
}
show_run() {
  python3 -c '
import json, sys
d = json.load(sys.stdin)
if d.get("error"): print("  エラー:", d["error"]); sys.exit(1)
if d.get("sample"):
    print("  架空の数字のレポートを作りました。")
    for w in d.get("webhooks") or []:
        print("  Webhook(%s): %s" % (w.get("kind", "?"), "届きました" if w.get("ok") else "失敗 %s" % (w.get("status") or w.get("error"))))
    if d.get("webhooks") == []: print("  Webhook は登録されていません。")
    sys.exit(0)
print("  期間:", d.get("period"))
for s in d.get("sites", []):
    name = s.get("site") or "（サイトの一覧を取れませんでした）"
    if not s.get("ok"):
        print("  NG  [%s] %s: %s" % (s.get("key"), name, s.get("error"))); continue
    hooks = ", ".join("%s %s" % (w.get("kind", "?"), "OK" if w.get("ok") else "失敗") for w in s.get("webhooks") or []) or "送信なし"
    print("  OK  [%s] %s / 所見: %s / Webhook: %s" % (s.get("key"), name, "あり" if s.get("comment") else (s.get("note") or "なし"), hooks))
sys.exit(0 if d.get("ok") else 1)'
}

cmd="${1:-status}"
case "$cmd" in
status)
  names="$(secret_names)"
  echo "API キー:"
  keys="$(printf '%s\n' "$names" | grep '^INSIGHT_API_KEY' || true)"
  if [ -z "$keys" ]; then echo "  （なし）report.sh add-key で登録します"; fi
  for name in $keys; do
    if [ "$name" = "INSIGHT_API_KEY" ]; then echo "  default（メイン）"; else echo "  ${name#INSIGHT_API_KEY_}"; fi
  done
  if printf '%s\n' "$names" | grep -qx WEBHOOK_URL; then echo "Webhook: 登録あり"; else echo "Webhook: なし"; fi
  echo "最新のレポート:"
  worker GET /api/reports | python3 -c '
import json, sys
rows = [r for r in json.load(sys.stdin) if r.get("siteId") != "sample"]
if not rows: print("  （まだありません）")
for r in rows:
    f = r["facts"]
    print("  %s  %s  訪問者 %s  作成 %s" % (f["period"], f["site"]["name"], f["totals"]["visitors"]["current"], r["generatedAt"][:16]))'
  ;;
add-key)
  name="${2:-}"
  if [ -n "$name" ] && ! printf '%s' "$name" | grep -Eq '^[A-Z0-9][A-Z0-9_]*$'; then
    echo "名前は、英大文字、数字、_ で書きます（例：CLIENT_A）。" >&2
    exit 1
  fi
  secret="INSIGHT_API_KEY${name:+_$name}"
  echo "Kusabist Insight で発行した API キーを貼り付けて、Enter を押します（画面には出ません）。"
  echo "スコープは analytics:read と site:read です。"
  read -rs key
  echo
  key="$(printf '%s' "$key" | tr -d '[:space:]')"
  if [ -z "$key" ]; then echo "空でした。何も変えていません。" >&2; exit 1; fi
  echo "==> キーを確かめています"
  response="$(printf 'header = "Authorization: Bearer %s"\n' "$key" |
    curl -sS --max-time 30 --config - -w '\n%{http_code}' "$INSIGHT_URL/api/v1/sites")"
  code="${response##*$'\n'}"
  if [ "$code" != "200" ]; then
    echo "このキーでは読めませんでした（HTTP $code）。キーとスコープ（site:read）を確かめてください。何も変えていません。" >&2
    exit 1
  fi
  printf '%s' "${response%$'\n'*}" | python3 -c '
import json, sys
items = json.load(sys.stdin)["data"]["items"]
print("    このキーで読めるサイト: %d 件" % len(items))
for s in items: print("     - %s (%s)" % (s.get("name"), s.get("domain")))'
  printf '%s' "$key" | wrangler secret put "$secret" >/dev/null
  unset key response
  echo "登録しました（${name:-default}）。次の集計から使われます。すぐ試すなら: report.sh run"
  ;;
remove-key)
  name="${2:-}"
  if [ -z "$name" ]; then echo "消す名前を付けます（report.sh status で見られます）。" >&2; exit 1; fi
  if [ "$name" = "default" ]; then secret="INSIGHT_API_KEY"; else secret="INSIGHT_API_KEY_$name"; fi
  if ! secret_names | grep -qx "$secret"; then echo "$name というキーは登録されていません。" >&2; exit 1; fi
  printf 'y\n' | wrangler secret delete "$secret" >/dev/null
  echo "消しました（$name）。保存済みのレポートは残ります。"
  ;;
webhook)
  echo "送り先の URL を貼り付けて、Enter を押します（画面には出ません）。"
  echo "複数に送るときは、カンマで区切ります。Slack と Discord は、URL から形式を決めます。"
  read -rs url
  echo
  url="$(printf '%s' "$url" | tr -d '[:space:]')"
  for one in $(printf '%s' "$url" | tr ',' ' '); do
    case "$one" in
    https://*) ;;
    *) echo "https:// で始まらない値があります。何も変えていません。" >&2; exit 1 ;;
    esac
  done
  if [ -z "$url" ]; then echo "空でした。何も変えていません。" >&2; exit 1; fi
  printf '%s' "$url" | wrangler secret put WEBHOOK_URL >/dev/null
  unset url
  echo "登録しました。架空の数字のレポートを送って確かめます。"
  sleep 3
  worker POST "/run?sample=1&notify=1" | show_run
  ;;
remove-webhook)
  printf 'y\n' | wrangler secret delete WEBHOOK_URL >/dev/null
  echo "消しました。レポートはページでだけ見られます。"
  ;;
test)
  worker POST "/run?sample=1&notify=1" | show_run
  ;;
run)
  echo "==> 集計しています（Webhook にも送ります）"
  worker POST /run | show_run
  ;;
open)
  # The page takes the token in the URL, so the address stays out of the terminal.
  open "$WORKER_URL/?token=$(view_token)"
  ;;
help | -h | --help)
  sed -n '2,13p' "$DIR/report.sh" | sed 's/^# \{0,1\}//'
  ;;
*)
  echo "知らないコマンドです: $cmd" >&2
  sed -n '3,13p' "$DIR/report.sh" | sed 's/^# \{0,1\}//' >&2
  exit 1
  ;;
esac
