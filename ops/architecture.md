# Kusabist Insight の構成

2026-12-07 時点

Kusabist Insight は、Cloudflare の上で動く4つの Worker でできています。本体（InsightFlare のフォーク）が1つと、本体に手を入れずに機能を足すアドオンが3つです。サーバーも、Cloudflare 以外のデータベースもありません。

この資料は、どの部品がどこにあり、どうつながっているかをまとめたものです。手順は [README.md](README.md)（運用メモ）にあります。図は Mermaid で書いてあり、GitHub の画面でそのまま表示されます。

## 全体図

### 入口と保存先

だれがどの Worker に来て、その Worker が何を持っているかの図です。すべて、1つの Cloudflare アカウント（Workers の無料プラン）の中にあります。

```mermaid
flowchart TB
  visitor["訪問者のブラウザ<br>（計測するサイトを見ている人）"]
  staff["見る人のブラウザ<br>（Kusabist とクライアントの担当者）"]

  subgraph cf["Cloudflare"]
    subgraph host["insight.kusabist.one"]
      direction LR
      app["本体<br><b>insightflare</b>"]
      side["アドオン<br><b>insight-sidebar</b>"]
      heat["アドオン<br><b>insight-heatmap</b>"]
      report["アドオン<br><b>insight-weekly-report</b>"]
    end

    do[("Durable Object<br>IngestDurableObject")]
    d1app[("D1<br>insightflare")]
    kvapp[("KV<br>SITE_SETTINGS_KV")]
    kvside[("KV<br>SETTINGS")]
    d1heat[("D1<br>insight-heatmap")]
    kvreport[("KV<br>REPORTS")]
    ai["Workers AI"]
  end

  discord["Discord / Slack<br>（Webhook）"]

  visitor -- "script.js、/collect" --> app
  visitor -- "h.js、/c（workers.dev）" --> heat
  staff -- "ログインして見る" --> host

  app --> do --> d1app
  app --> kvapp
  side --> kvside
  heat --> d1heat
  report --> kvreport
  report --> ai
  report -- "月曜 9:00" --> discord
```

### Worker どうしのやり取り

アドオンは、本体のコードもデータベースも直接は触りません。本体に問い合わせるか、本体の API を読みます。

```mermaid
flowchart LR
  side["insight-sidebar"]
  heat["insight-heatmap"]
  report["insight-weekly-report"]
  app["本体 insightflare"]
  browser["見る人のブラウザ<br>（本体のサイドバー）"]

  side -- "ログインの確認" --> app
  heat -- "ログインの確認" --> app
  report -- "ログインの確認" --> app
  report -- "集計を読む<br>/api/v1（API キー）" --> app
  report -- "週の数字を読む<br>（Summary）" --> heat
  browser -- "外すメニューを聞く<br>/addons/sidebar/api/hidden" --> side
```

- 「ログインの確認」と「週の数字を読む」は、サービスバインディングです。Worker から Worker へ直接届き、インターネットには出ません。
- 「集計を読む」は、ふつうの HTTPS の呼び出しです。
- 本体からサイドバーのアドオンへの問い合わせは、本体のサーバーではなく、本体の画面を開いているブラウザが行います。

## 部品

### Worker

| Worker | 役割 | ソース | 住所 |
| --- | --- | --- | --- |
| `insightflare` | 本体。計測の受け口、集計、ダッシュボード、API | `production` ブランチ | `insight.kusabist.one`（カスタムドメイン） |
| `insight-heatmap` | クリックの位置とスクロールの深さの記録と表示 | `addons` ブランチの `heatmap/` | `insight.kusabist.one/addons/heatmap*`、`insight-heatmap.kusabist.workers.dev` |
| `insight-weekly-report` | 週次レポートの作成、表示、Webhook への送信 | `addons` ブランチの `weekly-report/` | `insight.kusabist.one/addons/weekly-report*`、`insight-weekly-report.kusabist.workers.dev` |
| `insight-sidebar` | 本体のサイドバーに並べるページを、サイトごとに決める | `addons` ブランチの `sidebar/` | `insight.kusabist.one/addons/sidebar*`（`workers.dev` は `/health` だけ） |

### 保存先

| 種類 | 名前 | 使う Worker | 入っているもの |
| --- | --- | --- | --- |
| Durable Object | `IngestDurableObject` | 本体 | 届いた計測をいったん受けて、まとめて D1 に書くための一時的な置き場 |
| D1 | `insightflare`（APAC） | 本体 | 訪問、イベント、時間ごとの集計、ユーザー、チーム、サイト、API キー、設定 |
| KV | `insightflare-SITE_SETTINGS_KV` | 本体 | サイトごとの計測の設定（タグが読むもの） |
| D1 | `insight-heatmap`（APAC） | ヒートマップ | 登録したホスト、クリックとスクロールの日ごとの合計（180日分） |
| KV | `insight-weekly-report-REPORTS` | 週次レポート | サイトごとのレポート（最新と、週ごと。400日） |
| KV | `SETTINGS`（insight-sidebar） | サイドバー | サイトごとの、メニューから外すページ |

Analytics Engine と R2 は、使っていません。本体の設定には Analytics Engine の記述が残っていますが、このアカウントでは有効にしていないので、デプロイのときに外されます。

### 決まった時刻に動くもの

| Worker | 時刻 | すること |
| --- | --- | --- |
| 本体 | 30分ごと | 時間ごとの集計、データベースの整理など、本体の定期の作業 |
| 週次レポート | 月曜 9:00（日本時間） | 前の週のレポートを作り、Webhook に送る |

ヒートマップには cron がありません。古い記録は、記録を受けるついでに消します。このアカウントのプランでは、cron は全体で5本までです。

### Cloudflare の外にあるもの

| 相手 | 使う場面 | 止まったとき |
| --- | --- | --- |
| Discord / Slack の Webhook | 週次レポートの送信 | レポートは届かないが、ページでは見られる |
| 上流の4つのサービス（`maprelay`、`locale`、`meta`、`caniuse` の各 `.ravelloh.com`） | 本体の地図、地域名、流入元の題とアイコン、ブラウザの対応状況 | その部分の表示が欠ける |
| jsDelivr（`parquet-wasm`） | 本体のデータの書き出し | 書き出しが失敗する |
| Cloudflare Turnstile | 本体のログイン画面 | ログインできない |

## 住所の振り分け

`insight.kusabist.one` は、パスで4つの Worker に分かれます。パスの決まった Worker の設定（ルート）が、ドメインごと受ける本体の設定（カスタムドメイン）より優先されます。

```mermaid
flowchart TD
  req["insight.kusabist.one への<br>リクエスト"] --> q{"パスは？"}
  q -- "/addons/heatmap…" --> heat["insight-heatmap"]
  q -- "/addons/weekly-report…" --> report["insight-weekly-report"]
  q -- "/addons/sidebar…" --> side["insight-sidebar"]
  q -- "それ以外<br>（/ja/app、/api、/script.js、/collect など）" --> app["insightflare（本体）"]
```

計測するサイトに入れるタグは、2本です。

| タグ | 住所 | 受ける Worker |
| --- | --- | --- |
| アクセス解析 | `https://insight.kusabist.one/script.js?siteId=…` | 本体 |
| ヒートマップ | `https://insight-heatmap.kusabist.workers.dev/h.js` | ヒートマップ |

## 流れ

### 計測

```mermaid
sequenceDiagram
  participant B as 訪問者のブラウザ
  participant A as 本体
  participant O as Durable Object
  participant D as D1 insightflare
  participant H as ヒートマップ
  participant E as D1 insight-heatmap

  B->>A: script.js を読み込む
  B->>A: /collect（ページの表示、イベント）
  A->>O: 受けた記録を渡す
  O->>D: まとめて書く
  Note over A,D: 30分ごとに、時間ごとの集計を作る

  B->>H: h.js を読み込む
  B->>H: /c（クリックの位置、スクロールの深さ）
  Note over H: Origin が登録したホストのときだけ受ける
  H->>E: 日ごとの合計に足す
```

- 本体のタグは、再訪を見分けるための識別子を、ブラウザの localStorage に置きます。Cookie は使いません。
- ヒートマップのタグは、Cookie も localStorage も使わず、識別子も送りません。

### アドオンのページを開く

アドオンは、自分ではログインを持ちません。届いた Cookie を本体に渡して、だれなのかと、どのサイトを見られるのかを本体に答えさせます。

```mermaid
sequenceDiagram
  participant B as 見る人のブラウザ
  participant X as アドオン（例：ヒートマップ）
  participant A as 本体

  B->>X: /addons/heatmap/…（本体の Cookie つき）
  X->>A: /api/private/session（Cookie を渡す）
  alt ログインしていない
    A-->>X: 401
    X-->>B: 本体のログイン画面へ（?next=元のパス）
    B->>A: ログイン
    A-->>B: 元のパスへ戻す
  else ログインしている
    A-->>X: ユーザー、所属チーム
    X->>A: /api/private/admin/sites（チームごと）
    A-->>X: その人が見られるサイト
    X-->>B: 見られるサイトの分だけを表示
  end
```

- Worker どうしの問い合わせは、サービスバインディング（`INSIGHT`）で行います。インターネットには出ません。
- 見える範囲は、本体と同じです。システムの管理者はすべて、ほかの人は本体で見られるサイトの分だけです。
- 予備として、`workers.dev` の住所では、Worker ごとのパスワード（`VIEW_TOKEN`）でも開けます。本体のログインが使えないときのためのものです。

### ヒートマップを見る

```mermaid
sequenceDiagram
  participant B as 見る人のブラウザ
  participant H as ヒートマップ
  participant S as 計測しているサイト

  B->>H: /addons/heatmap/（一覧）
  H-->>B: ページの一覧と、12時間だけ有効なリンク
  B->>S: ページを開く（URL の末尾に #ih=期限.署名）
  S-->>B: ふつうのページ + h.js
  Note over B: h.js が #ih= を見つけて、記録をやめ、v.js を読み込む
  B->>H: /api/view（署名つき）
  H-->>B: そのページの合計
  Note over B: 開いているページの上に、枠と色を重ねて描く
```

サイトの画面は、見る人のブラウザが、そのサイトから直接読み込みます。ヒートマップの Worker は、ページの中身を保存しません。

### 週次レポート

```mermaid
sequenceDiagram
  participant C as cron（月曜 9:00）
  participant R as 週次レポート
  participant A as 本体
  participant H as ヒートマップ
  participant I as Workers AI
  participant K as KV REPORTS
  participant W as Webhook

  C->>R: 起動
  loop API キーごと（チームごと）
    R->>A: /api/v1/sites
    loop サイトごと
      R->>A: /api/v1/batch（先週と、その前の週）
      R->>H: Summary.weekly（ひも付けたホストの数字）
      Note over R: 増減と「改善の仮説」は、コードで計算する
      R->>I: 計算した数字だけを渡して、所見の文章を書かせる
      Note over R: 渡していない数字が文章にあれば、所見を捨てる
      R->>K: 保存
      R->>W: 送信（チームに専用の送り先があれば、そこへ）
    end
  end
```

## 秘密の値

値は、どれも Worker のシークレットにあります。Cloudflare からは読み出せません。リポジトリには入れません（公開リポジトリです）。

| Worker | 名前 | 用途 | 控えの場所 |
| --- | --- | --- | --- |
| 本体 | `MAIN_SECRET` | 訪問者の識別、セッション、API キーの土台。変えると、すべて無効になる | パスワード管理ツール、`InsightFlare/.prod.vars` |
| 本体 | `BOOTSTRAP_ADMIN_PASSWORD` | 最初の管理者のパスワード | 同上 |
| ヒートマップ | `VIEW_TOKEN` | 予備のログイン、設定コマンド、表示用リンクの署名 | `heatmap/.prod.vars` |
| 週次レポート | `VIEW_TOKEN` | 予備のログイン、設定コマンド | `weekly-report/.prod.vars` |
| 週次レポート | `INSIGHT_API_KEY`、`INSIGHT_API_KEY_<名前>` | 本体の API を読む（チームごとに1本） | 控えなし。なくしたら、本体で発行し直す |
| 週次レポート | `WEBHOOK_URL`、`WEBHOOK_URL_<名前>` | レポートの送り先 | 控えなし。送り先で発行し直す |

`.prod.vars` は、git に入らないようにしてあります。

## リポジトリとデプロイ

リポジトリは [kusabist-one/kusabist-insight](https://github.com/kusabist-one/kusabist-insight) の1つで、3本のブランチを使います。

```mermaid
flowchart LR
  up["上流<br>RavelloH/InsightFlare"] -- "update.sh で取り込む" --> main["main<br>（上流と同じ内容）"]
  main -- "マージ" --> prod["production<br>（上流 + Kusabist の変更）"]
  prod -- "deploy.sh" --> app["Worker: insightflare"]
  addons["addons<br>（履歴を共有しない）"] -- "deploy-addon.sh" --> w["Worker: insight-heatmap<br>insight-weekly-report<br>insight-sidebar"]
```

| ブランチ | 手元のフォルダ | デプロイ |
| --- | --- | --- |
| `main` | — | しない |
| `production`（既定のブランチ） | `02-Analytics/InsightFlare` | `insight-addons/ops/deploy.sh`（D1 の復元ポイントを記録してから、マイグレーション、デプロイ） |
| `addons` | `02-Analytics/insight-addons` | `insight-addons/ops/deploy-addon.sh <フォルダ>` |

- デプロイは、すべて手元から行います。自動のデプロイ（CI）はありません。
- `addons` を分けているのは、上流のコミット時の検査が、本体のツリーに新しいファイルを足すことを禁じているためです。
- アドオンの3つは、`shared/` の共通の部品（ページの枠、ログインの確認）を使います。
- いまの状態は、`insight-addons/ops/status.sh` でまとめて見られます。

### 本体に入れている変更

アドオンは本体のコードを読み込みませんが、本体の側には、次の変更があります。上流の更新のときに、衝突することがあります（[README.md](README.md) の「更新のときの衝突」）。

| ファイル | 変更 |
| --- | --- |
| `wrangler.toml` | D1 と KV の ID、ドメイン、上流への診断の送信を止める変数 |
| `src/app/globals.css`、`public/` のアイコン、`src/lib/constants.ts`、翻訳のファイル | 名前、配色、アイコン |
| `src/components/dashboard/shell/dashboard-shell.tsx` | サイドバーの「アドオン」の欄、メニューから外すページの問い合わせ、ヘルプのリンク |
| `src/components/auth/login-form.tsx` | ログインのあと、アドオンのページへ戻る |
| ほか数ファイル | 上流へのリンクの付け替え、使わない画面を隠す |

## 上限

このアカウントは、Workers の無料プランです。上限は、4つの Worker で分け合います。

| 上限 | 値 | 効いてくる場面 |
| --- | --- | --- |
| リクエスト | 1日 10万回 | 計測（表示ごとに、本体へ数回、ヒートマップへ1〜数回）。超えると、その日の残りは、計測も画面も止まる |
| cron | アカウント全体で5本 | 空きがない。新しいアドオンに cron は足せない |
| 1回の実行で外を呼べる回数 | 50回 | 週次レポート。1サイトで4回ほど使うので、12サイト前後で頭打ちになる見込み |
| Workers AI | 1日 10,000 ニューロン | 週次レポート。1サイトで約26ニューロン（見積もり） |
| D1 | 1日 10万行の書き込み、5 GB | 計測の量が増えたとき |

リクエストと cron の上限は、有料プラン（月5ドル）に移ると、大きく広がります。上限の値は Cloudflare の資料によるもので、変わることがあります。
