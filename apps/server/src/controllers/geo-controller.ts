import { Request, Response } from "express";

import { isPublicRole } from "../middleware/auth";
import { geoService } from "../services/geo-service";
import { AppError } from "../utils/app-error";
import { asyncHandler } from "../utils/async-handler";
import { comparisonParam, periodParam, revenueFilter, uuidParam } from "../utils/revenue-request";

/** Provinces or kabupaten/kota, of the whole country or of one province. */
function shownArea(req: Request): { level: 1 | 2; parent?: string } {
  const level = req.query.level === undefined || req.query.level === "" ? 2 : Number(req.query.level);
  if (level !== 1 && level !== 2) throw new AppError("Parameter level harus 1 (provinsi) atau 2 (kabupaten/kota)", 400);
  return { level, parent: req.query.parent ? uuidParam(req.query.parent, "Parameter parent harus berupa ID wilayah") : undefined };
}

const getChoropleth = asyncHandler(async (req: Request, res: Response) => {
  const period = periodParam(req);
  // Role-based redaction is enforced server-side (fail-closed); `?public=1`
  // can only add redaction, never remove it.
  const publicMode = isPublicRole(req) || req.query.public === "1" || req.query.public === "true";
  const { level, parent } = shownArea(req);
  const payload = await geoService.buildChoropleth(period, { publicMode, level, parent, comparison: comparisonParam(req), withoutGeometry: req.query.geometry === "0", filter: await revenueFilter(req, [parent]) });
  res.json(payload);
});

/** The same for everyone, so any cache may keep them. */
const getBoundaries = asyncHandler(async (req: Request, res: Response) => {
  const data = await geoService.getBoundaries({ ...shownArea(req), detail: req.query.detail === "1" });
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json({ data });
});

const getPeriods = asyncHandler(async (req: Request, res: Response) => {
  const data = await geoService.listPeriods(await revenueFilter(req));
  res.json({ data });
});

export const geoController = {
  getChoropleth,
  getBoundaries,
  getPeriods
};
