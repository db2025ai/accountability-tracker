// The real Convex functions, in memory, behind the same HTTP shape the Closet app calls.
// Loaded through Vite by tests/closet.test.mjs.
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
const modules = import.meta.glob("../convex/**/*.ts");

export function closetServer(appKey: string, token: string) {
  process.env.APP_KEY = appKey;
  process.env.MCP_TOKEN = token;
  const t = convexTest(schema, modules);
  // The image model: answers with whatever picture the test hands over, and keeps what it was asked
  const google: { picture: string; asked: any[]; status: number } = { picture: "", asked: [], status: 200 };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: any, o: any) => {
    if (!String(u).startsWith("https://generativelanguage.googleapis.com/")) return realFetch(u, o);
    google.asked.push({ url: String(u), headers: o.headers, body: JSON.parse(o.body) });
    if (google.status !== 200) return new Response("{}", { status: google.status });
    return Response.json({ candidates: [{ content: { parts: [{ thought: true, inlineData: { mimeType: "image/png", data: "AAAA" } }, { text: "Here it is" }, { inlineData: { mimeType: "image/png", data: google.picture } }] } }] });
  }) as any;
  const files = new Map<string, Blob>();
  // Photos get a real address here; the in-memory store only makes placeholders
  const swap = (v: any): any =>
    Array.isArray(v) ? v.map(swap) : v && typeof v === "object" && !(v instanceof ArrayBuffer) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "photoUrl" ? url(v.photo) : k === "cutUrl" ? url(v.cut) : k === "aiCutUrl" ? url(v.aiCut) : k === "url" && v.file ? url(v.file) : swap(x)])) : v;
  const url = (id?: string) => (id ? `https://energetic-fly-308.convex.cloud/api/storage/${encodeURIComponent(id)}` : null);
  // Files the server stores itself (the AI picture) aren't in `files` yet
  const known = async (id: string) => {
    if (files.has(id)) return files.get(id);
    const made = await t.run(async (ctx) => { const b = await ctx.storage.get(id as any); return b ? { type: b.type, data: await b.arrayBuffer() } : null; });
    return made ? new Blob([made.data], { type: made.type }) : undefined;
  };
  return {
    google,
    async call(kind: string, path: string, args: any) {
      try {
        const v = await (t as any)[kind]((api as any).closet[path.split(":")[1]], args);
        if (path === "closet:uploadUrl") return { status: "success", value: "https://energetic-fly-308.convex.cloud/api/storage/upload" };
        if (v?.data instanceof ArrayBuffer) return { status: "success", value: { ...v, data: { $bytes: Buffer.from(v.data).toString("base64") } } };
        return { status: "success", value: swap(v) ?? null };
      } catch (e: any) {
        return { status: "error", errorMessage: String(e?.message), errorData: e?.data };
      }
    },
    async store(bytes: Uint8Array, type: string) {
      const blob = new Blob([bytes as any], { type });
      const id = (await t.run((ctx) => ctx.storage.store(blob))) as string;
      files.set(id, blob);
      return id;
    },
    file: known,
    async claude(name: string, args: any) {
      const r = await t.fetch(`/mcp/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const { result } = await r.json();
      if (result.isError) throw new Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    },
  };
}
