import { createReadStream, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const LANDING = fileURLToPath(new URL("../landing/public", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8",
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

/** The file under the selected directory a request path names, or null: never a path outside it, never a directory. */
function fileFor(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const file = resolve(root, `.${sep}${decoded}`);
  if (file !== root && !file.startsWith(root + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// A single byte range lets the player seek directly to a chapter. Unsupported
// range formats fall back to a normal 200 response.
function sendFile(req, res, file, hashed) {
  const size = statSync(file).size;
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  const headers = {
    "content-type": type,
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
  };
  let range;
  if (type === "video/mp4") {
    headers["accept-ranges"] = "bytes";
    const match = req.method === "GET" && req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
      if (start > end) {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
      range = { start, end };
      headers["content-range"] = `bytes ${start}-${end}/${size}`;
    }
  }
  headers["content-length"] = range ? range.end - range.start + 1 : size;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(file, range);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

/** The API is handled upstream. The app and landing have separate public roots. */
export function serveSite(req, res, { pathname, search }, dist) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.writeHead(405, { allow: "GET, HEAD" }).end();
  }
  const inApp = pathname.startsWith("/app/");
  const path = inApp ? pathname.slice(4) : pathname;
  const root = inApp ? dist : LANDING;
  const file = fileFor(root, path === "/" ? "/index.html" : path);
  if (file) return sendFile(req, res, file, inApp && path.startsWith("/assets/"));
  if (extname(path) !== "" || /%(?:00|2f|5c)/i.test(path)) {
    return res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
  }
  if (inApp) return sendFile(req, res, join(dist, "index.html"), false);
  // Preserve old bookmarks, including links to a position and query parameters.
  const destination = pathname === "/app" ? "/app/" : "/app" + pathname;
  res.writeHead(302, { location: destination + search }).end();
}
