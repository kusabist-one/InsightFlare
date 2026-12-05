# Kusabist での運用

合同会社Kusabistが、自社と制作したサイトのアクセス解析に使っている InsightFlare の運用メモです。上流は [RavelloH/InsightFlare](https://github.com/RavelloH/InsightFlare) です。

## 構成

| 項目 | 値 |
| --- | --- |
| URL | `https://insight.kusabist.one` |
| Worker | `insightflare`（`workers.dev` とプレビューURLは無効） |
| D1 | `insightflare`（APAC） |
| KV | `insightflare-SITE_SETTINGS_KV` |
| Analytics Engine、R2 | 使っていません |

## 置き場所

- `02-Analytics/InsightFlare`：フォーク（[kusabist-one/InsightFlare](https://github.com/kusabist-one/InsightFlare)）の `production` ブランチ
- `02-Analytics/insight-addons`：同じフォークの `addons` ブランチ。このメモとスクリプトは、その `ops/` にあります

スクリプトとメモは、`production` には置けません。上流のコミット時の検査（`scripts/check-repository-policy.mjs`）が、運用のための新しいファイルを本体のツリーに入れることを禁じているためです。`addons` は本体と履歴を共有しないブランチなので、この検査の対象になりません。コマンドは `02-Analytics` で実行します。

## ブランチ

- `main`：上流の `main` と同じ内容です。ここには何もコミットしません。
- `addons`：本体と履歴を共有しないブランチです。運用のスクリプトと、本体の API を使う追加の Worker を置きます。`main` や `production` とはマージしません。
- `production`：デプロイしている内容です。上流との差は、次の5つのコミットです。
  - 設定：`wrangler.toml`（D1 と KV の ID、ドメイン、上流への診断の送信を止める変数）
  - 名前：「Kusabist Insight」への変更（`src/lib/constants.ts`、`public/site.webmanifest`、`src/i18n/*.yaml`）
  - 配色：`src/app/globals.css` の末尾に足した上書きのブロック（ロゴのグラデーションの青）
  - アイコン：`public/` のファビコンとアプリのアイコン（Kusabist のロゴマーク）
  - 上流からの切り離し：ヘルプ、フィードバック、エラー報告、security.txt のリンク先を Kusabist に変え、上流の資料、デモ、デプロイのサービスへのリンクを外し、「バージョン更新」と「パフォーマンスレポート」の画面を隠し、通知メールの文面の名前を変え、`README.md` を書き換えたもの

これ以外に、ソースコードは変えません。挙動を変えたいときは、ダッシュボードの設定か、計測する側のサイトで対応します。

### 変えていないもの

- 上流が運用している4つのサービスは、そのまま使っています。地図のタイル（`maprelay.ravelloh.com`）、地域名（`locale.ravelloh.com`）、流入元サイトの題とアイコン（`meta.ravelloh.com`）、ブラウザの対応状況（`caniuse.ravelloh.com`）です。上流が止めると、その部分の表示が欠けます。どれもオープンソースで、自前で動かして環境変数（`MAP_RELAY_BASE_URL`、`GEO_LOCALE_API_BASE_URL`、`SITE_META_API_BASE_URL`、`CANIUSE_API_BASE_URL`）で切り替えられます。
- 計測タグの中の名前（`window.insightflare`、`data-insightflare-event`）、環境変数の名前（`INSIGHTFLARE_…`）、パッケージの名前（`@insightflare/…`）は、上流のままです。変えると、計測している側のサイトと、上流の更新の両方に合わなくなります。
- `LICENSE` は消しません。MIT ライセンスの条件です。

### 更新のときの衝突

差分が増えたので、上流の取り込みで衝突することがあります。起きやすい順に並べます。

- `src/i18n/*.yaml`：上流の側を採ってから、その行の `InsightFlare` を `Kusabist Insight` に直します。「バージョン更新」「パフォーマンスレポート」と `InsightFlare Deploy` の行は、上流のままにします。
- `src/components/dashboard/shell/dashboard-shell.tsx`、`src/components/dashboard/workspace/workspace-onboarding.tsx`：ヘルプと初回の案内のリンクです。上流の側を採ってから、`insightflare.net` と `RavelloH/InsightFlare` へのリンクを外すか、Kusabist のものに直します。
- 取り込んだあとに、次で上流へのリンクが増えていないかを確かめます。残ってよいのは、`release-index.ts`、`performance-report/sender.ts`、`frame-policy.ts`、`version-updates.tsx` だけです。

```bash
grep -rnE "insightflare\.net|RavelloH/InsightFlare" src --include="*.ts" --include="*.tsx" | grep -v "i18n/generated\|\.test\.\|__tests__\|/demo/\|e2e"
```

- 上流は、2026年12月の変更（#219）で「パフォーマンスレポート」を「自動の不具合報告」（automatic issue feedback）に改名しました。送信は、`wrangler.toml` の `DISABLE_PERFORMANCE_REPORTING` で引き続き止まります。ただし、この変更を取り込むと、システム設定に新しい名前の欄（`AutomaticIssueFeedbackSettingsClient`）が出てきます。`src/routes/$locale.app.manage.system-settings.tsx` から、その欄を外します。

配色を変えるときは、`:root` と `.dark` の2つのブロックに同じ変数を並べます。

## 状態を見る

```bash
insight-addons/ops/status.sh
```

上流にまだ取り込んでいないコミット（新しいマイグレーションの数も）、コミットや push をしていない変更、Cloudflare でいま動いている版、アドオンのシークレットがそろっているかを、まとめて表示します。リモートから取得するだけで、何も変えません。更新する前と、作業のあとに実行します。

## 更新する

月に1回か、上流が正式版を出したときに行います。

```bash
insight-addons/ops/update.sh            # 上流の main の最新へ
insight-addons/ops/update.sh v0.8.0     # 上流のタグへ
```

このスクリプトは、次のことを順に行います。

1. `main` を上流に合わせて、フォークに push する
2. `production` に取り込む
3. `deploy.sh` を呼ぶ（D1 の復元ポイントを記録し、ビルド、マイグレーション、デプロイ、動作確認）
4. うまくいったら `production` を push する

設定だけを変えて出し直すときは、`insight-addons/ops/deploy.sh` を実行します。

### 更新のあとに確かめること

- `https://insight.kusabist.one` にログインできる
- 計測しているサイトを開き、リアルタイムの画面に自分の訪問が出る

### 元に戻す

D1 のマイグレーションは、古い版をデプロイし直しても元に戻りません。データベースごと戻します。

1. `InsightFlare/logs/kusabist-deploy.log` から、更新する前の行の `commit` と `bookmark` を探す
2. `git reset --hard <commit>` で `production` を戻す
3. `InsightFlare` の中で `node node_modules/wrangler/bin/wrangler.js d1 time-travel restore insightflare --bookmark=<bookmark>`
4. `insight-addons/ops/deploy.sh`

復元ポイントから後に記録された訪問は消えます。戻せるのは30日前までです。

## アドオンをデプロイする

```bash
insight-addons/ops/deploy-addon.sh weekly-report
```

フォルダの `wrangler.toml` をデプロイし、必要なシークレットがあるかと、動作確認の URL が 200 を返すかを確かめます。確かめる内容は、`wrangler.toml` の中の `# ops:secrets = …` と `# ops:health = …` の行に書きます。新しいアドオンを足すときは、フォルダを作り、この2行を入れます。

### 自動のデプロイ

`addons` ブランチに push すると、GitHub Actions（`.github/workflows/deploy-addons.yml`）が、変更のあったアドオンだけを同じ `deploy-addon.sh` でデプロイします。`ops/`、`.md`、`.github/` だけの変更では動きません。変更なしで出し直すときは、手元で `deploy-addon.sh` を実行します（Actions の画面からの手動実行はできません。既定のブランチ `main` が上流と同じ内容で、そこにこのワークフローを置けないためです）。

リポジトリのシークレットに、`CLOUDFLARE_API_TOKEN`（テンプレート「Edit Cloudflare Workers」で発行）と `CLOUDFLARE_ACCOUNT_ID` が必要です。Worker のシークレット（`INSIGHT_API_KEY` など）は Cloudflare の側にあり、Actions は触りません。

本体（`production`）は、自動ではデプロイしません。D1 のマイグレーションが走るので、復元ポイントを記録する `deploy.sh` を手で実行します。

wrangler は、本体の `node_modules` にあるものを使います。アドオンのフォルダの中では、`../ops/wrangler.sh` で呼べます。

```bash
cd insight-addons/weekly-report
../ops/wrangler.sh secret put WEBHOOK_URL   # シークレットを登録する
../ops/wrangler.sh tail                     # ログを流して見る
```

## 秘密の値

`MAIN_SECRET` と `BOOTSTRAP_ADMIN_PASSWORD` は、Worker のシークレットに入っています。Cloudflare からは読み出せないので、控えはパスワード管理ツールに置きます。フォークには入れません（公開リポジトリです）。

`MAIN_SECRET` を変えると、訪問者の識別、ログイン中のセッション、APIキーがすべて無効になります。

## 運用の設定

ダッシュボードの「システム設定」で、次のようにしています。

- パフォーマンスレポート（上流への診断の送信）：オフ。`wrangler.toml` の `DISABLE_PERFORMANCE_REPORTING` でも止めてあり、画面からは戻せません
- ログインの Turnstile：オン（ウィジェット「insightflare ログイン」）

## 計測のきまり

- サイト名は「自社 / 名前」「クライアント名 / 案件名」の形にそろえます。
- イベント名は、どのサイトでも同じものを使います。
  - `contact_submit`：問い合わせフォームが受け付けられた（ゴールに設定する）
  - `cta_click`：問い合わせへのリンクを押した（`location` に場所を入れる）
