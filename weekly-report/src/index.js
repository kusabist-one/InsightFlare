/**
 * Weekly report for Kusabist Insight.
 *
 * Every Monday it reads last week's numbers for each site through the public
 * API (/api/v1, read-only key), works out the changes from the week before in
 * code, and asks Workers AI only to put those numbers into words. A comment
 * that contains a number the data does not contain is thrown away.
 *
 * SSO: under SSO_HOST + SSO_PREFIX the report page opens for whoever is logged
 * in to the app as an administrator (read only).
 *
 * A site with heatmaps (the heatmap add-on, linked to the site) also gets that
 * week's clicks and reading depth. A site without them gets the report as before.
 *
 * Each report also lists "改善の仮説": places where the last four weeks' numbers
 * match one of a few fixed patterns (see buildSuggestions). Code finds them and
 * writes them from templates; the AI is not asked for advice.
 *
 * Bindings: AI (Workers AI), REPORTS (KV), INSIGHT (the app, for the login check),
 *   HEATMAP (optional; the heatmap add-on's Summary entrypoint)
 * Vars: INSIGHT_BASE_URL, TIME_ZONE_OFFSET_HOURS, AI_MODEL, SSO_HOST, SSO_PREFIX
 * Secrets: INSIGHT_API_KEY (analytics:read + site:read), VIEW_TOKEN,
 *   INSIGHT_API_KEY_<NAME> (optional; one more key per extra team),
 *   WEBHOOK_URL (optional; several URLs separated by commas or line breaks),
 *   WEBHOOK_URL_<NAME> (optional; where the sites read with INSIGHT_API_KEY_<NAME> go),
 *   WEBHOOK_SECRET (optional; signs the generic JSON format)
 */
import { FONT_PATH, esc, fontResponse, messagePage, shellPage, sitePath } from "../../shared/shell.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_TTL_SECONDS = 400 * 24 * 60 * 60;
const SMALL_SAMPLE_VISITORS = 50;
const HEATMAP_PAGES = 8;
// Suggestions look at more than one week, so that a quiet week does not decide them.
const RECENT_WEEKS = 4;
// When a pattern counts as found. Below the minimum counts, nothing is said.
const SUGGEST = {
  maxItems: 5,
  heatViews: 100, // heatmap page views of a page, all window sizes together
  deviceViews: 50, // the same for one window size, when two sizes are compared
  dropPoints: 20, // readers lost within one tenth of the page, in points
  deviceGapPoints: 20, // "read to the middle" on phones below desktops, in points
  readEndPercent: 40, // "read to the end" at or above this …
  clicksPer100Views: 5, // … with fewer clicks than this
  ctaSessions: 20, // sessions with cta_click
  submitRatePercent: 10, // contact_submit sessions per cta_click session, below this
  bounceSessions: 100, // sessions in each of the two periods that are compared
  bouncePoints: 10, // bounce rate above the four weeks before, in points
};
const CHANNEL_NAMES = {
  direct: "直接", organic_search: "検索", social: "SNS", referral: "他サイトからのリンク", paid_search: "検索広告", paid_social: "SNS広告",
  display: "ディスプレイ広告", email: "メール", affiliate: "アフィリエイト", campaign: "キャンペーン", other: "その他",
};
// Pages nobody is expected to click on from.
const NO_CTA_EXPECTED = /privacy|terms|policy|legal|tokushoho|thanks|thank-you|complete/i;

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runAll(env, new Date()));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (env.SSO_HOST && url.hostname === env.SSO_HOST) {
      if (url.pathname === `${env.SSO_PREFIX}${FONT_PATH}`) return fontResponse();
      return ssoRequest(request, env, url, async (path, access) => {
        // Reports are stored under the app's site ids, so the app's answer filters them directly.
        const allowed = new Set(access.sites.map((site) => site.id));
        const reports = (await latestReports(env)).filter((report) => access.role === "admin" || allowed.has(report.siteId));
        if (path === "/") return htmlPage(renderPage(env, reports, true, access.sites));
        if (path === "/api/reports") return json(reports);
        const site = scopedSite(path, access);
        if (site) return htmlPage(renderPage(env, reports.filter((report) => report.siteId === site.id), true, access.sites, site));
        return site === null ? siteNotFound(env) : new Response("Not found", { status: 404 });
      });
    }
    if (url.pathname === "/health") return json({ ok: true });
    if (url.pathname === FONT_PATH) return fontResponse();
    if (!authorized(request, url, env)) {
      // A person opening the page is sent to the app's login and comes back to
      // the page under the app's host. A script gets a plain 401.
      if (request.method === "GET" && url.pathname === "/" && env.SSO_HOST) return toAppLogin(env, `${env.SSO_PREFIX}/`);
      return new Response("Unauthorized", { status: 401 });
    }
    if (request.method === "POST" && url.pathname === "/run") {
      const sample = url.searchParams.get("sample") === "1";
      const model = url.searchParams.get("model") || env.AI_MODEL;
      const notifySample = url.searchParams.get("notify") === "1";
      const team = url.searchParams.get("team") || "default";
      return json(await (sample ? runSample(env, model, notifySample, team) : runAll(env, new Date())));
    }
    if (request.method === "GET" && url.pathname === "/api/reports") {
      return json(await latestReports(env));
    }
    if (request.method === "GET" && url.pathname === "/") return htmlPage(renderPage(env, await latestReports(env), false));
    return new Response("Not found", { status: 404 });
  },
};

function authorized(request, url, env) {
  const expected = env.VIEW_TOKEN;
  if (!expected) return false;
  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ")
    ? header.slice(7)
    : url.searchParams.get("token") || "";
  return given.length === expected.length && given === expected;
}

function htmlPage(html) {
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "no-referrer",
    },
  });
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// ── SSO: the same pages under the app's host ─────────────────────────────
//
// On SSO_HOST the app's login cookie reaches this Worker. Nothing here is
// public: every request is checked with the app. Administrators see everything;
// other accounts see what belongs to the sites the app lets them see. Only
// reading is offered on this host.


/** The app's own rule for a site's name in its URLs (src/lib/dashboard/server.ts, getSiteSlug). */
export function siteSlugOf(site) {
  const slug = String(site.domain || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || String(site.id).slice(0, 8);
}

/**
 * "/<team>/<site>" → that site, if this person may see it. undefined: the path
 * is not a site path. null: no such site among the ones they may see.
 */
export function scopedSite(path, access) {
  const match = /^\/([A-Za-z0-9_-]{1,120})\/([A-Za-z0-9_-]{1,255})\/?$/.exec(path);
  if (!match) return undefined;
  return access.sites.find((site) => site.teamSlug === match[1] && site.slug === match[2]) || null;
}

function siteNotFound(env) {
  return ssoMessage(env, 404, "サイトが見つかりません", "URL のチーム名とサイト名を確かめてください。このアカウントで見られないサイトも、ここに出ます。");
}

const MAX_TEAMS = 20;

/**
 * Asks the app who the cookie belongs to and which sites that person may see.
 * role is "admin", "user", "anonymous" or "error"; sites are the app's own
 * answer, so team membership and per-member site limits apply here unchanged.
 */
export async function ssoAccess(request, env) {
  const none = (role) => ({ role, sites: [] });
  const cookie = request.headers.get("cookie");
  if (!cookie) return none("anonymous");
  if (!env.INSIGHT) return none("error");
  const ask = (path) =>
    env.INSIGHT.fetch(new Request(`https://${env.SSO_HOST}${path}`, { headers: { cookie, accept: "application/json" } }));
  try {
    const response = await ask("/api/private/session");
    if (response.status === 401 || response.status === 403) return none("anonymous");
    if (!response.ok) return none("error");
    const body = await response.json();
    const user = body?.ok === true ? body.data?.user : null;
    if (!user?.id) return none("anonymous");
    const role = user.systemRole === "admin" ? "admin" : "user";
    const teams = (Array.isArray(body.data.teams) ? body.data.teams : []).slice(0, MAX_TEAMS);
    const lists = await Promise.all(
      teams.map(async (team) => {
        const sites = await ask(`/api/private/admin/sites?teamId=${encodeURIComponent(team.id)}`);
        // No access to a team simply means none of its sites.
        if (sites.status === 401 || sites.status === 403) return [];
        if (!sites.ok) throw new Error("sites");
        const data = (await sites.json())?.data;
        return (Array.isArray(data) ? data : []).map((site) => ({ ...site, teamSlug: String(team.slug || "") }));
      }),
    );
    const sites = lists.flat().filter((site) => typeof site?.id === "string").map((site) => ({ id: site.id, name: String(site.name || ""), domain: String(site.domain || ""), teamSlug: site.teamSlug, slug: siteSlugOf(site) }));
    return { role, sites };
  } catch {
    return none("error");
  }
}

function ssoMessage(env, status, title, text) {
  return messagePage({ status, title, text, fontBase: env.SSO_PREFIX });
}

/**
 * Sends the visitor to the app's login page; the app returns them to `path`
 * (a path on the app's host) once they have signed in.
 */
function toAppLogin(env, path) {
  const location = `https://${env.SSO_HOST}/login?next=${encodeURIComponent(path)}`;
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

/** Runs `page(path, access)` for someone logged in to the app; everyone else gets sent away. */
async function ssoRequest(request, env, url, page) {
  const prefix = env.SSO_PREFIX;
  const rest = prefix && url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : null;
  if (rest === null || (rest && !rest.startsWith("/"))) return new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const access = await ssoAccess(request, env);
  const { role } = access;
  if (role === "anonymous") return toAppLogin(env, url.pathname);
  if (role === "error") {
    return ssoMessage(env, 503, "ログインを確かめられませんでした", "Kusabist Insight に問い合わせられませんでした。少し待って、開き直してください。");
  }
  if (rest === "") {
    return new Response(null, { status: 302, headers: { location: `${prefix}/`, "cache-control": "no-store" } });
  }
  return page(rest, access);
}

// ── Periods ──────────────────────────────────────────────────────────────

/** The last full Monday-to-Monday week in the site's time zone, and the one before. */
export function weekRanges(now, offsetHours) {
  const offsetMs = offsetHours * 60 * 60 * 1000;
  const local = new Date(now.getTime() + offsetMs);
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;
  const mondayLocal = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() - daysSinceMonday,
  );
  const end = mondayLocal - offsetMs;
  const start = end - 7 * DAY_MS;
  const prevStart = start - 7 * DAY_MS;
  const recentStart = end - RECENT_WEEKS * 7 * DAY_MS;
  const recentPrevStart = recentStart - RECENT_WEEKS * 7 * DAY_MS;
  const label = (ms) => new Date(ms + offsetMs).toISOString().slice(0, 10);
  return {
    // The weeks the suggestions are drawn from, ending with the report's week.
    recent: {
      current: { from: iso(recentStart), to: iso(end) },
      previous: { from: iso(recentPrevStart), to: iso(recentStart) },
      label: `${label(recentStart)} 〜 ${label(end - DAY_MS)}`,
      days: { from: label(recentStart), to: label(end - DAY_MS), previousFrom: label(recentPrevStart), previousTo: label(recentStart - DAY_MS) },
    },
    current: { from: iso(start), to: iso(end) },
    previous: { from: iso(prevStart), to: iso(start) },
    label: `${label(start)} 〜 ${label(end - DAY_MS)}`,
    previousLabel: `${label(prevStart)} 〜 ${label(start - DAY_MS)}`,
    weekStart: label(start),
    // The same two weeks as whole days (inclusive), for data kept per day.
    days: { from: label(start), to: label(end - DAY_MS), previousFrom: label(prevStart), previousTo: label(start - DAY_MS) },
  };
}

function iso(ms) {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

// ── Kusabist Insight API ─────────────────────────────────────────────────

/**
 * A key reads one team's sites, so each further team needs its own key. Every
 * secret named INSIGHT_API_KEY or INSIGHT_API_KEY_<NAME> is used; the label is
 * the name's suffix and is the only part of a key that is ever reported.
 */
export function apiKeys(env) {
  const keys = [];
  const seen = new Set();
  for (const name of Object.keys(env).sort()) {
    const match = /^INSIGHT_API_KEY(?:_(.+))?$/.exec(name);
    if (!match || typeof env[name] !== "string") continue;
    for (const key of env[name].split(/[\s,]+/).filter(Boolean)) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push({ label: match[1] || "default", key });
    }
  }
  return keys;
}

async function api(env, key, method, path, body) {
  const response = await fetch(`${env.INSIGHT_BASE_URL}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 200)}`);
  }
  return JSON.parse(text);
}

/** One batch request per site keeps the run well inside the subrequest limit. */
async function collect(env, key, site, ranges) {
  const base = `/api/v1/sites/${encodeURIComponent(site.id)}/analytics`;
  const range = (r) => ({ kind: "absolute", from: r.from, to: r.to });
  const both = (id, path, extra) => [
    { id: `${id}_cur`, method: "POST", path: `${base}/${path}`, body: { timeRange: range(ranges.current), ...extra } },
    { id: `${id}_prev`, method: "POST", path: `${base}/${path}`, body: { timeRange: range(ranges.previous), ...extra } },
  ];
  const requests = [
    ...both("overview", "overview", {}),
    ...both("channels", "channels", { limit: 8 }),
    ...both("pages", "pages", { page: { limit: 50 }, includeDetails: false }),
    ...both("events", "events/summary", {}),
    {
      id: "referrers_cur",
      method: "POST",
      path: `${base}/referrers`,
      body: {
        timeRange: range(ranges.current),
        sort: "visitors",
        direction: "desc",
        page: { limit: 8 },
        includeFullUrl: false,
      },
    },
    // For the suggestions. A "recent_" item that fails only leaves its suggestions out.
    { id: "recent_overview", method: "POST", path: `${base}/overview`, body: { timeRange: range(ranges.recent.current) } },
    { id: "recent_events", method: "POST", path: `${base}/events/summary`, body: { timeRange: range(ranges.recent.current) } },
    { id: "recent_overview_prev", method: "POST", path: `${base}/overview`, body: { timeRange: range(ranges.recent.previous) } },
    { id: "recent_channels", method: "POST", path: `${base}/channels`, body: { timeRange: range(ranges.recent.current), limit: 8 } },
    { id: "recent_channels_prev", method: "POST", path: `${base}/channels`, body: { timeRange: range(ranges.recent.previous), limit: 8 } },
  ];
  const result = await api(env, key, "POST", "/api/v1/batch", { requests, deadlineMs: 25000 });
  const byId = {};
  for (const item of result.data.responses) {
    if (item.status !== 200) {
      if (String(item.id).startsWith("recent_")) continue;
      throw new Error(`batch item ${item.id} -> ${item.status} ${JSON.stringify(item.body).slice(0, 200)}`);
    }
    byId[item.id] = item.body.data;
  }
  return byId;
}

/**
 * The site's heatmap numbers for the two weeks, or null when it has none. A
 * failure here only leaves the heatmap part out: the report does not depend on it.
 */
async function heatmapOf(env, site, days) {
  if (!env.HEATMAP) return null;
  try {
    return await env.HEATMAP.weekly({ siteId: site.id, ...days });
  } catch {
    return null;
  }
}

// ── Facts: every number in the report is computed here ───────────────────

export function changePercent(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function pair(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  return { current: cur, previous: prev, changePercent: changePercent(cur, prev) };
}

function joinRows(currentItems, previousItems, key, metric, limit) {
  const previous = new Map((previousItems || []).map((row) => [row[key], Number(row[metric]) || 0]));
  return (currentItems || []).slice(0, limit).map((row) => ({
    name: String(row[key] ?? ""),
    ...pair(row[metric], previous.get(row[key])),
  }));
}

/** The heatmap part of the facts; undefined when there is nothing to report. */
export function heatmapFacts(heat) {
  if (!heat || !(heat.views || heat.clicks || heat.previousViews || heat.previousClicks)) return undefined;
  return {
    views: pair(heat.views, heat.previousViews),
    clicks: pair(heat.clicks, heat.previousClicks),
    pages: (heat.pages || []).slice(0, HEATMAP_PAGES).map((row) => ({
      page: String(row.path ?? ""),
      views: pair(row.views, row.previousViews),
      clicks: pair(row.clicks, row.previousClicks),
      reachedHalfPercent: row.reachedHalfPercent ?? null,
      reachedEndPercent: row.reachedEndPercent ?? null,
    })),
  };
}

export function buildFacts(site, ranges, data, heat = null) {
  const cur = data.overview_cur || {};
  const prev = data.overview_prev || {};
  const rate = (value) => Math.round((Number(value) || 0) * 1000) / 10;
  return {
    site: { name: site.name, domain: site.domain },
    period: ranges.label,
    comparedWith: ranges.previousLabel,
    totals: {
      visitors: pair(cur.visitors, prev.visitors),
      sessions: pair(cur.sessions, prev.sessions),
      views: pair(cur.views, prev.views),
      bounceRatePercent: { current: rate(cur.bounceRate), previous: rate(prev.bounceRate) },
      avgDurationSeconds: {
        current: Math.round((Number(cur.avgDurationMs) || 0) / 1000),
        previous: Math.round((Number(prev.avgDurationMs) || 0) / 1000),
      },
    },
    channels: joinRows(data.channels_cur?.items, data.channels_prev?.items, "channel", "visitors", 8),
    pages: joinRows(data.pages_cur?.items, data.pages_prev?.items, "pathname", "views", 10),
    referrers: (data.referrers_cur?.items || []).slice(0, 8).map((row) => ({
      name: String(row.referrer ?? ""),
      visitors: Number(row.visitors) || 0,
    })),
    events: joinRows(
      data.events_cur?.cards?.event?.name,
      data.events_prev?.cards?.event?.name,
      "label",
      "sessions",
      8,
    ),
    smallSample: (Number(cur.visitors) || 0) < SMALL_SAMPLE_VISITORS,
    // Left out of the JSON when the site has no heatmap numbers.
    heatmap: heatmapFacts(heat),
  };
}

// ── Suggestions: fixed patterns, found and worded in code ────────────────

const percentOf = (part, whole) => Math.round((part / whole) * 1000) / 10;

/** The page's largest loss of readers within one tenth of its height, or null. */
function largestDrop(reach) {
  if (!Array.isArray(reach) || reach.length !== 10 || reach.some((value) => typeof value !== "number")) return null;
  let best = null;
  let before = 100;
  reach.forEach((after, index) => {
    if (!best || before - after > best.before - best.after) best = { index, before, after };
    before = after;
  });
  return best;
}

/**
 * What the last four weeks suggest looking at. `data` is the batch answer
 * (the "recent_" items) and `heat` the heatmap
 * add-on's answer for the same weeks; either may be missing. Every item is a
 * measured finding and a proposal that goes with its pattern: a hypothesis to
 * check, not a cause. undefined: there was nothing to look at.
 */
export function buildSuggestions(ranges, data, heat = null) {
  const overview = data.recent_overview;
  const events = data.recent_events?.cards?.event?.name;
  const pages = (heat?.pages || []).filter((page) => (Number(page.views) || 0) >= SUGGEST.heatViews);
  if (!overview && !events && !heat) return undefined;
  const found = { form: [], drop: [], bounce: [], device: [], unclicked: [] };

  // 1. The link to the form is pressed, but the form is rarely sent.
  const sessionsOf = (name) => Number((events || []).find((row) => row.label === name)?.sessions) || 0;
  const cta = sessionsOf("cta_click");
  const submit = sessionsOf("contact_submit");
  if (cta >= SUGGEST.ctaSessions && percentOf(submit, cta) < SUGGEST.submitRatePercent) {
    found.form.push({
      kind: "form",
      weight: cta,
      finding: `cta_click のあったセッション ${num(cta)} のうち、contact_submit まで進んだのは ${num(submit)}（${percentOf(submit, cta)}%）です。`,
      proposal: "フォームの欄の数と、エラーの出し方を見直します。",
    });
  }

  for (const page of pages) {
    const views = Number(page.views) || 0;
    // 2. Readers leave at one place on the page.
    const drop = largestDrop(page.reach);
    if (drop && drop.before - drop.after >= SUGGEST.dropPoints) {
      const where = drop.index === 9 ? "90% から最後まで" : `${drop.index * 10}% から ${(drop.index + 1) * 10}% まで`;
      found.drop.push({
        kind: "drop",
        page: page.path,
        weight: (drop.before - drop.after) * views,
        finding: `${page.path}：ページの ${where}のあいだで、読んでいる表示が ${drop.before}% から ${drop.after}% に減っています（表示 ${num(views)}）。`,
        proposal: "この位置の内容と、その前とのつながりを見直します。",
      });
    }
    // 3. Phones stop reading earlier than desktops.
    const mobile = page.devices?.mobile;
    const desktop = page.devices?.desktop;
    if (
      mobile?.views >= SUGGEST.deviceViews && desktop?.views >= SUGGEST.deviceViews &&
      typeof mobile.reachedHalfPercent === "number" && typeof desktop.reachedHalfPercent === "number" &&
      desktop.reachedHalfPercent - mobile.reachedHalfPercent >= SUGGEST.deviceGapPoints
    ) {
      found.device.push({
        kind: "device",
        page: page.path,
        weight: (desktop.reachedHalfPercent - mobile.reachedHalfPercent) * mobile.views,
        finding: `${page.path}：半分まで読まれた割合が、スマートフォンでは ${mobile.reachedHalfPercent}%（表示 ${num(mobile.views)}）、パソコンでは ${desktop.reachedHalfPercent}%（表示 ${num(desktop.views)}）です。`,
        proposal: "スマートフォンでの冒頭の長さと、画像の大きさを見直します。",
      });
    }
    // 4. Read to the end, and then nothing is pressed.
    const clicks = Number(page.clicks) || 0;
    if (
      typeof page.reachedEndPercent === "number" && page.reachedEndPercent >= SUGGEST.readEndPercent &&
      (clicks / views) * 100 < SUGGEST.clicksPer100Views && !NO_CTA_EXPECTED.test(page.path)
    ) {
      found.unclicked.push({
        kind: "unclicked",
        page: page.path,
        weight: page.reachedEndPercent * views,
        finding: `${page.path}：表示の ${page.reachedEndPercent}% が最後まで読まれていますが、クリックは表示 ${num(views)} に対して ${num(clicks)} です。`,
        proposal: "ページの終わりに、次に進むリンク（問い合わせなど）を置きます。",
      });
    }
  }

  // 5. More sessions end after one page than in the four weeks before.
  // The level alone says little (a one-page site is all bounces), so only a rise counts.
  const before = data.recent_overview_prev;
  const sessions = Number(overview?.sessions) || 0;
  if (before && sessions >= SUGGEST.bounceSessions && (Number(before.sessions) || 0) >= SUGGEST.bounceSessions) {
    const now = percentOf(Number(overview.bounceRate) || 0, 1);
    const then = percentOf(Number(before.bounceRate) || 0, 1);
    if (now - then >= SUGGEST.bouncePoints) {
      const earlier = new Map((data.recent_channels_prev?.items || []).map((row) => [row.channel, Number(row.visitors) || 0]));
      const grown = (data.recent_channels?.items || [])
        .map((row) => ({ channel: row.channel, now: Number(row.visitors) || 0, then: earlier.get(row.channel) || 0 }))
        .sort((x, y) => y.now - y.then - (x.now - x.then))[0];
      const source = grown && grown.now > grown.then
        ? `訪問者がいちばん増えた流入は「${CHANNEL_NAMES[grown.channel] || grown.channel}」（${num(grown.then)} から ${num(grown.now)}）です。`
        : "";
      found.bounce.push({
        kind: "bounce",
        weight: (now - then) * sessions,
        finding: `直帰率が、その前の${RECENT_WEEKS}週間の ${then}% から ${now}% に上がっています（セッション ${num(sessions)}）。${source}`,
        proposal: "流入元の文言と、入口のページの冒頭が合っているかを見直します。",
      });
    }
  }

  // One of each kind first, the strongest of its kind; then the runners-up.
  const lists = ["form", "drop", "bounce", "device", "unclicked"].map((kind) => found[kind].sort((a, b) => b.weight - a.weight));
  const items = [];
  for (let round = 0; items.length < SUGGEST.maxItems && lists.some((list) => list.length > round); round += 1) {
    for (const list of lists) {
      if (list[round] && items.length < SUGGEST.maxItems) items.push(list[round]);
    }
  }
  return { period: ranges.recent.label, weeks: RECENT_WEEKS, items: items.map(({ weight, ...item }) => item) };
}

// ── Workers AI: wording only ─────────────────────────────────────────────

const SYSTEM_PROMPT = `あなたは、ウェブサイトのアクセス解析の週次レポートに、短い所見を書く担当です。
次のきまりを守ってください。
- 渡されたデータにある数字だけを使う。計算しなおさない。データにない数字は書かない。
- 「- 」で始まる箇条書きを3〜5行。1行は80字まで。です・ます調の日本語。
- 変化の大きいものから書く。前の週との比較は、changePercent の値をそのまま使う（null は前の週が0という意味なので、割合は書かず「前の週はなかった」と書く）。
- events に contact_submit があれば、問い合わせの数として必ず触れる。
- smallSample が true のときは、最初の行で、数が少ないので割合の変化は参考ていどだと断る。
- 指標や流入の種類は日本語で書く（visitors=訪問者、sessions=セッション、views=表示回数、organic_search=検索、direct=直接、social=SNS、referral=他サイトからのリンク）。ページのパスとイベント名は、そのまま書く。
- heatmap があるときは、1行だけ、ヒートマップの数字に触れる。表示の多いページの reachedEndPercent か、clicks の変化を書く。reachedEndPercent が null のページには触れない。項目の名前は日本語で書き、英語の名前は書かない（reachedEndPercent=最後まで読まれた割合、reachedHalfPercent=半分まで読まれた割合、clicks=クリック）。heatmap の views は、ヒートマップのタグが数えた表示回数で、totals の views とは数え方が違うので、2つを比べたり足したりしない。
- 原因の推測や助言は書かない。最後の1行だけ、次に確かめるとよい点を1つ挙げてよい。
- 箇条書きのほかには、前置きも見出しも書かない。`;

async function describe(env, facts, model) {
  const output = await env.AI.run(model, {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify(facts) },
    ],
    // The task is wording, not reasoning: thinking only spends the token budget.
    chat_template_kwargs: { enable_thinking: false },
    max_tokens: 1200,
    temperature: 0.2,
  });
  const choice = output?.choices?.[0];
  const text = output?.response ?? choice?.message?.content ?? "";
  if (!String(text).trim()) {
    throw new Error(
      `empty answer (finish_reason=${choice?.finish_reason ?? "?"}, usage=${JSON.stringify(output?.usage ?? null)})`,
    );
  }
  return String(text).trim();
}

/** Every number the model may mention: the facts themselves, as it would print them. */
export function allowedNumbers(facts) {
  const allowed = new Set();
  const add = (n) => {
    if (typeof n !== "number" || !Number.isFinite(n)) return;
    const abs = Math.abs(n);
    allowed.add(String(abs));
    allowed.add(abs.toFixed(1));
    if (Number.isInteger(abs)) allowed.add(String(abs));
  };
  const walk = (value) => {
    if (typeof value === "number") add(value);
    else if (typeof value === "string") {
      for (const match of value.match(/\d+(?:\.\d+)?/g) || []) allowed.add(String(Number(match)));
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(facts);
  return allowed;
}

/** Numbers in the text that are not in the data. Small counts ("3つ", "1週間") are let through. */
export function unsupportedNumbers(text, facts) {
  const allowed = allowedNumbers(facts);
  const found = text.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) || [];
  return [...new Set(found)].filter((raw) => {
    const n = Number(raw);
    if (Number.isInteger(n) && n <= 7) return false;
    return !allowed.has(String(n)) && !allowed.has(n.toFixed(1));
  });
}

async function comment(env, facts, model = env.AI_MODEL) {
  // Nothing to put into words: do not ask the model to comment on zeros.
  if (!facts.totals.views.current && !facts.totals.views.previous) {
    return { text: null, note: "この週と前の週には、アクセスの記録がありません。" };
  }
  try {
    const text = await describe(env, facts, model);
    const bad = unsupportedNumbers(text, facts);
    if (bad.length > 0) {
      return {
        text: null,
        note: `AI の文章に、データにない数字（${bad.join("、")}）が含まれていたため、表示していません。`,
      };
    }
    return { text, note: null };
  } catch (error) {
    return { text: null, note: `AI の呼び出しに失敗しました：${String(error?.message || error).slice(0, 200)}` };
  }
}

// ── Run ──────────────────────────────────────────────────────────────────

async function saveReport(env, siteId, weekStart, report) {
  const body = JSON.stringify(report);
  await env.REPORTS.put(`report:${siteId}:${weekStart}`, body, { expirationTtl: REPORT_TTL_SECONDS });
  await env.REPORTS.put(`latest:${siteId}`, body);
}

async function runAll(env, now) {
  const keys = apiKeys(env);
  if (keys.length === 0) {
    return { ok: false, error: "INSIGHT_API_KEY is not set (wrangler secret put INSIGHT_API_KEY)" };
  }
  const ranges = weekRanges(now, Number(env.TIME_ZONE_OFFSET_HOURS || 9));
  // One key failing (revoked, expired) must not stop the other teams' reports.
  const sites = [];
  const results = [];
  const seen = new Set();
  for (const { label, key } of keys) {
    try {
      for (const site of (await api(env, key, "GET", "/api/v1/sites")).data.items) {
        if (seen.has(site.id)) continue;
        seen.add(site.id);
        sites.push({ site, key, label });
      }
    } catch (error) {
      results.push({ key: label, ok: false, error: String(error?.message || error).slice(0, 300) });
    }
  }
  for (const { site, key, label } of sites) {
    try {
      const data = await collect(env, key, site, ranges);
      const facts = buildFacts(site, ranges, data, await heatmapOf(env, site, ranges.days));
      const ai = await comment(env, facts);
      const report = {
        siteId: site.id,
        generatedAt: now.toISOString(),
        model: env.AI_MODEL,
        facts,
        comment: ai.text,
        commentNote: ai.note,
        // Kept outside `facts`: the AI is not shown them and does not comment on them.
        suggestions: buildSuggestions(ranges, data, await heatmapOf(env, site, ranges.recent.days)),
      };
      await saveReport(env, site.id, ranges.weekStart, report);
      const webhooks = await notify(env, report, label);
      results.push({ site: site.name, key: label, ok: true, comment: Boolean(ai.text), note: ai.note, heatmap: Boolean(facts.heatmap), suggestions: report.suggestions?.items.length ?? null, webhooks });
    } catch (error) {
      results.push({ site: site.name, key: label, ok: false, error: String(error?.message || error).slice(0, 300) });
    }
  }
  return { ok: results.every((r) => r.ok), period: ranges.label, sites: results };
}

/** Self-test with made-up numbers: exercises Workers AI, the number check and the page, not the API. */
async function runSample(env, model, sendWebhook = false, team = "default") {
  const ranges = weekRanges(new Date(), Number(env.TIME_ZONE_OFFSET_HOURS || 9));
  const site = { id: "sample", name: "サンプル（架空の数字）", domain: "example.com" };
  const data = {
    overview_cur: { visitors: 412, sessions: 536, views: 1284, bounceRate: 0.47, avgDurationMs: 73000 },
    overview_prev: { visitors: 305, sessions: 389, views: 902, bounceRate: 0.52, avgDurationMs: 61000 },
    channels_cur: { items: [{ channel: "organic_search", visitors: 188 }, { channel: "direct", visitors: 121 }, { channel: "social", visitors: 74 }, { channel: "referral", visitors: 29 }] },
    channels_prev: { items: [{ channel: "organic_search", visitors: 171 }, { channel: "direct", visitors: 98 }, { channel: "social", visitors: 21 }, { channel: "referral", visitors: 15 }] },
    pages_cur: { items: [{ pathname: "/", views: 601 }, { pathname: "/news/why-kusabi", views: 322 }, { pathname: "/privacy", views: 44 }] },
    pages_prev: { items: [{ pathname: "/", views: 540 }, { pathname: "/news/why-kusabi", views: 96 }, { pathname: "/privacy", views: 38 }] },
    referrers_cur: { items: [{ referrer: "google.com", visitors: 180 }, { referrer: "x.com", visitors: 66 }] },
    events_cur: { cards: { event: { name: [{ label: "cta_click", sessions: 58 }, { label: "contact_submit", sessions: 9 }] } } },
    events_prev: { cards: { event: { name: [{ label: "cta_click", sessions: 41 }, { label: "contact_submit", sessions: 4 }] } } },
    recent_overview: { visitors: 1496, sessions: 1904, views: 4410, bounceRate: 0.49 },
    recent_events: { cards: { event: { name: [{ label: "cta_click", sessions: 186 }, { label: "contact_submit", sessions: 14 }] } } },
    recent_overview_prev: { visitors: 1120, sessions: 1433, views: 3608, bounceRate: 0.37 },
    recent_channels: { items: [{ channel: "organic_search", visitors: 640 }, { channel: "social", visitors: 498 }, { channel: "direct", visitors: 358 }] },
    recent_channels_prev: { items: [{ channel: "organic_search", visitors: 611 }, { channel: "direct", visitors: 340 }, { channel: "social", visitors: 169 }] },
  };
  const recentHeat = {
    pages: [
      { path: "/", views: 2040, clicks: 760, reachedHalfPercent: 47, reachedEndPercent: 29, reach: [91, 84, 79, 51, 47, 43, 39, 35, 31, 29], devices: { mobile: { views: 1310, reachedHalfPercent: 38, reachedEndPercent: 21 }, desktop: { views: 690, reachedHalfPercent: 64, reachedEndPercent: 43 } } },
      { path: "/news/why-kusabi", views: 880, clicks: 31, reachedHalfPercent: 77, reachedEndPercent: 52, reach: [96, 93, 89, 84, 77, 70, 64, 59, 55, 52], devices: { mobile: { views: 540, reachedHalfPercent: 75, reachedEndPercent: 50 }, desktop: { views: 320, reachedHalfPercent: 80, reachedEndPercent: 55 } } },
    ],
  };
  const facts = buildFacts(site, ranges, data, {
    views: 1190, previousViews: 844, clicks: 356, previousClicks: 251,
    pages: [
      { path: "/", views: 566, previousViews: 508, clicks: 214, previousClicks: 172, reachedHalfPercent: 62, reachedEndPercent: 31 },
      { path: "/news/why-kusabi", views: 301, previousViews: 88, clicks: 97, previousClicks: 43, reachedHalfPercent: 78, reachedEndPercent: 54 },
      { path: "/privacy", views: 40, previousViews: 35, clicks: 6, previousClicks: 8, reachedHalfPercent: 45, reachedEndPercent: 22 },
    ],
  });
  const ai = await comment(env, facts, model);
  const report = { siteId: "sample", generatedAt: new Date().toISOString(), model, facts, comment: ai.text, commentNote: ai.note, suggestions: buildSuggestions(ranges, data, recentHeat) };
  await env.REPORTS.put("latest:sample", JSON.stringify(report), { expirationTtl: DAY_MS / 1000 });
  const webhooks = sendWebhook ? await notify(env, report, team) : undefined;
  return { ok: true, sample: true, model, comment: ai.text, note: ai.note, suggestions: report.suggestions?.items ?? null, webhooks };
}

// ── Webhook ──────────────────────────────────────────────────────────────

const signed = (p) => (p === null || p === undefined ? "前週なし" : `${p > 0 ? "+" : ""}${p}%`);

const WEBHOOK_SUGGESTIONS = 3;

/** The report as a short message. `bold` wraps the title in the receiver's markup. */
export function reportText(report, bold = (s) => s) {
  const f = report.facts;
  const t = f.totals;
  const n = (v) => Number(v || 0).toLocaleString("ja-JP");
  const lines = [
    bold(`週次レポート：${f.site.name}（${f.site.domain}）`),
    `${f.period}（前の週との比較）`,
    `訪問者 ${n(t.visitors.current)}（${signed(t.visitors.changePercent)}） / セッション ${n(t.sessions.current)}（${signed(t.sessions.changePercent)}） / 表示回数 ${n(t.views.current)}（${signed(t.views.changePercent)}）`,
    `直帰率 ${t.bounceRatePercent.current}%（前週 ${t.bounceRatePercent.previous}%） / 平均滞在 ${n(t.avgDurationSeconds.current)}秒（前週 ${n(t.avgDurationSeconds.previous)}秒）`,
  ];
  if (f.heatmap) {
    const h = f.heatmap;
    lines.push(`ヒートマップ：表示 ${n(h.views.current)}（${signed(h.views.changePercent)}） / クリック ${n(h.clicks.current)}（${signed(h.clicks.changePercent)}）`);
    const read = h.pages.filter((row) => row.reachedEndPercent !== null).slice(0, 3);
    if (read.length) lines.push(`最後まで読まれた割合：${read.map((row) => `${row.page} ${row.reachedEndPercent}%`).join(" / ")}`);
  }
  if (report.comment) {
    lines.push("");
    for (const line of report.comment.split("\n")) {
      const body = line.replace(/^\s*[-・*]\s*/, "").trim();
      if (body) lines.push(`・${body}`);
    }
    lines.push("（所見は AI が書きました。数字は集計した値です。）");
  } else if (report.commentNote) {
    lines.push("", report.commentNote);
  }
  const ideas = (report.suggestions?.items || []).slice(0, WEBHOOK_SUGGESTIONS);
  if (ideas.length) {
    lines.push("", `改善の仮説（直近${report.suggestions.weeks}週間の数字から。原因は確かめていません）`);
    ideas.forEach((item, index) => lines.push(`${index + 1}. ${item.finding} → ${item.proposal}`));
  }
  return lines.join("\n");
}

/** Slack and Discord get their own message shape; anything else gets the whole report as JSON. */
export function webhookPayload(target, report) {
  let host = "";
  try {
    host = new URL(target).hostname;
  } catch {
    return null;
  }
  if (host === "hooks.slack.com") {
    return { kind: "slack", body: { text: reportText(report, (s) => `*${s}*`) } };
  }
  if (host === "discord.com" || host === "discordapp.com") {
    return { kind: "discord", body: { content: reportText(report, (s) => `**${s}**`).slice(0, 2000) } };
  }
  return { kind: "json", body: { type: "weekly_report", text: reportText(report), report } };
}

async function hmacHex(secret, message) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Where a team's reports go: WEBHOOK_URL_<NAME> when that team has one,
 * otherwise WEBHOOK_URL. A team with its own destination is not also sent to
 * the shared one, so that one client's numbers never reach another's channel.
 */
export function webhookTargets(env, label = "default") {
  const own = label === "default" ? "" : String(env[`WEBHOOK_URL_${label}`] || "");
  const split = (value) => String(value || "").split(/[\s,]+/).filter(Boolean);
  return split(own).length > 0 ? { to: label, urls: split(own) } : { to: "default", urls: split(env.WEBHOOK_URL) };
}

/** Sends the report to the team's webhooks. A failed delivery is reported, never thrown: the report is already saved. */
export async function notify(env, report, label = "default") {
  const { to, urls: targets } = webhookTargets(env, label);
  const results = [];
  for (const target of targets) {
    const payload = webhookPayload(target, report);
    if (!payload) {
      results.push({ to, ok: false, error: "WEBHOOK_URL に URL として読めない値があります。" });
      continue;
    }
    try {
      const body = JSON.stringify(payload.body);
      const headers = { "content-type": "application/json; charset=utf-8", "user-agent": "insight-weekly-report" };
      if (payload.kind === "json" && env.WEBHOOK_SECRET) {
        headers["x-insight-signature"] = `sha256=${await hmacHex(env.WEBHOOK_SECRET, body)}`;
      }
      const response = await fetch(target, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
      // The URL itself is a credential, so only the kind and the status are reported.
      results.push({ to, kind: payload.kind, ok: response.ok, status: response.status });
    } catch (error) {
      results.push({ to, kind: payload.kind, ok: false, error: String(error?.name || "error") });
    }
  }
  return results;
}

async function latestReports(env) {
  const list = await env.REPORTS.list({ prefix: "latest:" });
  const reports = await Promise.all(list.keys.map((key) => env.REPORTS.get(key.name, "json")));
  return reports
    .filter(Boolean)
    .sort((a, b) => (b.facts.totals.visitors.current || 0) - (a.facts.totals.visitors.current || 0));
}

// ── Page ─────────────────────────────────────────────────────────────────


const num = (n) => Number(n || 0).toLocaleString("ja-JP");

function change(p) {
  if (p === null || p === undefined) return '<span class="flat">前週なし</span>';
  if (p === 0) return '<span class="flat">±0%</span>';
  return `<span class="${p > 0 ? "up" : "down"}">${p > 0 ? "+" : ""}${p}%</span>`;
}

function rows(items, unit) {
  if (!items.length) return '<p class="empty">データがありません。</p>';
  return `<table><tbody>${items
    .map(
      (row) =>
        `<tr><th>${esc(row.name || "（なし）")}</th><td>${num(row.current ?? row.visitors)}${unit}</td><td>${
          "changePercent" in row ? change(row.changePercent) : ""
        }</td></tr>`,
    )
    .join("")}</tbody></table>`;
}

/** Clicks and reading depth per page; nothing for a report without heatmap numbers. */
function heatmapSection(heat) {
  if (!heat) return "";
  const percent = (value) => (value === null || value === undefined ? '<span class="flat">—</span>' : `${value}%`);
  const body = heat.pages
    .map(
      (row) =>
        `<tr><th>${esc(row.page)}</th><td>${num(row.views.current)} ${change(row.views.changePercent)}</td><td>${num(row.clicks.current)} ${change(row.clicks.changePercent)}</td><td>${percent(row.reachedHalfPercent)}</td><td>${percent(row.reachedEndPercent)}</td></tr>`,
    )
    .join("");
  return `<h3>ヒートマップ（表示 ${num(heat.views.current)} ${change(heat.views.changePercent)}、クリック ${num(heat.clicks.current)} ${change(heat.clicks.changePercent)}）</h3>
<div class="heat"><table><thead><tr><th>ページ</th><td>表示</td><td>クリック</td><td>半分まで</td><td>最後まで</td></tr></thead><tbody>${body}</tbody></table></div>
<p class="note">ヒートマップのタグが数えた値です。上の「ページビュー」とは数え方が違います。「半分まで」「最後まで」は、そこまでスクロールした表示の割合です。</p>`;
}

/** Nothing for a report made before suggestions existed. */
function suggestionsSection(suggestions) {
  if (!suggestions) return "";
  const title = `<h3>改善の仮説（直近${esc(suggestions.weeks)}週間：${esc(suggestions.period)}）</h3>`;
  if (!suggestions.items.length) return `${title}<p class="empty">当てはまるものは、ありませんでした。</p>`;
  return `${title}<ol class="ideas">${suggestions.items
    .map((item) => `<li>${esc(item.finding)}<span>→ ${esc(item.proposal)}</span></li>`)
    .join("")}</ol><p class="note">数字が決まった形に当てはまったところを、コードが拾っています。AI は使っていません。原因は確かめていないので、仮説として読んでください。</p>`;
}

function renderReport(report, scopedLink = "") {
  const f = report.facts;
  const t = f.totals;
  const stat = (label, p, unit = "") =>
    `<div class="stat"><span>${label}</span><strong>${num(p.current)}${unit}</strong>${
      "changePercent" in p ? change(p.changePercent) : `<span class="flat">前週 ${num(p.previous)}${unit}</span>`
    }</div>`;
  const commentHtml = report.comment
    ? `<ul class="comment">${report.comment
        .split("\n")
        .map((line) => line.replace(/^\s*[-・*]\s*/, "").trim())
        .filter(Boolean)
        .map((line) => `<li>${esc(line)}</li>`)
        .join("")}</ul><p class="note">この所見は AI（${esc(report.model)}）が書きました。数字は集計した値です。</p>`
    : `<p class="empty">${esc(report.commentNote || "所見はありません。")}</p>`;
  return `<section>
<h2>${esc(f.site.name)} <small>${esc(f.site.domain)}</small>${scopedLink}</h2>
<p class="period">${esc(f.period)}（前の週：${esc(f.comparedWith)}）</p>
<div class="stats">${stat("訪問者", t.visitors)}${stat("セッション", t.sessions)}${stat("ページビュー", t.views)}${stat("直帰率", t.bounceRatePercent, "%")}${stat("平均滞在", t.avgDurationSeconds, "秒")}</div>
<h3>所見</h3>${commentHtml}
${suggestionsSection(report.suggestions)}
<div class="cols">
<div><h3>流入の種類（訪問者）</h3>${rows(f.channels, "")}</div>
<div><h3>よく見られたページ（表示回数）</h3>${rows(f.pages, "")}</div>
<div><h3>リンク元（訪問者）</h3>${rows(f.referrers, "")}</div>
<div><h3>イベント（セッション）</h3>${rows(f.events, "")}</div>
</div>
${heatmapSection(f.heatmap)}
</section>`;
}

const PAGE_CSS = `
.period{color:var(--muted);font-size:12px;margin:4px 0 0}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:14px}
.stat{border:1px solid var(--line);background:var(--card);padding:14px 16px;display:flex;flex-direction:column;gap:2px}
.stat span{font-size:12px;color:var(--muted)}.stat .up{color:var(--up)}.stat .down{color:var(--down)}.stat strong{font-size:24px;font-weight:600;letter-spacing:-.6px;font-variant-numeric:tabular-nums}
.comment{margin:0;padding:14px 16px 14px 32px;border:1px solid var(--line);background:var(--card);font-size:13px;line-height:1.9}
.ideas{margin:0;padding:14px 16px 14px 36px;border:1px solid var(--line);background:var(--card);font-size:13px;line-height:1.8}
.ideas li+li{margin-top:8px}.ideas span{display:block;color:var(--muted)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:0 24px}
.cols th{max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.heat{overflow-x:auto}.heat thead td{color:var(--muted)}.heat th{max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;

function renderPage(env, reports, sso, sites = [], site = null) {
  // In the list, each report links to its site's own page.
  const scopedLink = (report) => {
    const known = !site && sites.find((candidate) => candidate.id === report.siteId);
    return known ? ` <small><a href="${sitePath("/addons/weekly-report/", known)}">このサイトだけを開く</a></small>` : "";
  };
  return shellPage({
    current: "/addons/weekly-report/",
    sso,
    site,
    fontBase: sso ? env.SSO_PREFIX : "",
    heading: "週次レポート",
    lead: "月曜の朝に、前の週（月〜日）をまとめます。",
    css: PAGE_CSS,
    body: reports.length
      ? reports.map((report) => renderReport(report, scopedLink(report))).join("")
      : '<section><p class="empty">まだレポートがありません。</p></section>',
  });
}
