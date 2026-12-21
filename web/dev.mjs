// Local stand-in for the host: serves public/ and routes /api/* to the same handlers. Not deployed.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wav": "audio/wav", ".json": "application/json", ".mp3": "audio/mpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };
const port = +(process.argv[2] || 8790);
createServer(async (q, s) => {
  const url = new URL(q.url, `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      const mod = await import(`./api/${url.pathname.slice(5).replace(/[^a-z]/g, "")}.js`);
      if (process.env.DEV_LOG) console.log(q.method, url.pathname + url.search);
      const chunks = []; for await (const c of q) chunks.push(c);
      if (process.env.DEV_COOKIE && !q.headers.cookie) q.headers.cookie = process.env.DEV_COOKIE;   // screenshots only
      const req = new Request(url, { method: q.method, headers: q.headers, body: ["GET", "HEAD"].includes(q.method) ? undefined : Buffer.concat(chunks) });
      const res = await (mod[q.method] || (() => new Response("no", { status: 405 })))(req);
      s.writeHead(res.status, Object.fromEntries(res.headers));
      if (res.body) for await (const c of res.body) s.write(c);   // streamed responses arrive stage by stage
      s.end(); return;
    }
    const p = normalize(join("public", url.pathname === "/" ? "index.html" : url.pathname));
    if (!p.startsWith("public")) throw new Error("no");
    const body = await readFile(p), type = TYPES[extname(p)] || "application/octet-stream";
    const m = /bytes=(\d*)-(\d*)/.exec(q.headers.range || "");   // audio seeking
    if (m) {
      const a = m[1] ? +m[1] : 0, b = m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1;
      s.writeHead(206, { "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${a}-${b}/${body.length}`, "content-length": b - a + 1 }); s.end(body.subarray(a, b + 1)); return;
    }
    s.writeHead(200, { "content-type": type, "accept-ranges": "bytes" }); s.end(body);
  } catch (e) { if (!s.headersSent) s.writeHead(404); s.end(String(e.message)); }
}).listen(port, () => console.log("dev on http://localhost:" + port));
