// One process for a hosted YieldLoan: starts the backend (API, indexer, price updater, faucet) on a
// local port and serves the built frontend in front of it, so the whole app has one address.
//
//   /api/*      -> the backend
//   a file      -> frontend/dist (hashed assets are cached for a year)
//   anything else (an app route such as /lend) -> index.html
//
// Node's standard library only. Started by the Dockerfile; see hosting/README.md.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DIST = join(ROOT, "frontend", "dist");
const PORT = Number(process.env.PORT ?? 10000);
const BACKEND_PORT = Number(process.env.BACKEND_PORT ?? 8787);
// The address visitors use. Render sets RENDER_EXTERNAL_URL; set PUBLIC_URL on another host.
const PUBLIC_URL =
  process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${PORT}`;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

if (!existsSync(join(DIST, "index.html"))) {
  console.error(`hosting: ${DIST}/index.html is missing: build the frontend first`);
  process.exit(1);
}

// The backend, with the same environment plus its port and the origin browsers will send.
const backend = spawn(process.execPath, [join(ROOT, "backend", "dist", "main.js")], {
  cwd: join(ROOT, "backend"),
  env: {
    ...process.env,
    BACKEND_PORT: String(BACKEND_PORT),
    FRONTEND_ORIGIN: process.env.FRONTEND_ORIGIN ?? PUBLIC_URL,
  },
  stdio: "inherit",
});
backend.on("exit", (code, signal) => {
  console.error(`hosting: the backend stopped (${signal ?? `exit code ${code}`})`);
  process.exit(code ?? 1);
});

/** The file under DIST a request path names, or null: never a path outside DIST, never a directory. */
function fileFor(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const file = resolve(DIST, `.${sep}${decoded}`);
  if (file !== DIST && !file.startsWith(DIST + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

function sendFile(res, file, method, cacheControl) {
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "content-length": statSync(file).size,
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

/** Pass an /api request to the backend and stream its answer back. */
function toBackend(req, res) {
  const upstream = httpRequest(
    {
      host: "127.0.0.1",
      port: BACKEND_PORT,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: `127.0.0.1:${BACKEND_PORT}` },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(503, { "content-type": "application/json; charset=utf-8", "retry-after": "5" });
    res.end(JSON.stringify({ error: { code: "starting", message: "the backend is starting" } }));
  });
  req.pipe(upstream);
}

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    toBackend(req, res);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end();
    return;
  }
  const file = fileFor(pathname);
  if (file !== null) {
    const hashed = pathname.startsWith("/assets/");
    sendFile(res, file, req.method, hashed ? "public, max-age=31536000, immutable" : "no-cache");
    return;
  }
  // A missing file with an extension is a real 404; any other path is a route of the app.
  if (extname(pathname) !== "") {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }
  sendFile(res, join(DIST, "index.html"), req.method, "no-cache");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`hosting: ${PUBLIC_URL} (port ${PORT}), backend on ${BACKEND_PORT}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close();
    backend.kill(signal);
  });
}
