// Closet vocabulary and clean-up, shared by the app's functions (closet.ts) and the connector
// (closetTools.ts). The app keeps its own copy of CATEGORIES and the defaults in docs/closet/rules.js:
// change both together (tests/closet.test.mjs compares them).

export const CATEGORIES = ["T-shirts", "Shirts", "Knitwear", "Jackets", "Blazers", "Trousers", "Jeans", "Shorts", "Shoes", "Accessories"];
export const FITS = ["Slim", "Regular", "Relaxed", "Oversized"];
export const CONDITIONS = ["Like new", "Good", "Showing wear", "Time to replace"];
export const FEELS = ["Loved it", "Fine", "Off"];
export const FIT_NOTES = ["Tight", "Good", "Loose"];
export const DRESS = ["", "lounge", "casual", "smart casual", "business", "formal"];
export const WARMTH = ["", "light", "medium", "warm"];

// What a piece is taken to be until someone says otherwise: [dress 1-5, warmth 1-3]
export const DEFAULTS: Record<string, [number, number]> = {
  "T-shirts": [2, 1], Shirts: [3, 1], Knitwear: [3, 3], Jackets: [2, 3], Blazers: [4, 2],
  Trousers: [3, 2], Jeans: [2, 2], Shorts: [2, 1], Shoes: [2, 2], Accessories: [3, 2],
};

export const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const oneOf = (v: unknown, list: string[]) => list.find((x) => x.toLowerCase() === String(v ?? "").trim().toLowerCase());
const level = (v: unknown, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= max ? n : undefined;
};

// Only the fields that were given and make sense; anything else is left as it was
export function cleanItem(a: any) {
  const out: Record<string, any> = {};
  if (a?.name !== undefined && text(a.name, 60)) out.name = text(a.name, 60);
  const category = oneOf(a?.category, CATEGORIES);
  if (category) out.category = category;
  if (Array.isArray(a?.colors)) out.colors = a.colors.map((c: unknown) => text(c, 24)).filter(Boolean).slice(0, 4);
  if (isHex(a?.hex)) out.hex = a.hex.toLowerCase();
  for (const k of ["pattern", "fabric", "brand"]) if (a?.[k] !== undefined) out[k] = text(a[k], 40);
  if (a?.notes !== undefined) out.notes = text(a.notes, 300);
  const dress = level(a?.dress, 5);
  if (dress) out.dress = dress;
  const warmth = level(a?.warmth, 3);
  if (warmth) out.warmth = warmth;
  const fit = oneOf(a?.fit, FITS);
  if (fit) out.fit = fit;
  const condition = oneOf(a?.condition, CONDITIONS);
  if (condition) out.condition = condition;
  if (Number.isFinite(a?.ratio) && a.ratio > 0) out.ratio = a.ratio;
  for (const k of ["useOriginal", "useOwn", "retired", "detailed"]) if (typeof a?.[k] === "boolean") out[k] = a[k];
  return out;
}

export function cleanGuide(g: any) {
  const lines = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map((x) => text(x, 220)).filter(Boolean).slice(0, n);
  return {
    summary: text(g?.summary, 400),
    do: lines(g?.do, 10),
    avoid: lines(g?.avoid, 10),
    colors: (Array.isArray(g?.colors) ? g.colors : []).filter((c: any) => text(c?.name, 24) && isHex(c?.hex)).slice(0, 8).map((c: any) => ({ name: text(c.name, 24), hex: c.hex.toLowerCase() })),
  };
}
