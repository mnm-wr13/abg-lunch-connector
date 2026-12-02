import { afterEach, expect, test, vi } from "vitest";
import { handleUploadPage, handleUploadPost } from "../src/upload";
import { signUploadToken } from "../src/token";
import { fakeNotion, env, page } from "./fakeNotion";

afterEach(() => vi.unstubAllGlobals());
const DAY = 24 * 3600_000;
const tok = (pageId = "p1", now = Date.now()) => signUploadToken(env.UPLOAD_SECRET, { pageId, name: "南" }, now);

function post(t: string, file?: File) {
  const fd = new FormData();
  if (file) fd.append("photo", file);
  return new Request(`https://w.example/upload?t=${encodeURIComponent(t)}`, { method: "POST", body: fd });
}

test("GET with expired token shows Japanese error (403)", async () => {
  const t = await tok("p1", Date.now() - DAY - 1000);
  const res = await handleUploadPage(new Request(`https://w.example/upload?t=${t}`), env);
  expect(res.status).toBe(403);
  expect(await res.text()).toContain("リンクの期限が切れているか、正しくありません");
});

test("GET with valid token shows escaped store name", async () => {
  fakeNotion({ "GET /pages/": () => page("p1", { name: "<b>ABG食堂</b>" }) });
  const res = await handleUploadPage(new Request(`https://w.example/upload?t=${await tok()}`), env);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("&lt;b&gt;ABG食堂&lt;/b&gt;");
  expect(html).not.toContain("<b>ABG食堂</b>");
});

test("POST rejects non-image (400)", async () => {
  const calls = fakeNotion({});
  const res = await handleUploadPost(post(await tok(), new File(["x"], "a.txt", { type: "text/plain" })), env);
  expect(res.status).toBe(400);
  expect(calls).toHaveLength(0);
});

test("POST rejects >5MiB (413)", async () => {
  const calls = fakeNotion({});
  const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" });
  const res = await handleUploadPost(post(await tok(), big), env);
  expect(res.status).toBe(413);
  expect(calls).toHaveLength(0);
});

test("POST rejects invalid token (403)", async () => {
  const calls = fakeNotion({});
  const res = await handleUploadPost(post("bad.token", new File(["x"], "a.jpg", { type: "image/jpeg" })), env);
  expect(res.status).toBe(403);
  expect(calls).toHaveLength(0);
});

test("POST uploads and appends image block", async () => {
  const calls = fakeNotion({
    "GET /pages/": () => page("p1", { name: "店" }),
    "POST /file_uploads/fu1/send": () => ({ id: "fu1", status: "uploaded" }),
    "POST /file_uploads": () => ({ id: "fu1" }),
    "GET /blocks/": () => ({ results: [{ type: "heading_3", heading_3: { rich_text: [{ plain_text: "🙋 行った人の写真" }] } }], has_more: false }),
    "PATCH /blocks/": () => ({ results: [] }),
  });
  const res = await handleUploadPost(post(await tok(), new File(["img"], "a.jpg", { type: "image/jpeg" })), env);
  expect(res.status).toBe(200);
  const order = calls.map((c) => `${c.method} ${c.path}`);
  const iCreate = order.indexOf("POST /file_uploads");
  const iSend = order.indexOf("POST /file_uploads/fu1/send");
  const iAppend = order.indexOf("PATCH /blocks/p1/children");
  expect(iCreate).toBeGreaterThanOrEqual(0);
  expect(iSend).toBeGreaterThan(iCreate);
  expect(iAppend).toBeGreaterThan(iSend);
  expect(calls[iCreate].body).toMatchObject({ mode: "single_part", content_type: "image/jpeg" });
  const img = calls[iAppend].body.children[0].image;
  expect(img).toMatchObject({ type: "file_upload", file_upload: { id: "fu1" } });
  expect(img.caption[0].text.content).toContain("南");
});

test("POST rejects page outside list", async () => {
  const calls = fakeNotion({ "GET /pages/": () => page("p1", { name: "他" }, "11111111-1111-1111-1111-111111111111") });
  const res = await handleUploadPost(post(await tok(), new File(["img"], "a.jpg", { type: "image/jpeg" })), env);
  expect(res.status).toBe(403);
  expect(calls.some((c) => c.path.startsWith("/file_uploads"))).toBe(false);
});

test("POST returns Japanese JSON error when Notion fails", async () => {
  fakeNotion({
    "GET /pages/": () => page("p1", { name: "店" }),
    "POST /file_uploads": () => new Response(JSON.stringify({ code: "service_unavailable", message: "down" }), { status: 503 }),
  });
  const res = await handleUploadPost(post(await tok(), new File(["img"], "a.jpg", { type: "image/jpeg" })), env);
  expect(res.status).toBe(502);
  expect(((await res.json()) as any).error).toContain("Notionに載せられませんでした");
});
