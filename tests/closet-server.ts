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
  const files = new Map<string, Blob>();
  // Photos get a real address here; the in-memory store only makes placeholders
  const swap = (v: any): any =>
    Array.isArray(v) ? v.map(swap) : v && typeof v === "object" && !(v instanceof ArrayBuffer) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "photoUrl" ? url(v.photo) : k === "cutUrl" ? url(v.cut) : swap(x)])) : v;
  const url = (id?: string) => (id ? `https://energetic-fly-308.convex.cloud/api/storage/${encodeURIComponent(id)}` : null);
  return {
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
    file: (id: string) => files.get(id),
    async claude(name: string, args: any) {
      const r = await t.fetch(`/mcp/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const { result } = await r.json();
      if (result.isError) throw new Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    },
  };
}
