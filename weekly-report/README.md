# weekly-report

Kusabist Insight の数字を週に一度まとめ、Workers AI に所見を書かせる Worker です。本体（`production` ブランチ）には手を入れず、公開 API（`/api/v1`）だけを使います。

- Worker 名：`insight-weekly-report`
- 実行：毎週月曜 9:00（日本時間）。前の週（月〜日）と、その前の週を比べます。
- 保存先：KV `REPORTS`（`latest:{siteId}` と `report:{siteId}:{週の開始日}`）

## 仕組み

1. API キーで見えるサイトを一覧し、サイトごとに `/api/v1/batch` を 1 回呼びます。
2. 増減などの数字は、すべて Worker の中で計算します。
3. 計算した数字だけを AI に渡し、所見を箇条書きで書かせます。
4. 所見に、渡していない数字が含まれていたら、その所見は捨てます。数字の表は残ります。

## 秘密の値

| 名前 | 内容 |
| --- | --- |
| `INSIGHT_API_KEY` | Kusabist Insight の API キー。スコープは `analytics:read` と `site:read` |
| `VIEW_TOKEN` | レポートを見るための合言葉。`.prod.vars`（git には入れない）に控えがあります |
| `WEBHOOK_URL` | 任意。レポートの送り先。カンマか改行で区切ると、複数に送れます |
| `WEBHOOK_SECRET` | 任意。下の「そのほか」の形式に署名を付けるための値 |

```sh
cd weekly-report
node ../../InsightFlare/node_modules/wrangler/bin/wrangler.js secret put INSIGHT_API_KEY
```

## Webhook

`WEBHOOK_URL` を登録すると、集計のたびに、サイトごとに 1 通ずつ送ります。送り先の形式は URL から決まります。

| 送り先 | 送る内容 |
| --- | --- |
| Slack（`hooks.slack.com`） | `{"text": "…"}` |
| Discord（`discord.com/api/webhooks/…`） | `{"content": "…"}` |
| そのほか | `{"type": "weekly_report", "text": "…", "report": {…}}`。`report` は `/api/reports` の 1 件と同じ形です |

「そのほか」の送り先では、`WEBHOOK_SECRET` を登録すると、本文の HMAC-SHA256 を `X-Insight-Signature: sha256=<16進>` で付けます。送信に失敗しても、レポートは KV に残ります。結果は `POST /run` の応答の `webhooks` で見られます。

```sh
node ../../InsightFlare/node_modules/wrangler/bin/wrangler.js secret put WEBHOOK_URL
```

## 使い方

| 方法 | 内容 |
| --- | --- |
| `GET /?token=<VIEW_TOKEN>` | 最新のレポートを見る |
| `GET /api/reports` | 最新のレポートを JSON で取る |
| `POST /run` | 今すぐ集計する |
| `POST /run?sample=1` | 架空の数字で AI の動作だけを確かめる |
| `POST /run?sample=1&notify=1` | 架空の数字のレポートを Webhook にも送って、届くか確かめる |
| `GET /health` | 動作確認（認証なし） |

`/health` 以外は、`Authorization: Bearer <VIEW_TOKEN>` か `?token=` が必要です。

## デプロイ

```sh
cd weekly-report
node ../../InsightFlare/node_modules/wrangler/bin/wrangler.js deploy
```

モデルは `wrangler.toml` の `AI_MODEL` で変えられます。`POST /run?model=<モデル名>` で、一度だけ別のモデルを試せます。
