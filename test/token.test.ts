import { expect, test } from "vitest";
import { signUploadToken, verifyUploadToken } from "../src/token";

const now = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

test("round trips", async () => {
  const t = await signUploadToken("s", { pageId: "p1", name: "南" }, now);
  expect(await verifyUploadToken("s", t, now + 1000)).toEqual({ pageId: "p1", name: "南" });
});

test("rejects expired", async () => {
  const t = await signUploadToken("s", { pageId: "p1" }, now);
  expect(await verifyUploadToken("s", t, now + DAY + 1)).toBeNull();
});

test("rejects tampered payload", async () => {
  const t = await signUploadToken("s", { pageId: "p1" }, now);
  const [body, sig] = t.split(".");
  const flipped = (body[0] === "A" ? "B" : "A") + body.slice(1);
  expect(await verifyUploadToken("s", `${flipped}.${sig}`, now)).toBeNull();
});

test("rejects other secret", async () => {
  const t = await signUploadToken("s", { pageId: "p1" }, now);
  expect(await verifyUploadToken("other", t, now)).toBeNull();
});

test("rejects garbage", async () => {
  expect(await verifyUploadToken("s", "abc", now)).toBeNull();
  expect(await verifyUploadToken("s", "", now)).toBeNull();
  expect(await verifyUploadToken("s", "a.b.c", now)).toBeNull();
});
