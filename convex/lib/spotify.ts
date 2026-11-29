// Spotify listening, the pure parts: sign-in URL, turning Spotify's episode and chapter objects into
// rows, merging new progress into a row, and summarizing what was heard between two local dates.
// spotify.ts does the calls and the database work.
import { localParts } from "./reminders";
import { DEFAULT_TZ } from "./lifeos";

export const SPOTIFY_ACCOUNTS = "https://accounts.spotify.com";
export const SPOTIFY_API = "https://api.spotify.com/v1";

// Read-only, and only what the listening log needs:
// - user-read-playback-position: how far into each episode and chapter (resume points)
// - user-read-currently-playing: the episode playing right now, for shows he doesn't follow
// - user-library-read: followed shows, saved episodes and audiobooks in his library
export const SCOPES = ["user-read-playback-position", "user-read-currently-playing", "user-library-read"];

export const STATE_TTL_MS = 15 * 60 * 1000;
// A move smaller than this is noise (pausing, a few seconds of scrubbing), not listening
export const MIN_MOVE_MS = 30 * 1000;
export const MAX_SNAPSHOTS = 40;

export function authorizeUrl(clientId: string, redirectUri: string, state: string) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: SCOPES.join(" "),
    redirect_uri: redirectUri,
    state,
  });
  return `${SPOTIFY_ACCOUNTS}/authorize?${q}`;
}

export type Snapshot = { at: string; positionMs: number; finished: boolean; baseline?: boolean };

// What Spotify told us about one episode or chapter. Titles and progress only: descriptions,
// images and links are left out on purpose (Claude gets no more than the quiz needs).
export type Item = {
  spotifyId: string;
  kind: "episode" | "chapter";
  title: string;
  parentId: string;
  parentName: string;
  authors?: string;
  chapterNumber?: number;
  parentTotal?: number;
  releaseDate?: string;
  durationMs: number;
  positionMs: number;
  finished: boolean;
};

const resume = (o: any) => ({
  positionMs: Math.max(0, Number(o?.resume_point?.resume_position_ms) || 0),
  finished: !!o?.resume_point?.fully_played,
});

// An episode object (from a show's episode list, saved episodes or Get Episode). `show` is passed
// when the episode came from a show's list, which leaves the show out of each episode.
export function episodeItem(ep: any, show?: any): Item | null {
  if (!ep?.id || ep.type === "track") return null;
  const s = ep.show || show || {};
  return {
    spotifyId: String(ep.id),
    kind: "episode",
    title: String(ep.name ?? "Untitled episode"),
    parentId: String(s.id ?? ""),
    parentName: String(s.name ?? "Unknown show"),
    ...(ep.release_date ? { releaseDate: String(ep.release_date) } : {}),
    durationMs: Math.max(0, Number(ep.duration_ms) || 0),
    ...resume(ep),
  };
}

// A chapter object from an audiobook's chapter list
export function chapterItem(ch: any, book: any): Item | null {
  if (!ch?.id) return null;
  const authors = (Array.isArray(book?.authors) ? book.authors : []).map((a: any) => a?.name).filter(Boolean).join(", ");
  const n = Number(ch.chapter_number);
  const total = Number(book?.total_chapters);
  return {
    spotifyId: String(ch.id),
    kind: "chapter",
    title: String(ch.name ?? "Untitled chapter"),
    parentId: String(book?.id ?? ""),
    parentName: String(book?.name ?? "Unknown audiobook"),
    ...(authors ? { authors } : {}),
    // Spotify numbers chapters from 0
    ...(Number.isFinite(n) ? { chapterNumber: n + 1 } : {}),
    ...(Number.isFinite(total) && total > 0 ? { parentTotal: total } : {}),
    durationMs: Math.max(0, Number(ch.duration_ms) || 0),
    ...resume(ch),
  };
}

// Something has been listened to: in progress or finished
export const started = (it: Item) => it.finished || it.positionMs > 0;

export type Row = Item & { firstHeardAt: string; lastHeardAt: string; history: Snapshot[] };

// Merge what Spotify reports now into the stored row. Returns the fields to write, or null when
// nothing moved. `baseline` marks the first scan after connecting: whatever was already played
// is recorded but doesn't count as listening that day.
export function mergeItem(existing: Row | null, it: Item, now: string, baseline: boolean): Row | null {
  const snap: Snapshot = { at: now, positionMs: it.positionMs, finished: it.finished, ...(baseline ? { baseline: true } : {}) };
  if (!existing) {
    if (!started(it)) return null;
    return { ...it, firstHeardAt: now, lastHeardAt: now, history: [snap] };
  }
  const moved = it.finished !== existing.finished || Math.abs(it.positionMs - existing.positionMs) >= MIN_MOVE_MS;
  const renamed = it.title !== existing.title || it.parentName !== existing.parentName || it.durationMs !== existing.durationMs ||
    it.parentTotal !== existing.parentTotal;
  if (!moved && !renamed) return null;
  if (!moved) return { ...existing, ...it, positionMs: existing.positionMs, finished: existing.finished };
  // (Spotify can reset the position to 0 once an episode is fully played; `reached` below counts a
  // finished snapshot to the end, so that never reads as starting over.)
  const history = [...existing.history, snap].slice(-MAX_SNAPSHOTS);
  return { ...existing, ...it, lastHeardAt: now, history };
}

export const localDate = (iso: string, tz = DEFAULT_TZ) => localParts(new Date(iso), tz).dateKey;
const minutes = (ms: number) => Math.round(ms / 60000);

// Where a snapshot leaves him: a finished item counts to its end
const reached = (s: Snapshot, durationMs: number) => (s.finished && durationMs ? durationMs : s.positionMs);

// The stretch of one row heard between two local dates (inclusive), or null if it didn't move then
export function heardBetween(row: Row, from: string, to: string, tz = DEFAULT_TZ) {
  const snaps = [...row.history].sort((a, b) => a.at.localeCompare(b.at));
  const inRange = (s: Snapshot) => {
    const d = localDate(s.at, tz);
    return d >= from && d <= to;
  };
  const first = snaps.findIndex((s) => !s.baseline && inRange(s));
  if (first < 0) return null;
  const during = snaps.slice(first).filter((s) => !s.baseline && inRange(s));
  const prior = first > 0 ? snaps[first - 1] : null;
  let fromMs = prior ? reached(prior, row.durationMs) : 0;
  const toMs = Math.max(...during.map((s) => reached(s, row.durationMs)));
  // Started over (or a finished episode played again): count from the beginning
  if (toMs < fromMs || (prior?.finished && !during[during.length - 1].finished)) fromMs = 0;
  const last = during[during.length - 1];
  return {
    fromMs,
    toMs,
    finished: last.finished,
    lastHeard: localDate(last.at, tz),
  };
}

// What get_listening and the app's Listening card show: podcasts episode by episode, audiobooks
// grouped by book with the chapters heard, each with the part heard in minutes.
export function summarize(rows: Row[], from: string, to: string, tz = DEFAULT_TZ) {
  const podcasts: any[] = [];
  const books = new Map<string, any>();
  for (const row of rows) {
    const h = heardBetween(row, from, to, tz);
    if (!h) continue;
    const length = minutes(row.durationMs);
    const part = {
      heardFromMin: minutes(h.fromMs),
      heardToMin: minutes(h.toMs),
      lengthMin: length,
      percent: row.durationMs ? Math.min(100, Math.round((h.toMs / row.durationMs) * 100)) : 0,
      finished: h.finished,
      lastHeard: h.lastHeard,
    };
    if (row.kind === "episode") {
      podcasts.push({ show: row.parentName, episode: row.title, ...(row.releaseDate ? { released: row.releaseDate } : {}), ...part });
    } else {
      let b = books.get(row.parentId);
      if (!b) {
        b = { book: row.parentName, ...(row.authors ? { authors: row.authors } : {}), ...(row.parentTotal ? { totalChapters: row.parentTotal } : {}), chapters: [], lastHeard: h.lastHeard };
        books.set(row.parentId, b);
      }
      b.chapters.push({ number: row.chapterNumber ?? null, title: row.title, ...part });
      if (h.lastHeard > b.lastHeard) b.lastHeard = h.lastHeard;
    }
  }
  podcasts.sort((a, b) => b.lastHeard.localeCompare(a.lastHeard) || a.show.localeCompare(b.show));
  const audiobooks = [...books.values()]
    .map((b) => {
      b.chapters.sort((x: any, y: any) => (x.number ?? 0) - (y.number ?? 0));
      const done = b.chapters.filter((c: any) => c.finished).length;
      const furthest = b.chapters[b.chapters.length - 1];
      return { ...b, chaptersFinished: done, upTo: furthest?.number ?? null };
    })
    .sort((a, b) => b.lastHeard.localeCompare(a.lastHeard));
  return { from, to, podcasts, audiobooks };
}

// Overall progress through each audiobook he has started: chapters finished of the total, and the
// chapter he's on. Used by the app's card alongside the week's listening.
export function bookProgress(rows: Row[]) {
  const books = new Map<string, any>();
  for (const r of rows) {
    if (r.kind !== "chapter") continue;
    const b = books.get(r.parentId) || { book: r.parentName, totalChapters: r.parentTotal ?? null, finished: 0, current: null as number | null, lastHeardAt: "" };
    if (r.finished) b.finished++;
    if (r.chapterNumber && !r.finished && r.positionMs > 0 && (b.current === null || r.chapterNumber > b.current)) b.current = r.chapterNumber;
    if (r.lastHeardAt > b.lastHeardAt) b.lastHeardAt = r.lastHeardAt;
    if (r.parentTotal) b.totalChapters = r.parentTotal;
    books.set(r.parentId, b);
  }
  return [...books.values()].sort((a, b) => b.lastHeardAt.localeCompare(a.lastHeardAt)).map(({ lastHeardAt, ...b }) => b);
}

export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export function addDays(dateKey: string, n: number) {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
