const TTL_MS = 24 * 60 * 60 * 1000;
const enc = new TextEncoder();

export interface UploadClaims { pageId: string; name?: string }

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signUploadToken(secret: string, p: UploadClaims, nowMs = Date.now()): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ p: p.pageId, n: p.name, e: nowMs + TTL_MS })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyUploadToken(secret: string, token: string, nowMs = Date.now()): Promise<UploadClaims | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const ok = await crypto.subtle.verify("HMAC", await key(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (typeof data.p !== "string" || typeof data.e !== "number" || nowMs > data.e) return null;
    return data.n === undefined ? { pageId: data.p } : { pageId: data.p, name: data.n };
  } catch {
    return null;
  }
}
