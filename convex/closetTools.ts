// The Claude connector's closet tools (registered in http.ts). He asks Claude when he wants a
// better pick than the app's own rules, a trip packed, or new clothes named from their photos.
import { internal } from "./_generated/api";
import { CATEGORIES, FITS, CONDITIONS, FEELS, FIT_NOTES } from "./lib/closet";
import type { Tool } from "./http";

const str = { type: "string" };
const strs = { type: "array", items: str };
const day = { type: "string", description: "Local date, YYYY-MM-DD (America/New_York)" };
const MAX_PHOTOS = 5;

export const CLOSET_INSTRUCTIONS =
  "His clothes are in the Closet app: when he asks what to wear, for a trip to be packed, or tells you what he wore, use get_closet, " +
  "then send_outfit or log_outfit. Keep those replies to a sentence or two, because he often asks by voice.";

export const closetTools: Tool[] = [
  {
    name: "get_closet",
    description:
      "Everything in Daniel's closet: each piece with its id, type, colors, dressiness (1 lounge to 5 formal), warmth (1 light to 3 warm), condition, wear count and last fit note, " +
      "plus recent outfits, outfits he gave a thumbs up or down (look for what they have in common), his style in his own words, his style guide, inspiration and his city. " +
      "Call this first for any question about his clothes. To choose an outfit: exactly one pair of pants or shorts, one to three pieces on top, one pair of shoes if he owns a suitable pair. " +
      "Check the weather for his city and his calendar for the day. Working from home means a button-down or nice sweater with pants, no jacket. His own words outrank the guide, and the guide outranks inspiration. " +
      "Don't repeat a recent outfit or a thumbs down, favor good pieces he rarely wears, and skip anything marked Time to replace.",
    inputSchema: { type: "object", properties: { includeRetired: { type: "boolean" } } },
    run: (ctx, a) => ctx.runQuery(internal.closet.forClaude, { includeRetired: a?.includeRetired === true }),
  },
  {
    name: "view_clothes",
    description:
      `Look at photos from the closet, up to ${MAX_PHOTOS} at a time. With no ids it shows pieces that still need details, so you can fill them in with describe_clothes, and says how many are left. ` +
      "inspiration: true shows inspiration photos you haven't studied yet; save what you learn with teach_style. Describe only the clothes, never the person.",
    inputSchema: { type: "object", properties: { ids: strs, inspiration: { type: "boolean" } } },
    run: async (ctx, a) => {
      const ids = Array.isArray(a?.ids) && a.ids.length ? a.ids.map(String).slice(0, MAX_PHOTOS) : undefined;
      const { photos, left } = await ctx.runAction(internal.closet.photos, { ...(ids ? { ids } : {}), inspiration: a?.inspiration === true, limit: MAX_PHOTOS });
      const contentBlocks: any[] = [{ type: "text", text: photos.length ? `${photos.length} shown, ${left} more after these.` : "Nothing to show: every photo already has its details." }];
      for (const p of photos) contentBlocks.push({ type: "text", text: `id ${p.id} (${p.name})` }, { type: "image", data: p.base64, mimeType: p.type });
      return { contentBlocks };
    },
  },
  {
    name: "describe_clothes",
    description:
      "Save details for pieces, usually after view_clothes. Send only what you can see or he told you. Names are short and start with the color, like Navy cable-knit sweater. " +
      "Shirts includes polos and button-downs, Knitwear includes sweatshirts, Trousers includes chinos. Set retired: true when he has got rid of something.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: str, name: str, category: { type: "string", enum: CATEGORIES }, colors: { ...strs, description: "Plain color names, main one first" },
              pattern: { type: "string", description: '"Solid" or the pattern' }, fabric: str, brand: str, notes: str,
              dress: { type: "number", description: "1 lounge, 2 casual, 3 smart casual, 4 business, 5 formal" }, warmth: { type: "number", description: "1 light, 2 medium, 3 warm" },
              fit: { type: "string", enum: FITS }, condition: { type: "string", enum: CONDITIONS }, retired: { type: "boolean" },
            },
            required: ["id"],
          },
        },
      },
      required: ["items"],
    },
    run: (ctx, a) => ctx.runMutation(internal.closet.describe, { items: Array.isArray(a?.items) ? a.items : [] }),
  },
  {
    name: "send_outfit",
    description:
      "Put one to three outfits on the Closet app's Today screen, best first, so he sees them laid out. Item ids come from get_closet. " +
      "Give each a plain 2 to 4 word name and one short styling tip. For a trip, pass `trip` instead of `date`: one outfit per real need, re-wearing pieces, at most two pairs of shoes for a carry-on, " +
      "with things that aren't in the closet (underwear, swim trunks) in trip.extras. The app turns a trip into a packing list.",
    inputSchema: {
      type: "object",
      properties: {
        date: day,
        outfits: { type: "array", items: { type: "object", properties: { name: str, tip: str, items: strs }, required: ["name", "items"] } },
        trip: { type: "object", properties: { name: { type: "string", description: "Where he's going" }, from: day, to: day, extras: strs }, required: ["name"] },
      },
      required: ["outfits"],
    },
    run: (ctx, a) => {
      const outfits = (Array.isArray(a?.outfits) ? a.outfits : []).map((o: any) => ({ name: String(o?.name ?? ""), ...(o?.tip ? { tip: String(o.tip) } : {}), items: (Array.isArray(o?.items) ? o.items : []).map(String) }));
      const t = a?.trip;
      const trip = t && typeof t === "object" ? { name: String(t.name ?? ""), ...(t.from ? { from: String(t.from) } : {}), ...(t.to ? { to: String(t.to) } : {}), ...(Array.isArray(t.extras) ? { extras: t.extras.map(String) } : {}) } : undefined;
      return ctx.runMutation(internal.closet.send, { outfits, ...(a?.date ? { date: String(a.date) } : {}), ...(trip ? { trip } : {}) });
    },
  },
  {
    name: "log_outfit",
    description: "Log what he wore on a day. Match his words to pieces from get_closet and say them back before calling. feel and fits only if he mentions them.",
    inputSchema: {
      type: "object",
      properties: {
        date: day, items: strs, feel: { type: "string", enum: FEELS },
        fits: { type: "array", items: { type: "object", properties: { item: str, fit: { type: "string", enum: FIT_NOTES } }, required: ["item", "fit"] } },
      },
      required: ["date", "items"],
    },
    run: (ctx, a) =>
      ctx.runMutation(internal.closet.logWear, {
        date: String(a?.date ?? ""), items: (Array.isArray(a?.items) ? a.items : []).map(String), ...(a?.feel ? { feel: String(a.feel) } : {}),
        ...(Array.isArray(a?.fits) ? { fits: a.fits.map((f: any) => ({ item: String(f?.item ?? ""), fit: String(f?.fit ?? "") })) } : {}),
      }),
  },
  {
    name: "teach_style",
    description:
      "Save what you learn about his style. inspiration: a title and 2 to 4 short, specific lessons for each piece he added (get_closet lists them; for a link, read the page first, and if you can't, say so instead of guessing). " +
      "guide: the whole style guide, replacing the old one, so start from the current one and change only what he asked for or the inspiration supports. Every line has to be specific enough to act on. " +
      "Tell him what you changed. words: his own words, only when he asks you to change them.",
    inputSchema: {
      type: "object",
      properties: {
        guide: {
          type: "object",
          properties: { summary: str, do: strs, avoid: strs, colors: { type: "array", items: { type: "object", properties: { name: str, hex: { type: "string", description: "#rrggbb" } }, required: ["name", "hex"] } } },
          required: ["summary"],
        },
        words: str,
        inspiration: { type: "array", items: { type: "object", properties: { id: str, title: str, lessons: strs }, required: ["id", "title", "lessons"] } },
      },
    },
    run: (ctx, a) => ctx.runMutation(internal.closet.teach, { ...(a?.guide ? { guide: a.guide } : {}), ...(a?.words !== undefined ? { words: String(a.words) } : {}), ...(Array.isArray(a?.inspiration) ? { inspiration: a.inspiration } : {}) }),
  },
];
