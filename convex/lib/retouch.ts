// Turns a phone photo of one garment into a clean product-style picture, with Google's image model.
// Needs GEMINI_API_KEY in the Convex environment (paid: about 7 cents a picture). Setup: docs/closet/AI-PHOTOS.md
export const DAILY_LIMIT = 80; // a stop on surprises: about $5 a day at most
export const model = () => process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
export const ready = () => (process.env.GEMINI_API_KEY ?? "").trim().length > 10;

const LAID: Record<string, string> = {
  Trousers: "Show the full length, front view, waistband level at the top, legs straight and slightly apart.",
  Jeans: "Show the full length, front view, waistband level at the top, legs straight and slightly apart.",
  Shorts: "Front view, waistband level at the top, legs slightly apart.",
  Shoes: "Show the pair together from a three-quarter angle, both shoes facing the same way.",
  Accessories: "Show the whole item, front view, laid out neatly.",
};
export const prompt = (category: string) =>
  "This is a phone photo of one item of clothing that I own. Make a clean online-store product photo of exactly this item. " +
  "Press out the wrinkles and creases, straighten it and make it symmetrical, as if it had been steamed and styled. " +
  (LAID[category] ?? "Front view, laid flat, closed the way it is in the photo, sleeves relaxed and slightly away from the body.") +
  " The whole item is in frame with a margin around it. Plain pure white background, soft even light, no shadow, no hanger, no person, no mannequin, no props, no added text. " +
  "It must stay the same item: keep the exact color, pattern and its scale, fabric texture, collar, cuffs, buttons, zips, pockets, stitching, proportions, and any logo or label that is visible. " +
  "Do not add, remove or invent details, and do not make it look like a different or newer model.";

export type Retouched = { ok: true; type: string; bytes: Uint8Array } | { ok: false; why: "key" | "busy" | "refused" | "failed" };

export async function retouch(base64: string, type: string, category: string): Promise<Retouched> {
  let r: Response;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(model())}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY!.trim() },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt(category) }, { inline_data: { mime_type: type, data: base64 } }] }] }),
    });
  } catch {
    return { ok: false, why: "failed" };
  }
  if (!r.ok) {
    // Say what kind of problem it was in the logs, never the key
    const body = (await r.text().catch(() => "")).slice(0, 300);
    console.error("[Closet] image model", r.status, body);
    return { ok: false, why: r.status === 429 || r.status === 503 ? "busy" : r.status === 401 || r.status === 403 || /api key/i.test(body) ? "key" : "failed" };
  }
  const j: any = await r.json().catch(() => null);
  const part = (j?.candidates?.[0]?.content?.parts ?? []).find((p: any) => !p.thought && (p.inlineData?.data || p.inline_data?.data));
  const image = part?.inlineData ?? part?.inline_data;
  if (!image) return { ok: false, why: "refused" };
  const s = atob(image.data);
  return { ok: true, type: image.mimeType ?? image.mime_type ?? "image/png", bytes: Uint8Array.from(s, (c) => c.charCodeAt(0)) };
}
