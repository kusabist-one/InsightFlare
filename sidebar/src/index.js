/**
 * Which pages the app's sidebar lists, chosen per site.
 *
 * Whoever may change a site's settings in the app ticks the pages it should show. The app's sidebar asks
 * this Worker which ones to leave out and drops them (the Kusabist change in
 * src/components/dashboard/shell/dashboard-shell.tsx on the production branch).
 *
 * This only tidies the menu. A page left out still opens from its URL, so it
 * is not a way to keep anyone from seeing data.
 *
 * Everything is served under SSO_HOST + SSO_PREFIX, behind the app's login:
 *   GET  /api/hidden?team=<slug>&site=<slug>   anyone who may see the site
 *   GET  /                                     the sites this person manages
 *   GET  /<team>/<site>                        the form, for someone who manages the site
 *   POST /<team>/<site>                        save, likewise
 * "Manages" is the app's rule for site settings: administrators, and the owner
 * and admins of the site's team (canManage in shared/sso.js).
 * On workers.dev only /health answers.
 *
 * Bindings: SETTINGS (KV), INSIGHT (the app, for the login check)
 * Vars:     SSO_HOST, SSO_PREFIX
 */
import { FONT_PATH, esc, fontResponse, shellPage, sitePath } from "../../shared/shell.js";
import { findSite, scopedSite, ssoMessage, ssoRequest } from "../../shared/sso.js";

const BASE = "/addons/sidebar/";

/**
 * The pages that can be left out, in the sidebar's order. The keys are the
 * app's own names for its pages (AnalyticsNavKey), plus the two add-on links.
 * "overview" and "settings" are not here: they always show, so that a site can
 * always be opened and its menu put back.
 */
export const ITEMS = [
  { key: "realtime", label: "リアルタイム", note: "いまオンラインの訪問者と、直近の動き" },
  { key: "pages", label: "ページ", note: "よく見られたパスと、その推移" },
  { key: "referrers", label: "参照元", note: "どこから流入したか" },
  { key: "campaigns", label: "キャンペーン", note: "UTM 付きリンクごとの効果。UTM を使っていなければ空です" },
  { key: "sessions", label: "セッション", note: "1 回の訪問ごとの詳細" },
  { key: "visitors", label: "訪問者", note: "訪問者ごとの内訳" },
  { key: "events", label: "イベント", note: "カスタムイベントの記録。サイトに実装していなければ空です" },
  { key: "funnels", label: "ファネル", note: "複数ステップのコンバージョン。定義していなければ空です" },
  { key: "goals", label: "目標", note: "登録した条件のコンバージョン率。登録していなければ空です" },
  { key: "retention", label: "リテンション", note: "初回訪問の時期ごとの再訪の割合" },
  { key: "geo", label: "地域", note: "国や地域ごとのトラフィック" },
  { key: "devices", label: "デバイス", note: "デバイス種別、OS、画面サイズ" },
  { key: "browsers", label: "ブラウザー", note: "ブラウザーとバージョンの割合" },
  { key: "performance", label: "パフォーマンス", note: "実際の訪問者の表示速度" },
  { key: "heatmap", label: "ヒートマップ", note: "アドオン。タグを入れていなければ空です", addon: true },
  { key: "weeklyReport", label: "週次レポート", note: "アドオン。週に一度の数字のまとめ", addon: true },
];
const KEYS = new Set(ITEMS.map((item) => item.key));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (env.SSO_HOST && url.hostname === env.SSO_HOST) {
      if (url.pathname === `${env.SSO_PREFIX}${FONT_PATH}`) return fontResponse();
      return ssoRequest(request, env, url, (path, access) => route(request, env, url, path, access), { write: true });
    }
    if (url.pathname === "/health") return json({ ok: true });
    return new Response("Not found", { status: 404 });
  },
};

async function route(request, env, url, path, access) {
  const reading = request.method !== "POST";
  if (path === "/api/hidden") {
    if (!reading) return new Response("Method not allowed", { status: 405 });
    const site = findSite(access, url.searchParams.get("team") || "", url.searchParams.get("site") || "");
    // A site this person may not see looks the same as one that does not exist.
    if (!site) return json({ error: "not_found" }, 404);
    return json({ hidden: await hiddenOf(env, site.id) });
  }
  const forbidden = () =>
    ssoMessage(env, 403, "このページは開けません", "メニューの表示を決められるのは、チームのオーナーと管理者です。");
  if (path === "/") {
    if (!access.sites.some((site) => site.canManage)) return forbidden();
    if (!reading) return new Response("Method not allowed", { status: 405 });
    return htmlPage(await renderList(env, access));
  }
  const site = scopedSite(path, access);
  if (site === undefined) return new Response("Not found", { status: 404 });
  if (site === null) {
    return ssoMessage(env, 404, "サイトが見つかりません", "URL のチーム名とサイト名を確かめてください。このアカウントで見られないサイトも、ここに出ます。");
  }
  if (!site.canManage) return forbidden();
  if (reading) return htmlPage(await renderForm(env, access, site, url.searchParams.get("saved") === "1"));
  const form = await request.formData().catch(() => null);
  if (!form) return new Response("Bad request", { status: 400 });
  await saveHidden(env, site.id, hiddenFromShown(form.getAll("show")));
  return new Response(null, { status: 303, headers: { location: `${sitePath(BASE, site)}?saved=1`, "cache-control": "no-store" } });
}

// ── Helpers ──────────────────────────────────────────────────────────────

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" },
  });
}

function htmlPage(html) {
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "same-origin",
      "x-frame-options": "DENY",
    },
  });
}

// ── Storage ──────────────────────────────────────────────────────────────
//
// One KV entry per site that leaves something out: "site:<id>" → {"hidden":[…]}.
// A site without an entry shows everything.

const keyOf = (siteId) => `site:${siteId}`;

/** Known keys only, without repeats, in the sidebar's order. */
export function cleanHidden(value) {
  const given = new Set(Array.isArray(value) ? value : []);
  return ITEMS.map((item) => item.key).filter((key) => given.has(key));
}

/** The form sends what to show; what is stored is what to leave out. */
export function hiddenFromShown(shown) {
  const show = new Set(shown.filter((key) => KEYS.has(key)));
  return ITEMS.map((item) => item.key).filter((key) => !show.has(key));
}

export async function hiddenOf(env, siteId) {
  const stored = await env.SETTINGS.get(keyOf(siteId), "json").catch(() => null);
  return cleanHidden(stored?.hidden);
}

export async function saveHidden(env, siteId, hidden) {
  const clean = cleanHidden(hidden);
  if (clean.length === 0) return env.SETTINGS.delete(keyOf(siteId));
  return env.SETTINGS.put(keyOf(siteId), JSON.stringify({ hidden: clean, updatedAt: new Date().toISOString() }));
}

// ── Pages ────────────────────────────────────────────────────────────────

const PAGE_CSS = `
.sites{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:8px}
.site{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between}
.site span{color:var(--muted);font-size:12px}.site .name b{font-weight:600;font-size:14px;color:var(--fg)}
.site .name{display:grid;gap:2px;min-width:0}
fieldset{border:0;margin:20px 0 0;padding:0;min-width:0}legend{font-size:12px;color:var(--muted);padding:0;margin-bottom:6px}
.checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px}
.check{display:grid;grid-template-columns:16px minmax(0,1fr);gap:2px 10px;align-items:start;cursor:pointer;padding:12px}
.check input{grid-row:span 2;width:16px;height:16px;margin:3px 0 0;accent-color:var(--primary)}
.check b{font-weight:500;font-size:14px}.check small{color:var(--muted);font-size:12px;grid-column:2}
.check:has(input:focus-visible){outline:2px solid var(--primary);outline-offset:1px}
.check:has(input:not(:checked)) b{color:var(--muted);text-decoration:line-through}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:20px}
button{font:inherit;cursor:pointer}
button.plain{height:32px;padding:0 12px;font-size:12px;background:transparent;color:var(--fg);border:1px solid var(--line)}
button.plain:hover{background:var(--accent)}button:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
.saved{color:var(--up);font-size:12px;margin:14px 0 0}`;

async function renderList(env, access) {
  const sites = access.sites.filter((site) => site.canManage);
  const counts = await Promise.all(sites.map((site) => hiddenOf(env, site.id).then((hidden) => hidden.length)));
  const rows = sites
    .map(
      (site, index) => `<li class="site card"><span class="name"><b>${esc(site.name || site.domain)}</b><span>${esc(site.domain)}</span></span>
<span>${counts[index] ? `${counts[index]} 項目を非表示` : "すべて表示"}</span>
<a class="btn" href="${sitePath(BASE, site)}">表示する項目を選ぶ</a></li>`,
    )
    .join("");
  return shellPage({
    current: BASE,
    sso: true,
    admin: true,
    fontBase: env.SSO_PREFIX,
    heading: "メニューの表示",
    lead: "サイトごとに、サイドバーに並べるページを選びます。選んだ結果は、そのサイトを開くすべての人に同じように効きます。",
    css: PAGE_CSS,
    body: `<section>${
      rows ? `<ul class="sites">${rows}</ul>` : '<p class="empty">サイトがまだありません。</p>'
    }<p class="note">並ぶのは、自分がオーナーか管理者になっているチームのサイトです。</p></section>`,
  });
}

async function renderForm(env, access, site, saved) {
  const hidden = new Set(await hiddenOf(env, site.id));
  const check = (item) =>
    `<label class="check card"><input type="checkbox" name="show" value="${item.key}"${hidden.has(item.key) ? "" : " checked"}><b>${item.label}</b><small>${item.note}</small></label>`;
  const group = (legend, items) => `<fieldset><legend>${legend}</legend><div class="checks">${items.map(check).join("")}</div></fieldset>`;
  return shellPage({
    current: BASE,
    sso: true,
    admin: true,
    site,
    fontBase: env.SSO_PREFIX,
    heading: `${site.name || site.domain} のメニュー`,
    lead: "チェックを付けたページだけが、このサイトのサイドバーに並びます。「概要」と「設定」は、いつも並びます。",
    css: PAGE_CSS,
    body: `${saved ? '<p class="saved" role="status">保存しました。開いている画面には、読み込み直すと反映されます。</p>' : ""}
<form method="post" action="${sitePath(BASE, site)}">
${group("本体のページ", ITEMS.filter((item) => !item.addon))}
${group("アドオン", ITEMS.filter((item) => item.addon))}
<div class="bar"><button class="btn" type="submit">保存する</button>
<button class="plain" type="button" data-all="1">すべて選ぶ</button>
<button class="plain" type="button" data-all="0">すべて外す</button></div>
</form>
<p class="note">メニューから外しても、そのページは URL を直接開けば見られます。見せたくないデータを隠す方法にはなりません。</p>
<script>document.querySelectorAll("[data-all]").forEach(function(b){b.addEventListener("click",function(){document.querySelectorAll('input[name="show"]').forEach(function(i){i.checked=b.dataset.all==="1"})})})</script>`,
  });
}
