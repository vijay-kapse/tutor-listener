import { readFile } from "node:fs/promises";
import { authed, unauthorized } from "./_lib/core.js";

// Voice-chat excerpts for the cases screen: served only with a valid session, never as static files.
// Fixed allow-list; the id picks an entry, it is never used to build a path.
const FILES = {
  vc1: new URL("../private/vc_audio/vc1.mp3", import.meta.url),
  vc2: new URL("../private/vc_audio/vc2.mp3", import.meta.url),
  vc3: new URL("../private/vc_audio/vc3.mp3", import.meta.url),
};
const H = { "content-type": "audio/mpeg", "cache-control": "private, max-age=3600", "accept-ranges": "bytes" };

export async function GET(req) {
  if (!authed(req)) return unauthorized();
  const id = new URL(req.url).searchParams.get("id");
  if (!Object.hasOwn(FILES, id)) return new Response("not found", { status: 404 });
  let body;
  try { body = await readFile(FILES[id]); } catch { return new Response("not found", { status: 404 }); }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (m && (m[1] || m[2])) {
    let a, b;
    if (m[1]) { a = +m[1]; b = m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1; }
    else { a = Math.max(0, body.length - +m[2]); b = body.length - 1; }   // suffix range
    if (a > b || a >= body.length) return new Response(null, { status: 416, headers: { "content-range": `bytes */${body.length}` } });
    return new Response(body.subarray(a, b + 1), { status: 206, headers: { ...H, "content-range": `bytes ${a}-${b}/${body.length}`, "content-length": String(b - a + 1) } });
  }
  return new Response(body, { status: 200, headers: { ...H, "content-length": String(body.length) } });
}
