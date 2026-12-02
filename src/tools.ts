import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { notion } from "./notion";
import {
  DATA_SOURCE_ID, DINNER_PRICES, GENRES, LUNCH_PRICES, STATUSES, TIME_SLOTS,
  assertOurPage, ensureVisitorSection, findDuplicate, isStatusUpgrade, jstDate, normalizeTabelog,
  photoSectionBlocks, queryRestaurants, ratingLabel, toProperties, toSummary, validateNew,
  type Env, type NewRestaurant,
} from "./restaurants";
import { signUploadToken } from "./token";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): Result => ({ content: [{ type: "text", text }] });
const fail = (text: string): Result => ({ content: [{ type: "text", text }], isError: true });
const json = (v: unknown) => JSON.stringify(v, null, 2);

async function guard(fn: () => Promise<Result>): Promise<Result> {
  try {
    return await fn();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

const str = (max: number) => z.string().max(max);
const urls = z.array(z.string().max(2000)).max(2);

const searchShape = {
  keyword: str(200).optional().describe("店名の一部"),
  tabelog_url: str(2000).optional(),
  area: str(50).optional().describe("エリア（最寄り駅名。例：渋谷）"),
  genre: z.enum(GENRES as [string, ...string[]]).optional(),
  time_slot: z.enum(TIME_SLOTS as [string, ...string[]]).optional(),
  status: z.enum(STATUSES as [string, ...string[]]).optional(),
  limit: z.number().int().min(1).max(50).optional().describe("最大件数（既定20）"),
};
type SearchArgs = { keyword?: string; tabelog_url?: string; area?: string; genre?: string; time_slot?: string; status?: string; limit?: number };

export function searchRestaurants(env: Env, a: SearchArgs): Promise<Result> {
  return guard(async () => {
    const and: unknown[] = [];
    if (a.keyword) and.push({ property: "店名", title: { contains: a.keyword } });
    if (a.tabelog_url) and.push({ property: "食べログ", url: { contains: normalizeTabelog(a.tabelog_url).replace(/^https:\/\//, "") } });
    if (a.area) and.push({ property: "エリア", select: { equals: a.area } });
    if (a.genre) and.push({ property: "ジャンル", select: { equals: a.genre } });
    if (a.time_slot) and.push({ property: "時間帯", multi_select: { contains: a.time_slot } });
    if (a.status) and.push({ property: "ステータス", select: { equals: a.status } });
    const pages = await queryRestaurants(env, and.length ? { and } : undefined, a.limit ?? 20);
    return pages.length ? ok(json(pages.map(toSummary))) : ok("見つかりませんでした");
  });
}

const addShape = {
  name: str(200).describe("正式な店名（支店名まで）"),
  area: str(50).optional().describe("最寄り駅名（「駅」は付けない）。新しい駅名もそのまま入れてよい"),
  genre: z.enum(GENRES as [string, ...string[]]).optional(),
  time_slots: z.array(z.enum(TIME_SLOTS as [string, ...string[]])).optional(),
  lunch_price: z.enum(LUNCH_PRICES as [string, ...string[]]).optional(),
  dinner_price: z.enum(DINNER_PRICES as [string, ...string[]]).optional(),
  closing_time: str(300).optional(),
  google_maps_url: str(2000).optional(),
  tabelog_url: str(2000).optional(),
  recommender: str(100).optional().describe("登録者（ユーザーの名前）"),
  recommended_dish: str(300).optional(),
  dish_photo_urls: urls.optional().describe("料理の画像URL（画像そのもののURL、最大2）"),
  interior_photo_urls: urls.optional().describe("店内の画像URL（最大2）"),
  cover_url: str(2000).optional().describe("表紙にする画像URL。省略時は料理写真の1枚目"),
  photo_credit: str(1000).optional().describe("写真の出典（例：写真：食べログ https://...）。写真が無いときは写真ページへのリンク"),
};
type AddArgs = {
  name: string; area?: string; genre?: string; time_slots?: string[]; lunch_price?: string; dinner_price?: string;
  closing_time?: string; google_maps_url?: string; tabelog_url?: string; recommender?: string; recommended_dish?: string;
  dish_photo_urls?: string[]; interior_photo_urls?: string[]; cover_url?: string; photo_credit?: string;
};

export function addRestaurant(env: Env, a: AddArgs): Promise<Result> {
  return guard(async () => {
    const r: NewRestaurant = {
      name: a.name, area: a.area, genre: a.genre, timeSlots: a.time_slots, lunchPrice: a.lunch_price, dinnerPrice: a.dinner_price,
      closingTime: a.closing_time, googleMaps: a.google_maps_url, tabelog: a.tabelog_url, recommender: a.recommender,
      recommendedDish: a.recommended_dish, dishPhotoUrls: a.dish_photo_urls, interiorPhotoUrls: a.interior_photo_urls,
      coverUrl: a.cover_url, photoCredit: a.photo_credit,
    };
    const errs = validateNew(r);
    if (errs.length) return fail(errs.join("\n"));
    const dup = await findDuplicate(env, r.name, r.tabelog);
    if (dup) return ok(`すでに登録されています（新しくは作りませんでした）\n${json(dup)}`);
    const cover = r.coverUrl ?? r.dishPhotoUrls?.[0] ?? r.interiorPhotoUrls?.[0];
    const created = await notion(env, "POST", "/pages", {
      parent: { data_source_id: DATA_SOURCE_ID },
      properties: toProperties(r),
      children: photoSectionBlocks(r),
      ...(cover ? { cover: { type: "external", external: { url: cover } } } : {}),
    });
    return ok(`登録しました\n${json(toSummary(created))}`);
  });
}

const visitShape = {
  page_id: str(100).describe("search_restaurants / add_restaurant で得たページID"),
  status: z.enum(["行った", "リピート確定"]).optional(),
  rating: z.number().int().min(1).max(5).optional().describe("★の数（1〜5）"),
  comment: str(500).optional().describe("ひとこと感想"),
  name: str(100).optional().describe("記入者の名前"),
};
type VisitArgs = { page_id: string; status?: string; rating?: number; comment?: string; name?: string };

export function recordVisit(env: Env, a: VisitArgs): Promise<Result> {
  return guard(async () => {
    if (!a.status && !a.rating && !a.comment?.trim()) return fail("ステータス・Rating・感想のどれかを指定してください");
    const page = await assertOurPage(env, a.page_id);
    const current = toSummary(page);
    const properties: Record<string, unknown> = {};
    if (a.status && isStatusUpgrade(current.status, a.status)) properties["ステータス"] = { select: { name: a.status } };
    if (a.rating) properties["Rating"] = { select: { name: ratingLabel(a.rating) } };
    let updated = page;
    if (Object.keys(properties).length) updated = await notion(env, "PATCH", `/pages/${page.id}`, { properties });
    if (a.comment?.trim()) {
      await ensureVisitorSection(env, page.id);
      const line = `${a.name?.trim() || "匿名"}：${a.comment.trim()}（${jstDate()}）`;
      await notion(env, "PATCH", `/blocks/${page.id}/children`, {
        children: [{ type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: line } }] } }],
      });
    }
    return ok(`記録しました\n${json(toSummary(updated))}`);
  });
}

const linkShape = { page_id: str(100), name: str(100).optional().describe("投稿者の名前") };

export function photoUploadLink(env: Env, origin: string, a: { page_id: string; name?: string }): Promise<Result> {
  return guard(async () => {
    const page = await assertOurPage(env, a.page_id);
    const t = await signUploadToken(env.UPLOAD_SECRET, { pageId: page.id, name: a.name?.trim() || undefined });
    return ok(`写真アップロード用リンク（24時間有効）：\n${origin}/upload?t=${t}`);
  });
}

export function createServer(env: Env, origin: string): McpServer {
  const server = new McpServer({ name: "abg-lunch", version: "1.0.0" });
  server.registerTool("search_restaurants", {
    description: "ABGレストランリストのお店を探す。登録前の確認、「渋谷でおすすめある？」などの質問への回答、評価や写真の対象店のページID特定に使う。",
    inputSchema: z.object(searchShape),
  }, (a) => searchRestaurants(env, a));
  server.registerTool("add_restaurant", {
    description: "ABGレストランリストにお店を1件登録する。同じ店名・同じ食べログURLの行があれば作らずにその行を返す。ステータスは「行ってみたい」で登録される。",
    inputSchema: z.object(addShape),
  }, (a) => addRestaurant(env, a));
  server.registerTool("record_visit", {
    description: "お店に行った記録を付ける（ステータス・Rating★1〜5・ひとこと感想）。ステータスは上げる方向にだけ変わる。",
    inputSchema: z.object(visitShape),
  }, (a) => recordVisit(env, a));
  server.registerTool("get_photo_upload_link", {
    description: "行った人がスマホから写真を載せるための専用リンク（24時間有効）を発行する。チャットに写真が貼られたときもこのリンクを案内する。",
    inputSchema: z.object(linkShape),
  }, (a) => photoUploadLink(env, origin, a));
  return server;
}
