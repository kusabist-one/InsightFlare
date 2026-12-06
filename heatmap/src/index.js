/**
 * Heatmaps for Kusabist Insight: where pages are clicked and how far they are
 * scrolled. Separate from the app; it only shares the brand.
 *
 * Nothing here identifies a visitor: the tag sends no id and stores nothing in
 * the browser, and the database only keeps daily totals.
 *
 * Public:   GET /h.js (tag), POST /c (collect), GET /v.js (viewer script),
 *           GET /api/view (viewer data; needs a signed link for that site)
 * Private:  GET / (dashboard), /api/pages, /api/sites — need VIEW_TOKEN, either
 *           typed once on the login page (kept in a cookie on this host for 30
 *           days) or sent as a bearer token. The cookie is only for this
 *           dashboard; measured sites never get one.
 *
 * SSO:      under SSO_HOST + SSO_PREFIX the dashboard opens for whoever is
 *           logged in to the app as an administrator (read only)
 *
 * Summary:  a second entrypoint that only other Workers of this account can
 *           call (a service binding with entrypoint = "Summary"). The weekly
 *           report reads one site's week through it.
 *
 * Bindings: DB (D1), INSIGHT (the app, for the login check)
 * Vars:     TIME_ZONE_OFFSET_HOURS, RETENTION_DAYS, PUBLIC_URL, SSO_HOST, SSO_PREFIX
 * Secrets:  VIEW_TOKEN
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import TRACKER from "./tracker.client.js";
import VIEWER from "./viewer.client.js";
import { FONT_PATH, esc, fontResponse, loginPage, messagePage, shellPage, sitePath } from "../../shared/shell.js";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_CLICKS_PER_REQUEST = 50;
const VIEW_LINK_SECONDS = 12 * 60 * 60;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_COOKIE = "ih_session";
const SITE_CACHE_MS = 60 * 1000;
// There is no cron trigger to spare, so about one beacon in 500 also deletes
// data older than RETENTION_DAYS. The delete is cheap when nothing is old.
const CLEANUP_CHANCE = 1 / 500;
const DEVICES = ["mobile", "tablet", "desktop"];
const SELECTOR_PATTERN = /^(?:body|#[A-Za-z][\w-]*)(?:>[a-z][a-z0-9-]*:nth-of-type\(\d{1,4}\))*$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (env.SSO_HOST && url.hostname === env.SSO_HOST) {
      if (pathname === `${env.SSO_PREFIX}${FONT_PATH}`) return fontResponse();
      return ssoRequest(request, env, url, async (path, access) => {
        if (path === "/") return htmlPage(await renderDashboard(env, url, access));
        if (path === "/api/pages") return json(await pageList(env, url, access));
        const site = scopedSite(path, access);
        if (site) return htmlPage(await renderDashboard(env, url, access, site));
        return site === null ? siteNotFound(env) : new Response("Not found", { status: 404 });
      });
    }
    if (pathname === "/health") return json({ ok: true });
    if (pathname === FONT_PATH) return fontResponse();
    if (request.method === "GET" && pathname === "/h.js") return script(TRACKER, url);
    if (request.method === "GET" && pathname === "/v.js") return script(VIEWER, url);
    if (request.method === "POST" && pathname === "/c") return collect(request, env, ctx);
    if (pathname === "/api/view") return view(request, env, url);

    if (pathname === "/login" && request.method === "POST") return login(request, env);
    if (pathname === "/logout") return redirect("/", sessionCookie("", 0));

    const access = await accessOf(request, url, env);
    if (!access) {
      // A person opening the dashboard is sent to the app's login and comes back
      // to the page under the app's host. The passphrase form stays at /login
      // for when the app's login cannot be used. A script gets a plain 401.
      if (request.method === "GET" && pathname === "/" && env.SSO_HOST) return toAppLogin(env, `${env.SSO_PREFIX}/`);
      if (request.method === "GET" && (pathname === "/" || pathname === "/login")) return loginPage({ label: "ヒートマップ" });
      return new Response("Unauthorized", { status: 401 });
    }
    // Opened with ?token= (heatmap.sh open): keep the login and drop the token from the address bar.
    if (access === "query" && request.method === "GET" && pathname === "/") {
      return redirect("/", sessionCookie(await sessionValue(env), SESSION_SECONDS));
    }
    // The cookie only reads. Changing sites needs the token itself, so that
    // another web page cannot make this browser do it.
    if (access === "cookie" && request.method !== "GET") return new Response("Forbidden", { status: 403 });
    if (pathname === "/api/sites") return sites(request, env, url);
    if (request.method === "GET" && pathname === "/api/pages") return json(await pageList(env, url, null));
    if (request.method === "GET" && pathname === "/") return htmlPage(await renderDashboard(env, url, null));
    return new Response("Not found", { status: 404 });
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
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

function script(source, url) {
  return new Response(source.replaceAll("__ENDPOINT__", url.origin), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** How the request proved itself: "bearer", "query", "cookie", or null. */
async function accessOf(request, url, env) {
  const expected = env.VIEW_TOKEN;
  if (!expected) return null;
  const header = request.headers.get("authorization") || "";
  if (header.startsWith("Bearer ")) return sameText(header.slice(7), expected) ? "bearer" : null;
  const query = url.searchParams.get("token");
  if (query) return sameText(query, expected) ? "query" : null;
  const cookie = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(request.headers.get("cookie") || "");
  return cookie && (await validSession(env, cookie[1])) ? "cookie" : null;
}

// ── Login ────────────────────────────────────────────────────────────────

async function hmacHex(secret, message) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A session is "expiry.signature"; changing VIEW_TOKEN ends every session. */
export async function sessionValue(env, now = Date.now()) {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${expires}.${await hmacHex(env.VIEW_TOKEN, `session|${expires}`)}`;
}

export async function validSession(env, value, now = Date.now()) {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(String(value || ""));
  if (!match || !env.VIEW_TOKEN || Number(match[1]) < now / 1000) return false;
  return sameText(await hmacHex(env.VIEW_TOKEN, `session|${match[1]}`), match[2]);
}

function sessionCookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function redirect(location, cookie) {
  return new Response(null, { status: 303, headers: { location, "set-cookie": cookie, "cache-control": "no-store" } });
}

async function login(request, env) {
  const form = await request.formData().catch(() => null);
  const given = String(form?.get("password") || "").trim();
  if (!env.VIEW_TOKEN || !sameText(given, env.VIEW_TOKEN)) return loginPage({ label: "ヒートマップ", failed: true });
  return redirect("/", sessionCookie(await sessionValue(env), SESSION_SECONDS));
}


/** Day in the reporting time zone, as YYYY-MM-DD. */
export function dayOf(date, env, shiftDays = 0) {
  const offsetMs = Number(env.TIME_ZONE_OFFSET_HOURS || 9) * 3600 * 1000;
  return new Date(date.getTime() + offsetMs + shiftDays * 86400 * 1000).toISOString().slice(0, 10);
}

export function deviceOf(width) {
  return width < 768 ? "mobile" : width < 1024 ? "tablet" : "desktop";
}

export function normalizeHost(value) {
  const host = String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "");
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host) && host.length <= 253 ? host : null;
}

export function normalizePath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 200) return null;
  if (/[\u0000-\u001f?#]/.test(value)) return null;
  return value.replace(/\/+$/, "") || "/";
}

function originHost(request) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  try {
    return { origin, host: new URL(origin).hostname.toLowerCase() };
  } catch {
    return null;
  }
}

let siteCache = { at: 0, hosts: new Set() };
async function registeredHosts(env, fresh = false) {
  if (fresh || Date.now() - siteCache.at > SITE_CACHE_MS) {
    const rows = await env.DB.prepare("SELECT host FROM sites").all();
    siteCache = { at: Date.now(), hosts: new Set(rows.results.map((row) => row.host)) };
  }
  return siteCache.hosts;
}

// ── Signed view links ────────────────────────────────────────────────────

async function sign(env, host, expires) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.VIEW_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${host}|${expires}`));
  return [...new Uint8Array(signature)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A link token lets its holder read one site's heatmaps until it expires. */
export async function viewToken(env, host, now = Date.now()) {
  const expires = Math.floor(now / 1000) + VIEW_LINK_SECONDS;
  return `${expires}.${await sign(env, host, expires)}`;
}

export async function validViewToken(env, host, token, now = Date.now()) {
  const match = /^(\d{1,12})\.([0-9a-f]{32})$/.exec(String(token || ""));
  if (!match || !env.VIEW_TOKEN) return false;
  const expires = Number(match[1]);
  if (expires < now / 1000) return false;
  const expected = await sign(env, host, expires);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ match[2].charCodeAt(i);
  return diff === 0;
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

// ── Collect ──────────────────────────────────────────────────────────────

/** Checks one beacon body and returns what to store, or null when it is not usable. */
export function parseBeacon(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  const path = normalizePath(body.p);
  const width = Number(body.w);
  if (!path || !Number.isInteger(width) || width < 100 || width > 10000) return null;
  const bucket = (value) => (Number.isInteger(value) && value >= 0 && value <= 20 ? value : null);
  const clicks = [];
  for (const item of Array.isArray(body.c) ? body.c.slice(0, MAX_CLICKS_PER_REQUEST) : []) {
    if (!Array.isArray(item)) continue;
    const [selector, ex, ey] = item;
    if (typeof selector !== "string" || selector.length > 300 || !SELECTOR_PATTERN.test(selector)) continue;
    if (!Number.isInteger(ex) || !Number.isInteger(ey) || ex < 0 || ex > 9 || ey < 0 || ey > 9) continue;
    clicks.push({ selector, ex, ey });
  }
  const depth = bucket(body.d);
  const previousDepth = depth === null ? null : bucket(body.pd);
  if (clicks.length === 0 && depth === null) return null;
  return { path, device: deviceOf(width), clicks, depth, previousDepth };
}

async function collect(request, env, ctx) {
  // Only pages of registered sites may write. Browsers set Origin themselves.
  const from = originHost(request);
  if (!from || !(await registeredHosts(env)).has(from.host)) return new Response(null, { status: 403 });
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const beacon = parseBeacon(text);
  if (!beacon) return new Response(null, { status: 400 });
  ctx.waitUntil(store(env, from.host, dayOf(new Date(), env), beacon));
  if (Math.random() < CLEANUP_CHANCE) ctx.waitUntil(deleteOldData(env, new Date()));
  return new Response(null, { status: 204, headers: { "access-control-allow-origin": from.origin } });
}

async function store(env, host, day, beacon) {
  const { path, device } = beacon;
  // Identical clicks in one beacon become one statement.
  const counts = new Map();
  for (const click of beacon.clicks) {
    const key = `${click.selector}\n${click.ex}\n${click.ey}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const statements = [];
  const addClick = env.DB.prepare(
    "INSERT INTO clicks (host, path, device, day, selector, ex, ey, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (host, path, device, day, selector, ex, ey) DO UPDATE SET n = n + excluded.n",
  );
  for (const [key, n] of counts) {
    const [selector, ex, ey] = key.split("\n");
    statements.push(addClick.bind(host, path, device, day, selector, Number(ex), Number(ey), n));
  }
  if (beacon.depth !== null) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO scrolls (host, path, device, day, bucket, n) VALUES (?, ?, ?, ?, ?, 1) " +
          "ON CONFLICT (host, path, device, day, bucket) DO UPDATE SET n = n + 1",
      ).bind(host, path, device, day, beacon.depth),
    );
    // The same page view reported a shallower depth earlier: take that one back.
    if (beacon.previousDepth !== null && beacon.previousDepth !== beacon.depth) {
      statements.push(
        env.DB.prepare(
          "UPDATE scrolls SET n = n - 1 WHERE host = ? AND path = ? AND device = ? AND day = ? AND bucket = ? AND n > 0",
        ).bind(host, path, device, day, beacon.previousDepth),
      );
    }
  }
  if (statements.length) await env.DB.batch(statements);
}

// ── Viewer data ──────────────────────────────────────────────────────────

async function view(request, env, url) {
  const from = originHost(request);
  if (!from || !(await registeredHosts(env)).has(from.host)) return new Response(null, { status: 403 });
  const cors = { "access-control-allow-origin": from.origin, vary: "Origin" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") return new Response(null, { status: 405, headers: cors });
  if (!(await validViewToken(env, from.host, url.searchParams.get("t")))) {
    return json({ error: "expired_or_invalid_link" }, 401, cors);
  }
  const path = normalizePath(url.searchParams.get("path"));
  const device = url.searchParams.get("device");
  const days = Math.max(1, Math.min(180, Number(url.searchParams.get("days")) || 30));
  if (!path || !DEVICES.includes(device)) return json({ error: "bad_request" }, 400, cors);
  const since = dayOf(new Date(), env, -(days - 1));

  const [clicks, scrolls] = await env.DB.batch([
    env.DB.prepare(
      "SELECT selector, ex, ey, SUM(n) AS n FROM clicks WHERE host = ? AND path = ? AND device = ? AND day >= ? " +
        "GROUP BY selector, ex, ey ORDER BY n DESC LIMIT 5000",
    ).bind(from.host, path, device, since),
    env.DB.prepare(
      "SELECT bucket, SUM(n) AS n FROM scrolls WHERE host = ? AND path = ? AND device = ? AND day >= ? GROUP BY bucket",
    ).bind(from.host, path, device, since),
  ]);
  const scroll = new Array(21).fill(0);
  for (const row of scrolls.results) scroll[row.bucket] = row.n;
  return json(
    {
      path,
      device,
      since,
      views: scroll.reduce((sum, n) => sum + n, 0),
      totalClicks: clicks.results.reduce((sum, row) => sum + row.n, 0),
      clicks: clicks.results.map((row) => [row.selector, row.ex, row.ey, row.n]),
      scroll,
    },
    200,
    cors,
  );
}

// ── Sites and pages (private) ────────────────────────────────────────────

async function sites(request, env, url) {
  if (request.method === "GET") {
    const rows = await env.DB.prepare("SELECT host, site_id, created_at FROM sites ORDER BY host").all();
    return json({ sites: rows.results });
  }
  const host = normalizeHost(url.searchParams.get("host"));
  if (!host) return json({ error: "host には、ページのホスト名（www.example.com）を指定します。" }, 400);
  if (request.method === "PUT") {
    // site = the app's site id this host belongs to; "" removes the link.
    const site = url.searchParams.get("site");
    if (site !== null && !/^[A-Za-z0-9_-]{0,64}$/.test(site)) {
      return json({ error: "site には、Kusabist Insight のサイトの ID を指定します。" }, 400);
    }
    await env.DB.prepare("INSERT OR IGNORE INTO sites (host) VALUES (?)").bind(host).run();
    if (site !== null) await env.DB.prepare("UPDATE sites SET site_id = ? WHERE host = ?").bind(site || null, host).run();
    await registeredHosts(env, true);
    const row = await env.DB.prepare("SELECT host, site_id FROM sites WHERE host = ?").bind(host).first();
    return json({ ok: true, host, siteId: row?.site_id || "" });
  }
  if (request.method === "DELETE") {
    const purge = url.searchParams.get("purge") === "1";
    const statements = [env.DB.prepare("DELETE FROM sites WHERE host = ?").bind(host)];
    if (purge) {
      statements.push(env.DB.prepare("DELETE FROM clicks WHERE host = ?").bind(host));
      statements.push(env.DB.prepare("DELETE FROM scrolls WHERE host = ?").bind(host));
    }
    const results = await env.DB.batch(statements);
    await registeredHosts(env, true);
    return json({ ok: true, host, removed: results[0].meta.changes > 0, purged: purge });
  }
  return new Response(null, { status: 405 });
}

/**
 * access = null: everything (passphrase login, CLI). Otherwise what the app
 * allows: administrators everything, others the hosts linked to their sites.
 */
async function pageList(env, url, access, onlySiteId = null) {
  const days = Math.max(1, Math.min(180, Number(url.searchParams.get("days")) || 30));
  const since = dayOf(new Date(), env, -(days - 1));
  const [siteRows, viewRows, clickRows, depthRows] = await env.DB.batch([
    env.DB.prepare("SELECT host, site_id FROM sites ORDER BY host"),
    env.DB.prepare("SELECT host, path, device, SUM(n) AS n FROM scrolls WHERE day >= ? GROUP BY host, path, device").bind(since),
    env.DB.prepare("SELECT host, path, device, SUM(n) AS n FROM clicks WHERE day >= ? GROUP BY host, path, device").bind(since),
    env.DB.prepare("SELECT host, path, bucket, SUM(n) AS depth_n FROM scrolls WHERE day >= ? GROUP BY host, path, bucket").bind(since),
  ]);
  const pages = new Map();
  const page = (row) => {
    const key = `${row.host}\n${row.path}`;
    if (!pages.has(key)) pages.set(key, { host: row.host, path: row.path, views: 0, clicks: 0, byDevice: {}, scroll: new Array(21).fill(0) });
    const entry = pages.get(key);
    if (row.device) entry.byDevice[row.device] ??= { views: 0, clicks: 0 };
    return entry;
  };
  for (const row of depthRows?.results || []) {
    if (Number.isInteger(row.bucket) && row.bucket >= 0 && row.bucket <= 20) page(row).scroll[row.bucket] += row.depth_n;
  }
  for (const row of viewRows.results) {
    const entry = page(row);
    entry.views += row.n;
    entry.byDevice[row.device].views += row.n;
  }
  for (const row of clickRows.results) {
    const entry = page(row);
    entry.clicks += row.n;
    entry.byDevice[row.device].clicks += row.n;
  }
  const everything = !access || access.role === "admin";
  const allowedIds = new Set(access ? access.sites.map((site) => site.id) : []);
  const visible = siteRows.results.filter(
    (row) => (everything || (row.site_id && allowedIds.has(row.site_id))) && (!onlySiteId || row.site_id === onlySiteId),
  );
  const hosts = new Set(visible.map((row) => row.host));
  return {
    days,
    since,
    sites: visible.map((row) => row.host),
    links: Object.fromEntries(visible.map((row) => [row.host, row.site_id || ""])),
    pages: [...pages.values()].filter((p) => hosts.has(p.host)).sort((a, b) => a.host.localeCompare(b.host) || b.views - a.views),
  };
}

// ── Summary for other Workers ────────────────────────────────────────────

const SUMMARY_PAGES = 10;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const REACH_BUCKETS = [2, 4, 6, 8, 10, 12, 14, 16, 18, 19];

/** Share of page views that reached `bucket` (5 % steps), as a whole percent. */
function reachedPercent(scroll, bucket) {
  const total = scroll.reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  return Math.round((scroll.slice(bucket).reduce((sum, n) => sum + n, 0) / total) * 100);
}

/**
 * Share of page views that reached each tenth of the page: 10 %, 20 %, … 90 %
 * and the end. The end is 95 %, as on the dashboard, because the bottom of the
 * window rarely lands exactly on the last pixel.
 */
function reachSteps(scroll) {
  return REACH_BUCKETS.map((bucket) => reachedPercent(scroll, bucket));
}

/**
 * One app site's heatmap numbers for a period and the period before it, with
 * the hosts linked to that site added together. Days are inclusive and in this
 * Worker's time zone. null: no host is linked to the site, or the arguments
 * are not usable. "Half" and "end" are counted as on the dashboard.
 *
 * Each page also carries `reach` (see reachSteps) and `devices`: the same
 * views and reading depth per size of window, for the sizes that had views.
 */
export async function weeklySummary(env, { siteId, from, to, previousFrom, previousTo } = {}) {
  if (typeof siteId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(siteId)) return null;
  if (![from, to, previousFrom, previousTo].every((day) => typeof day === "string" && DAY_PATTERN.test(day))) return null;
  if (!(previousFrom <= previousTo && previousTo < from && from <= to)) return null;
  const linked = "host IN (SELECT host FROM sites WHERE site_id = ?1)";
  const inEither = "((day >= ?2 AND day <= ?3) OR (day >= ?4 AND day <= ?5))";
  const [hostRows, scrollRows, clickRows] = await env.DB.batch([
    env.DB.prepare("SELECT host FROM sites WHERE site_id = ?1 ORDER BY host").bind(siteId),
    env.DB.prepare(
      `SELECT path, device, day >= ?2 AS cur, bucket, SUM(n) AS n FROM scrolls WHERE ${linked} AND ${inEither} GROUP BY path, device, cur, bucket`,
    ).bind(siteId, from, to, previousFrom, previousTo),
    env.DB.prepare(
      `SELECT path, day >= ?2 AS cur, SUM(n) AS n FROM clicks WHERE ${linked} AND ${inEither} GROUP BY path, cur`,
    ).bind(siteId, from, to, previousFrom, previousTo),
  ]);
  if (hostRows.results.length === 0) return null;
  const pages = new Map();
  const page = (path) => {
    if (!pages.has(path)) pages.set(path, { path, views: 0, previousViews: 0, clicks: 0, previousClicks: 0, scroll: new Array(21).fill(0), byDevice: {} });
    return pages.get(path);
  };
  for (const row of scrollRows.results) {
    const entry = page(row.path);
    if (!row.cur) entry.previousViews += row.n;
    else {
      entry.views += row.n;
      if (Number.isInteger(row.bucket) && row.bucket >= 0 && row.bucket <= 20) {
        entry.scroll[row.bucket] += row.n;
        if (DEVICES.includes(row.device)) {
          entry.byDevice[row.device] ??= new Array(21).fill(0);
          entry.byDevice[row.device][row.bucket] += row.n;
        }
      }
    }
  }
  for (const row of clickRows.results) page(row.path)[row.cur ? "clicks" : "previousClicks"] += row.n;
  const all = [...pages.values()];
  const sum = (key) => all.reduce((total, entry) => total + entry[key], 0);
  return {
    hosts: hostRows.results.map((row) => row.host),
    views: sum("views"),
    previousViews: sum("previousViews"),
    clicks: sum("clicks"),
    previousClicks: sum("previousClicks"),
    pages: all
      .filter((entry) => entry.views || entry.clicks)
      .sort((a, b) => b.views - a.views || b.clicks - a.clicks || a.path.localeCompare(b.path))
      .slice(0, SUMMARY_PAGES)
      .map(({ scroll, byDevice, ...entry }) => ({
        ...entry,
        reachedHalfPercent: reachedPercent(scroll, 10),
        reachedEndPercent: reachedPercent(scroll, 19),
        reach: reachSteps(scroll),
        devices: Object.fromEntries(
          Object.entries(byDevice).map(([device, counts]) => [
            device,
            {
              views: counts.reduce((total, n) => total + n, 0),
              reachedHalfPercent: reachedPercent(counts, 10),
              reachedEndPercent: reachedPercent(counts, 19),
            },
          ]),
        ),
      })),
  };
}

/** Reachable only through a service binding; nothing on the public address leads here. */
export class Summary extends WorkerEntrypoint {
  weekly(period) {
    return weeklySummary(this.env, period);
  }
}

async function deleteOldData(env, now) {
  const cutoff = dayOf(now, env, -Number(env.RETENTION_DAYS || 180));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM clicks WHERE day < ?").bind(cutoff),
    env.DB.prepare("DELETE FROM scrolls WHERE day < ?").bind(cutoff),
  ]);
}

// ── Dashboard ────────────────────────────────────────────────────────────

const num = (n) => Number(n || 0).toLocaleString("ja-JP");

const bareHost = (value) => String(value || "").toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "").replace(/^www\./, "");

const PAGE_CSS = `
.pages{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:12px}
.page{min-width:0}
.head{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between}
.path{font-weight:600;font-size:14px;word-break:break-all}
dl{margin:12px 0 0;display:grid;gap:6px}dl div{display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px;align-items:center}
dt{color:var(--muted);font-size:12px}dd{margin:0;display:flex;align-items:center;gap:10px;font-size:12px;font-variant-numeric:tabular-nums;flex-wrap:wrap}
dd b{font-weight:600}
.bar{flex:1 1 60px;min-width:0;max-width:420px;height:8px;background:var(--muted-bg);overflow:hidden}
.fill{display:block;height:100%}.fill.views{background:var(--primary)}.fill.clicks{background:var(--warm)}
.depth{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:2px;width:100%;max-width:238px}.cell{height:10px;background:var(--primary)}
.reach,.none,.devices{color:var(--muted);font-size:12px}.devices{margin:10px 0 0}.reach b{color:var(--fg)}`;

/**
 * Ten cells from the top of the page to the bottom; a cell is as strong as the
 * share of page views that reached it. Next to it, the two numbers people ask for.
 */
function depthStrip(scroll) {
  const total = scroll.reduce((sum, n) => sum + n, 0);
  if (!total) return '<span class="none">記録なし</span>';
  const reached = (bucket) => scroll.slice(bucket).reduce((sum, n) => sum + n, 0) / total;
  const cells = Array.from({ length: 10 }, (_, index) => {
    // The last cell counts "to the end" the same way as the number beside it.
    const share = reached(Math.min((index + 1) * 2, 19));
    return `<span class="cell" style="opacity:${(0.12 + share * 0.88).toFixed(2)}" title="ページの ${(index + 1) * 10}% まで：${Math.round(share * 100)}%"></span>`;
  }).join("");
  return `<span class="depth" role="img" aria-label="ページの上から下まで、読まれた割合">${cells}</span><span class="reach">半分まで <b>${Math.round(reached(10) * 100)}%</b> · 最後まで <b>${Math.round(reached(19) * 100)}%</b></span>`;
}

async function renderDashboard(env, url, access, site = null) {
  const sso = Boolean(access);
  // Only someone who sees everything is shown how the sites are set up.
  const manages = !access || access.role === "admin";
  const tagOrigin = env.PUBLIC_URL || url.origin;
  const data = await pageList(env, url, access, site?.id);
  const siteOf = (host) => (access?.sites || []).find((candidate) => candidate.id === data.links[host]);
  const linkNote = (host) => {
    if (!manages) return "";
    if (data.links[host]) return '<p class="note">Kusabist Insight のサイトとひも付け済みです。そのサイトを見られる人が、このヒートマップも見られます。</p>';
    const match = (access?.sites || []).find((site) => bareHost(site.domain) === bareHost(host));
    const command = match ? `heatmap.sh link ${esc(host)} ${esc(match.id)}` : `heatmap.sh link ${esc(host)} &lt;サイトのID&gt;`;
    return `<p class="note">Kusabist Insight のサイトとひも付けていません。今は管理者だけが見られます。ひも付けるには：<code>${command}</code>${match ? `（${esc(match.name)}）` : ""}</p>`;
  };
  const sections = [];
  for (const host of data.sites) {
    const token = await viewToken(env, host);
    const hostPages = data.pages.filter((p) => p.host === host);
    const maxViews = Math.max(1, ...hostPages.map((p) => p.views));
    const maxClicks = Math.max(1, ...hostPages.map((p) => p.clicks));
    const rows = hostPages
      .map((p) => {
        const bar = (value, max, kind) =>
          `<span class="bar"><span class="fill ${kind}" style="width:${Math.round((value / max) * 100)}%"></span></span>`;
        const devices = [["mobile", "スマホ"], ["tablet", "タブレット"], ["desktop", "パソコン"]]
          .filter(([name]) => p.byDevice[name]?.views || p.byDevice[name]?.clicks)
          .map(([name, label]) => `${label} ${num(p.byDevice[name].views)}`)
          .join(" · ");
        return `<li class="page card">
<div class="head"><span class="path">${esc(p.path)}</span>
<a class="btn" href="https://${esc(host)}${esc(p.path)}#ih=${token}" target="_blank" rel="noopener">ヒートマップを開く<span aria-hidden="true"> ↗</span></a></div>
<dl>
<div><dt>表示</dt><dd>${bar(p.views, maxViews, "views")}<b>${num(p.views)}</b></dd></div>
<div><dt>クリック</dt><dd>${bar(p.clicks, maxClicks, "clicks")}<b>${num(p.clicks)}</b></dd></div>
<div><dt>読まれた深さ</dt><dd>${depthStrip(p.scroll)}</dd></div>
</dl>
${devices ? `<p class="devices">表示の内訳：${devices}</p>` : ""}
</li>`;
      })
      .join("");
    const scoped = !site && siteOf(host);
    sections.push(`<section><h2>${esc(host)}${scoped ? ` <small><a href="${sitePath("/addons/heatmap/", scoped)}">${esc(scoped.name)} だけを開く</a></small>` : ""}</h2>
${linkNote(host)}${manages ? `<p class="note">タグ：<code>&lt;script src="${esc(tagOrigin)}/h.js" defer&gt;&lt;/script&gt;</code></p>` : ""}
${
  rows
    ? `<ul class="pages">${rows}</ul>`
    : '<p class="empty">この期間の記録は、まだありません。タグを入れたページが開かれると、ここに出ます。</p>'
}</section>`);
  }
  return shellPage({
    current: "/addons/heatmap/",
    sso,
    site,
    fontBase: sso ? env.SSO_PREFIX : "",
    logout: true,
    heading: "ヒートマップ",
    lead: `直近 ${data.days} 日。「ヒートマップを開く」を押すと、実際のページが開き、押された場所が枠と順位で重なって表示されます。開いたページの窓の幅を変えると、その幅（スマホ / タブレット / パソコン）の記録に切り替わります。`,
    css: PAGE_CSS,
    body: sections.length ? sections.join("") : `<section><p class="empty">${
        site
          ? `このサイトのヒートマップは、まだありません。${manages ? `ホストを登録して、ひも付けます：<code>heatmap.sh add-site &lt;ホスト名&gt; ${esc(site.id)}</code>` : ""}`
          : manages
            ? "サイトが登録されていません。heatmap.sh add-site で登録します。"
            : "このアカウントで見られるヒートマップは、まだありません。"
      }</p></section>`,
  });
}
