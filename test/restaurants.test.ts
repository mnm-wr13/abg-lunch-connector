import { afterEach, expect, test, vi } from "vitest";
import {
  validateNew, toProperties, normalizeName, normalizeTabelog,
  assertOurPage, photoSectionBlocks, toSummary, stationFromTabelogHtml, ensureVisitorSection, findDuplicate,
} from "../src/restaurants";
import { fakeNotion, env, page, h3 } from "./fakeNotion";

afterEach(() => vi.unstubAllGlobals());

test("validateNew rejects unknown genre", () => {
  const errs = validateNew({ name: "鮨X", genre: "寿司" });
  expect(errs).toHaveLength(1);
  expect(errs[0]).toContain("寿司");
});

test("validateNew accepts new area", () => {
  expect(validateNew({ name: "店", area: "神保町" })).toEqual([]);
});

test("validateNew requires name", () => {
  expect(validateNew({ name: "  " }).length).toBeGreaterThan(0);
});

test("validateNew rejects non-http url", () => {
  expect(validateNew({ name: "店", tabelog: "javascript:alert(1)" }).length).toBe(1);
});

test("toProperties writes 最寄駅 as text and no ステータス", () => {
  const p: any = toProperties({ name: "店", genre: "和食", timeSlots: ["ランチ"], nearestStation: "渋谷駅 徒歩5分" });
  expect(p["ステータス"]).toBeUndefined();
  expect(p["最寄駅"]).toEqual({ rich_text: [{ type: "text", text: { content: "渋谷駅 徒歩5分" } }] });
  expect(p["店名"].title[0].text.content).toBe("店");
  expect(p["時間帯"]).toEqual({ multi_select: [{ name: "ランチ" }] });
  expect(p["エリア"]).toBeUndefined();
});

test("normalizeName ignores full-width space, case and extra spaces", () => {
  expect(normalizeName("ABG　restaurant  list ")).toBe(normalizeName("abg restaurant list"));
});

test("normalizeTabelog strips query, hash, trailing slash and http", () => {
  expect(normalizeTabelog("http://tabelog.com/tokyo/A1/123/?x=1#a")).toBe("https://tabelog.com/tokyo/A1/123");
});

test("assertOurPage rejects other data source", async () => {
  fakeNotion({ "GET /pages/": () => page("p1", { name: "x" }, "00000000-0000-0000-0000-000000000000") });
  await expect(assertOurPage(env, "p1")).rejects.toThrow("ABGレストランリストのお店ではありません");
});

test("assertOurPage rejects 404", async () => {
  fakeNotion({});
  await expect(assertOurPage(env, "nope")).rejects.toThrow("ABGレストランリストのお店ではありません");
});

test("assertOurPage accepts our page", async () => {
  fakeNotion({ "GET /pages/": () => page("p1", { name: "x" }) });
  expect((await assertOurPage(env, "p1")).id).toBe("p1");
});

test("photoSectionBlocks ends with visitor heading and guidance", () => {
  for (const r of [{ name: "店" }, { name: "店", dishPhotoUrls: ["https://img/a.jpg"], photoCredit: "写真：食べログ https://tabelog.com/x" }]) {
    const b: any[] = photoSectionBlocks(r);
    const last2 = b.slice(-2);
    expect(last2[0].heading_3.rich_text[0].text.content).toBe("🙋 行った人の写真");
    expect(last2[1].paragraph.rich_text[0].text.content).toBe("ここに実際に行った人が撮った写真を貼ってください。");
  }
});

test("photoSectionBlocks embeds external images", () => {
  const b: any[] = photoSectionBlocks({ name: "店", dishPhotoUrls: ["https://img/a.jpg"], interiorPhotoUrls: ["https://img/b.jpg"] });
  expect(b.filter((x) => x.type === "image").map((x) => x.image.external.url)).toEqual(["https://img/a.jpg", "https://img/b.jpg"]);
});

test("ensureVisitorSection appends heading when missing", async () => {
  const calls = fakeNotion({
    "GET /blocks/": () => ({ results: [h3("🍚 料理")], has_more: false, next_cursor: null }),
    "PATCH /blocks/": () => ({ results: [] }),
  });
  await ensureVisitorSection(env, "p1");
  const patch = calls.find((c) => c.method === "PATCH")!;
  expect(patch.path).toBe("/blocks/p1/children");
  expect(patch.body.children[0].heading_3.rich_text[0].text.content).toBe("🙋 行った人の写真");
});

test("ensureVisitorSection finds heading on a later page", async () => {
  const calls = fakeNotion({
    "GET /blocks/p1/children?page_size=100&start_cursor=c2": () => ({ results: [h3("🙋 行った人の写真")], has_more: false, next_cursor: null }),
    "GET /blocks/p1/children?page_size=100": () => ({ results: [h3("🍚 料理")], has_more: true, next_cursor: "c2" }),
  });
  await ensureVisitorSection(env, "p1");
  expect(calls.some((c) => c.method === "PATCH")).toBe(false);
});

test("findDuplicate matches full-width space variant", async () => {
  fakeNotion({ "POST /data_sources/": () => ({ results: [page("p9", { name: "ABG　食堂 渋谷店" })] }) });
  const d = await findDuplicate(env, "ABG 食堂  渋谷店");
  expect(d?.id).toBe("p9");
});

test("findDuplicate matches tabelog url variant", async () => {
  fakeNotion({ "POST /data_sources/": () => ({ results: [page("p9", { name: "別名", tabelog: "https://tabelog.com/tokyo/A1/123/" })] }) });
  const d = await findDuplicate(env, "全然違う名前", "http://tabelog.com/tokyo/A1/123?utm=x");
  expect(d?.id).toBe("p9");
});

test("findDuplicate returns null for a different shop", async () => {
  fakeNotion({ "POST /data_sources/": () => ({ results: [page("p9", { name: "ABG食堂 恵比寿店" })] }) });
  expect(await findDuplicate(env, "ABG食堂 渋谷店")).toBeNull();
});

test("findDuplicate matches name with and without spaces", async () => {
  fakeNotion({ "POST /data_sources/": () => ({ results: [page("p9", { name: "鮨 さいとう" })] }) });
  expect((await findDuplicate(env, "鮨さいとう"))?.id).toBe("p9");
});

test("findDuplicate also searches by the raw trimmed name", async () => {
  const calls = fakeNotion({ "POST /data_sources/": () => ({ results: [] }) });
  await findDuplicate(env, " ＢＥＥＦ　ＫＩＴＣＨＥＮ ");
  const contains = calls[0].body.filter.or.map((f: any) => f.title?.contains).filter(Boolean);
  expect(contains).toContain("ＢＥＥＦ　ＫＩＴＣＨＥＮ");
});

test("normalizeTabelog treats mobile host as the same", () => {
  expect(normalizeTabelog("https://s.tabelog.com/tokyo/A1/123/")).toBe("https://tabelog.com/tokyo/A1/123");
});

test("toProperties writes the recommender to the 登録者 column", () => {
  const p: any = toProperties({ name: "店", recommender: "南" });
  expect(p["登録者"].rich_text[0].text.content).toBe("南");
  expect(p["推薦者"]).toBeUndefined();
});

test("toSummary reads 最寄駅", () => {
  const p: any = page("p1", { name: "店" });
  p.properties["最寄駅"] = { type: "rich_text", rich_text: [{ plain_text: "神泉駅 徒歩3分" }] };
  expect(toSummary(p).nearestStation).toBe("神泉駅 徒歩3分");
});

test("toProperties writes 個室 select and validateNew rejects unknown 個室", () => {
  const p: any = toProperties({ name: "店", privateRoom: "半個室" });
  expect(p["個室"]).toEqual({ select: { name: "半個室" } });
  expect(validateNew({ name: "店", privateRoom: "⭕️" })).toEqual([]);
  expect(validateNew({ name: "店", privateRoom: "あり" }).length).toBe(1);
});

test("toSummary reads 個室", () => {
  const p: any = page("p1", { name: "店" });
  p.properties["個室"] = { type: "select", select: { name: "❌" } };
  expect(toSummary(p).privateRoom).toBe("❌");
});

test("stationFromTabelogHtml turns 「〇〇駅からNm」 into 徒歩分 (80m/分, rounded up)", () => {
  expect(stationFromTabelogHtml("<p>八丁堀駅A2出口より徒歩約２分</p>\n<p>新富町駅から273m</p>")).toBe("新富町駅 徒歩4分");
  expect(stationFromTabelogHtml("<p>渋谷駅から1.2km</p>")).toBe("渋谷駅 徒歩15分");
  expect(stationFromTabelogHtml("<p>なにもない</p>")).toBeUndefined();
});
