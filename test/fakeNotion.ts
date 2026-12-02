import { vi } from "vitest";

export interface Call { method: string; path: string; body: any }
type Route = (call: Call) => unknown;

/** Stubs global fetch with Notion routes keyed by "METHOD /path-prefix". Records every call. */
export function fakeNotion(routes: Record<string, Route>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace("https://api.notion.com/v1", "");
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    const call = { method, path, body };
    calls.push(call);
    const key = Object.keys(routes).filter((k) => {
      const [m, p] = k.split(" ");
      return m === method && path.startsWith(p);
    }).sort((a, b) => b.length - a.length)[0];
    if (!key) return new Response(JSON.stringify({ code: "object_not_found", message: path }), { status: 404 });
    const out = routes[key](call);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out ?? {}), { status: 200 });
  }));
  return calls;
}

export const DS = "af202aca-07f2-8333-a7b5-071a9fa264dc";
export const env = { NOTION_TOKEN: "t", UPLOAD_SECRET: "secret", MCP_PATH_SECRET: "mcp" };

export function page(id: string, props: { name: string; status?: string; tabelog?: string }, ds = DS) {
  return {
    object: "page", id, url: `https://www.notion.so/${id}`,
    parent: { type: "data_source_id", data_source_id: ds },
    properties: {
      店名: { type: "title", title: [{ plain_text: props.name }] },
      ステータス: { type: "select", select: props.status ? { name: props.status } : null },
      食べログ: { type: "url", url: props.tabelog ?? null },
      時間帯: { type: "multi_select", multi_select: [] },
    },
  };
}

export function h3(text: string) {
  return { type: "heading_3", heading_3: { rich_text: [{ plain_text: text }] } };
}
