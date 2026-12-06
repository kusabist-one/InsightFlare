# Kusabist Insight

合同会社Kusabistが運用している、ウェブサイトのアクセス解析です。自社のサイトと、制作したサイトの計測に使っています。Cloudflare Workers の上で動き、Cookie を使いません。

- 運用しているもの：<https://insight.kusabist.one>
- 運営：[合同会社Kusabist](https://kusabist.one/)

## もとになったソフトウェア

Kusabist Insight は、RavelloH 氏の [InsightFlare](https://github.com/RavelloH/InsightFlare) をフォークして、名前、配色、リンク先を変えたものです。解析の機能は InsightFlare のものです。InsightFlare は MIT ライセンスで公開されており、このリポジトリも同じライセンスに従います。著作権の表示は [LICENSE](LICENSE) にあります。

InsightFlare の説明は、`.github/readme/` に元のまま残してあります。

## ブランチ

- `production`：Kusabist Insight として動かしている内容です。既定のブランチです。
- `main`：InsightFlare の `main` と同じ内容です。上流の更新を取り込むためのもので、ここには何もコミットしません。
- [`addons`](https://github.com/kusabist-one/kusabist-insight/tree/addons)：本体に手を入れずに機能を足すアドオン（ヒートマップ、週次レポート、メニューの表示）と、運用のスクリプトです。本体とは履歴を共有しません。

## 資料

- [構成図](https://github.com/kusabist-one/kusabist-insight/blob/addons/ops/architecture.md)：部品と、そのつながり
- [画像集](https://github.com/kusabist-one/kusabist-insight/tree/addons/gallery)：動いているようす（数字は見本です）
- [運用メモ](https://github.com/kusabist-one/kusabist-insight/blob/addons/ops/README.md)：デプロイ、上流の更新の取り込み
- [イベント計測の実装指示書](https://github.com/kusabist-one/kusabist-insight/blob/addons/ops/event-tracking-guide.md)：サイトにタグを入れる手順

## お問い合わせ

不具合や要望は、このリポジトリの [Issues](https://github.com/kusabist-one/kusabist-insight/issues) か、[お問い合わせフォーム](https://kusabist.one/#contact) までお寄せください。
