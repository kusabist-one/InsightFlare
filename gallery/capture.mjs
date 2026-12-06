/**
 * Takes the pictures in this folder again. Every number in them is made up:
 * the app runs in its demo mode, and the add-on pages are rendered from this
 * repository's code with sample data instead of the real databases.
 *
 *   node gallery/capture.mjs            (from insight-addons, with ../InsightFlare installed)
 *
 * It needs Google Chrome and the network (the heatmap pictures open the public
 * kusabist.one page; its real heatmap data is not read — the answer the viewer
 * asks for is replaced with sample numbers).
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ADDONS = join(HERE, "..");
const APP = join(ADDONS, "..", "InsightFlare");
const { chromium } = createRequire(join(APP, "package.json"))("@playwright/test");
const SIZE = { width: 1440, height: 900 };
const SITE_URL = "https://kusabist.one/";
const APP_PORT = 5197;

// ── The add-ons' code, loadable by Node: imports only Workers understand are replaced ──
function loadable() {
  const dir = mkdtempSync(join(tmpdir(), "insight-gallery-"));
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const read = (path) => readFileSync(join(ADDONS, path), "utf8");
  put("shared/shell.js", read("shared/shell.js").replace(/^import FONT from .*$/m, "const FONT = new Uint8Array(0);"));
  put(
    "heatmap/src/index.mjs",
    read("heatmap/src/index.js")
      .replace(/^import \{ WorkerEntrypoint \} from .*$/m, "class WorkerEntrypoint { constructor(ctx, env) { this.env = env; } }")
      .replace(/^import (TRACKER|VIEWER) from .*$/gm, 'const $1 = "";'),
  );
  put("weekly-report/src/index.mjs", read("weekly-report/src/index.js"));
  return (path) => import(pathToFileURL(join(dir, path)).href);
}

// ── Sample data ──────────────────────────────────────────────────────────
// "sample" is the site id the weekly report gives its made-up report (sample-report.json).
const SAMPLE_SITE = { id: "sample", name: "サンプル / コーポレートサイト", domain: "www.example.com" };
/** Stands in for the app: one administrator, one team, one site. */
const sampleApp = {
  fetch: async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/private/session") {
      return Response.json({ ok: true, data: { user: { id: "u", systemRole: "admin" }, teams: [{ id: "t", slug: "sample", name: "サンプル" }] } });
    }
    return Response.json({ ok: true, data: [SAMPLE_SITE] });
  },
};
const HEAT_PAGES = [
  // path, views by device [mobile, tablet, desktop], clicks, share that leaves at each fifth of the page
  ["/", [820, 90, 610], 936, [0.18, 0.2, 0.22, 0.2, 0.2]],
  ["/services", [310, 40, 420], 388, [0.1, 0.15, 0.25, 0.2, 0.3]],
  ["/pricing", [270, 22, 330], 451, [0.08, 0.1, 0.17, 0.25, 0.4]],
  ["/news/why-we-started", [190, 12, 96], 74, [0.35, 0.3, 0.15, 0.1, 0.1]],
  ["/contact", [88, 9, 141], 203, [0.05, 0.1, 0.1, 0.15, 0.6]],
];
function sampleHeatmapDb() {
  const host = SAMPLE_SITE.domain;
  const devices = ["mobile", "tablet", "desktop"];
  const rows = { sites: [{ host, site_id: SAMPLE_SITE.id }], views: [], clicks: [], depth: [] };
  for (const [path, views, clicks, leave] of HEAT_PAGES) {
    const total = views.reduce((a, b) => a + b, 0);
    views.forEach((n, i) => rows.views.push({ host, path, device: devices[i], n }));
    views.forEach((n, i) => rows.clicks.push({ host, path, device: devices[i], n: Math.round((clicks * n) / total) }));
    leave.forEach((share, i) => rows.depth.push({ host, path, bucket: (i + 1) * 4, depth_n: Math.round(total * share) }));
  }
  const pick = (sql) =>
    sql.includes("FROM sites") ? rows.sites : sql.includes("bucket") ? rows.depth : sql.includes("FROM scrolls") ? rows.views : rows.clicks;
  const statement = (sql) => ({ sql, bind() { return this; } });
  return { prepare: statement, batch: async (list) => list.map((s) => ({ results: pick(s.sql) })) };
}

/** What the viewer is told about the page it is drawn on: sample clicks on the page's own links and buttons. */
function sampleViewData(selectors) {
  const counts = [212, 164, 131, 97, 72, 58, 41, 33, 26, 19, 14, 9, 6, 4];
  const clicks = [];
  selectors.slice(0, counts.length).forEach((selector, i) => {
    const n = counts[i];
    clicks.push([selector, 4, 4, Math.round(n * 0.5)], [selector, 5, 5, Math.round(n * 0.3)], [selector, 3 + (i % 4), 4 + (i % 3), n - Math.round(n * 0.5) - Math.round(n * 0.3)]);
  });
  const scroll = [0, 0, 0, 310, 0, 262, 0, 0, 208, 0, 151, 0, 118, 0, 96, 0, 71, 0, 0, 52, 44];
  return { path: "/", device: "desktop", since: "", views: scroll.reduce((a, b) => a + b, 0), totalClicks: clicks.reduce((a, c) => a + c[3], 0), clicks, scroll };
}
// The same naming rule as heatmap/src/tracker.client.js, run inside the page.
const SELECTORS_IN_PAGE = () => {
  const selectorOf = (el) => {
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement) {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && !/\d{4,}/.test(el.id) && document.getElementById(el.id) === el) {
        parts.unshift("#" + el.id);
        return parts.join(">");
      }
      let index = 1;
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) index++;
      parts.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${index})`);
      el = el.parentElement;
    }
    return el === document.body ? ["body", ...parts].join(">") : null;
  };
  // Links and buttons in the page's content first, then the navigation, so that
  // the busiest places in the picture are the ones a reader would expect.
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 30 && r.height > 14 && r.left >= 0 && !/スキップ|skip/i.test(el.textContent);
  };
  const seen = new Set();
  const pick = (query, limit) => [...document.querySelectorAll(query)].filter(visible).slice(0, limit);
  return [...pick("main a, main button", 9), ...pick("header a, header button", 6)]
    .map(selectorOf)
    .filter((s) => s && !seen.has(s) && seen.add(s));
};

// ── Capture ──────────────────────────────────────────────────────────────
const out = (name) => join(HERE, `${name}.png`);
const log = (name) => console.log(`  ${name}.png`);

async function addonPages(browser, load) {
  const heat = await load("heatmap/src/index.mjs");
  const report = await load("weekly-report/src/index.mjs");
  const shell = await load("shared/shell.js");
  const font = readFileSync(join(ADDONS, "shared/jetbrains-mono-latin.woff2"));
  const sampleReport = JSON.parse(readFileSync(join(HERE, "sample-report.json"), "utf8"));
  const envs = {
    "/addons/heatmap": [heat, { SSO_HOST: "insight.kusabist.one", SSO_PREFIX: "/addons/heatmap", VIEW_TOKEN: "sample", PUBLIC_URL: "https://insight-heatmap.kusabist.workers.dev", INSIGHT: sampleApp, DB: sampleHeatmapDb() }],
    "/addons/weekly-report": [report, { SSO_HOST: "insight.kusabist.one", SSO_PREFIX: "/addons/weekly-report", VIEW_TOKEN: "sample", INSIGHT: sampleApp, REPORTS: { list: async () => ({ keys: [{ name: "latest:sample" }] }), get: async () => sampleReport } }],
  };
  // Serves the add-ons' own answers on a local port, as if it were the app's host.
  const server = http
    .createServer(async (req, res) => {
      if (req.url.endsWith("/_font.woff2")) return res.writeHead(200, { "content-type": "font/woff2" }).end(font);
      const prefix = Object.keys(envs).find((p) => req.url.startsWith(p));
      let response;
      if (req.url === "/login") response = shell.loginPage({ label: "ヒートマップ" });
      else if (req.url === "/missing") response = shell.messagePage({ status: 404, title: "サイトが見つかりません", text: "URL のチーム名とサイト名を確かめてください。このアカウントで見られないサイトも、ここに出ます。" });
      else if (prefix) response = await envs[prefix][0].default.fetch(new Request(`https://insight.kusabist.one${req.url}`, { headers: { cookie: "session=sample" } }), envs[prefix][1]);
      else return res.writeHead(404).end();
      res.writeHead(response.status, { "content-type": response.headers.get("content-type") || "text/html" }).end(await response.text());
    })
    .listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const shots = [
    ["05-heatmap-list", "/addons/heatmap/", "light", false],
    ["09-weekly-report", "/addons/weekly-report/sample/www-example-com", "light", true],
    ["10-weekly-report-dark", "/addons/weekly-report/sample/www-example-com", "dark", false],
    ["11-login", "/login", "light", false],
    ["12-message", "/missing", "light", false],
  ];
  for (const [name, path, scheme, full] of shots) {
    const page = await (await browser.newContext({ viewport: SIZE, colorScheme: scheme })).newPage();
    await page.goto(base + path, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out(name), fullPage: full });
    log(name);
    await page.context().close();
  }
  server.close();
}

async function heatmapOnSite(browser) {
  const context = await browser.newContext({ viewport: SIZE });
  const page = await context.newPage();
  // The viewer's question is answered here with sample numbers; the real data is never requested.
  await page.route("**/api/view**", async (route) => {
    const selectors = await page.evaluate(SELECTORS_IN_PAGE);
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": new URL(SITE_URL).origin }, body: JSON.stringify(sampleViewData(selectors)) });
  });
  await page.goto(`${SITE_URL}#ih=9999999999.${"0".repeat(32)}`, { waitUntil: "load" });
  const bar = () => page.evaluateHandle(() => [...document.body.children].find((el) => el.shadowRoot).shadowRoot);
  await page.waitForFunction(() => [...document.body.children].some((el) => el.shadowRoot?.querySelector(".row")), null, { timeout: 30000 });
  // Jump to the most clicked place, the way a reader would from the list.
  await (await bar()).evaluate((root) => root.querySelector(".row").click());
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out("06-heatmap-places") });
  log("06-heatmap-places");
  await (await bar()).evaluate((root) => root.getElementById("click").click());
  await page.waitForTimeout(500);
  await page.screenshot({ path: out("07-heatmap-heat") });
  log("07-heatmap-heat");
  await (await bar()).evaluate((root) => root.getElementById("scroll").click());
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(700);
  await page.screenshot({ path: out("08-heatmap-scroll") });
  log("08-heatmap-scroll");
  await context.close();
}

async function appPages(browser) {
  const server = spawn("pnpm", ["exec", "vite", "dev", "--mode", "demo", "--port", String(APP_PORT), "--strictPort"], { cwd: APP, stdio: "ignore", detached: true });
  try {
    const base = `http://localhost:${APP_PORT}`;
    for (let i = 0; i < 90; i++) {
      if (await fetch(base, { redirect: "manual" }).then(() => true, () => false)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const shots = [
      ["01-app-overview", "/ja/app/xeoos-team/shopwave-store", "light"],
      ["02-app-pages", "/ja/app/xeoos-team/shopwave-store/pages", "light"],
      ["03-app-realtime", "/ja/app/xeoos-team/shopwave-store/realtime", "dark"],
      ["04-app-team", "/ja/app/xeoos-team", "light"],
    ];
    for (const [name, path, scheme] of shots) {
      const page = await (await browser.newContext({ viewport: SIZE, colorScheme: scheme, locale: "ja-JP" })).newPage();
      // The sidebar add-on is not running here; answer "nothing hidden".
      await page.route("**/addons/sidebar/api/hidden**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"hidden":[]}' }));
      await page.goto(base + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(3000);
      await page.screenshot({ path: out(name) });
      log(name);
      await page.context().close();
    }
  } finally {
    try {
      process.kill(-server.pid);
    } catch {
      /* already gone */
    }
  }
}

const only = process.argv[2];
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  if (!only || only === "app") await appPages(browser);
  if (!only || only === "addons") await addonPages(browser, loadable());
  if (!only || only === "heatmap") await heatmapOnSite(browser);
} finally {
  await browser.close();
}
