import { Express } from "express";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HASHED_ASSET_CACHE = "public, max-age=31536000, immutable";
const ROOT_STATIC_CACHE = "public, max-age=3600";
const INDEX_CACHE = "no-cache";
const NO_CACHE = "no-cache";

function isServiceWorkerAsset(filePath: string): boolean {
  const base = path.basename(filePath);
  return base === "sw.js"
    || base === "registerSW.js"
    || base === "manifest.webmanifest"
    || base.startsWith("workbox-");
}

export function defaultDistPath(): string {
  return path.resolve(__dirname, "..", "dist", "public");
}

/**
 * Serves hashed `/assets/*` and other files from the Vite build.
 * Register this before the session middleware so a static hit never opens a session.
 * A missing `/assets/*` file is a real 404, not the SPA shell.
 */
export function servePublicAssets(app: Express, distPath: string = defaultDistPath()): void {
  const assetsPath = path.join(distPath, "assets");

  app.use("/assets", express.static(assetsPath, {
    index: false,
    fallthrough: true,
    immutable: true,
    maxAge: "1y",
    setHeaders(res) {
      res.setHeader("Cache-Control", HASHED_ASSET_CACHE);
    },
  }));
  app.use("/assets", (_req, res) => {
    res.sendStatus(404);
  });

  app.use(express.static(distPath, {
    index: false,
    fallthrough: true,
    maxAge: "1h",
    setHeaders(res, filePath) {
      res.setHeader("Cache-Control", isServiceWorkerAsset(filePath) ? NO_CACHE : ROOT_STATIC_CACHE);
    },
  }));
}

/** Client-side routes. API and upload paths stay with the handlers registered earlier. */
export function serveSpaFallback(app: Express, distPath: string = defaultDistPath()): void {
  const indexPath = path.resolve(distPath, "index.html");

  app.use((req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/uploads") || req.path.startsWith("/assets")) {
      next();
      return;
    }
    res.setHeader("Cache-Control", INDEX_CACHE);
    res.sendFile(indexPath);
  });
}

/** Production helper: assets first, then the SPA shell. Prefer the split functions in `createApp`. */
export function serveStatic(app: Express, distPath: string = defaultDistPath()): void {
  servePublicAssets(app, distPath);
  serveSpaFallback(app, distPath);
}
