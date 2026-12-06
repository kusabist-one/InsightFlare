/**
 * The app's login, for add-on pages served under the app's host.
 *
 * On SSO_HOST the app's login cookie reaches the add-on's Worker. The Worker
 * hands that cookie to the app (service binding INSIGHT) and lets the app say
 * who it is and which sites they may see. Every decision about access is the
 * app's; the add-on only follows the answer.
 *
 * heatmap and weekly-report carry their own, older copies of these functions.
 *
 * Bindings: INSIGHT (the app)
 * Vars:     SSO_HOST, SSO_PREFIX
 */
import { messagePage } from "./shell.js";

const MAX_TEAMS = 20;

/** The app's own rule for a site's name in its URLs (src/lib/dashboard/server.ts, getSiteSlug). */
export function siteSlugOf(site) {
  const slug = String(site.domain || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || String(site.id).slice(0, 8);
}

/** The site with these URL names, if this person may see it; otherwise null. */
export function findSite(access, teamSlug, siteSlug) {
  return access.sites.find((site) => site.teamSlug === teamSlug && site.slug === siteSlug) || null;
}

/**
 * "/<team>/<site>" → that site, if this person may see it. undefined: the path
 * is not a site path. null: no such site among the ones they may see.
 */
export function scopedSite(path, access) {
  const match = /^\/([A-Za-z0-9_-]{1,120})\/([A-Za-z0-9_-]{1,255})\/?$/.exec(path);
  if (!match) return undefined;
  return findSite(access, match[1], match[2]);
}

/**
 * Asks the app who the cookie belongs to and which sites that person may see.
 * role is "admin", "user", "anonymous" or "error"; sites are the app's own
 * answer, so team membership and per-member site limits apply here unchanged.
 *
 * Each site carries canManage: whether the app lets this person change the
 * site's settings. That is the app's rule (src/lib/dashboard/permissions.ts,
 * canManageTeam): administrators, and the owner and admins of the site's team.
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
        const canManage = role === "admin" || team.membershipRole === "owner" || team.membershipRole === "admin";
        return (Array.isArray(data) ? data : []).map((site) => ({ ...site, teamSlug: String(team.slug || ""), canManage }));
      }),
    );
    const sites = lists
      .flat()
      .filter((site) => typeof site?.id === "string")
      .map((site) => ({ id: site.id, name: String(site.name || ""), domain: String(site.domain || ""), teamSlug: site.teamSlug, slug: siteSlugOf(site), canManage: site.canManage }));
    return { role, sites };
  } catch {
    return none("error");
  }
}

export function ssoMessage(env, status, title, text) {
  return messagePage({ status, title, text, fontBase: env.SSO_PREFIX });
}

/**
 * Sends the visitor to the app's login page; the app returns them to `path`
 * (a path on the app's host) once they have signed in.
 */
export function toAppLogin(env, path) {
  const location = `https://${env.SSO_HOST}/login?next=${encodeURIComponent(path)}`;
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

/**
 * Runs `page(path, access)` for someone logged in to the app; everyone else is
 * sent away. `path` is the part after SSO_PREFIX. Paths under /api/ answer
 * with a status instead of a redirect or a page, because a script asks them.
 *
 * Only GET and HEAD get through unless `write` is set. A write must come from
 * a page on this host: the cookie alone is not proof that the person meant it.
 */
export async function ssoRequest(request, env, url, page, { write = false } = {}) {
  const prefix = env.SSO_PREFIX;
  const rest = prefix && url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : null;
  if (rest === null || (rest && !rest.startsWith("/"))) return new Response("Not found", { status: 404 });
  const reading = request.method === "GET" || request.method === "HEAD";
  if (!reading && !(write && request.method === "POST")) return new Response("Method not allowed", { status: 405 });
  if (!reading && request.headers.get("origin") !== `https://${env.SSO_HOST}`) return new Response("Forbidden", { status: 403 });
  const api = rest.startsWith("/api/");
  const access = await ssoAccess(request, env);
  const { role } = access;
  if (role === "anonymous") return api ? new Response("Unauthorized", { status: 401 }) : toAppLogin(env, url.pathname);
  if (role === "error") {
    if (api) return new Response("Service unavailable", { status: 503 });
    return ssoMessage(env, 503, "ログインを確かめられませんでした", "Kusabist Insight に問い合わせられませんでした。少し待って、開き直してください。");
  }
  if (rest === "") {
    return new Response(null, { status: 302, headers: { location: `${prefix}/`, "cache-control": "no-store" } });
  }
  return page(rest, access);
}
