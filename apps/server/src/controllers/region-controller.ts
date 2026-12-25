import { Request, Response } from "express";

import { regionService } from "../services/region-service";
import { filterRowsToScope, resolveRequestScope } from "../services/scope-service";
import { asyncHandler } from "../utils/async-handler";
import { requestParam } from "../utils/request-param";
import { optionalPeriodParam, revenueFilter, uuidParam } from "../utils/revenue-request";

const listRegions = asyncHandler(async (req: Request, res: Response) => {
  const { level, parent } = req.query as { level?: string; parent?: string };
  const VALID_LEVELS = ["province", "regency", "district", "village"] as const;
  const all = await regionService.listRegions({
    level: (VALID_LEVELS as readonly string[]).includes(level ?? "") ? (level as (typeof VALID_LEVELS)[number]) : undefined,
    parent: parent === undefined ? undefined : uuidParam(parent, "Parameter parent harus berupa ID wilayah")
  });
  // Pickers offer what can be opened.
  const regions = filterRowsToScope(await resolveRequestScope(req), all, (region) => region.id);

  res.json({
    data: regions,
    meta: {
      total: regions.length,
      page: 1,
      pageSize: regions.length,
      totalPages: 1
    }
  });
});

const getRegionSummary = asyncHandler(async (req: Request, res: Response) => {
  const id = uuidParam(requestParam(req, "id"), "ID wilayah tidak valid");
  const range = { from: optionalPeriodParam(req, "from"), to: optionalPeriodParam(req, "to") };
  const summary = await regionService.getRegionSummary(id, range, await revenueFilter(req, [id]));
  res.json(summary);
});

export const regionController = {
  listRegions,
  getRegionSummary
};
