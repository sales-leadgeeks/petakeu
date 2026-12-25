import { randomUUID } from "node:crypto";

import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import { z } from "zod";
import pinoHttp from "pino-http";

import { registerRoutes } from "./routes";
import { errorHandler } from "./utils/error-handler";
import { setupSwagger } from "./config/swagger";
import { REQUEST_LOG, logger } from "./utils/logger";
import { requestContextMiddleware, getRequestId, getRequestLogContext } from "./middleware/request-context";
import "./utils/operational-metrics";
import { register, httpRequestsTotal, httpRequestDuration, geoJsonBytes } from "./utils/metrics";
import { performHealthChecks, performReadinessChecks, performLivenessCheck } from "./utils/health";
import { loadEnv } from "./config/env";
import { allowedOrigins } from "./config/origins";
import { noticeUnknownProxy, trustedProxies } from "./config/trust-proxy";
import { metricsAccess } from "./middleware/metrics-access";
import { apiLimit } from "./middleware/rate-limit";

const env = loadEnv();
const HEALTH_AGE_MS = env.nodeEnv === "test" ? 0 : 3_000;

// Checks without a message of their own.
z.config(z.locales.id());

/** `/health`, `/healthz`, `/live`, `/ready` and `/metrics`, the same in every kind of process. */
function serveHealth(app: Express): void {
  // Health & Readiness Endpoints
  // Anyone may call these, so they say whether the server works and nothing about what it consists of.
  // Asked too often, they get the same answer for a few seconds, so nobody can wear the services out with them.
  let latest: { at: number; result: ReturnType<typeof performHealthChecks> } | undefined;
  const publicHealth = async (_req: Request, res: Response) => {
    if (!latest || Date.now() - latest.at > HEALTH_AGE_MS) latest = { at: Date.now(), result: performHealthChecks(env) };
    const { status } = await latest.result;
    res.status(status === "unhealthy" ? 503 : 200).json({ status });
  };
  app.get("/health", publicHealth);
  app.get("/healthz", publicHealth);

  app.get("/live", (_req: Request, res: Response) => {
    const { alive } = performLivenessCheck();
    res.status(alive ? 200 : 500).json({ alive });
  });

  app.get("/ready", async (_req: Request, res: Response) => {
    const { ready } = await performReadinessChecks(env);
    res.status(ready ? 200 : 503).json({ ready });
  });

  app.get("/metrics", metricsAccess, async (_req: Request, res: Response) => {
    try {
      res.set('Content-Type', register.contentType);
      res.end(await register.metrics());
    } catch (error) {
      logger.error({ err: error }, "Metrics could not be produced");
      res.status(500).end("Error generating metrics");
    }
  });
}

/** What a worker answers: nothing but its health and its metrics. */
export function createHealthApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  serveHealth(app);
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Alamat tidak ditemukan" });
  });
  return app;
}

export async function createApp(): Promise<Express> {
  const app = express();
  const isProduction = env.nodeEnv === "production";
  app.set("trust proxy", trustedProxies());

  // Establish correlation before any parser or application middleware can fail.
  app.use(requestContextMiddleware);

  // Structured logging with a propagated request id and request-scoped fields.
  app.use(pinoHttp({
    logger,
    // Asked every few seconds by Docker and Prometheus.
    autoLogging: { ignore: (req) => /^\/(?:healthz?|live|ready|metrics)$/.test(req.url ?? "") },
    serializers: REQUEST_LOG,
    genReqId: (req) => getRequestId(req as Request) ?? randomUUID(),
    customProps: (req) => getRequestLogContext(req as Request),
    customAttributeKeys: { responseTime: 'duration_ms' },
    customSuccessMessage: (req: Request, res: Response) => `${req.method} ${req.url} ${res.statusCode}`,
    customErrorMessage: (req: Request, res: Response, err: Error) => `${req.method} ${req.url} ${res.statusCode} - ${err.message}`,
  }));

  // Prometheus request metrics. Route labels intentionally use Express route
  // templates and fall back to "unknown" to avoid unbounded URL cardinality.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();

    res.on('finish', () => {
      const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
      const routePath = req.route?.path ? String(req.route.path) : 'unknown';
      const matchedRoute = routePath === 'unknown' ? 'unknown' : `${req.baseUrl || ''}${routePath}`;
      const statusCode = String(res.statusCode);
      httpRequestsTotal.inc({ method: req.method, route: matchedRoute, status_code: statusCode });
      httpRequestDuration.observe({ method: req.method, route: matchedRoute, status_code: statusCode }, durationSec);

      if (matchedRoute.endsWith('/geo/choropleth')) {
        const contentLength = Number(res.getHeader('content-length'));
        if (Number.isFinite(contentLength) && contentLength >= 0) {
          geoJsonBytes.observe(contentLength);
        }
      }
    });

    next();
  });

  // The API serves data, not pages; the web server sets the policy for the app itself.
  app.use(
    helmet({
      crossOriginResourcePolicy: false,
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      // Swagger's own page needs scripts and styles; it is not there in production.
      ...(isProduction ? {} : { contentSecurityPolicy: false })
    })
  );
  app.use(cors({ origin: allowedOrigins(), credentials: true, exposedHeaders: ["Content-Disposition", "Retry-After", "X-Request-Id"] }));
  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    // Figures depend on who asks. Browsers may keep them, but must ask again; proxies may not keep them at all.
    // Accounts, files, messages and the audit trail stay on no disk, also after whoever read them has gone.
    res.setHeader("Cache-Control", /^\/(?:v1\/)?(?:geo|analytics|regions|revenue-types|defisitwatch|rankfin|rank|surplus-defisit)(?:\/|$)/.test(req.path) ? "private, no-cache" : "no-store");
    next();
  });
  app.use("/api", noticeUnknownProxy, apiLimit);
  // Confirming a large file names thousands of warnings.
  app.use("/api/uploads", express.json({ limit: "5mb" }));
  app.use(express.json({ limit: "1mb" }));

  // Swagger API Documentation (only in non-production)
  if (!isProduction) {
    setupSwagger(app);
  }

  serveHealth(app);
  registerRoutes(app);

  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "Alamat API tidak ditemukan" });
  });
  app.use(errorHandler);

  return app;
}
