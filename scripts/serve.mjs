// Local static server for PaperBridge.
//   node scripts/serve.mjs [port]                      static files only
//   node --env-file=.env scripts/serve.mjs [port]      + /api/tf/* proxy to Nebius Token Factory
// With NEBIUS_API_KEY set, the page can use the local proxy (base URL /api/tf) so the key stays in
// the server process and never reaches the browser. The eval page also saves its results through
// /api/save (only into results/ and samples/runs/). Listens on 127.0.0.1 only.
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const port = Number(process.argv[2] || process.env.PORT || 5173);
const KEY = process.env.NEBIUS_API_KEY || "";
const UPSTREAM = (process.env.NEBIUS_BASE_URL || "https://api.tokenfactory.nebius.com/v1").replace(/\/$/, "");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ proxy: Boolean(KEY) }));
  }
  if (url.pathname.startsWith("/api/tf/")) {
    if (!KEY) return res.writeHead(503).end("No NEBIUS_API_KEY in the server environment.");
    const up = await fetch(UPSTREAM + url.pathname.slice("/api/tf".length) + url.search, {
      method: req.method,
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: req.method === "POST" ? await body(req) : undefined,
    });
    res.writeHead(up.status, { "Content-Type": up.headers.get("content-type") || "application/json" });
    return res.end(Buffer.from(await up.arrayBuffer()));
  }
  if (url.pathname === "/api/save" && req.method === "POST") {
    const { path, data } = JSON.parse(await body(req));
    const rel = normalize(String(path));
    if (!/^(results\/[\w.-]+\.json|samples\/runs\/[\w.-]+\.json)$/.test(rel)) return res.writeHead(400).end("bad path");
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data, null, 1));
    return res.writeHead(200).end("saved");
  }
  const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(root, path.endsWith("/") ? path + "index.html" : path);
  if (!file.startsWith(root) || /[/\\]\.(env|git)/.test(file)) return res.writeHead(403).end();
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`PaperBridge on http://localhost:${port}${KEY ? " (Token Factory proxy on)" : ""}`));
