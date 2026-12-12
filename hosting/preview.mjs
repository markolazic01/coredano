// Local UI preview only. Build the React app with mocks and --base /app/ first.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serveSite } from "./static.mjs";

const dist = resolve(process.argv[2] ?? "frontend/dist");
if (!readFileSync(resolve(dist, "index.html"), "utf8").includes('src="/app/assets/')) {
  throw Error("Build the app with --base /app/ before previewing.");
}
createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) return res.writeHead(503).end();
  serveSite(req, res, url, dist);
}).listen(5327, "127.0.0.1", () => console.log("YieldLoan preview: http://127.0.0.1:5327/"));
