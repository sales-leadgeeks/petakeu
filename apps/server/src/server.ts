import { randomUUID } from "node:crypto";

import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import morgan from "morgan";
import helmet from "helmet";
import pinoHttp from "pino-http";

import { registerRoutes } from "./routes";
import { errorHandler } from "./utils/error-handler";
import { setupSwagger } from "./config/swagger";
import { logger } from "./utils/logger";
import { requestContextMiddleware, getRequestId, getRequestLogContext } from "./middleware/request-context";
import { register, httpRequestsTotal, httpRequestDuration, geoJsonBytes } from "./utils/metrics";
import { performHealthChecks, performReadinessChecks, performLivenessCheck } from "./utils/health";
import { loadEnv } from "./config/env";
import { allowedOrigins } from "./config/origins";

const env = loadEnv();

export async function createApp(): Promise<Express> {
  const app = express();

  // Establish correlation before any parser or application middleware can fail.
  app.use(requestContextMiddleware);

  // Structured logging with a propagated request id and request-scoped fields.
  app.use(pinoHttp({
    logger,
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

  app.use(
    helmet({
      crossOriginResourcePolicy: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://unpkg.com"],
          fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
          imgSrc: [
            "'self'",
            "data:",
            "blob:",
            "https://*.tile.openstreetmap.org",
            "https://*.basemaps.cartocdn.com",
            "https://unpkg.com",
            "https://*.openstreetmap.org",
            "http://localhost:9000",
            "https://storage.petakeu.local"
          ],
          connectSrc: [
            "'self'",
            "http://localhost:*",
            "ws://localhost:*",
            "http://127.0.0.1:*",
            "ws://127.0.0.1:*",
            "https://api.petakeu.go.id",
            "https://*.petakeu.go.id",
            "http://localhost:9000",
            "https://storage.petakeu.local",
            "https://*.tile.openstreetmap.org",
            "https://*.basemaps.cartocdn.com"
          ],
          workerSrc: ["'self'", "blob:"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"]
        }
      }
    })
  );
  app.use(cors({ origin: allowedOrigins(), credentials: true, exposedHeaders: ["Content-Disposition", "Retry-After", "X-Request-Id"] }));
  app.use(express.json({ limit: "5mb" }));

  app.use(morgan("dev"));

  // Swagger API Documentation (only in non-production)
  if (process.env.NODE_ENV !== "production") {
    setupSwagger(app);
  }

  // Health & Readiness Endpoints
  app.get("/health", async (_req: Request, res: Response) => {
    const health = await performHealthChecks(env);
    const statusCode = health.status === 'healthy' ? 200 : health.status === 'degraded' ? 200 : 503;
    res.status(statusCode).json(health);
  });

  app.get("/healthz", async (_req: Request, res: Response) => {
    const health = await performHealthChecks(env);
    const statusCode = health.status === 'healthy' ? 200 : health.status === 'degraded' ? 200 : 503;
    res.status(statusCode).json(health);
  });

  app.get("/live", (_req: Request, res: Response) => {
    const liveness = performLivenessCheck();
    res.status(liveness.alive ? 200 : 500).json(liveness);
  });

  app.get("/ready", async (_req: Request, res: Response) => {
    const readiness = await performReadinessChecks(env);
    res.status(readiness.ready ? 200 : 503).json(readiness);
  });

  // Prometheus metrics endpoint
  app.get("/metrics", async (_req: Request, res: Response) => {
    try {
      res.set('Content-Type', register.contentType);
      res.end(await register.metrics());
    } catch (error) {
      res.status(500).end('Error generating metrics');
    }
  });

  registerRoutes(app);

  app.use(errorHandler);

  return app;
}
