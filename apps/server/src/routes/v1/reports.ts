import { Router } from "express";

import { requireAnyRole, requireAuth } from "../../middleware/auth";
import { exportLimit } from "../../middleware/rate-limit";
import { reportController } from "../../controllers/report-controller";

export const reportRouter = Router();

const canReadReports = requireAnyRole("viewer", "operator", "admin");

reportRouter.post(
  "/export",
  requireAuth,
  canReadReports,
  exportLimit,
  reportController.enqueueReport
);
reportRouter.post("/:id/repeat", requireAuth, canReadReports, exportLimit, reportController.repeatReport);
reportRouter.get("/", requireAuth, canReadReports, reportController.listReports);
reportRouter.get("/:id", requireAuth, canReadReports, reportController.getReportById);
reportRouter.get("/:id/file", requireAuth, canReadReports, reportController.downloadReport);
