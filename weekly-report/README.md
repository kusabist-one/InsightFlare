# weekly-report

Kusabist Insight の数字を週に一度まとめ、Workers AI に所見を書かせる Worker です。本体（`production` ブランチ）には手を入れず、公開 API（`/api/v1`）だけを使います。

- Worker 名：`insight-weekly-report`
- 実行：毎週月曜 9:00（日本時間）。前の週（月〜日）と、その前の週を比べます。
- 保存先：KV `REPORTS`（`latest:{siteId}` と `report:{siteId}:{週の開始日}`）
- ヒートマップのあるサイトでは、その週のクリックと、読まれた深さも入ります（下の「ヒートマップ」）。

## 設定と実行

設定は、`report.sh` で行います。どのフォルダからでも呼べます。

| コマンド | すること |
| --- | --- |
| `weekly-report/report.sh status` | 登録してある API キーと Webhook、最新のレポートを見る |
| `weekly-report/report.sh add-key` | メインの API キーを登録する（入れ替えも同じ） |
| `weekly-report/report.sh add-key CLIENT_A` | 別のチームの API キーを足す |
| `weekly-report/report.sh remove-key CLIENT_A` | そのチームを読むのをやめる |
| `weekly-report/report.sh webhook` | 共通の送り先を登録して、試しに1通送る |
| `weekly-report/report.sh webhook CLIENT_A` | そのチームのサイトだけの送り先を登録する |
| `weekly-report/report.sh remove-webhook [CLIENT_A]` | 送るのをやめる |
| `weekly-report/report.sh test [CLIENT_A]` | 架空の数字のレポートを Webhook に送る |
| `weekly-report/report.sh run` | 今すぐ集計して送る |
| `weekly-report/report.sh open` | レポートのページをブラウザで開く |

`add-key` は、貼り付けたキーで Kusabist Insight を実際に読み、読めるサイトを表示してから登録します。読めないキーは登録しません。キーと URL は画面に出ず、ファイルにも残りません。

以下は、この中で行っていることの説明です。

## レポートのページ

Kusabist Insight（<https://insight.kusabist.one>）に管理者のアカウントでログインしていれば、<https://insight.kusabist.one/addons/weekly-report/> をそのまま開けます。合言葉は要りません。

- 見られる範囲は、本体の権限に合わせます。管理者は、すべてのサイトのレポートを見られます。ほかのアカウントは、本体で見られるサイトのレポートだけを見られます。チームのメンバーに付けたサイトの制限も、そのまま効きます。
- ログインしていないときは、本体のログイン画面に移ります。ログインすると、開こうとしていたページに戻ります。
- この URL でできるのは、見ることだけです。
- ページの上に、本体と、ほかのアドオンのページへのリンクが出ます。
- 本体のサイドバーの「アドオン」の欄からも開けます。サイトを開いているときは、そのサイトのページに移ります。

サイトを指定して開くこともできます。本体でそのサイトを開いたときの URL の、`<言語>/app` を `addons/weekly-report` に読み替えます。

| 本体 | このページ |
| --- | --- |
| `insight.kusabist.one/ja/app/<チーム>/<サイト>` | `insight.kusabist.one/addons/weekly-report/<チーム>/<サイト>` |

そのサイトの分だけが出て、ページの上のリンクも、同じサイトのまま、ほかのアドオンへ移ります。一覧のページの「このサイトだけを開く」からも開けます。見られないサイトと、ないサイトは、どちらも「サイトが見つかりません」になります。`<サイト>` の部分は、本体と同じ決め方（サイトのドメインから作る）なので、本体でドメインを変えると、URL も変わります。

`workers.dev` の住所をそのまま開いたときも、本体のログイン画面に移ります。`report.sh open` は、`workers.dev` の住所を、合言葉つきで開きます。本体のログインが使えないときに使います。

`insight.kusabist.one/addons/weekly-report*` は、この Worker に届きます（`wrangler.toml` の `routes`）。届いた Cookie を、本体の `/api/private/session` と `/api/private/admin/sites` に渡して（サービスバインディング `INSIGHT`）、だれなのかと、どのサイトを見られるのかを本体に答えさせます。レポートは本体のサイトの ID で保存しているので、その答えでそのまま絞ります。本体のコードは変えていません。

## 仕組み

1. API キーで見えるサイトを一覧し、サイトごとに `/api/v1/batch` を 1 回呼びます。
2. 増減などの数字は、すべて Worker の中で計算します。
3. 計算した数字だけを AI に渡し、所見を箇条書きで書かせます。
4. 所見に、渡していない数字が含まれていたら、その所見は捨てます。数字の表は残ります。

## ヒートマップ

アドオンの `heatmap` で、ホストを本体のサイトにひも付けてあると（`heatmap.sh link`）、そのサイトのレポートに、ヒートマップの数字が入ります。ひも付けていないサイトと、記録のないサイトのレポートは、これまでと同じです。

- 入るのは、表示とクリックの合計（前の週との比較）と、表示の多い順に 8 ページまでの、表示、クリック、「半分まで」「最後まで」読まれた割合です。割合の数え方は、ヒートマップのダッシュボードと同じです。
- 同じサイトにひも付けたホスト（`www` のあり・なしなど）と、スマートフォン、タブレット、パソコンは、足し合わせます。
- 「表示」は、ヒートマップのタグが数えた値です。本体の「ページビュー」とは数え方が違うので、2つの数字は一致しません。ヒートマップのタグは、広告ブロックで止まることがあり、パスの `?` より後ろも区別しません。
- AI の所見には、ヒートマップについての行が1行入ります。ここでも、渡していない数字が含まれていたら、所見は捨てます。
- Slack と Discord に送る文には、合計の1行と、「最後まで読まれた割合」の上位 3 ページの1行が入ります。
- どの要素が押されたかは、入りません。ヒートマップが保存しているのは要素の位置（セレクタ）だけで、ボタンの文字などの名前は持っていないためです。
- 数字は、`heatmap` の Worker に、サービスバインディング（`HEATMAP`）で聞きます。聞く先は、ほかの Worker からだけ呼べる入口（`Summary`）で、インターネットからは呼べません。合言葉は使いません。
- ヒートマップに聞けなかったときは、ヒートマップの部分だけを省いて、レポートは出します。`POST /run` の応答の `heatmap` で、入ったかどうかを見られます。

## 秘密の値

| 名前 | 内容 |
| --- | --- |
| `INSIGHT_API_KEY` | Kusabist Insight の API キー。スコープは `analytics:read` と `site:read` |
| `INSIGHT_API_KEY_<名前>` | 任意。2つめ以降のチームの API キー。下の「複数のチーム」を見てください |
| `VIEW_TOKEN` | レポートを見るための合言葉。`.prod.vars`（git には入れない）に控えがあります |
| `WEBHOOK_URL` | 任意。レポートの送り先。カンマか改行で区切ると、複数に送れます |
| `WEBHOOK_URL_<名前>` | 任意。そのチームのサイトだけの送り先 |
| `WEBHOOK_SECRET` | 任意。下の「そのほか」の形式に署名を付けるための値 |

```sh
cd weekly-report
../ops/wrangler.sh secret put INSIGHT_API_KEY
```

## 複数のチーム

API キーは、発行したチームのサイトしか読めません。別のチームのサイトもレポートに入れるときは、そのチームで API キーを発行し、`INSIGHT_API_KEY_` で始まる名前のシークレットとして足します。名前のうしろは、区別のための自由な名前です（英大文字、数字、`_`）。

```sh
../ops/wrangler.sh secret put INSIGHT_API_KEY_CLIENT_A      # 足す
../ops/wrangler.sh secret delete INSIGHT_API_KEY_CLIENT_A   # やめる
```

- デプロイのやり直しは要りません。次の集計から使われます。
- `POST /run` の応答では、どのキーで読んだかが `key` に出ます（`default` か、名前のうしろの部分）。キーの中身は出ません。
- 1本のキーが失効していても、ほかのキーのサイトは集計されます。失敗は応答の `sites` に出ます。
- 同じサイトが複数のキーで見える場合、集計するのは1回です。

### チームごとの送り先

`WEBHOOK_URL_<名前>` を登録すると、`INSIGHT_API_KEY_<名前>` で読んだサイトのレポートは、そこにだけ送られます。共通の `WEBHOOK_URL` には送りません。あるクライアントの数字が、ほかのクライアントのチャンネルに出ないようにするためです。専用の送り先がないチームのレポートは、共通の `WEBHOOK_URL` に送られます。

| チーム | `WEBHOOK_URL_<名前>` | 送り先 |
| --- | --- | --- |
| メイン（`INSIGHT_API_KEY`） | （なし） | `WEBHOOK_URL` |
| `CLIENT_A` | あり | `WEBHOOK_URL_CLIENT_A` だけ |
| `CLIENT_B` | なし | `WEBHOOK_URL` |

レポートのページ（`report.sh open`）には、すべてのチームのサイトが出ます。このページの URL は、クライアントには渡しません。

## Webhook

`WEBHOOK_URL` を登録すると、集計のたびに、サイトごとに 1 通ずつ送ります。送り先の形式は URL から決まります。

| 送り先 | 送る内容 |
| --- | --- |
| Slack（`hooks.slack.com`） | `{"text": "…"}` |
| Discord（`discord.com/api/webhooks/…`） | `{"content": "…"}` |
| そのほか | `{"type": "weekly_report", "text": "…", "report": {…}}`。`report` は `/api/reports` の 1 件と同じ形です |

「そのほか」の送り先では、`WEBHOOK_SECRET` を登録すると、本文の HMAC-SHA256 を `X-Insight-Signature: sha256=<16進>` で付けます。送信に失敗しても、レポートは KV に残ります。結果は `POST /run` の応答の `webhooks` で見られます。

```sh
../ops/wrangler.sh secret put WEBHOOK_URL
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
ops/deploy-addon.sh weekly-report   # insight-addons で実行
```

`heatmap` の Worker に `Summary` の入口がないと、デプロイできません。`heatmap` を先にデプロイします。

モデルは `wrangler.toml` の `AI_MODEL` で変えられます。`POST /run?model=<モデル名>` で、一度だけ別のモデルを試せます。
