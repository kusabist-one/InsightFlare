/**
 * The page frame every add-on shares, drawn to match the Kusabist Insight app:
 * the same font (JetBrains Mono), colours, square corners, sidebar and page
 * heading. The values are the app's own tokens (packages/ui/styles/tokens.css
 * plus the Kusabist overrides in src/app/globals.css); when the app's look
 * changes, change them here.
 */
import FONT from "./jetbrains-mono-latin.woff2";

export const FONT_PATH = "/_font.woff2";

/** The font is public and never changes, so it is served without a login check. */
export function fontResponse() {
  return new Response(FONT, {
    headers: {
      "content-type": "font/woff2",
      "cache-control": "public, max-age=31536000, immutable",
      "access-control-allow-origin": "*",
    },
  });
}

export const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The add-on pages, in sidebar order. `base` is the path under the app's host. */
export const ADDON_PAGES = [
  {
    base: "/addons/heatmap/",
    label: "ヒートマップ",
    icon: '<path d="M12 23a7.5 7.5 0 0 1-5.138-12.963C8.204 8.774 11.5 6.5 11 1.5c6 4 9 8 3 14 1 0 2.5 0 5-2.47.27.773.5 1.604.5 2.47A7.5 7.5 0 0 1 12 23Zm0-2a5.5 5.5 0 0 0 5.4-4.47c-1.65.98-3.1 1.47-4.4 1.47h-4.6l3.2-3.2c2.6-2.6 2.4-4.6.6-7.3-.7 2.9-2.7 4.9-4 6.2A5.5 5.5 0 0 0 12 21Z"/>',
  },
  {
    base: "/addons/weekly-report/",
    label: "週次レポート",
    icon: '<path d="M11 7h2v10h-2V7Zm4 4h2v6h-2v-6Zm-8 2h2v4H7v-4Zm8-9H5v16h14V8h-4V4ZM3 2.992C3 2.444 3.447 2 3.999 2H16l5 5v13.993A1 1 0 0 1 20.007 22H3.993A1 1 0 0 1 3 21.008V2.992Z"/>',
  },
  {
    // Only shown to administrators (shellPage's `admin`): it changes what others see.
    base: "/addons/sidebar/",
    label: "メニューの表示",
    admin: true,
    icon: '<path d="M3 4h18v2H3V4Zm0 7h12v2H3v-2Zm0 7h18v2H3v-2Zm15.5-9.5L22 12l-3.5 3.5V8.5Z"/>',
  },
];

/** The same site in an add-on: the app's /<locale>/app/<team>/<site> with "app" swapped for the add-on. */
export function sitePath(base, site) {
  return `${base}${encodeURIComponent(site.teamSlug)}/${encodeURIComponent(site.slug)}`;
}

// Follows the app's own light/dark choice (same key in localStorage on its host).
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('insightflare-theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){}})()`;

const SHELL_CSS = `
@font-face{font-family:"JetBrains Mono Variable";font-style:normal;font-display:swap;font-weight:100 800;src:url("__FONT__") format("woff2-variations")}
:root{--bg:oklch(1 0 0);--fg:oklch(0.145 0 0);--card:oklch(1 0 0);--muted-bg:oklch(0.97 0 0);--muted:#696969;--line:oklch(0.922 0 0);
--sidebar:oklch(0.985 0 0);--accent:oklch(0.97 0 0);--brand:#01659e;--primary:#036eac;--on-primary:#f3faff;
--up:#03724f;--down:#c2272d;--warm:#c2571a;color-scheme:light}
:root.dark{--bg:oklch(0.145 0 0);--fg:oklch(0.985 0 0);--card:oklch(0.205 0 0);--muted-bg:oklch(0.269 0 0);--muted:oklch(0.708 0 0);--line:oklch(1 0 0 / 10%);
--sidebar:oklch(0.205 0 0);--accent:oklch(0.269 0 0);--brand:#70bffe;--primary:#4aacf3;--on-primary:#091c2f;
--up:#3ad198;--down:#fe8b83;--warm:#f0935a;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 "JetBrains Mono Variable","JetBrains Mono","Cascadia Mono",Consolas,"Hiragino Sans","Noto Sans JP",ui-monospace,monospace}
a{color:var(--brand)}
.shell{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:100vh}
.side{background:var(--sidebar);border-right:1px solid var(--line);padding:16px;display:flex;flex-direction:column;gap:4px;position:sticky;top:0;height:100vh;overflow:auto}
.logo{display:block;font-size:20px;font-weight:500;color:var(--brand);text-decoration:none;white-space:nowrap;margin:8px 0 20px;letter-spacing:-.2px}
.group{font-size:12px;color:color-mix(in oklab,var(--fg) 70%,transparent);height:32px;display:flex;align-items:center;padding:0 8px;margin-top:8px}
.side hr{border:0;border-top:1px solid var(--line);margin:8px 0;width:100%}
.item{display:flex;align-items:center;gap:8px;height:32px;padding:8px;font-size:12px;color:var(--fg);text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item:hover,.item[aria-current="page"]{background:var(--accent)}.item[aria-current="page"]{font-weight:500}
.item svg{width:16px;height:16px;flex:none;fill:currentColor}
.item:focus-visible,.logo:focus-visible,.btn:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
.main{min-width:0;display:flex;flex-direction:column}
.top{height:60px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px;padding:0 24px;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden}
.top b{color:var(--fg);font-weight:400;overflow:hidden;text-overflow:ellipsis}.top a{color:inherit;text-decoration:none}.top a:hover{color:var(--fg)}
.content{padding:24px;max-width:1160px;width:100%}
h1{font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.6px;margin:0}
.sub{font-size:14px;color:var(--muted);margin:6px 0 0}
h2{font-size:16px;font-weight:600;margin:0;letter-spacing:-.2px}h2 small{font-weight:400;font-size:12px;color:var(--muted);margin-left:8px}
h3{font-size:12px;color:var(--muted);font-weight:400;margin:20px 0 6px}
section{margin-top:28px}
.card{border:1px solid var(--line);background:var(--card);padding:16px}
.note,.empty{color:var(--muted);font-size:12px;margin:6px 0}
code{font:inherit;font-size:12px;background:var(--muted-bg);padding:2px 6px;word-break:break-all}
.btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;background:var(--primary);color:var(--on-primary);font-size:12px;font-weight:500;text-decoration:none;white-space:nowrap;border:0}
.btn:hover{filter:brightness(1.08)}
table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;font-weight:400}td{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;padding-left:10px}
tr{border-bottom:1px solid var(--line)}th,td{padding-top:7px;padding-bottom:7px}
.up{color:var(--up)}.down{color:var(--down)}.flat{color:var(--muted)}
@media(max-width:820px){
.shell{grid-template-columns:minmax(0,1fr)}
.side{position:static;height:auto;flex-direction:row;flex-wrap:wrap;align-items:center;gap:0 4px;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line)}
.logo{margin:0 12px 0 4px;font-size:16px}.group,.side hr{display:none}
.top{height:44px;padding:0 16px}.content{padding:16px}
}`;

// The small pages (login, messages): a centred card like the app's sign-in page.
const CARD_CSS = `
body{min-height:100vh;display:grid;place-items:center;background:var(--muted-bg)}
:root.dark body{background:var(--bg)}
.box{width:min(448px,calc(100vw - 32px));border:1px solid var(--line);background:var(--card);padding:40px 16px 32px}
.brand{display:block;text-align:center;font-size:34px;font-weight:500;letter-spacing:-.5px;color:var(--brand);text-decoration:none;margin:0 0 40px;white-space:nowrap}
@media(max-width:420px){.brand{font-size:26px}}
.box h1{font-size:20px;line-height:28px;font-weight:500;letter-spacing:-.2px}
.box p{font-size:12px;color:var(--muted);margin:8px 0 0}.box p.err{color:var(--down)}
form{display:grid;gap:16px;margin-top:20px}label{display:grid;gap:8px;font-size:12px}
input{font:inherit;font-size:12px;height:36px;width:100%;padding:0 12px;border:1px solid var(--line);background:transparent;color:inherit;border-radius:0}
input:focus-visible{outline:2px solid var(--primary);outline-offset:-1px}
button.btn{width:100%;justify-content:center;cursor:pointer;font-family:inherit}
.actions{margin-top:24px;display:flex;gap:8px}`;

/** A centred card: the frame for the login page and for short messages. */
function cardPage({ status = 200, title, fontBase = "", home = "", inner }) {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)} - Kusabist Insight</title>
<script>${THEME_SCRIPT}</script>
<style>${SHELL_CSS.replace("__FONT__", `${fontBase}${FONT_PATH}`)}${CARD_CSS}</style></head>
<body><main class="box"><a class="brand" href="${home}">Kusabist Insight</a>
<h1>${esc(title)}</h1>
${inner}
</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "x-frame-options": "DENY",
    },
  });
}

/** A short message with a way back to the app (text is trusted markup-free text). */
export function messagePage({ status, title, text, fontBase = "" }) {
  return cardPage({
    status,
    title,
    fontBase,
    home: "/",
    inner: `<p>${esc(text)}</p><div class="actions"><a class="btn" href="/">Kusabist Insight に戻る</a></div>`,
  });
}

/** The passphrase form of an add-on's own (workers.dev) address. */
export function loginPage({ label, failed = false, fontBase = "" }) {
  return cardPage({
    status: failed ? 401 : 200,
    title: `${label}にサインイン`,
    fontBase,
    inner: `<p>合言葉を入れると、このブラウザで 30 日間開けます。</p>
${failed ? '<p class="err" role="alert">合言葉が違います。</p>' : ""}
<form method="post" action="/login">
<input type="text" name="username" value="kusabist-insight-addon" autocomplete="username" hidden>
<label>合言葉<input type="password" name="password" autocomplete="current-password" required autofocus></label>
<button class="btn" type="submit">サインイン</button>
</form>`,
  });
}

const svg = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const BACK_ICON = '<path d="M7.828 11H20v2H7.828l5.364 5.364-1.414 1.414L4 12l7.778-7.778 1.414 1.414L7.828 11Z"/>';
const LIST_ICON = '<path d="M8 4h13v2H8V4ZM3 3.5h3v3H3v-3Zm0 7h3v3H3v-3Zm0 7h3v3H3v-3ZM8 11h13v2H8v-2Zm0 7h13v2H8v-2Z"/>';
const EXIT_ICON = '<path d="M5 22a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3h-2V4H6v16h12v-2h2v3a1 1 0 0 1-1 1H5Zm13-6v-3h-7v-2h7V8l5 4-5 4Z"/>';

/**
 * A whole page.
 *   current  the add-on's base path ("/addons/heatmap/")
 *   sso      true under the app's host: links to the app and the other add-ons
 *   site     the site the page is about, or null for the list of all sites
 *   fontBase where this Worker answers FONT_PATH ("" or the add-on's prefix)
 *   logout   outside the app's host: whether this Worker has a /logout to offer
 *   admin    true when the visitor is an administrator: also links the pages marked `admin`
 */
export function shellPage({ current, sso, site = null, fontBase = "", logout = false, admin = false, heading, lead = "", body, css = "" }) {
  const self = ADDON_PAGES.find((page) => page.base === current);
  const items = [];
  if (sso) {
    items.push(`<a class="item" href="/">${svg(BACK_ICON)}<span>Kusabist Insight へ戻る</span></a>`, "<hr>", '<div class="group">アドオン</div>');
    for (const page of ADDON_PAGES) {
      if (page.admin && !admin) continue;
      items.push(
        `<a class="item" href="${site ? sitePath(page.base, site) : page.base}"${page.base === current ? ' aria-current="page"' : ""}>${svg(page.icon)}<span>${page.label}</span></a>`,
      );
    }
    if (site) items.push("<hr>", `<a class="item" href="${current}">${svg(LIST_ICON)}<span>すべてのサイト</span></a>`);
  } else {
    items.push('<div class="group">アドオン</div>', `<a class="item" href="" aria-current="page">${svg(self.icon)}<span>${self.label}</span></a>`);
    if (logout) items.push("<hr>", `<a class="item" href="/logout">${svg(EXIT_ICON)}<span>ログアウト</span></a>`);
  }
  const crumbs = [`<span>アドオン</span>`, site ? `<a href="${sso ? current : ""}">${self.label}</a>` : `<b>${self.label}</b>`];
  if (site) crumbs.push(`<b>${esc(site.name)}</b>`);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(heading)} - Kusabist Insight</title>
<script>${THEME_SCRIPT}</script>
<style>${SHELL_CSS.replace("__FONT__", `${fontBase}${FONT_PATH}`)}${css}</style></head>
<body><div class="shell">
<nav class="side" aria-label="Kusabist Insight"><a class="logo" href="${sso ? "/" : ""}">Kusabist Insight</a>${items.join("")}</nav>
<div class="main"><div class="top">${crumbs.join('<span aria-hidden="true">›</span>')}</div>
<main class="content"><h1>${esc(heading)}</h1>${lead ? `<p class="sub">${lead}</p>` : ""}
${body}
</main></div></div></body></html>`;
}
