import { notion, notionUpload } from "./notion";
import { NOT_OURS, assertOurPage, ensureVisitorSection, toSummary, type Env } from "./restaurants";
import { verifyUploadToken } from "./token";

const MAX_BYTES = 5 * 1024 * 1024; // Notion free plan per-file limit
const EXPIRED = "リンクの期限が切れているか、正しくありません。Claude にもう一度リンクを出してもらってください。";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function html(body: string, status = 200): Response {
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>写真を送る｜ABGレストラン</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1d1d1f;--sub:#6e6e73;--accent:#d9480f;--line:#e5e5ea}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--fg:#f5f5f7;--sub:#a1a1a6;--line:#38383a}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif}
main{max-width:480px;margin:0 auto;padding:32px 16px}
h1{font-size:22px;margin:0 0 4px}p{color:var(--sub);margin:0 0 24px}
label.pick{display:block;border:2px dashed var(--line);border-radius:12px;padding:28px 16px;text-align:center;cursor:pointer}
input[type=file]{position:absolute;opacity:0;width:1px;height:1px}
button{width:100%;margin-top:16px;padding:14px;border:0;border-radius:12px;background:var(--accent);color:#fff;font-size:17px;font-weight:600}
button:disabled{opacity:.5}#msg{margin-top:16px;font-weight:600;color:var(--fg)}
</style></head><body><main>${body}</main></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const jsonRes = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });

export async function handleUploadPage(req: Request, env: Env): Promise<Response> {
  const claims = await verifyUploadToken(env.UPLOAD_SECRET, new URL(req.url).searchParams.get("t") ?? "");
  if (!claims) return html(`<h1>写真を送れません</h1><p>${EXPIRED}</p>`, 403);
  let name: string;
  try {
    name = toSummary(await assertOurPage(env, claims.pageId)).name;
  } catch {
    return html(`<h1>写真を送れません</h1><p>${NOT_OURS}</p>`, 403);
  }
  return html(`<h1>${esc(name)}</h1><p>行ったときの写真を載せてください（最大5枚）</p>
<label class="pick" for="f"><span id="pickText">📷 写真を選ぶ</span></label>
<input id="f" type="file" accept="image/*" multiple>
<button id="send" disabled>送る</button>
<div id="msg" role="status" aria-live="polite"></div>
<script>
const MAX=${MAX_BYTES},f=document.getElementById('f'),b=document.getElementById('send'),m=document.getElementById('msg');
let files=[],done=0; // done survives a failed run so pressing 送る again resumes instead of re-sending
f.onchange=()=>{files=[...f.files].slice(0,5);done=0;const n=files.length;document.getElementById('pickText').textContent=n?n+'枚選びました':'📷 写真を選ぶ';b.disabled=!n;m.textContent=f.files.length>5?'6枚目以降は送りません':''};
async function shrink(file){
  let img;try{img=await createImageBitmap(file)}catch(e){throw new Error('この写真は読み込めませんでした（JPEG/PNGで選んでください）')}
  const s=Math.min(1,1600/Math.max(img.width,img.height));
  const c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  for(let q=0.85;q>=0.4;q-=0.15){const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',q));if(blob&&blob.size<=MAX)return blob}
  throw new Error('写真が大きすぎます');
}
b.onclick=async()=>{
  b.disabled=true;
  for(;done<files.length;){
    m.textContent='送信中… ('+(done+1)+'/'+files.length+')';
    try{const fd=new FormData();fd.append('photo',await shrink(files[done]),'photo.jpg');
      const r=await fetch(location.href,{method:'POST',body:fd});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'送れませんでした。電波の良い所でもう一度「送る」を押してください');done++;
    }catch(e){m.textContent=(e instanceof TypeError?'通信できませんでした。電波の良い所でもう一度「送る」を押してください':e.message)+'（'+done+'枚は載せました）';b.disabled=false;return}
  }
  m.textContent='載せました（'+done+'枚）。ありがとうございます！';
};
</script>`);
}

export async function handleUploadPost(req: Request, env: Env): Promise<Response> {
  const claims = await verifyUploadToken(env.UPLOAD_SECRET, new URL(req.url).searchParams.get("t") ?? "");
  if (!claims) return jsonRes({ error: EXPIRED }, 403);
  const form = await req.formData().catch(() => null);
  const photo = form?.get("photo");
  if (!(photo instanceof File) || !photo.type.startsWith("image/")) return jsonRes({ error: "画像ファイルを選んでください" }, 400);
  if (photo.size > MAX_BYTES) return jsonRes({ error: "写真が大きすぎます（5MBまで）" }, 413);
  let page: any;
  try {
    page = await assertOurPage(env, claims.pageId);
  } catch {
    return jsonRes({ error: NOT_OURS }, 403);
  }
  const filename = photo.name || "photo.jpg";
  try {
    const created = await notion(env, "POST", "/file_uploads", { mode: "single_part", filename, content_type: photo.type });
    await notionUpload(env, created.id, photo, filename);
    await ensureVisitorSection(env, page.id);
    const caption = claims.name ? [{ type: "text", text: { content: `${claims.name} さんの写真` } }] : [];
    await notion(env, "PATCH", `/blocks/${page.id}/children`, {
      children: [{ type: "image", image: { type: "file_upload", file_upload: { id: created.id }, caption } }],
    });
  } catch {
    return jsonRes({ error: "Notionに載せられませんでした。少し待ってもう一度お試しください" }, 502);
  }
  return jsonRes({ ok: true });
}
