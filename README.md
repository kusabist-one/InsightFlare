# Kusabist Insight

合同会社Kusabistが運用している、ウェブサイトのアクセス解析です。自社のサイトと、制作したサイトの計測に使っています。Cloudflare Workers の上で動き、Cookie を使いません。

- 運用しているもの：<https://insight.kusabist.one>
- 運営：[合同会社Kusabist](https://kusabist.one/)

## もとになったソフトウェア

Kusabist Insight は、RavelloH 氏の [InsightFlare](https://github.com/RavelloH/InsightFlare) をフォークして、名前、配色、リンク先を変えたものです。解析の機能は InsightFlare のものです。InsightFlare は MIT ライセンスで公開されており、このリポジトリも同じライセンスに従います。著作権の表示は [LICENSE](LICENSE) にあります。

InsightFlare の説明は、`.github/readme/` に元のまま残してあります。

## ブランチ

- `main`：InsightFlare の `main` と同じ内容です。
- `production`：Kusabist Insight として動かしている内容です。

## お問い合わせ

不具合や要望は、このリポジトリの [Issues](https://github.com/kusabist-one/kusabist-insight/issues) か、[お問い合わせフォーム](https://kusabist.one/#contact) までお寄せください。
