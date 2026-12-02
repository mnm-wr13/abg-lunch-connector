import { notion, NotionError } from "./notion";

export interface Env { NOTION_TOKEN: string; UPLOAD_SECRET: string; MCP_PATH_SECRET: string }

export interface RestaurantSummary {
  id: string; url: string; name: string; area?: string; genre?: string; timeSlots: string[];
  lunchPrice?: string; dinnerPrice?: string; closingTime?: string; nearestStation?: string; privateRoom?: string;
  recommender?: string; recommendedDish?: string; tabelog?: string; googleMaps?: string;
}

export interface NewRestaurant {
  name: string; area?: string; genre?: string; timeSlots?: string[]; lunchPrice?: string; dinnerPrice?: string;
  closingTime?: string; nearestStation?: string; privateRoom?: string; googleMaps?: string; tabelog?: string; recommender?: string; recommendedDish?: string;
  dishPhotoUrls?: string[]; interiorPhotoUrls?: string[]; coverUrl?: string; photoCredit?: string;
}

export const DATA_SOURCE_ID = "af202aca-07f2-8333-a7b5-071a9fa264dc";
export const GENRES = ["和食", "洋食", "中華", "イタリアン", "フレンチ", "エスニック", "カレー", "ラーメン・麺", "定食", "肉料理", "シーフード", "カフェ", "メキシカン", "アメリカン", "地中海料理", "ヴィーガン", "スペイン料理", "インド料理", "和菓子"];
export const TIME_SLOTS = ["ランチ", "ディナー", "会食", "お土産"];
export const LUNCH_PRICES = ["〜¥999", "¥1000〜1999", "¥2000〜2999", "¥3000〜"];
export const DINNER_PRICES = ["〜¥2999", "¥3000〜4999", "¥5000〜7999", "¥8000〜"];
export const PRIVATE_ROOMS = ["⭕️", "❌", "半個室"];
export const VISITOR_HEADING = "🙋 行った人の写真";
export const VISITOR_GUIDE = "ここに実際に行った人が撮った写真を貼ってください。";
export const NOT_OURS = "ABGレストランリストのお店ではありません";

export function normalizeName(s: string): string {
  return s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeTabelog(url: string): string {
  return url.trim().replace(/^http:/i, "https:").replace(/^https:\/\/s\.tabelog\.com/i, "https://tabelog.com")
    .replace(/[?#].*$/, "").replace(/\/+$/, "");
}

/** Tabelog always prints the nearest station as 「〇〇駅から273m」; walking time at 80m/分. */
export function stationFromTabelogHtml(html: string): string | undefined {
  const i = html.indexOf("交通手段");
  const m = (i >= 0 ? html.slice(i, i + 3000) : html).match(/([^\s<>「」]+?駅)から([\d.]+)(k?m)/);
  if (!m) return undefined;
  const meters = parseFloat(m[2]) * (m[3] === "km" ? 1000 : 1);
  return `${m[1]} 徒歩${Math.max(1, Math.ceil(meters / 80))}分`;
}

/** Best effort: never blocks registration. */
export async function stationFromTabelog(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    return res.ok ? stationFromTabelogHtml(await res.text()) : undefined;
  } catch {
    return undefined;
  }
}

const isHttpUrl = (u: string) => /^https?:\/\/\S+$/i.test(u);

export function validateNew(r: NewRestaurant): string[] {
  const errs: string[] = [];
  const pick = (label: string, v: string | undefined, allowed: string[]) => {
    if (v !== undefined && !allowed.includes(v)) errs.push(`${label}『${v}』は選べません。選べる値：${allowed.join("、")}`);
  };
  if (!r.name?.trim()) errs.push("店名は必須です");
  pick("ジャンル", r.genre, GENRES);
  for (const t of r.timeSlots ?? []) pick("時間帯", t, TIME_SLOTS);
  pick("ランチ価格帯", r.lunchPrice, LUNCH_PRICES);
  pick("ディナー価格帯", r.dinnerPrice, DINNER_PRICES);
  pick("個室", r.privateRoom, PRIVATE_ROOMS);
  const urls = [r.googleMaps, r.tabelog, r.coverUrl, ...(r.dishPhotoUrls ?? []), ...(r.interiorPhotoUrls ?? [])];
  for (const u of urls) if (u !== undefined && !isHttpUrl(u)) errs.push(`URL『${u}』が正しくありません（http(s):// で始まるURLにしてください）`);
  return errs;
}

const text = (s: string) => [{ type: "text", text: { content: s } }];

export function toProperties(r: NewRestaurant): Record<string, unknown> {
  const p: Record<string, unknown> = {
    店名: { title: text(r.name.trim()) },
  };
  const sel = (k: string, v?: string) => { if (v) p[k] = { select: { name: v } }; };
  const rt = (k: string, v?: string) => { if (v) p[k] = { rich_text: text(v) }; };
  const url = (k: string, v?: string) => { if (v) p[k] = { url: v }; };
  sel("エリア", r.area);
  sel("ジャンル", r.genre);
  if (r.timeSlots?.length) p["時間帯"] = { multi_select: r.timeSlots.map((name) => ({ name })) };
  sel("ランチ価格帯", r.lunchPrice);
  sel("ディナー価格帯", r.dinnerPrice);
  rt("閉店時間", r.closingTime);
  rt("最寄駅", r.nearestStation);
  sel("個室", r.privateRoom);
  url("Googleマップ", r.googleMaps);
  url("食べログ", r.tabelog);
  rt("登録者", r.recommender);
  rt("お店のおすすめ料理", r.recommendedDish);
  return p;
}

const plain = (arr: any[] | undefined) => (arr ?? []).map((t) => t.plain_text ?? t.text?.content ?? "").join("");

export function toSummary(page: any): RestaurantSummary {
  const pr = page.properties ?? {};
  const s = (k: string) => pr[k]?.select?.name ?? undefined;
  const r = (k: string) => plain(pr[k]?.rich_text) || undefined;
  const u = (k: string) => pr[k]?.url ?? undefined;
  return {
    id: page.id, url: page.url, name: plain(pr["店名"]?.title),
    area: s("エリア"), genre: s("ジャンル"), timeSlots: (pr["時間帯"]?.multi_select ?? []).map((x: any) => x.name),
    lunchPrice: s("ランチ価格帯"), dinnerPrice: s("ディナー価格帯"), closingTime: r("閉店時間"),
    nearestStation: r("最寄駅"), privateRoom: s("個室"), recommender: r("登録者"), recommendedDish: r("お店のおすすめ料理"),
    tabelog: u("食べログ"), googleMaps: u("Googleマップ"),
  };
}

/** Rich text with http(s) URLs turned into links. */
function linkify(s: string) {
  return s.split(/(https?:\/\/\S+)/).filter(Boolean).map((part) =>
    /^https?:\/\//.test(part)
      ? { type: "text", text: { content: part, link: { url: part } } }
      : { type: "text", text: { content: part } });
}

const heading = (level: 2 | 3, s: string) => ({ type: `heading_${level}`, [`heading_${level}`]: { rich_text: text(s) } });
const paragraph = (rich: unknown[]) => ({ type: "paragraph", paragraph: { rich_text: rich } });
const image = (url: string) => ({ type: "image", image: { type: "external", external: { url } } });

export function photoSectionBlocks(r: NewRestaurant): object[] {
  const dish = (r.dishPhotoUrls ?? []).slice(0, 2);
  const interior = (r.interiorPhotoUrls ?? []).slice(0, 2);
  const blocks: object[] = [heading(2, "📸 写真")];
  if (dish.length || interior.length) {
    blocks.push(heading(3, "🍚 料理"), ...dish.map(image), heading(3, "🏠 店内"), ...interior.map(image));
  }
  // Credit sits before the visitor section so visitor photos/comments can always be appended at the end.
  if (r.photoCredit?.trim()) blocks.push(paragraph(linkify(r.photoCredit.trim())));
  blocks.push(heading(3, VISITOR_HEADING), paragraph(text(VISITOR_GUIDE)));
  return blocks;
}


const bare = (id: string) => id.replace(/-/g, "").toLowerCase();

export async function assertOurPage(env: Env, pageId: string): Promise<any> {
  let page: any;
  try {
    page = await notion(env, "GET", `/pages/${encodeURIComponent(pageId)}`);
  } catch (e) {
    if (e instanceof NotionError && (e.status === 404 || e.status === 400)) throw new Error(NOT_OURS);
    throw e;
  }
  if (bare(page?.parent?.data_source_id ?? "") !== bare(DATA_SOURCE_ID) || page.in_trash) throw new Error(NOT_OURS);
  return page;
}

export async function queryRestaurants(env: Env, filter: unknown, pageSize = 100): Promise<any[]> {
  const body: Record<string, unknown> = { page_size: pageSize, result_type: "page" };
  if (filter) body.filter = filter;
  const res = await notion(env, "POST", `/data_sources/${DATA_SOURCE_ID}/query`, body);
  return res.results ?? [];
}

export async function findDuplicate(env: Env, name: string, tabelog?: string): Promise<RestaurantSummary | null> {
  const n = normalizeName(name);
  const squash = (s: string) => normalizeName(s).replace(/ /g, "");
  // Search Notion broadly (raw name + longest word, raw and normalized); the exact match is decided locally.
  const longest = (s: string) => s.split(/\s+/).sort((a, b) => b.length - a.length)[0];
  const raw = name.trim();
  const keys = [...new Set([raw, longest(raw), longest(n)].filter(Boolean))];
  const or: unknown[] = keys.map((k) => ({ property: "店名", title: { contains: k } }));
  const t = tabelog ? normalizeTabelog(tabelog) : undefined;
  if (t) or.push({ property: "食べログ", url: { contains: t.replace(/^https:\/\//, "") } });
  const pages = await queryRestaurants(env, { or });
  const hit = pages.find((p) => {
    const s = toSummary(p);
    return squash(s.name) === squash(n) || (t !== undefined && s.tabelog !== undefined && normalizeTabelog(s.tabelog) === t);
  });
  return hit ? toSummary(hit) : null;
}

export async function ensureVisitorSection(env: Env, pageId: string): Promise<void> {
  let cursor: string | null = null;
  do {
    const q: string = `/blocks/${pageId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`;
    const res = await notion(env, "GET", q);
    if ((res.results ?? []).some((b: any) => b.type === "heading_3" && plain(b.heading_3?.rich_text) === VISITOR_HEADING)) return;
    cursor = res.has_more ? res.next_cursor : null;
  } while (cursor);
  await notion(env, "PATCH", `/blocks/${pageId}/children`, { children: [heading(3, VISITOR_HEADING)] });
}

export function jstDate(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
