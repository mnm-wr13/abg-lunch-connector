import { afterEach, expect, test, vi } from "vitest";
import { addRestaurant, recordVisit, photoUploadLink, searchRestaurants } from "../src/tools";
import { verifyUploadToken } from "../src/token";
import { fakeNotion, env, page } from "./fakeNotion";

afterEach(() => vi.unstubAllGlobals());
const textOf = (r: any) => r.content[0].text as string;

test("add_restaurant returns existing row on duplicate", async () => {
  const calls = fakeNotion({ "POST /data_sources/": () => ({ results: [page("p9", { name: "ABG食堂" })] }) });
  const r = await addRestaurant(env, { name: "ABG食堂" });
  expect(textOf(r)).toContain("すでに登録されています");
  expect(calls.some((c) => c.path === "/pages")).toBe(false);
});

test("add_restaurant rejects unknown genre without calling Notion pages", async () => {
  const calls = fakeNotion({});
  const r = await addRestaurant(env, { name: "鮨X", genre: "寿司" });
  expect(r.isError).toBe(true);
  expect(textOf(r)).toContain("寿司");
  expect(calls).toHaveLength(0);
});

test("add_restaurant creates page under the data source with photo section and cover", async () => {
  const calls = fakeNotion({
    "POST /data_sources/": () => ({ results: [] }),
    "POST /pages": (c) => ({ ...page("new1", { name: c.body.properties["店名"].title[0].text.content}) }),
  });
  const r = await addRestaurant(env, { name: "新店", genre: "和食", nearest_station: "渋谷駅 徒歩5分", private_room: "⭕️", dish_photo_urls: ["https://img/a.jpg"] });
  expect(r.isError).toBeFalsy();
  const create = calls.find((c) => c.path === "/pages")!;
  expect(create.body.properties["最寄駅"].rich_text[0].text.content).toBe("渋谷駅 徒歩5分");
  expect(create.body.properties["ステータス"]).toBeUndefined();
  expect(create.body.properties["個室"]).toEqual({ select: { name: "⭕️" } });
  expect(create.body.parent).toEqual({ data_source_id: "af202aca-07f2-8333-a7b5-071a9fa264dc" });
  expect(create.body.cover).toEqual({ type: "external", external: { url: "https://img/a.jpg" } });
  expect(create.body.children.at(-2).heading_3.rich_text[0].text.content).toBe("🙋 行った人の写真");
  expect(textOf(r)).toContain("new1");
});

test("record_visit requires a comment and never touches page properties", async () => {
  const calls = fakeNotion({ "GET /pages/": () => page("p1", { name: "店" }) });
  const r = await recordVisit(env, { page_id: "p1", comment: "  " });
  expect(r.isError).toBe(true);
  expect(calls.some((c) => c.method === "PATCH")).toBe(false);
});

test("record_visit appends dated comment after ensuring visitor section", async () => {
  const calls = fakeNotion({
    "GET /pages/": () => page("p1", { name: "店" }),
    "PATCH /pages/": () => page("p1", { name: "店" }),
    "GET /blocks/": () => ({ results: [{ type: "heading_3", heading_3: { rich_text: [{ plain_text: "🙋 行った人の写真" }] } }], has_more: false }),
    "PATCH /blocks/": () => ({ results: [] }),
  });
  await recordVisit(env, { page_id: "p1", comment: "最高", name: "南" });
  const append = calls.find((c) => c.method === "PATCH" && c.path === "/blocks/p1/children")!;
  expect(append.body.children[0].paragraph.rich_text[0].text.content).toMatch(/^南：最高（\d{4}-\d{2}-\d{2}）$/);
});

test("record_visit rejects page outside list", async () => {
  const calls = fakeNotion({ "GET /pages/": () => page("x", { name: "他" }, "11111111-1111-1111-1111-111111111111") });
  const r = await recordVisit(env, { page_id: "x", comment: "良い" });
  expect(r.isError).toBe(true);
  expect(textOf(r)).toContain("ABGレストランリストのお店ではありません");
  expect(calls.some((c) => c.method === "PATCH")).toBe(false);
});

test("get_photo_upload_link returns verifiable token for the page", async () => {
  fakeNotion({ "GET /pages/": () => page("p1", { name: "店" }) });
  const r = await photoUploadLink(env, "https://w.example", { page_id: "p1", name: "南" });
  const url = new URL(textOf(r).match(/https:\/\/\S+/)![0]);
  expect(url.origin + url.pathname).toBe("https://w.example/upload");
  expect(await verifyUploadToken(env.UPLOAD_SECRET, url.searchParams.get("t")!)).toEqual({ pageId: "p1", name: "南" });
});

test("search_restaurants builds an and-filter", async () => {
  const calls = fakeNotion({ "POST /data_sources/": () => ({ results: [page("p1", { name: "店" })] }) });
  const r = await searchRestaurants(env, { area: "渋谷", time_slot: "ランチ", limit: 5 });
  const q = calls[0].body;
  expect(q.page_size).toBe(5);
  expect(q.filter.and).toEqual([
    { property: "エリア", select: { equals: "渋谷" } },
    { property: "時間帯", multi_select: { contains: "ランチ" } },
  ]);
  expect(textOf(r)).toContain("p1");
});

test("add_restaurant fills 最寄駅 from the Tabelog page when Claude did not pass it", async () => {
  const calls = fakeNotion({
    "POST /data_sources/": () => ({ results: [] }),
    "POST /pages": () => page("new2", { name: "讚" }),
    "GET https://tabelog.com": () => new Response("<td><p>新富町駅から273m</p></td>", { status: 200 }),
  });
  await addRestaurant(env, { name: "讚", tabelog_url: "https://tabelog.com/tokyo/A1313/A131301/13167631/" });
  const create = calls.find((c) => c.path === "/pages")!;
  expect(create.body.properties["最寄駅"].rich_text[0].text.content).toBe("新富町駅 徒歩4分");
});

test("add_restaurant refuses without 最寄駅 and tells Claude to ask for a Google Maps URL", async () => {
  const calls = fakeNotion({
    "POST /data_sources/": () => ({ results: [] }),
    "POST /pages": () => page("new3", { name: "店" }),
    "GET https://tabelog.com": () => new Response("blocked", { status: 403 }),
  });
  const r = await addRestaurant(env, { name: "店", tabelog_url: "https://tabelog.com/tokyo/A1/A2/1/" });
  expect(r.isError).toBe(true);
  expect(textOf(r)).toContain("GoogleマップのURLを貼ってください");
  expect(calls.some((c) => c.path === "/pages")).toBe(false);
  const r2 = await addRestaurant(env, { name: "店" });
  expect(r2.isError).toBe(true);
});
