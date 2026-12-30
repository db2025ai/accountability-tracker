// Closet: the data behind the Closet app (docs/closet/, its own Home Screen app) and the connector's
// closet tools (closetTools.ts). The app works without Claude: it stores photos, picks outfits with
// plain rules (docs/closet/rules.js) and logs what he wore. Claude is for when he asks.
import { query, mutation, action, internalQuery, internalMutation, internalAction, QueryCtx, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { DEFAULT_USER } from "./lib/reminders";
import { requireAppKey } from "./lib/auth";
import { service, retouch as askModel } from "./lib/retouch";
import { cleanItem, cleanGuide, text, isDate, DEFAULTS, FEELS, FIT_NOTES } from "./lib/closet";

const key = { appKey: v.optional(v.string()) };
const now = () => new Date().toISOString();
const mine = (q: any) => q.eq("userId", DEFAULT_USER);

const settings = (ctx: QueryCtx) => ctx.db.query("closetSettings").withIndex("by_user", mine).first();

// Every write goes through here, so the app's cheap `rev` check notices it
async function touch(ctx: MutationCtx, patch: Record<string, any> = {}) {
  const row = await settings(ctx);
  if (row) await ctx.db.patch(row._id, { ...patch, rev: row.rev + 1 });
  else await ctx.db.insert("closetSettings", { userId: DEFAULT_USER, rev: 1, words: "", ...patch });
}

// A row by its id string, only from the table it should be in
async function find<T extends "closetItems" | "closetWears" | "closetOutfits" | "closetVotes" | "closetTrips" | "closetInspo">(ctx: QueryCtx, table: T, id: string) {
  const real = ctx.db.normalizeId(table, id);
  const row = real ? await ctx.db.get(real) : null;
  if (!row) throw new Error("not found");
  return row;
}

async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function drop(ctx: MutationCtx, ...files: (Id<"_storage"> | undefined)[]) {
  for (const f of files) if (f && (await ctx.db.system.get(f))) await ctx.storage.delete(f);
}

// Item ids that still exist, once each, in the order given
async function realItems(ctx: QueryCtx, ids: string[]) {
  const out: string[] = [];
  for (const id of ids) {
    const real = ctx.db.normalizeId("closetItems", id);
    if (real && !out.includes(real) && (await ctx.db.get(real))) out.push(real);
  }
  return out;
}

async function everything(ctx: QueryCtx) {
  const [items, wears, outfits, votes, trips, inspo, s] = await Promise.all([
    ctx.db.query("closetItems").withIndex("by_user", mine).collect(),
    ctx.db.query("closetWears").withIndex("by_user_date", mine).order("desc").take(1000),
    ctx.db.query("closetOutfits").withIndex("by_user", mine).collect(),
    ctx.db.query("closetVotes").withIndex("by_user", mine).order("desc").take(1000),
    ctx.db.query("closetTrips").withIndex("by_user", mine).collect(),
    ctx.db.query("closetInspo").withIndex("by_user", mine).collect(),
    settings(ctx),
  ]);
  return { items, wears, outfits, votes, trips, inspo, settings: s };
}
const plain = ({ _id, _creationTime, userId, ...rest }: any) => ({ id: _id as string, ...rest });

// ---- Called by the app ----

export const rev = query({
  args: key,
  handler: async (ctx, { appKey }) => {
    requireAppKey(appKey);
    return (await settings(ctx))?.rev ?? 0;
  },
});

export const load = query({
  args: key,
  handler: async (ctx, { appKey }) => {
    requireAppKey(appKey);
    const all = await everything(ctx);
    const url = async (id?: Id<"_storage">) => (id ? await ctx.storage.getUrl(id) : null);
    const s = all.settings;
    return {
      rev: s?.rev ?? 0,
      words: s?.words ?? "",
      guide: s?.guide ?? null,
      city: s?.city ?? null,
      ai: { ready: !!service(), on: !!service() && !s?.aiOff, size: service()?.size ?? 0 },
      items: await Promise.all(all.items.map(async (i) => ({ ...plain(i), photoUrl: await url(i.photo), cutUrl: await url(i.cut), aiCutUrl: await url(i.aiCut) }))),
      wears: all.wears.map(plain),
      outfits: all.outfits.map(plain),
      votes: all.votes.map(plain),
      trips: all.trips.map(plain),
      inspo: await Promise.all(all.inspo.map(async (i) => ({ ...plain(i), photoUrl: await url(i.photo) }))),
    };
  },
});

export const uploadUrl = mutation({
  args: key,
  handler: async (ctx, { appKey }) => {
    requireAppKey(appKey);
    return await ctx.storage.generateUploadUrl();
  },
});

// One stored photo as bytes, for the download-everything button and the Google Drive backup
export const file = action({
  args: { ...key, id: v.id("_storage") },
  handler: async (ctx, { appKey, id }): Promise<{ type: string; data: ArrayBuffer }> => {
    requireAppKey(appKey);
    const blob = await ctx.storage.get(id);
    if (!blob) throw new Error("not found");
    return { type: blob.type || "image/jpeg", data: await blob.arrayBuffer() };
  },
});

export const addItem = mutation({
  args: { ...key, photo: v.id("_storage"), cut: v.optional(v.id("_storage")), fields: v.any() },
  handler: async (ctx, { appKey, photo, cut, fields }) => {
    requireAppKey(appKey);
    const f = cleanItem(fields);
    const category = f.category ?? "Shirts";
    const [dress, warmth] = DEFAULTS[category];
    const id = await ctx.db.insert("closetItems", {
      userId: DEFAULT_USER, name: "New piece", colors: [], dress, warmth, detailed: false, retired: false,
      ...f, category, photo, ...(cut ? { cut } : {}), createdAt: now(), updatedAt: now(),
    });
    await touch(ctx);
    return id;
  },
});

export const saveItem = mutation({
  args: { ...key, id: v.string(), fields: v.any() },
  handler: async (ctx, { appKey, id, fields }) => {
    requireAppKey(appKey);
    const row = await find(ctx, "closetItems", id);
    await ctx.db.patch(row._id, { ...cleanItem(fields), updatedAt: now() });
    await touch(ctx);
  },
});

export const removeItem = mutation({
  args: { ...key, id: v.string() },
  handler: async (ctx, { appKey, id }) => {
    requireAppKey(appKey);
    const row = await find(ctx, "closetItems", id);
    await ctx.db.delete(row._id);
    await drop(ctx, row.photo, row.cut, row.aiCut, row.aiRaw);
    await touch(ctx);
  },
});

// Redo one piece's photo with AI. The new picture comes back for the phone to cut out, then
// saveRetouch keeps the cutout and drops the picture. `photo` is a small JPEG the phone made, base64. `why` says what went wrong, never the key.
export const retouch = action({
  args: { ...key, id: v.string(), photo: v.string(), ratio: v.number() },
  handler: async (ctx, { appKey, id, photo, ratio }): Promise<{ file: string; url: string | null } | { why: string }> => {
    requireAppKey(appKey);
    if (!service()) return { why: "off" };
    if (photo.length > 1_500_000 || !/^[A-Za-z0-9+/=]+$/.test(photo) || !(ratio > 0)) return { why: "failed" };
    const start = await ctx.runMutation(internal.closet.spend, { id });
    if (!start) return { why: "off" };
    if ("stop" in start) return { why: start.stop as string };
    const made = await askModel(photo, start.category, ratio);
    if (!made.ok) return { why: made.why };
    const file = await ctx.storage.store(new Blob([made.bytes as any], { type: made.type }));
    await ctx.runMutation(internal.closet.holdRetouch, { id, file });
    return { file, url: await ctx.storage.getUrl(file) };
  },
});

// Count it before asking, so a burst can't run past the day's limit
export const spend = internalMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const row = await find(ctx, "closetItems", id);
    const s = await settings(ctx), today = now().slice(0, 10), count = s?.aiDay === today ? s.aiCount ?? 0 : 0;
    const month = today.slice(0, 7), inMonth = s?.aiMonth === month ? s.aiMonthCount ?? 0 : 0, use = service();
    if (!use) return null;
    if (inMonth >= use.perMonth) return { stop: "month" as const };
    if (count >= use.perDay) return { stop: "limit" as const };
    if (s) await ctx.db.patch(s._id, { aiDay: today, aiCount: count + 1, aiMonth: month, aiMonthCount: inMonth + 1 });
    return { category: row.category };
  },
});

export const holdRetouch = internalMutation({
  args: { id: v.string(), file: v.id("_storage") },
  handler: async (ctx, { id, file }) => {
    const row = await find(ctx, "closetItems", id);
    await drop(ctx, row.aiRaw);
    await ctx.db.patch(row._id, { aiRaw: file });
  },
});

export const saveRetouch = mutation({
  args: { ...key, id: v.string(), cut: v.optional(v.id("_storage")), ratio: v.optional(v.number()) },
  handler: async (ctx, { appKey, id, cut, ratio }) => {
    requireAppKey(appKey);
    const row = await find(ctx, "closetItems", id);
    await drop(ctx, row.aiRaw);
    if (cut) await drop(ctx, row.aiCut);
    await ctx.db.patch(row._id, { aiRaw: undefined, ...(cut ? { aiCut: cut, aiRatio: ratio && ratio > 0 ? ratio : undefined, useOwn: false, useOriginal: false } : {}), updatedAt: now() });
    await touch(ctx);
  },
});

const wearArgs = { date: v.string(), items: v.array(v.string()), feel: v.optional(v.string()), fits: v.optional(v.array(v.object({ item: v.string(), fit: v.string() }))) };
async function writeWear(ctx: MutationCtx, a: any, source: string) {
  if (!isDate(a.date)) throw new Error("date must be YYYY-MM-DD");
  const items = await realItems(ctx, a.items);
  if (!items.length) throw new Error("none of those pieces are in the closet");
  const row = {
    date: a.date as string, items,
    feel: FEELS.includes(a.feel) ? (a.feel as string) : undefined,
    fits: (a.fits ?? []).filter((f: any) => items.includes(f.item) && FIT_NOTES.includes(f.fit)),
  };
  if (a.id) {
    const old = await find(ctx, "closetWears", a.id);
    await ctx.db.patch(old._id, row);
    await touch(ctx);
    return old._id as string;
  }
  // The same outfit logged twice on one day is one entry
  const today = await ctx.db.query("closetWears").withIndex("by_user_date", (q) => q.eq("userId", DEFAULT_USER).eq("date", a.date)).collect();
  const same = today.find((w) => [...w.items].sort().join() === [...items].sort().join());
  if (same) {
    await ctx.db.patch(same._id, { ...row, feel: row.feel ?? same.feel, fits: row.fits.length ? row.fits : same.fits });
    await touch(ctx);
    return same._id as string;
  }
  const id = await ctx.db.insert("closetWears", { userId: DEFAULT_USER, ...row, source, createdAt: now() });
  await touch(ctx);
  return id as string;
}
export const saveWear = mutation({
  args: { ...key, id: v.optional(v.string()), ...wearArgs },
  handler: async (ctx, { appKey, ...a }) => {
    requireAppKey(appKey);
    return await writeWear(ctx, a, "app");
  },
});

// One vote per outfit: a second thumb on the same pieces replaces the first
export const vote = mutation({
  args: { ...key, items: v.array(v.string()), up: v.boolean(), mode: v.optional(v.string()), name: v.optional(v.string()) },
  handler: async (ctx, { appKey, up, ...a }) => {
    requireAppKey(appKey);
    const items = await realItems(ctx, a.items);
    if (items.length < 2) throw new Error("an outfit needs at least two pieces");
    const same = [...items].sort().join();
    const row = { items, up, mode: ["home", "office", "walk", "out"].includes(a.mode ?? "") ? a.mode : undefined, name: text(a.name, 60) || undefined, createdAt: now() };
    const old = (await ctx.db.query("closetVotes").withIndex("by_user", mine).collect()).find((o) => [...o.items].sort().join() === same);
    if (old) await ctx.db.patch(old._id, row);
    const id = old?._id ?? (await ctx.db.insert("closetVotes", { userId: DEFAULT_USER, ...row }));
    await touch(ctx);
    return id;
  },
});

export const addInspo = mutation({
  args: { ...key, photo: v.optional(v.id("_storage")), ratio: v.optional(v.number()), text: v.optional(v.string()) },
  handler: async (ctx, { appKey, photo, ratio, ...a }) => {
    requireAppKey(appKey);
    const t = text(a.text, 600);
    if (!photo && !t) throw new Error("add a photo, a link or a few words");
    const id = await ctx.db.insert("closetInspo", { userId: DEFAULT_USER, ...(photo ? { photo } : {}), ...(ratio ? { ratio } : {}), ...(t ? { text: t } : {}), lessons: [], createdAt: now() });
    await touch(ctx);
    return id;
  },
});

export const saveInspo = mutation({
  args: { ...key, id: v.string(), note: v.string(), less: v.boolean() },
  handler: async (ctx, { appKey, id, note, less }) => {
    requireAppKey(appKey);
    const row = await find(ctx, "closetInspo", id);
    await ctx.db.patch(row._id, { note: text(note, 300), less });
    await touch(ctx);
  },
});

// Delete a wear, a vote, a trip (with its outfits) or a piece of inspiration
export const remove = mutation({
  args: { ...key, kind: v.union(v.literal("wear"), v.literal("vote"), v.literal("trip"), v.literal("inspo")), id: v.string() },
  handler: async (ctx, { appKey, kind, id }) => {
    requireAppKey(appKey);
    if (kind === "inspo") {
      const row = await find(ctx, "closetInspo", id);
      await ctx.db.delete(row._id);
      await drop(ctx, row.photo);
    } else if (kind === "trip") {
      const row = await find(ctx, "closetTrips", id);
      for (const o of await ctx.db.query("closetOutfits").withIndex("by_user", mine).collect()) if (o.trip === row._id) await ctx.db.delete(o._id);
      await ctx.db.delete(row._id);
    } else {
      const row = await find(ctx, kind === "wear" ? "closetWears" : "closetVotes", id);
      await ctx.db.delete(row._id);
    }
    await touch(ctx);
  },
});

export const pack = mutation({
  args: { ...key, id: v.string(), packed: v.array(v.string()) },
  handler: async (ctx, { appKey, id, packed }) => {
    requireAppKey(appKey);
    const row = await find(ctx, "closetTrips", id);
    await ctx.db.patch(row._id, { packed: [...new Set(packed)].slice(0, 200) });
    await touch(ctx);
  },
});

export const saveSettings = mutation({
  args: { ...key, words: v.optional(v.string()), city: v.optional(v.object({ name: v.string(), lat: v.number(), lon: v.number() })), aiOff: v.optional(v.boolean()) },
  handler: async (ctx, { appKey, words, city, aiOff }) => {
    requireAppKey(appKey);
    await touch(ctx, {
      ...(words !== undefined ? { words: words.trim().slice(0, 4000) } : {}),
      ...(aiOff !== undefined ? { aiOff } : {}),
      ...(city ? { city: { ...city, name: text(city.name, 80) } } : {}),
    });
  },
});

// ---- Called by the Claude connector (closetTools.ts) ----

export const forClaude = internalQuery({
  args: { includeRetired: v.optional(v.boolean()) },
  handler: async (ctx, { includeRetired }) => {
    const all = await everything(ctx);
    const worn = new Map<string, { times: number; last: string; fit?: string; loved: number; off: number }>();
    for (const w of [...all.wears].reverse()) {
      for (const id of w.items) {
        const s = worn.get(id) ?? { times: 0, last: "", loved: 0, off: 0 };
        s.times++;
        s.last = w.date;
        const f = w.fits.find((x) => x.item === id);
        if (f) s.fit = f.fit;
        if (w.feel === "Loved it") s.loved++;
        if (w.feel === "Off") s.off++;
        worn.set(id, s);
      }
    }
    const s = all.settings;
    return {
      items: all.items.filter((i) => includeRetired || !i.retired).map((i) => {
        const w = worn.get(i._id);
        const { _id, _creationTime, userId, photo, cut, ratio, useOriginal, aiCut, aiRatio, aiRaw, useOwn, createdAt, updatedAt, ...rest } = i;
        return { id: _id as string, ...rest, hasPhoto: !!photo, wears: w?.times ?? 0, ...(w ? { lastWorn: w.last, loved: w.loved, off: w.off, ...(w.fit ? { lastFitNote: w.fit } : {}) } : {}) };
      }),
      recentlyWorn: all.wears.slice(0, 14).map((w) => ({ date: w.date, items: w.items, ...(w.feel ? { feel: w.feel } : {}) })),
      thumbsUp: all.votes.filter((o) => o.up).slice(0, 40).map((o) => ({ items: o.items, ...(o.mode ? { for: o.mode } : {}) })),
      thumbsDown: all.votes.filter((o) => !o.up).slice(0, 40).map((o) => ({ items: o.items, ...(o.mode ? { for: o.mode } : {}) })),
      trips: all.trips.map((t) => ({ id: t._id as string, name: t.name, from: t.from, to: t.to })),
      style: {
        hisOwnWords: s?.words ?? "",
        guide: s?.guide ?? null,
        inspiration: all.inspo.map((i) => ({ id: i._id as string, kind: i.photo ? "photo" : "text", text: i.text, note: i.note, lessLikeThis: !!i.less, title: i.title, lessons: i.lessons })),
      },
      city: s?.city?.name ?? null,
    };
  },
});

// Up to `limit` pieces (or inspiration photos) as pictures Claude can look at
export const photoIds = internalQuery({
  args: { ids: v.optional(v.array(v.string())), inspiration: v.boolean(), limit: v.number() },
  handler: async (ctx, { ids, inspiration, limit }) => {
    const all = await everything(ctx);
    const rows: { id: string; name: string; photo?: Id<"_storage">; todo: boolean }[] = inspiration
      ? all.inspo.map((i) => ({ id: i._id as string, name: i.title ?? "Inspiration", photo: i.photo, todo: !i.lessons.length }))
      : all.items.filter((i) => !i.retired || ids?.includes(i._id)).map((i) => ({ id: i._id as string, name: i.name, photo: i.photo, todo: !i.detailed }));
    const wanted = rows.filter((r) => r.photo && (ids?.length ? ids.includes(r.id) : r.todo));
    return { show: wanted.slice(0, limit) as { id: string; name: string; photo: Id<"_storage"> }[], left: Math.max(0, wanted.length - limit) };
  },
});

export const photos = internalAction({
  args: { ids: v.optional(v.array(v.string())), inspiration: v.boolean(), limit: v.number() },
  handler: async (ctx, args): Promise<{ left: number; photos: { id: string; name: string; type: string; base64: string }[] }> => {
    const { show, left } = await ctx.runQuery(internal.closet.photoIds, args);
    const photos = [];
    for (const p of show) {
      const blob = await ctx.storage.get(p.photo);
      if (!blob) continue;
      photos.push({ id: p.id, name: p.name, type: blob.type || "image/jpeg", base64: await toBase64(blob) });
    }
    return { left, photos };
  },
});

export const describe = internalMutation({
  args: { items: v.array(v.any()) },
  handler: async (ctx, { items }) => {
    const updated: string[] = [], failed: string[] = [];
    for (const a of items.slice(0, 40)) {
      const real = ctx.db.normalizeId("closetItems", String(a?.id ?? ""));
      const row = real && (await ctx.db.get(real));
      if (!row) {
        failed.push(String(a?.id ?? ""));
        continue;
      }
      const { hex, ratio, useOriginal, useOwn, detailed, ...f } = cleanItem(a);
      await ctx.db.patch(row._id, { ...f, detailed: true, updatedAt: now() });
      updated.push(f.name ?? row.name);
    }
    if (updated.length) await touch(ctx);
    return { updated, ...(failed.length ? { notFound: failed } : {}) };
  },
});

export const send = internalMutation({
  args: {
    outfits: v.array(v.object({ name: v.string(), tip: v.optional(v.string()), items: v.array(v.string()) })),
    date: v.optional(v.string()),
    trip: v.optional(v.object({ name: v.string(), from: v.optional(v.string()), to: v.optional(v.string()), extras: v.optional(v.array(v.string())) })),
  },
  handler: async (ctx, { outfits, date, trip }) => {
    const good = [];
    for (const o of outfits.slice(0, 10)) {
      const items = await realItems(ctx, o.items);
      const cats = await Promise.all(items.map(async (i) => (await ctx.db.get(i as Id<"closetItems">))!.category));
      const bottoms = cats.filter((c) => ["Trousers", "Jeans", "Shorts"].includes(c)).length;
      if (bottoms !== 1 || !cats.some((c) => ["T-shirts", "Shirts", "Knitwear"].includes(c))) throw new Error(`"${text(o.name, 60)}" needs exactly one pair of pants or shorts and at least one shirt, tee or sweater, using ids from get_closet`);
      good.push({ name: text(o.name, 60) || "Outfit", tip: text(o.tip, 200) || undefined, items });
    }
    if (!good.length) throw new Error("send at least one outfit");
    if (trip) {
      const id = await ctx.db.insert("closetTrips", {
        userId: DEFAULT_USER, name: text(trip.name, 80) || "Trip", ...(isDate(trip.from) ? { from: trip.from } : {}), ...(isDate(trip.to) ? { to: trip.to } : {}),
        extras: [...new Set((trip.extras ?? []).map((x) => text(x, 80)).filter(Boolean))].slice(0, 20), packed: [], createdAt: now(),
      });
      for (const o of good) await ctx.db.insert("closetOutfits", { userId: DEFAULT_USER, kind: "trip", ...o, trip: id as string, createdAt: now() });
      await touch(ctx);
      return { sent: good.length, where: "Trips, on the Closet app's Outfits tab, with a packing list" };
    }
    if (!isDate(date)) throw new Error("date must be YYYY-MM-DD");
    // One set of picks at a time: the last one sent is what Today shows
    for (const o of await ctx.db.query("closetOutfits").withIndex("by_user", mine).collect()) if (o.kind === "sent") await ctx.db.delete(o._id);
    for (const o of good) await ctx.db.insert("closetOutfits", { userId: DEFAULT_USER, kind: "sent", ...o, date, createdAt: now() });
    await touch(ctx);
    return { sent: good.length, where: "the Closet app's Today screen" };
  },
});

export const logWear = internalMutation({
  args: wearArgs,
  handler: async (ctx, a) => ({ id: await writeWear(ctx, a, "claude") }),
});

export const teach = internalMutation({
  args: { guide: v.optional(v.any()), words: v.optional(v.string()), inspiration: v.optional(v.array(v.any())) },
  handler: async (ctx, { guide, words, inspiration }) => {
    const done: string[] = [];
    const patch: Record<string, any> = {};
    if (guide) {
      const g = cleanGuide(guide);
      if (!g.summary) throw new Error("guide.summary is empty");
      patch.guide = g;
      done.push("style guide");
    }
    if (words !== undefined) {
      patch.words = words.trim().slice(0, 4000);
      done.push("his own words");
    }
    for (const i of (inspiration ?? []).slice(0, 30)) {
      const row = await find(ctx, "closetInspo", String(i?.id ?? ""));
      await ctx.db.patch(row._id, { title: text(i.title, 70) || row.title, lessons: (Array.isArray(i.lessons) ? i.lessons : []).map((x: unknown) => text(x, 200)).filter(Boolean).slice(0, 5) });
      done.push(text(i.title, 70) || "inspiration");
    }
    if (!done.length) throw new Error("nothing to save");
    await touch(ctx, patch);
    return { saved: done };
  },
});
