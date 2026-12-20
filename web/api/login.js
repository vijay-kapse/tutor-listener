import { codeOk, loginCookie, json } from "./_lib/core.js";

export async function POST(req) {
  const { code } = await req.json().catch(() => ({}));
  if (!codeOk(code)) {
    await new Promise((r) => setTimeout(r, 900));
    return json({ error: "That code did not match." }, 401);
  }
  return json({ ok: true }, 200, { "set-cookie": loginCookie() });
}
