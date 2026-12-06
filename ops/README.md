# Kusabist での運用

合同会社Kusabistが、自社と制作したサイトのアクセス解析に使っている InsightFlare の運用メモです。上流は [RavelloH/InsightFlare](https://github.com/RavelloH/InsightFlare) です。

## 構成

全体の構成図と、部品どうしのつながりは、[architecture.md](architecture.md) にあります。

| 項目 | 値 |
| --- | --- |
| URL | `https://insight.kusabist.one` |
| Worker | `insightflare`（`workers.dev` とプレビューURLは無効） |
| D1 | `insightflare`（APAC） |
| KV | `insightflare-SITE_SETTINGS_KV` |
| Analytics Engine、R2 | 使っていません |

## 置き場所

- `02-Analytics/InsightFlare`：フォーク（[kusabist-one/kusabist-insight](https://github.com/kusabist-one/kusabist-insight)）の `production` ブランチ
- `02-Analytics/insight-addons`：同じフォークの `addons` ブランチ。このメモとスクリプトは、その `ops/` にあります

スクリプトとメモは、`production` には置けません。上流のコミット時の検査（`scripts/check-repository-policy.mjs`）が、運用のための新しいファイルを本体のツリーに入れることを禁じているためです。`addons` は本体と履歴を共有しないブランチなので、この検査の対象になりません。コマンドは `02-Analytics` で実行します。

## ブランチ

- `main`：上流の `main` と同じ内容です。ここには何もコミットしません。
- `addons`：本体と履歴を共有しないブランチです。運用のスクリプトと、本体の API を使う追加の Worker を置きます。`main` や `production` とはマージしません。
- `production`：デプロイしている内容です。GitHub の既定のブランチで、リポジトリを開くと、このブランチの README が出ます。上流との差は、次の8つの変更です。
  - 設定：`wrangler.toml`（D1 と KV の ID、ドメイン、上流への診断の送信を止める変数）
  - 名前：「Kusabist Insight」への変更（`src/lib/constants.ts`、`public/site.webmanifest`、`src/i18n/*.yaml`）
  - 配色：`src/app/globals.css` の末尾に足した上書きのブロック（ロゴのグラデーションの青）
  - アイコン：`public/` のファビコンとアプリのアイコン（Kusabist のロゴマーク）
  - 上流からの切り離し：ヘルプ、フィードバック、エラー報告、security.txt のリンク先を Kusabist に変え、上流の資料、デモ、デプロイのサービスへのリンクを外し、「バージョン更新」と「問題の自動フィードバック」（もとの「パフォーマンスレポート」）の画面を隠し、通知メールの文面の名前を変え、`README.md` を書き換えたもの
  - アドオンへのリンク：サイドバーに「アドオン」の欄（ヒートマップ、週次レポート）を足したもの。変えたのは `src/components/dashboard/shell/dashboard-shell.tsx` だけです。リンク先は `/addons/…` で、サイトを開いているときは、そのサイトのページに移ります。表示する文字は、翻訳のファイルではなく、このファイルの中の `ADDON_LABELS` にあります
  - ログインのあとの戻り先：ログインしていない人がアドオンのページを開くと、本体のログイン画面に移り、ログインすると元のページに戻ります。本体のルーターの外にあるページなので、戻り先が `/addons/` で始まるときだけ、ページを読み込み直して移動します。変えたのは `src/components/auth/login-form.tsx` の数行です
  - メニューの絞り込み：サイトごとに選んだページだけを、サイドバーに並べるもの。変えたのは、アドオンへのリンクと同じ `dashboard-shell.tsx` だけです。どのページを外すかは、アドオンの `sidebar`（[../sidebar/README.md](../sidebar/README.md)）に問い合わせます。答えがないときは、すべてのページを並べます。そのサイトを設定できる人（システムの管理者、チームのオーナー、チームの管理者）には、「アドオン」の欄に「メニューの表示」のリンクも出ます

これ以外に、ソースコードは変えません。挙動を変えたいときは、ダッシュボードの設定か、計測する側のサイトで対応します。

### 変えていないもの

- 上流が運用している4つのサービスは、そのまま使っています。地図のタイル（`maprelay.ravelloh.com`）、地域名（`locale.ravelloh.com`）、流入元サイトの題とアイコン（`meta.ravelloh.com`）、ブラウザの対応状況（`caniuse.ravelloh.com`）です。上流が止めると、その部分の表示が欠けます。どれもオープンソースで、自前で動かして環境変数（`MAP_RELAY_BASE_URL`、`GEO_LOCALE_API_BASE_URL`、`SITE_META_API_BASE_URL`、`CANIUSE_API_BASE_URL`）で切り替えられます。
- 計測タグの中の名前（`window.insightflare`、`data-insightflare-event`）、環境変数の名前（`INSIGHTFLARE_…`）、パッケージの名前（`@insightflare/…`）は、上流のままです。変えると、計測している側のサイトと、上流の更新の両方に合わなくなります。
- `LICENSE` は消しません。MIT ライセンスの条件です。

### 更新のときの衝突

差分が増えたので、上流の取り込みで衝突することがあります。起きやすい順に並べます。

- `src/i18n/*.yaml`：上流の側を採ってから、その行の `InsightFlare` を `Kusabist Insight` に直します。「バージョン更新」「パフォーマンスレポート」と `InsightFlare Deploy` の行は、上流のままにします。
- `src/components/dashboard/shell/dashboard-shell.tsx`、`src/components/dashboard/workspace/workspace-onboarding.tsx`：ヘルプと初回の案内のリンクです。`dashboard-shell.tsx` には、アドオンへのリンク（`ADDON_LABELS`、`addonMenu`）もあります。衝突したら、上流の側を採ってから、この2つを足し直し、`{addonMenu}` を2か所（`{helpMenu}` の直前）に戻します。メニューの絞り込みも、このファイルにあります。足し直すのは、`useAddonHiddenSections` の関数、`react` からの `useState` の読み込み、アイコンの `RiListSettingsLine` の読み込み、`hiddenSections` で絞る2か所（ページの一覧と `addonLinks`）です。ページの一覧は、上流の `analyticsSections` を `allAnalyticsSections` という名前に変え、そのすぐ下で、絞ったものを `analyticsSections` として作り直しています。上流がページを増やしたら、`sidebar/src/index.js` の `ITEMS` にも足します。足すまでは、そのページは外せないだけで、表示はされます。上流の側を採ってから、`insightflare.net` と `RavelloH/InsightFlare` へのリンクを外すか、Kusabist のものに直します。
- 取り込んだあとに、次で上流へのリンクが増えていないかを確かめます。残ってよいのは、`release-index.ts`、`performance-report/sender.ts`、`frame-policy.ts`、`version-updates.tsx` だけです。

```bash
grep -rnE "insightflare\.net|RavelloH/InsightFlare" src --include="*.ts" --include="*.tsx" | grep -v "i18n/generated\|\.test\.\|__tests__\|/demo/\|e2e"
```

- 上流は、2026年12月の変更（#219）で「パフォーマンスレポート」を「問題の自動フィードバック」（automatic issue feedback）に改名しました。送信は、`wrangler.toml` の `DISABLE_AUTOMATIC_ISSUE_FEEDBACK` と、古い名前の `DISABLE_PERFORMANCE_REPORTING` の両方で止めています。システム設定の欄（`AutomaticIssueFeedbackSettingsClient`）は、`src/routes/$locale.app.manage.system-settings.tsx` から外してあります。取り込みでこの欄が戻ったら、また外します。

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

## アドオンのページ

本体にログインしていれば、次の URL で開けます。ログインしていないときは、本体のログイン画面に移り、ログインすると元のページに戻ります。各アドオンの `workers.dev` の住所を開いたときも、同じです。見られる範囲は、本体の権限と同じです。管理者はすべて、ほかのアカウントは本体で見られるサイトの分だけです。

| ページ | URL |
| --- | --- |
| ヒートマップ | <https://insight.kusabist.one/addons/heatmap/> |
| 週次レポート | <https://insight.kusabist.one/addons/weekly-report/> |

うしろに `<チーム>/<サイト>` を付けると、そのサイトの分だけが開きます。本体の URL（`/ja/app/<チーム>/<サイト>`）の `ja/app` を、`addons/<名前>` に読み替えた形です。

`insight.kusabist.one/addons/<名前>*` は、それぞれのアドオンの Worker に届きます。本体のサイドバーの「アドオン」の欄から開けます。新しいアドオンにページを足すときは、本体の `dashboard-shell.tsx` の `addonLinks` に行を足し、同じ形の `routes`、`INSIGHT` のバインディング、`SSO_HOST`、`SSO_PREFIX` を `wrangler.toml` に入れ、`shared/shell.js` の `ADDON_PAGES` に行を足します。

### 見た目

アドオンのページは、`shared/shell.js` の共通の枠（サイドバー、見出し、色、フォント）を使います。本体と同じに見えるように、本体の値をそのまま写してあります。写した元は、本体の `packages/ui/styles/tokens.css` と、`src/app/globals.css` の Kusabist の上書きです。本体の配色を変えたときは、`shared/shell.js` の `SHELL_CSS` の値も合わせて変えます。

- フォントは、本体と同じ JetBrains Mono です（`shared/jetbrains-mono-latin.woff2`。ライセンスは `shared/jetbrains-mono-LICENSE.txt`）。各アドオンが `…/_font.woff2` で配ります。
- 明るい・暗いの切り替えは、本体の設定に合わせます（本体と同じホストで開いたとき）。
- 合言葉のログイン画面は `loginPage()`、「サイトが見つかりません」などの短い案内は `messagePage()` で作ります。本体のサインインの画面と同じ、中央のカードの形です。
- 新しいアドオンのページも、`shellPage()` で作ります。サイドバーの並びは、`shared/shell.js` の `ADDON_PAGES` です。

## アドオンをデプロイする

```bash
insight-addons/ops/deploy-addon.sh weekly-report
```

フォルダの `wrangler.toml` をデプロイし、必要なシークレットがあるかと、動作確認の URL が 200 を返すかを確かめます。確かめる内容は、`wrangler.toml` の中の `# ops:secrets = …` と `# ops:health = …` の行に書きます。`# ops:d1 = <データベース名>` の行があると、デプロイの前に `migrations/` を適用します。新しいアドオンを足すときは、フォルダを作り、これらの行を入れます。

このアカウントは Workers の無料プランです。cron は、アカウント全体で 5 本までで、いまは空きがありません。新しいアドオンに cron は足せません。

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

- 問題の自動フィードバック（上流への診断の送信）：オフ。`wrangler.toml` の `DISABLE_AUTOMATIC_ISSUE_FEEDBACK` で止めてあり、画面からは戻せません
- ログインの Turnstile：オン（ウィジェット「insightflare ログイン」）

## 計測のきまり

- サイト名は「自社 / 名前」「クライアント名 / 案件名」の形にそろえます。
- イベント名は、どのサイトでも同じものを使います。
  - `contact_submit`：問い合わせフォームが受け付けられた（ゴールに設定する）
  - `cta_click`：問い合わせへのリンクを押した（`location` に場所を入れる）
