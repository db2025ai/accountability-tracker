// Turns a photo of one garment into a clean product-style picture. Two services can do it:
//   Cloudflare Workers AI (free daily allowance, no card): CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_TOKEN
//   Google (about 3.5 cents a picture, covered by the $10 monthly credit in Google AI Pro): GEMINI_API_KEY.
//   Google is the stronger model and is used whenever its key is set.
// Setup: docs/closet/AI-PHOTOS.md
const env = (k: string) => (process.env[k] ?? "").trim();
export type Service = { name: "cloudflare" | "google"; size: number; perDay: number; perMonth: number };
// size: the longest side of the photo the phone sends. Cloudflare's model takes less than 512 px.
// perDay: 10,000 free units a day at about 126 a picture.
// perMonth: 250 Google pictures is about $9, inside the $10 credit. Counted here, per UTC month.
export const service = (): Service | null =>
  env("GEMINI_API_KEY").length > 10 ? { name: "google", size: 1024, perDay: 100, perMonth: 250 }
  : env("CLOUDFLARE_ACCOUNT_ID") && env("CLOUDFLARE_AI_TOKEN") ? { name: "cloudflare", size: 511, perDay: 75, perMonth: 3000 }
  : null;

const LAID: Record<string, string> = {
  Trousers: "Show the full length, front view, waistband level at the top, legs straight and slightly apart.",
  Jeans: "Show the full length, front view, waistband level at the top, legs straight and slightly apart.",
  Shorts: "Front view, waistband level at the top, legs slightly apart.",
  Shoes: "Show the pair together from a three-quarter angle, both shoes facing the same way.",
  Accessories: "Show the whole item, front view, laid out neatly.",
};
export const prompt = (category: string) =>
  "This is a photo of one item of clothing that I own. Make a clean online-store product photo of exactly this item. " +
  "Press out the wrinkles and creases, straighten it and make it symmetrical, as if it had been steamed and styled. " +
  (LAID[category] ?? "Front view, laid flat, closed the way it is in the photo, sleeves relaxed and slightly away from the body.") +
  " The whole item is in frame with a margin around it. Plain pure white background, soft even light, no shadow, no hanger, no person, no mannequin, no props, no added text. " +
  "It must stay the same item: keep the exact color, pattern and its scale, fabric texture, collar, cuffs, buttons, zips, pockets, stitching, proportions, and any logo or label that is visible. " +
  "Do not add, remove or invent details, and do not make it look like a different or newer model.";

export type Retouched = { ok: true; type: string; bytes: Uint8Array } | { ok: false; why: "key" | "busy" | "limit" | "refused" | "failed" };
const unpack = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// Say what kind of problem it was in the logs, never the key
async function trouble(name: string, r: Response): Promise<Retouched> {
  const body = (await r.text().catch(() => "")).slice(0, 300);
  console.error(`[Closet] ${name}`, r.status, body);
  if (/neurons|daily free allocation/i.test(body)) return { ok: false, why: "limit" };
  if (r.status === 429 || r.status === 503) return { ok: false, why: "busy" };
  if (r.status === 401 || r.status === 403 || /api key|authentication/i.test(body)) return { ok: false, why: "key" };
  return { ok: false, why: /flagged|nsfw|safety/i.test(body) ? "refused" : "failed" };
}

async function cloudflare(photo: string, category: string, ratio: number): Promise<Retouched> {
  // One megapixel is the smallest amount billed, so use it: sides in steps of 32, never over
  const w = Math.max(512, Math.min(1408, Math.floor(Math.sqrt(1_000_000 * ratio) / 32) * 32)), h = Math.max(512, Math.min(1408, Math.floor(1_000_000 / w / 32) * 32));
  const form = new FormData();
  form.append("prompt", prompt(category));
  form.append("input_image_0", new Blob([unpack(photo) as any], { type: "image/jpeg" }), "photo.jpg");
  form.append("width", String(w));
  form.append("height", String(h));
  const model = env("CLOUDFLARE_IMAGE_MODEL") || "@cf/black-forest-labs/flux-2-klein-4b";
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env("CLOUDFLARE_ACCOUNT_ID"))}/ai/run/${model}`, { method: "POST", headers: { Authorization: `Bearer ${env("CLOUDFLARE_AI_TOKEN")}` }, body: form });
  if (!r.ok) return trouble("cloudflare", r);
  const image = ((await r.json().catch(() => null)) as any)?.result?.image;
  if (!image) return { ok: false, why: "refused" };
  return { ok: true, type: image.startsWith("/9j") ? "image/jpeg" : "image/png", bytes: unpack(image) };
}

async function google(photo: string, category: string): Promise<Retouched> {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(env("GEMINI_IMAGE_MODEL") || "gemini-nano-banana-3")}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt(category) }, { inline_data: { mime_type: "image/jpeg", data: photo } }] }] }),
  });
  if (!r.ok) return trouble("google", r);
  const j: any = await r.json().catch(() => null);
  const part = (j?.candidates?.[0]?.content?.parts ?? []).find((p: any) => !p.thought && (p.inlineData?.data || p.inline_data?.data));
  const image = part?.inlineData ?? part?.inline_data;
  return image ? { ok: true, type: image.mimeType ?? image.mime_type ?? "image/png", bytes: unpack(image.data) } : { ok: false, why: "refused" };
}

export async function retouch(photo: string, category: string, ratio: number): Promise<Retouched> {
  try {
    return service()?.name === "google" ? await google(photo, category) : await cloudflare(photo, category, ratio);
  } catch {
    return { ok: false, why: "failed" };
  }
}
