# Kusabist Insight のアドオン

[Kusabist Insight](https://insight.kusabist.one) の本体には入れないものを置くブランチです。

- `ops/`：本体をデプロイ、更新するスクリプトと、運用のメモ（[ops/README.md](ops/README.md)）
  - 構成図：[ops/architecture.md](ops/architecture.md)
- `gallery/`：動いているようすの画像集（[gallery/README.md](gallery/README.md)）。数字はすべて見本です
- `weekly-report/`：週に一度、数字をまとめて Workers AI に所見を書かせ、Webhook に送る Worker（[weekly-report/README.md](weekly-report/README.md)）
- `heatmap/`：クリックの位置とスクロールの深さを集めて、ページに重ねて見せる Worker（[heatmap/README.md](heatmap/README.md)）
- `sidebar/`：本体のサイドバーに並べるページを、サイトごとに選ぶ Worker（[sidebar/README.md](sidebar/README.md)）
- `shared/`：アドオンのページの共通の枠（本体と同じ見た目にするためのもの）、本体のログインを確かめる処理、フォント

本体の API を使う追加の Worker は、1つの Worker を1つのフォルダに置きます。

## よく使うコマンド

`02-Analytics` で実行します。くわしくは [ops/README.md](ops/README.md) にあります。

| コマンド | すること |
| --- | --- |
| `insight-addons/ops/status.sh` | 上流との差、push していない変更、いま動いている版、シークレットの有無を見る |
| `insight-addons/ops/update.sh [タグ]` | 本体を上流に合わせて、デプロイする |
| `insight-addons/ops/deploy.sh` | 本体をいまの `production` のままデプロイする |
| `insight-addons/ops/deploy-addon.sh <フォルダ>` | アドオンの Worker を1つデプロイする |

## このブランチのきまり

- `main` や `production` とは履歴を共有しません。マージもしません。本体の更新と衝突させないためです。
- 公開されます。API キーなどの秘密の値は、Worker のシークレットに置き、ファイルには書きません。
- 本体の機能は、API（`/api/v1`）を通して使います。本体のソースコードは読み込みません。

## 手元での開き方

本体のクローンの隣に、worktree として開きます。`ops/` のスクリプトは、この並びを前提にしています。

```bash
git clone https://github.com/kusabist-one/kusabist-insight.git InsightFlare   # フォルダ名は InsightFlare のまま。production をチェックアウトしておく
cd InsightFlare
git switch production
git worktree add ../insight-addons addons
```

```
02-Analytics/
├── InsightFlare/      production ブランチ（本体）
└── insight-addons/    addons ブランチ（このフォルダ）
```
