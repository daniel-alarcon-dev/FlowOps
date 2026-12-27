import path from "path";
import "dotenv/config";
import express, { type Express, type Request } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "./db";
import { asyncHandler, catchAsyncRouteErrors, errorHandler } from "./errors";
import { registerRoutes } from "./routes";
import { servePublicAssets, serveSpaFallback } from "./static";


const UPLOAD_IMAGE_EXTENSIONS = new Set([".jpg", ".png", ".webp"]);

/**
 * Builds the Express app without listening. Tests import this so Supertest
 * can call routes in-process. `api/index.ts` is the only place that listens.
 */
export async function createApp(): Promise<Express> {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    throw new Error("SESSION_SECRET must be set");
  }

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: process.env.NODE_ENV === "production"
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              fontSrc: ["'self'"],
              imgSrc: ["'self'", "data:", "blob:", "https:"],
              connectSrc: ["'self'", "https://*.sentry.io", "https://*.ingest.sentry.io", "https://*.ingest.de.sentry.io"],
              workerSrc: ["'self'"],
              manifestSrc: ["'self'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              frameAncestors: ["'none'"],

            },
          }
        : false,
    }),
  );

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Try again later." });
    },
  });
  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/register", authLimiter);

  // Public liveness probe for Render. Registered before the session store so a
  // health check never opens a session or waits on bootstrap work.
  app.get("/api/health", asyncHandler(async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.status(200).json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  }));

  // Hashed assets and other build files skip the session store.

  if (process.env.NODE_ENV === "production") {
    servePublicAssets(app);
  }

  const PgStore = connectPgSimple(session);
  app.use(
    session({
      store: new PgStore({
        pool,
        tableName: "session",
        createTableIfMissing: true,
      }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 30 * 24 * 60 * 60 * 1000,
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
        sameSite: "lax",
      },
    }),
  );

  app.use(
    "/uploads",
    (req, res, next) => {
      const extension = path.extname(req.path).toLowerCase();
      if (!UPLOAD_IMAGE_EXTENSIONS.has(extension)) {
        res.sendStatus(404);
        return;
      }
      next();
    },
    express.static(path.join(process.cwd(), "uploads"), {
      setHeaders(res) {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'");
      },
    }),
    (_req, res) => {
      res.sendStatus(404);
    },
  );

  // Photos are compressed on the client and stored outside JSON listings.
  // 3 MB still covers a compressed task photo or a data:image inventory icon.
  app.use(
    express.json({
      limit: "3mb",
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: "3mb" }));

  if (process.env.NODE_ENV !== "test") {
    app.use((req, _res, next) => {
      console.log(`${req.method} ${req.path}`);
      next();
    });
  }

  catchAsyncRouteErrors(app);
  await registerRoutes(app);
  app.use(errorHandler);

  if (process.env.NODE_ENV === "production") {
    serveSpaFallback(app);
  }

  return app;
}
