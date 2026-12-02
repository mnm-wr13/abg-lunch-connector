import { afterEach, expect, test, vi } from "vitest";
import { notion, NotionError } from "../src/notion";

const env = { NOTION_TOKEN: "t", UPLOAD_SECRET: "u", MCP_PATH_SECRET: "m" };
afterEach(() => vi.unstubAllGlobals());

test("sends auth and version headers", async () => {
  const f = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", f);
  await notion(env, "POST", "/pages", { a: 1 });
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://api.notion.com/v1/pages");
  const h = new Headers(init.headers);
  expect(h.get("Authorization")).toBe("Bearer t");
  expect(h.get("Notion-Version")).toBe("2026-03-11");
  expect(h.get("Content-Type")).toBe("application/json");
});

test("throws NotionError on non-2xx", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "object_not_found", message: "x" }), { status: 404 })));
  const err = await notion(env, "GET", "/pages/1").catch((e) => e);
  expect(err).toBeInstanceOf(NotionError);
  expect(err.status).toBe(404);
  expect(err.code).toBe("object_not_found");
});
