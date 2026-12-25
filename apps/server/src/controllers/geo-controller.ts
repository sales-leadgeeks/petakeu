import { Request, Response } from "express";

import { isPublicRole } from "../middleware/auth";
import { geoService } from "../services/geo-service";
import { AppError } from "../utils/app-error";
import { asyncHandler } from "../utils/async-handler";
import { periodParam, revenueFilter, uuidParam } from "../utils/revenue-request";

const getChoropleth = asyncHandler(async (req: Request, res: Response) => {
  const period = periodParam(req);
  // Role-based redaction is enforced server-side (fail-closed); `?public=1`
  // can only add redaction, never remove it.
  const publicMode = isPublicRole(req) || req.query.public === "1" || req.query.public === "true";
  const level = req.query.level === undefined || req.query.level === "" ? 2 : Number(req.query.level);
  if (level !== 1 && level !== 2) throw new AppError("Parameter level harus 1 (provinsi) atau 2 (kabupaten/kota)", 400);
  const parent = req.query.parent ? uuidParam(req.query.parent, "Parameter parent harus berupa ID wilayah") : undefined;
  const payload = await geoService.buildChoropleth(period, { publicMode, level, parent, filter: await revenueFilter(req, [parent]) });
  res.json(payload);
});

const getPeriods = asyncHandler(async (req: Request, res: Response) => {
  const data = await geoService.listPeriods(await revenueFilter(req));
  res.json({ data });
});

export const geoController = {
  getChoropleth,
  getPeriods
};
