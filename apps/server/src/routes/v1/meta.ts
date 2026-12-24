import { Router } from 'express';

import { metaController } from '../../controllers/meta-controller';
import { allowVisitors, requireAuth, requireRole } from '../../middleware/auth';

export const metaRouter = Router();

/**
 * @swagger
 * /meta/freshness:
 *   get:
 *     summary: Data freshness
 *     description: >
 *       When the displayed data last changed (newer of the last confirmed upload and the last
 *       payment write) and when the materialized view was last refreshed successfully.
 *       Available to every authenticated role, including public.
 *     tags: [Meta]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Freshness timestamps
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     dataAsOf: { type: string, format: date-time, nullable: true }
 *                     mvRefreshedAt: { type: string, format: date-time, nullable: true }
 *                     lastUploadId: { type: string, nullable: true }
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '500':
 *         $ref: '#/components/responses/InternalServerError'
 */
metaRouter.get('/freshness', allowVisitors, metaController.getFreshness);

/**
 * @swagger
 * /meta/health:
 *   get:
 *     summary: System health (authenticated)
 *     description: >
 *       Status of the database, Redis, object storage and job queues, as in `/healthz`, but
 *       authenticated (viewer+), with per-component `details` removed, and wrapped in `{ data }`.
 *       Answers 503 with the same body when the overall status is `unhealthy`.
 *     tags: [Meta]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Healthy or degraded
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     status: { type: string, enum: [healthy, degraded, unhealthy] }
 *                     checks:
 *                       type: object
 *                       additionalProperties:
 *                         type: object
 *                         properties:
 *                           status: { type: string, enum: [healthy, degraded, unhealthy] }
 *                           latencyMs: { type: number }
 *                           error: { type: string }
 *                     timestamp: { type: string, format: date-time }
 *                     uptime: { type: number }
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         description: Forbidden - the public role may not read component health
 *       '503':
 *         description: Unhealthy (same `{ data }` body)
 */
metaRouter.get('/health', requireAuth, requireRole('viewer'), metaController.getHealth);
