# InsightFlare イベント計測の実装指示書

2026-12-06

## 目的と完了の状態

Kusabistが作るLPやサイトに、自社運用のInsightFlare（`https://insight.kusabist.one`）の計測を入れます。この指示書は、実装する人またはAIエージェントに、そのまま渡して使います。

実装が終わると、次の3つが計測されます。

- ページの表示（タグを読み込むだけで、自動で記録されます）
- `cta_click`：問い合わせや申し込みへ進むリンク、ボタンのクリック
- `contact_submit`：フォームが受け付けられたこと（コンバージョン）

Cookieは使いません。イベント名は、Kusabistのどのサイトでも同じものを使います。サイトをまたいで数字を比べ、週次レポートで同じ名前を拾うためです。

## 事前に用意するもの

実装を始める前に、Kusabistの管理者から次の2つを受け取ります。

| 用意するもの | 内容 |
| --- | --- |
| タグのURL | InsightFlareでサイトを作ると発行されます。形は `https://insight.kusabist.one/script.js?siteId=<サイトのID>` です |
| CTAの一覧 | 計測するリンクとボタン、それぞれの `location` の値（「イベント名とデータのきまり」を参照） |

管理者は、InsightFlareでサイトを作るときに次のようにします。

- LPごとに1つのサイトを作ります。ほかのサイトのタグを使い回しません。
- サイト名は「自社 / 名前」または「クライアント名 / 案件名」の形にします。
- サイトのドメインに、LPを公開するドメインを入れます。ドメインが空のサイトは、送ったデータが記録されません。

タグのURLがまだないときは、手順1から3までを実装し、URLを環境変数や設定値として後から入れられる形にしておきます。

## 手順1：計測タグを読み込む

タグは、すべてのページで1回だけ、本番の環境でだけ読み込みます。読み込むと、ページの表示と、SPAのページ移動（History API）が自動で記録されます。ページ表示のイベントを自分で送る必要はありません。

### 素のHTMLのとき

`<head>` に次の1行を入れます。

```html
<script defer src="https://insight.kusabist.one/script.js?siteId=<サイトのID>"></script>
```

### Next.js（App Router）のとき

タグのURLを環境変数 `NEXT_PUBLIC_INSIGHTFLARE_SRC` に入れ、本番の環境にだけ設定します。変数がない環境（手元の開発、プレビュー）では、タグを読み込みません。

```tsx
// src/components/Analytics.tsx
import Script from 'next/script';

export function Analytics() {
  const src = process.env.NEXT_PUBLIC_INSIGHTFLARE_SRC;
  if (!src) return null;
  return <Script src={src} strategy="afterInteractive" />;
}
```

`<Analytics />` は、ルートのレイアウト（`app/layout.tsx`）の `<body>` の中に1つだけ置きます。

### ほかのフレームワークのとき

同じ考え方で実装します。タグのURLを本番だけの設定値にし、値があるときだけ `<script src="…">` を1つ出力します。

### 読み込み方の制約

トラッカーは、自分を読み込んだ `<script>` 要素を見て初期化します。次の読み込み方では動きません。

- `type="module"` を付ける
- スクリプトの中身をダウンロードして、バンドルやインラインに入れる
- 同じページで2回読み込む（2回目はエラーになります）

サイトにContent-Security-Policyがあるときは、`script-src` と `connect-src` の両方に `https://insight.kusabist.one` を足します。

## 手順2：CTAのクリックを属性で計測する

問い合わせや申し込みへ進むリンクとボタンのすべてに、2つの属性を付けます。JavaScriptは書きません。クリックすると、トラッカーが `cta_click` を送ります。

```html
<a
  href="#contact"
  data-insightflare-event="cta_click"
  data-insightflare-event-location="hero"
>お問い合わせ</a>
```

| 属性 | 意味 |
| --- | --- |
| `data-insightflare-event` | イベント名。CTAでは必ず `cta_click` |
| `data-insightflare-event-location` | 押した場所。データの `location` になります |
| `data-insightflare-event-<キー>` | ほかのデータを足すとき。`-plan-name` は `planName` というキーになります。値は文字列です |

属性は、クリックされる要素そのもの（`<a>` や `<button>`）に付けます。中のアイコンや文字を押しても、外側の要素までさかのぼって拾います。

Reactなどでボタンを共通のコンポーネントにしているときは、`data-*` の属性が最終的な `<a>` や `<button>` まで渡っているかを確かめます。渡っていなければ、コンポーネントが残りの属性をそのまま渡すように直します。

同じCTAがページの中に何度も出るときは、それぞれに違う `location` を付けます。どの位置のCTAが押されたかを比べるためです。

## 手順3：フォームの送信完了をコードから計測する

`contact_submit` は、フォームが受け付けられたときに1回だけ送ります。送信ボタンを押したときではありません。入力エラーで戻された送信を、コンバージョンに数えないためです。

まず、イベントを送る関数を1つ用意します。トラッカーがないとき（開発環境、ブラウザによるブロック）は、何もせずに終わります。

```ts
// src/lib/analytics.ts
type Tracker = {
  track: (name: string, data?: Record<string, unknown>) => void;
};

export function trackEvent(name: string, data?: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  const tracker = (window as unknown as {insightflare?: Tracker}).insightflare;
  tracker?.track(name, data);
}
```

素のHTMLでは、`window.insightflare?.track('contact_submit', {topic: '…'})` を直接呼びます。

呼ぶ場所は、フォームの作りで決まります。

| フォームの作り | `contact_submit` を送る場所 |
| --- | --- |
| 同じページのまま完了を表示する（fetch、サーバーアクション） | サーバーが成功を返した直後。Reactでは、状態が成功に変わったときに1回 |
| 完了ページ（サンクスページ）へ移動する | 完了ページの `load` イベントの中。`track` の代わりに `trackOnce` を使います |
| 外部のフォームをiframeで埋め込む | このページからは完了を検知できません。実装せず、完了の報告に書きます |

Reactで、同じページのまま完了を表示するときの例です。

```tsx
const sent = state.status === 'sent';
useEffect(() => {
  if (sent) trackEvent('contact_submit', {topic});
  // topic は成功した時点の値を読む。topic の変化で送り直さない
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [sent]);
```

完了ページで送るときの例です。

```html
<script>
  window.addEventListener('load', function () {
    if (window.insightflare) window.insightflare.trackOnce('contact_submit');
  });
</script>
```

完了ページは、再読み込みや直接のアクセスでも表示されます。その分は多めに数えられるので、完了ページを使うときは完了の報告に書きます。

フォームに `data-insightflare-event-trigger="submit"` を付ける方法は、`contact_submit` には使いません。送信した時点で数えるので、サーバーが断った送信も数えてしまいます。

## イベント名とデータのきまり

使うイベント名は、次の2つです。新しい名前は、管理者に確かめてから足します。勝手に作りません。

| イベント名 | 送るとき | データ |
| --- | --- | --- |
| `cta_click` | 問い合わせや申し込みへ進むリンク、ボタンを押したとき | `location`（必須） |
| `contact_submit` | フォームが受け付けられたとき | `topic`（用件を選ぶ項目があるとき） |

`location` の値は、次のように決めます。

- 英語の小文字とハイフンで書きます（例：`header-menu`）。
- ボタンの文言ではなく、置いてあるセクションの名前にします。文言を変えても、値は変えません。
- 同じ場所には、どのサイトでも同じ値を使います。すでに使っている値は `header`、`header-menu`、`hero`、`services`、`article`、`footer` です。
- LPに固有のセクションには、`pricing`、`faq`、`closing`、`sticky` のように、短い名前を足します。

データには、次の制限があります。

- 名前、メールアドレス、電話番号、問い合わせの本文など、個人を特定できる内容は入れません。
- イベント名は120文字まで、文字列の値は500文字まで、データ全体はJSONで8KBまでです。超えたイベントは記録されません。
- 外部サイトへのリンクのクリックは、サイトの設定でオンにすると `outbound_click` として自動で送られます。自分では実装しません。

## 動作確認

タグのURLを設定した環境で、ブラウザの開発者ツールを使って確かめます。確認のための操作も本番の数字に入るので、回数は必要な分だけにします。

1. コンソールで `insightflare.siteId` を実行し、サイトのIDが返ることを確かめます。`insightflare` が未定義なら、タグが読み込まれていません。
2. コンソールの「ログを保持」をオンにして、`insightflare.debug()` を実行します。
3. CTAを1つずつ押します。押すたびに `[InsightFlare] track: "cta_click" {"location":"hero"}` の形のログが出て、`location` が一覧どおりであることを確かめます。
4. フォームを、まず入力エラーになる内容で送信します。`contact_submit` が出ないことを確かめます。
5. フォームを正しい内容で送信します。`contact_submit` が1回だけ出ることを確かめます。
6. ネットワークのタブで、`https://insight.kusabist.one/collect` へのリクエストが成功していることを確かめます。
7. タグのURLを設定していない環境でページを開き、エラーが出ず、`/collect` へのリクエストもないことを確かめます。

最後に、管理者がInsightFlareのダッシュボードの「イベント」で、`cta_click` と `contact_submit` が届いていることを確かめます。`contact_submit` は、ゴールに設定します。

## してはいけないことと、計測されない場合

次のことはしません。

- `window.insightflare`、`data-insightflare-event` などの名前を変える。トラッカーが決めている名前で、変えると計測されません。
- タグのURLやサイトのIDを、ほかのサイトから流用する。
- 開発環境やプレビューでタグを読み込む。テストの数字が本番に混ざります。
- 計測のために、リンクの移動やフォームの送信を止めたり遅らせたりする。計測が失敗しても、サイトの動きは変えません。
- Cookieや、ほかの計測ツールを足す。必要なときは、先に管理者に相談します。

次の場合は、正しく実装していても計測されません。不具合ではありません。

- 訪問者のブラウザや拡張機能が、トラッカーをブロックしている。
- サイトの設定でDo Not Trackを尊重していて、訪問者がDo Not Trackを有効にしている。

記録する内容が増えるときは、そのサイトのプライバシーポリシーの記載と合っているかを確かめます。合わないときは、完了の報告に書きます。

## 完了の報告に含めるもの

実装が終わったら、次の内容を管理者に報告します。

- 変更したファイルの一覧
- `cta_click` を付けた要素の一覧（ファイル、行、`location` の値）
- `contact_submit` を送る場所と、フォームの作り（同じページで完了、完了ページへ移動、外部の埋め込み）
- 動作確認の結果。確かめた手順と、確かめられなかった手順を分けて書きます
- 実装しなかったものと、その理由（例：外部のフォームなので完了を検知できない）
- 新しく足したい `location` の値やイベント名の提案
- プライバシーポリシーの記載と合わない点

サイトのREADMEには、タグのURLの設定場所、計測しているイベント、`location` の値の一覧を書き足します。
