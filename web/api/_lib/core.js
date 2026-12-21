import { createHmac, timingSafeEqual } from "node:crypto";

// ---------------------------------------------------------------- access: one code, signed cookie
const token = () => createHmac("sha256", process.env.SESSION_SECRET || "").update("listener-check-v1").digest("hex");
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
export function authed(req) {
  if (!process.env.SESSION_SECRET) return false;
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)lc=([a-f0-9]+)/);
  return !!m && same(m[1], token());
}
export const codeOk = (c) => !!process.env.APP_CODE && same((c || "").trim(), process.env.APP_CODE);
export const loginCookie = () => `lc=${token()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
export const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
export const unauthorized = () => json({ error: "login" }, 401);

// ---------------------------------------------------------------- spend guard
// The Hume credit behind this app is fixed. Every live call is counted in a private blob and
// refused past a daily and a lifetime cap. Without blob storage the count lives in memory only
// and the caps are much lower.
export const PRICE_PER_M = 0.47;
const durable = !!process.env.BLOB_READ_WRITE_TOKEN;
const CAP_TOTAL = +(process.env.HUME_APP_TOKEN_CAP || (durable ? 4_000_000 : 300_000));
const CAP_DAY = +(process.env.HUME_APP_DAY_CAP || (durable ? 400_000 : 100_000));
const today = () => new Date().toISOString().slice(0, 10);
let mem = { total: 0, day: today(), dayTokens: 0, calls: 0, liveDay: 0, loaded: 0 };

async function readBlob() {
  const { get } = await import("@vercel/blob");
  const r = await get("spend.json", { access: "private", useCache: false }).catch((e) => {
    if (/not ?found/i.test(String(e && e.name + e.message))) return null;
    throw e;
  });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}
async function load(force) {
  if (durable && (force || Date.now() - mem.loaded > 15000)) {
    try {
      const b = await readBlob();
      if (b) mem = { ...mem, ...b, total: Math.max(mem.total, b.total || 0) };
    } catch { /* keep the in-memory count */ }
    mem.loaded = Date.now();
  }
  if (mem.day !== today()) { mem.day = today(); mem.dayTokens = 0; mem.liveDay = 0; }
  return mem;
}
export async function canSpend() {
  const s = await load(false);
  return s.total < CAP_TOTAL && s.dayTokens < CAP_DAY;
}
export async function addSpend(tokens) {
  const before = { total: mem.total, dayTokens: mem.dayTokens, calls: mem.calls };
  const s = await load(true);
  // another instance may have written since: take the larger count, then add this call
  s.total = Math.max(s.total, before.total) + tokens;
  s.dayTokens = Math.max(s.dayTokens, before.dayTokens) + tokens;
  s.calls = Math.max(s.calls || 0, before.calls) + 1;
  await save(s);
}
async function save(s) {
  if (durable) {
    const { put } = await import("@vercel/blob");
    await put("spend.json", JSON.stringify({ total: s.total, day: s.day, dayTokens: s.dayTokens, calls: s.calls, liveDay: s.liveDay || 0 }),
      { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" }).catch(() => {});
  }
}
// ---------------------------------------------------------------- live call caps
// Live turns (listener model + transcript + agent reply + voice) are capped per call session and per day,
// next to the token caps above. The session count travels in a signed token, so the server keeps no call state.
export const LIVE_SESSION_CAP = +(process.env.LIVE_SESSION_TURNS || 160);
export const LIVE_DAY_CAP = +(process.env.LIVE_DAY_TURNS || 1600);
const sign = (s) => createHmac("sha256", process.env.SESSION_SECRET || "").update("live-v1." + s).digest("hex").slice(0, 32);
export function sessionToken(sid, n) { const body = `${sid}.${n}`; return `${body}.${sign(body)}`; }
export function readSession(tok) {
  const m = /^([a-f0-9]{16})\.(\d{1,4})\.([a-f0-9]{32})$/.exec(String(tok || ""));
  if (!m || !same(m[3], sign(`${m[1]}.${m[2]}`))) return null;
  return { sid: m[1], n: +m[2] };
}
const seenMax = new Map();   // the highest count each session has reached on this instance (stops replaying an old token)
export async function liveAllowed(sess) {
  const s = await load(false);
  const n = Math.max(sess.n, seenMax.get(sess.sid) || 0);
  if (n >= LIVE_SESSION_CAP) return { ok: false, why: "session" };
  if ((s.liveDay || 0) >= LIVE_DAY_CAP) return { ok: false, why: "day" };
  if (!(s.total < CAP_TOTAL && s.dayTokens < CAP_DAY)) return { ok: false, why: "spend" };
  return { ok: true, n };
}
export async function addLiveTurn(sid, n) {
  seenMax.set(sid, n);
  const before = mem.liveDay || 0;
  const s = await load(true);
  s.liveDay = Math.max(s.liveDay || 0, before) + 1;
  await save(s);
}
export const spendView = async () => {
  const s = await load(false);
  return { tokens: s.total, calls: s.calls || 0, cap: CAP_TOTAL, day_tokens: s.dayTokens, day_cap: CAP_DAY, durable };
};
