# Kusabist Insight のアドオン

[Kusabist Insight](https://insight.kusabist.one) の本体には入れないものを置くブランチです。

- `ops/`：本体をデプロイ、更新するスクリプトと、運用のメモ（[ops/README.md](ops/README.md)）
- 今後：本体の API を使う追加の Worker（Workers AI でのレポート作成など）。1つの Worker を1つのフォルダに置きます

## このブランチのきまり

- `main` や `production` とは履歴を共有しません。マージもしません。本体の更新と衝突させないためです。
- 公開されます。API キーなどの秘密の値は、Worker のシークレットに置き、ファイルには書きません。
- 本体の機能は、API（`/api/v1`）を通して使います。本体のソースコードは読み込みません。

## 手元での開き方

本体のクローンの隣に、worktree として開きます。`ops/` のスクリプトは、この並びを前提にしています。

```bash
git clone https://github.com/kusabist-one/InsightFlare.git   # production をチェックアウトしておく
cd InsightFlare
git switch production
git worktree add ../insight-addons addons
```

```
02-Analytics/
├── InsightFlare/      production ブランチ（本体）
└── insight-addons/    addons ブランチ（このフォルダ）
```

## ライセンス

このブランチの内容は、合同会社Kusabistが書いたものです。本体と同じく MIT ライセンスで公開します。
