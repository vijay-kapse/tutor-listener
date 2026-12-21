import { authed, codeOk, loginCookie, json } from "./_lib/core.js";

// GET: is this browser signed in (always 200, so a first visit logs no failed request).
export async function GET(req) {
  return json({ authed: authed(req) });
}

export async function POST(req) {
  const { code } = await req.json().catch(() => ({}));
  if (!codeOk(code)) {
    await new Promise((r) => setTimeout(r, 900));
    return json({ error: "That code did not match." }, 401);
  }
  return json({ ok: true }, 200, { "set-cookie": loginCookie() });
}
