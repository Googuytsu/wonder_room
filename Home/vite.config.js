import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import examples from "./src/examples.js";
import {
  ensureAllExamplesDist,
  ensureExampleDist,
  homeDir,
  repoRoot,
} from "./scripts/ensureExamplesDist.js";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".fbx": "application/octet-stream",
  ".hdr": "application/octet-stream",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const exampleFolders = new Set(examples.map((item) => item.folder));

function sendStaticFile(req, res, rootDir, relativePath) {
  const safeRoot = path.resolve(rootDir);
  const resolved = path.resolve(safeRoot, relativePath);
  if (resolved !== safeRoot && !resolved.startsWith(safeRoot + path.sep)) {
    res.statusCode = 403;
    res.end();
    return true;
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return false;
  }

  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
  res.setHeader("Content-Length", stat.size);

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  fs.createReadStream(resolved).pipe(res);
  return true;
}

function syncIntoHomeDist() {
  const outDir = path.join(homeDir, "dist");
  if (!fs.existsSync(outDir)) return;

  for (const { folder, screenshot } of examples) {
    const srcThumb = path.join(repoRoot, "docs", "images", screenshot);
    const destThumb = path.join(outDir, "thumbnails", screenshot);
    fs.mkdirSync(path.dirname(destThumb), { recursive: true });
    fs.copyFileSync(srcThumb, destThumb);

    const srcExampleDist = path.join(repoRoot, folder, "dist");
    const destExampleDist = path.join(outDir, folder);
    fs.rmSync(destExampleDist, { recursive: true, force: true });
    fs.cpSync(srcExampleDist, destExampleDist, { recursive: true });
  }
}

function examplesDashboardPlugin() {
  return {
    name: "examples-dashboard",
    configResolved() {
      ensureAllExamplesDist();
    },
    closeBundle() {
      syncIntoHomeDist();
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || (req.method !== "GET" && req.method !== "HEAD")) {
          next();
          return;
        }

        const parsed = new URL(req.url, "http://localhost");
        const pathname = decodeURIComponent(parsed.pathname);

        if (pathname.startsWith("/thumbnails/")) {
          const thumbRel = pathname.slice("/thumbnails/".length);
          const imagesRoot = path.join(repoRoot, "docs", "images");
          if (sendStaticFile(req, res, imagesRoot, thumbRel)) return;
        }

        const segments = pathname.split("/").filter(Boolean);
        const firstSegment = segments[0];

        if (firstSegment && exampleFolders.has(firstSegment)) {
          // Ensure trailing slash on /<folder> so relative assets resolve properly.
          if (segments.length === 1 && !pathname.endsWith("/")) {
            res.statusCode = 302;
            res.setHeader("Location", `/${firstSegment}/${parsed.search}`);
            res.end();
            return;
          }

          const subPath = segments.slice(1).join("/") || "index.html";
          if (subPath === "index.html") {
            ensureExampleDist(firstSegment);
          }

          const exampleDistRoot = path.join(repoRoot, firstSegment, "dist");
          if (sendStaticFile(req, res, exampleDistRoot, subPath)) return;
        }

        next();
      });
    },
    configurePreviewServer() {
      syncIntoHomeDist();
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [examplesDashboardPlugin()],
});
