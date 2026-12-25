import { Router } from "express";

import { allowVisitors, requireAuth, requireRole } from "../../middleware/auth";
import { regionController } from "../../controllers/region-controller";

export const regionRouter = Router();

regionRouter.get("/", allowVisitors, regionController.listRegions);
regionRouter.get("/:id/summary", requireAuth, requireRole("viewer"), regionController.getRegionSummary);
