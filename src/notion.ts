import type { Env } from "./restaurants";

const BASE = "https://api.notion.com/v1";
const VERSION = "2026-03-11";

export class NotionError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function check(res: Response): Promise<any> {
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new NotionError(res.status, data.code ?? "unknown", data.message ?? `Notion API error ${res.status}`);
  return data;
}

export async function notion(env: Env, method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<any> {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return check(res);
}

export async function notionUpload(env: Env, fileUploadId: string, file: Blob, filename: string): Promise<void> {
  const form = new FormData();
  form.append("file", file, filename);
  // Content-Type is left to fetch so the multipart boundary is set.
  const res = await fetch(`${BASE}/file_uploads/${fileUploadId}/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, "Notion-Version": VERSION },
    body: form,
  });
  await check(res);
}
