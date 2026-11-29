// Spotify listening: which podcast episodes and audiobook chapters he played, and how far, so
// Claude can build the daily synthesis and weekly quiz from them (connector tool get_listening).
//
// Setup (once): create an app at developer.spotify.com (the owner needs Premium), add this
// deployment's redirect URI (Settings → Spotify shows it: <CONVEX_SITE_URL>/spotify/callback), then
//   npx convex env set SPOTIFY_CLIENT_ID <id>
//   npx convex env set SPOTIFY_CLIENT_SECRET <secret>
// and tap Connect Spotify in the app's Settings.
//
// How it tracks, given what Spotify's Web API offers (recently-played has no podcasts):
// - every 3 hours, `scan` reads resume points: the newest episodes of every followed show, saved
//   episodes, and every chapter of the audiobooks in his library
// - every 10 minutes, `checkNowPlaying` records the episode playing right now, which catches shows he
//   doesn't follow; the next scan keeps their progress current
// Only titles and progress are stored. Tokens never leave the server.
import {
  action,
  query,
  mutation,
  internalAction,
  internalQuery,
  internalMutation,
  httpAction,
  ActionCtx,
  QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { DEFAULT_USER, SITE_URL } from "./lib/reminders";
import { requireAppKey } from "./lib/auth";
import { DEFAULT_TZ } from "./lib/lifeos";
import * as S from "./lib/spotify";

const MAX_SHOWS = 40; // followed shows checked per scan
const EPISODES_PER_SHOW = 10; // newest episodes of each
const MAX_BOOKS = 10; // audiobooks in the library
const MAX_CHAPTER_PAGES = 4; // 50 chapters a page
const MAX_OPEN = 20; // recently heard, unfinished episodes refreshed one by one
const OPEN_DAYS = 14;

const clientId = () => process.env.SPOTIFY_CLIENT_ID || "";
const clientSecret = () => process.env.SPOTIFY_CLIENT_SECRET || "";
const configured = () => !!(clientId() && clientSecret());
// Names only (never values), so Settings can say which one Convex doesn't see
const missingVars = () => ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"].filter((k) => !process.env[k]);
export const redirectUri = () =>
  process.env.SPOTIFY_REDIRECT_URI || `${(process.env.CONVEX_SITE_URL || "").replace(/\/$/, "")}/spotify/callback`;

const authRow = (ctx: QueryCtx) =>
  ctx.db.query("spotifyAuth").withIndex("by_userId", (q) => q.eq("userId", DEFAULT_USER)).first();

const statusOf = (a: any) => ({
  configured: configured(),
  connected: !!a?.refreshToken,
  connectedAt: a?.connectedAt ?? null,
  lastSyncAt: a?.lastSyncAt ?? null,
  lastError: a?.lastError ?? null,
});

const itemFields = {
  spotifyId: v.string(),
  kind: v.union(v.literal("episode"), v.literal("chapter")),
  title: v.string(),
  parentId: v.string(),
  parentName: v.string(),
  authors: v.optional(v.string()),
  chapterNumber: v.optional(v.number()),
  parentTotal: v.optional(v.number()),
  releaseDate: v.optional(v.string()),
  durationMs: v.number(),
  positionMs: v.number(),
  finished: v.boolean(),
};

// ---- Called by the app ----

// Settings: whether the app keys are set, whether Spotify is connected, the last check, and the
// redirect URI to paste into the Spotify dashboard
export const status = query({
  args: { appKey: v.optional(v.string()) },
  handler: async (ctx, { appKey }) => {
    requireAppKey(appKey);
    return { ...statusOf(await authRow(ctx)), missing: missingVars(), redirectUri: redirectUri() };
  },
});

// Connect Spotify: a one-time state, then Spotify's sign-in page. An action, so the state comes
// from a real random source.
export const connectUrl = action({
  args: { appKey: v.optional(v.string()) },
  handler: async (ctx, { appKey }): Promise<string> => {
    requireAppKey(appKey);
    if (!configured()) throw new Error("Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Convex first (see Settings → Spotify).");
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const state = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    await ctx.runMutation(internal.spotify.saveState, { state });
    return S.authorizeUrl(clientId(), redirectUri(), state);
  },
});

// Forget the tokens (the listening log stays). Reconnecting starts a new baseline.
export const disconnect = mutation({
  args: { appKey: v.optional(v.string()) },
  handler: async (ctx, { appKey }) => {
    requireAppKey(appKey);
    const a = await authRow(ctx);
    if (a) await ctx.db.delete(a._id);
    return statusOf(null);
  },
});

// The Listening card: the last 7 days (or from..to) plus progress through each audiobook
export const listening = query({
  args: { appKey: v.optional(v.string()), from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, { appKey, from, to }) => {
    requireAppKey(appKey);
    const a = await authRow(ctx);
    const range = rangeOf(from, to);
    const rows = await rowsSince(ctx, S.addDays(range.from, -1));
    const all = await rowsSince(ctx, S.addDays(range.to, -365));
    return { ...statusOf(a), ...S.summarize(rows, range.from, range.to), books: S.bookProgress(all.filter((r) => r.kind === "chapter")) };
  },
});

// ---- Called by the Claude connector (http.ts) ----

export const listeningSummary = internalQuery({
  args: { from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, { from, to }) => {
    const a = await authRow(ctx);
    const range = rangeOf(from, to);
    const rows = await rowsSince(ctx, S.addDays(range.from, -1));
    const status = statusOf(a);
    return {
      connected: status.connected,
      lastSyncAt: status.lastSyncAt,
      ...(status.lastError ? { lastError: status.lastError } : {}),
      ...S.summarize(rows, range.from, range.to),
      note: !status.connected
        ? "Spotify isn't connected: he can connect it in Life OS Settings → Spotify. Until then, ask what he listened to."
        : "Progress comes from Spotify every few hours, so the last hours may be missing. heardFromMin to heardToMin is the part he played in this range. Titles only: find the content elsewhere (e.g. the episode's YouTube version saved to Reader).",
    };
  },
});

// A date range: default the last 7 days ending today (local); at most 92 days
function rangeOf(from?: string, to?: string) {
  const today = S.localDate(new Date().toISOString(), DEFAULT_TZ);
  const end = to || today;
  const start = from || S.addDays(end, -6);
  if (!S.isDate(start) || !S.isDate(end)) throw new Error("Dates must be YYYY-MM-DD");
  if (start > end) throw new Error("from must be on or before to");
  if (S.addDays(start, 92) < end) throw new Error("Ask for 92 days or fewer");
  return { from: start, to: end };
}

// Rows whose progress moved on or after a date (UTC midnight, a day early to cover the timezone)
async function rowsSince(ctx: QueryCtx, dateKey: string): Promise<S.Row[]> {
  const rows = await ctx.db
    .query("listening")
    .withIndex("by_user_last", (q) => q.eq("userId", DEFAULT_USER).gte("lastHeardAt", `${dateKey}T00:00:00.000Z`))
    .collect();
  return rows.map(toRow);
}

function toRow(doc: any): S.Row {
  const { _id, _creationTime, userId, ...row } = doc;
  return row;
}

// ---- Sign-in plumbing (internal) ----

export const saveState = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const now = Date.now();
    for (const r of await ctx.db.query("spotifyStates").collect()) {
      if (now - r.createdAt > S.STATE_TTL_MS) await ctx.db.delete(r._id);
    }
    await ctx.db.insert("spotifyStates", { state, createdAt: now });
  },
});

// One use only: true when the state was issued here in the last 15 minutes
export const takeState = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const row = await ctx.db.query("spotifyStates").withIndex("by_state", (q) => q.eq("state", state)).first();
    if (!row) return false;
    await ctx.db.delete(row._id);
    return Date.now() - row.createdAt <= S.STATE_TTL_MS;
  },
});

export const getAuth = internalQuery({ args: {}, handler: (ctx) => authRow(ctx) });

// `connecting`: a fresh sign-in replaces the row, starts a new baseline and runs the first scan now
export const saveTokens = internalMutation({
  args: {
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    expiresAt: v.number(),
    scope: v.optional(v.string()),
    connecting: v.optional(v.boolean()),
  },
  handler: async (ctx, { connecting, ...t }) => {
    const a = await authRow(ctx);
    if (connecting) {
      if (!t.refreshToken) throw new Error("Spotify didn't send a refresh token");
      const row = { userId: DEFAULT_USER, ...t, connectedAt: new Date().toISOString(), baselineDone: false };
      if (a) await ctx.db.replace(a._id, row);
      else await ctx.db.insert("spotifyAuth", row);
      await ctx.scheduler.runAfter(0, internal.spotify.scan, {});
      return;
    }
    if (!a) return; // disconnected meanwhile: don't bring it back
    await ctx.db.patch(a._id, { accessToken: t.accessToken, expiresAt: t.expiresAt, ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}), ...(t.scope ? { scope: t.scope } : {}) });
  },
});

export const setStatus = internalMutation({
  args: { ok: v.boolean(), error: v.optional(v.string()), baselineDone: v.optional(v.boolean()) },
  handler: async (ctx, { ok, error, baselineDone }) => {
    const a = await authRow(ctx);
    if (!a) return;
    await ctx.db.patch(a._id, ok
      ? { lastSyncAt: new Date().toISOString(), lastError: undefined, ...(baselineDone ? { baselineDone: true } : {}) }
      : { lastError: error || "Spotify check failed" });
  },
});

// ---- The listening log ----

export const record = internalMutation({
  args: { items: v.array(v.object(itemFields)), baseline: v.boolean() },
  handler: async (ctx, { items, baseline }) => {
    const now = new Date().toISOString();
    let added = 0, moved = 0;
    for (const it of items) {
      const doc = await ctx.db
        .query("listening")
        .withIndex("by_user_spotify", (q) => q.eq("userId", DEFAULT_USER).eq("spotifyId", it.spotifyId))
        .first();
      const merged = S.mergeItem(doc ? toRow(doc) : null, it as S.Item, now, baseline);
      if (!merged) continue;
      if (doc) {
        if (merged.lastHeardAt !== doc.lastHeardAt) moved++;
        await ctx.db.replace(doc._id, { userId: DEFAULT_USER, ...merged });
      } else {
        added++;
        await ctx.db.insert("listening", { userId: DEFAULT_USER, ...merged });
      }
    }
    return { added, moved };
  },
});

// Episodes heard lately but not finished, to refresh one by one (they may be from shows he doesn't follow)
export const openEpisodes = internalQuery({
  args: {},
  handler: async (ctx) => {
    const since = new Date(Date.now() - OPEN_DAYS * 864e5).toISOString();
    const rows = await ctx.db
      .query("listening")
      .withIndex("by_user_last", (q) => q.eq("userId", DEFAULT_USER).gte("lastHeardAt", since))
      .collect();
    return rows.filter((r) => r.kind === "episode" && !r.finished).map((r) => r.spotifyId);
  },
});

// ---- Talking to Spotify (actions) ----

class SpotifyError extends Error {}

async function tokenRequest(body: URLSearchParams) {
  const r = await fetch(`${S.SPOTIFY_ACCOUNTS}/api/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${clientId()}:${clientSecret()}`)}`,
    },
    body: body.toString(),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.access_token) {
    const why = j?.error_description || j?.error;
    throw new SpotifyError(`Spotify sign-in failed (${r.status}${why ? `: ${why}` : ""}). If it keeps failing, tap Connect Spotify again.`);
  }
  return j;
}

type Session = { ctx: ActionCtx; auth: any; token: string };

async function freshToken(ctx: ActionCtx, auth: any, force = false): Promise<string> {
  if (!force && auth.accessToken && (auth.expiresAt ?? 0) > Date.now() + 60_000) return auth.accessToken;
  const j = await tokenRequest(new URLSearchParams({ grant_type: "refresh_token", refresh_token: auth.refreshToken }));
  const expiresAt = Date.now() + (Number(j.expires_in) || 3600) * 1000;
  await ctx.runMutation(internal.spotify.saveTokens, {
    accessToken: j.access_token,
    expiresAt,
    ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}),
    ...(j.scope ? { scope: j.scope } : {}),
  });
  Object.assign(auth, { accessToken: j.access_token, expiresAt, ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}) });
  return j.access_token;
}

// GET from the Web API. A 401 refreshes the token once; 204 (nothing playing) is null.
async function api(s: Session, path: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${S.SPOTIFY_API}${path}`, { headers: { Authorization: `Bearer ${s.token}` } });
    if (r.status === 401 && attempt === 0) {
      s.token = await freshToken(s.ctx, s.auth, true);
      continue;
    }
    if (r.status === 204) return null;
    if (r.status === 429) throw new SpotifyError("Spotify asked to slow down (rate limit); the next check picks up from here.");
    if (r.status === 403) {
      throw new SpotifyError("Spotify refused (403). Developer apps only work while the app owner has Premium, and for accounts listed under the app's User Management.");
    }
    if (!r.ok) throw new SpotifyError(`Spotify error ${r.status} on ${path.split("?")[0]}`);
    return r.json();
  }
}

// Follow Spotify's `next` link, but only back to the Web API (the token goes nowhere else)
const nextPath = (next: any) => (typeof next === "string" && next.startsWith(`${S.SPOTIFY_API}/`) ? next.slice(S.SPOTIFY_API.length) : null);

async function openSession(ctx: ActionCtx): Promise<Session | null> {
  if (!configured()) return null;
  const auth = await ctx.runQuery(internal.spotify.getAuth, {});
  if (!auth?.refreshToken) return null;
  return { ctx, auth, token: await freshToken(ctx, auth) };
}

async function collect(s: Session): Promise<S.Item[]> {
  const found = new Map<string, S.Item>();
  const add = (it: S.Item | null) => {
    if (it && S.started(it)) found.set(it.spotifyId, it);
  };
  // Followed shows, newest episodes of each
  const shows: any[] = [];
  for (let path: string | null = "/me/shows?limit=50"; path && shows.length < MAX_SHOWS; ) {
    const page = await api(s, path);
    for (const it of page?.items || []) if (it?.show?.id) shows.push(it.show);
    path = nextPath(page?.next);
  }
  for (const show of shows.slice(0, MAX_SHOWS)) {
    const page = await api(s, `/shows/${encodeURIComponent(show.id)}/episodes?limit=${EPISODES_PER_SHOW}`);
    for (const ep of page?.items || []) add(S.episodeItem(ep, show));
  }
  // Saved episodes ("Your Episodes")
  const saved = await api(s, "/me/episodes?limit=50");
  for (const it of saved?.items || []) add(S.episodeItem(it?.episode));
  // Audiobooks in the library, chapter by chapter
  const books = await api(s, "/me/audiobooks?limit=50");
  for (const it of (books?.items || []).slice(0, MAX_BOOKS)) {
    const book = it?.audiobook || it;
    if (!book?.id) continue;
    let pages = 0;
    for (let path: string | null = `/audiobooks/${encodeURIComponent(book.id)}/chapters?limit=50`; path && pages < MAX_CHAPTER_PAGES; pages++) {
      const page = await api(s, path);
      for (const ch of page?.items || []) add(S.chapterItem(ch, book));
      path = nextPath(page?.next);
    }
  }
  // Episodes caught playing from shows he doesn't follow: refresh where they stand
  const open: string[] = await s.ctx.runQuery(internal.spotify.openEpisodes, {});
  for (const id of open.filter((id) => !found.has(id)).slice(0, MAX_OPEN)) {
    add(S.episodeItem(await api(s, `/episodes/${encodeURIComponent(id)}`)));
  }
  return [...found.values()];
}

// Every 3 hours (crons.ts), and right after connecting
export const scan = internalAction({
  args: {},
  handler: async (ctx): Promise<Record<string, unknown>> => {
    let s: Session | null = null;
    try {
      s = await openSession(ctx);
      if (!s) return { skipped: true };
      const baseline = !s.auth.baselineDone;
      const items = await collect(s);
      const counts: { added: number; moved: number } = await ctx.runMutation(internal.spotify.record, { items, baseline });
      await ctx.runMutation(internal.spotify.setStatus, { ok: true, ...(baseline ? { baselineDone: true } : {}) });
      return { ...counts, baseline };
    } catch (e: any) {
      await ctx.runMutation(internal.spotify.setStatus, { ok: false, error: String(e?.message || e) });
      return { error: String(e?.message || e) };
    }
  },
});

// Every 10 minutes (crons.ts): the episode playing right now. Spotify's now-playing doesn't cover
// audiobooks; those come from the scan.
export const checkNowPlaying = internalAction({
  args: {},
  handler: async (ctx): Promise<Record<string, unknown>> => {
    try {
      const s = await openSession(ctx);
      if (!s) return { skipped: true };
      const np = await api(s, "/me/player/currently-playing?additional_types=episode");
      if (!np?.item || np.currently_playing_type !== "episode") return { playing: null };
      const it = S.episodeItem(np.item);
      if (!it) return { playing: null };
      it.positionMs = Math.max(0, Number(np.progress_ms) || 0);
      it.finished = it.durationMs > 0 && it.positionMs >= it.durationMs - S.MIN_MOVE_MS;
      if (!S.started(it)) return { playing: it.title };
      await ctx.runMutation(internal.spotify.record, { items: [it], baseline: false });
      return { playing: it.title };
    } catch (e: any) {
      await ctx.runMutation(internal.spotify.setStatus, { ok: false, error: String(e?.message || e) });
      return { error: String(e?.message || e) };
    }
  },
});

// ---- Spotify's redirect back after sign-in: GET /spotify/callback (routed in http.ts) ----

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function page(status: number, title: string, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Life OS</title>
<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#f7f4ee;color:#2a2a2a;margin:0;padding:48px 20px}
main{max-width:420px;margin:0 auto}h1{font-family:ui-serif,Georgia,serif;font-weight:600;font-size:1.5rem}
a{color:#1f4e8c}@media(prefers-color-scheme:dark){body{background:#1b1a18;color:#ece8e1}a{color:#8fb4ea}}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p><p><a href="${SITE_URL}?section=health">Back to Life OS</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer", // the URL holds a one-time code
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    },
  });
}

export const callback = httpAction(async (ctx, req) => {
  const q = new URL(req.url).searchParams;
  const error = q.get("error");
  const code = q.get("code");
  const state = q.get("state");
  if (error) {
    return page(400, "Spotify wasn't connected", error === "access_denied" ? "You declined on Spotify's page, so nothing was connected." : `Spotify said: ${error}.`);
  }
  if (!code || !state || !(await ctx.runMutation(internal.spotify.takeState, { state }))) {
    return page(400, "This sign-in link has expired", "Go back to Life OS and tap Connect Spotify again.");
  }
  if (!configured()) return page(500, "Spotify isn't set up yet", "Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Convex, then try again.");
  try {
    const j = await tokenRequest(new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri() }));
    await ctx.runMutation(internal.spotify.saveTokens, {
      accessToken: j.access_token,
      ...(j.refresh_token ? { refreshToken: String(j.refresh_token) } : {}),
      expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000,
      ...(j.scope ? { scope: j.scope } : {}),
      connecting: true,
    });
  } catch (e: any) {
    return page(502, "Couldn't finish connecting", String(e?.message || e));
  }
  return page(200, "Spotify is connected", "Life OS now checks your podcasts and audiobooks every few hours, and the first check is running. Whatever you had already played counts as before today. You can close this page (on iPhone, tap Done at the top).");
});
