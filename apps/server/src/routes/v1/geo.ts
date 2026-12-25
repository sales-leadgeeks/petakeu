import { Router } from "express";

import { allowVisitors } from "../../middleware/auth";
import { geoController } from "../../controllers/geo-controller";

/**
 * @swagger
 * /geo/choropleth:
 *   get:
 *     summary: Get choropleth map data
 *     description: Retrieve GeoJSON FeatureCollection with quantile-classified values for map visualization
 *     tags: [Geography]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: period
 *         in: query
 *         schema:
 *           type: string
 *           pattern: '^\d{4}-\d{2}$'
 *           default: "2025-08"
 *         description: Period for data aggregation (YYYY-MM)
 *       - name: public
 *         in: query
 *         schema:
 *           type: string
 *           enum: ["1", "true"]
 *         description: Enable public mode (hides detailed values, shows only class labels)
 *       - name: level
 *         in: query
 *         schema:
 *           type: integer
 *           enum: [1, 2]
 *           default: 2
 *         description: 1 for provinces (each the sum of its kabupaten/kota), 2 for kabupaten/kota
 *       - name: parent
 *         in: query
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Only the kabupaten/kota of this province
 *       - name: cmp
 *         in: query
 *         schema:
 *           type: string
 *           enum: [yoy, mom, qoq]
 *         description: Add the change against the same month a year earlier, the month before, or the same part of the quarter before. Not in public mode.
 *       - name: geometry
 *         in: query
 *         schema:
 *           type: string
 *           enum: ["0"]
 *         description: Leave out the boundaries; get them once from /geo/boundaries
 *     responses:
 *       '200':
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChoroplethResponse'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '500':
 *         $ref: '#/components/responses/InternalServerError'
 */

/**
 * @swagger
 * /geo/periods:
 *   get:
 *     summary: List available data periods
 *     description: Distinct months (YYYY-MM) present in the payments materialized view, newest first
 *     tags: [Geography]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     type: string
 *                     pattern: '^\d{4}-\d{2}$'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '500':
 *         $ref: '#/components/responses/InternalServerError'
 */

export const geoRouter = Router();

geoRouter.get("/choropleth", allowVisitors, geoController.getChoropleth);
geoRouter.get("/boundaries", allowVisitors, geoController.getBoundaries);
geoRouter.get("/periods", allowVisitors, geoController.getPeriods);