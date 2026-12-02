import { afterEach, expect, test, vi } from "vitest";
import worker from "../src/index";
import { env } from "./fakeNotion";

afterEach(() => vi.unstubAllGlobals());
const ctx = { waitUntil() {}, passThroughOnException() {} } as any;

function rpc(path: string, method: string, params: unknown = {}, id = 1) {
  return new Request(`https://w.example${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

test("wrong mcp secret is 404", async () => {
  expect((await worker.fetch(rpc("/mcp/nope", "tools/list"), env, ctx)).status).toBe(404);
  expect((await worker.fetch(rpc("/mcp", "tools/list"), env, ctx)).status).toBe(404);
});

test("missing secret env disables mcp", async () => {
  expect((await worker.fetch(rpc("/mcp/", "tools/list"), { ...env, MCP_PATH_SECRET: "" }, ctx)).status).toBe(404);
});

test("unknown path is 404", async () => {
  expect((await worker.fetch(new Request("https://w.example/"), env, ctx)).status).toBe(404);
});

test("/upload routes by method", async () => {
  expect((await worker.fetch(new Request("https://w.example/upload?t=bad"), env, ctx)).status).toBe(403);
  const post = new Request("https://w.example/upload?t=bad", { method: "POST", body: new FormData() });
  expect((await worker.fetch(post, env, ctx)).status).toBe(403);
});

test("mcp lists the four tools", async () => {
  const init = await worker.fetch(rpc("/mcp/mcp", "initialize", {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" },
  }), env, ctx);
  expect(init.status).toBe(200);
  const res = await worker.fetch(rpc("/mcp/mcp", "tools/list", {}, 2), env, ctx);
  const body = await res.text();
  for (const name of ["search_restaurants", "add_restaurant", "record_visit", "get_photo_upload_link"]) expect(body).toContain(name);
});
