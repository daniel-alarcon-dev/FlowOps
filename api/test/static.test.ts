import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { servePublicAssets, serveSpaFallback } from "../static";

let distPath: string;
let sessionHits = 0;
const app = express();

beforeAll(() => {
  distPath = fs.mkdtempSync(path.join(os.tmpdir(), "flowops-static-"));
  fs.mkdirSync(path.join(distPath, "assets"));
  fs.writeFileSync(path.join(distPath, "index.html"), "<!doctype html><title>FlowOps</title>");
  fs.writeFileSync(path.join(distPath, "assets", "app-test.js"), "console.log('ok');");
  fs.writeFileSync(path.join(distPath, "favicon.ico"), "icon");
  fs.writeFileSync(path.join(distPath, "sw.js"), "self.addEventListener('install', () => {});");
  fs.writeFileSync(path.join(distPath, "manifest.webmanifest"), "{\"name\":\"FlowOps\"}");

  servePublicAssets(app, distPath);
  app.use((_req, _res, next) => {
    sessionHits += 1;
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  serveSpaFallback(app, distPath);
});

afterAll(() => {
  fs.rmSync(distPath, { recursive: true, force: true });
});

describe("production static files", () => {
  it("serves hashed assets with a long cache and skips the session", async () => {
    sessionHits = 0;
    const asset = await request(app).get("/assets/app-test.js").expect(200);
    expect(asset.text).toContain("console.log('ok')");
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(sessionHits).toBe(0);
  });

  it("returns 404 for a missing hashed asset", async () => {
    const missing = await request(app).get("/assets/missing-chunk.js").expect(404);
    expect(missing.text).not.toContain("FlowOps");
    expect(missing.text).not.toContain("ENOENT");
    expect(missing.text).not.toContain("missing-chunk.js");
  });

  it("does not cache the service worker or web manifest", async () => {
    sessionHits = 0;
    const worker = await request(app).get("/sw.js").expect(200);
    expect(worker.headers["cache-control"]).toBe("no-cache");
    expect(sessionHits).toBe(0);

    const manifest = await request(app).get("/manifest.webmanifest").expect(200);
    expect(manifest.headers["cache-control"]).toBe("no-cache");
  });

  it("serves the SPA shell for a client route and leaves API routes alone", async () => {
    const page = await request(app).get("/inventory").expect(200);
    expect(page.text).toContain("FlowOps");
    expect(page.headers["cache-control"]).toBe("no-cache");

    const health = await request(app).get("/api/health").expect(200);
    expect(health.body).toEqual({ ok: true });
  });
});
