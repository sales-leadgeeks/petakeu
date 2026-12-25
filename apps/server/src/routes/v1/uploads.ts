import { Router } from "express";

import { requireAnyRole, requireAuth } from "../../middleware/auth";
import { uploadController } from "../../controllers/upload-controller";
import { dailyUploadLimit, uploadLimit } from "../../middleware/rate-limit";
import { memoryUpload } from "../../middleware/upload";
import { assertFiscalPeriodUnlocked } from "../../services/approval-service";
import { asyncHandler } from "../../utils/async-handler";

export const uploadRouter = Router();

const canManageUploads = requireAnyRole("operator", "admin");

// Multipart clients may provide the period as a form field. The payment-level
// trigger in migration 006 remains the authoritative guard for files whose
// period is only known after parsing by the worker.
const rejectLockedUploadPeriod = asyncHandler(async (req, _res, next) => {
  const period = req.body?.period;
  if (typeof period === "string") {
    await assertFiscalPeriodUnlocked(period);
  }
  next();
});

uploadRouter.get("/template", requireAuth, canManageUploads, uploadController.getTemplate);
uploadRouter.get("/", requireAuth, canManageUploads, uploadController.listUploads);
uploadRouter.get("/:id/file", requireAuth, canManageUploads, uploadController.downloadFile);
uploadRouter.get("/:id/rows", requireAuth, canManageUploads, uploadController.getUploadRows);
uploadRouter.patch("/:id/rows/:rowId", requireAuth, canManageUploads, uploadController.updateUploadRow);
uploadRouter.post("/:id/confirm", requireAuth, canManageUploads, uploadController.confirmUpload);
uploadRouter.post("/:id/cancel", requireAuth, canManageUploads, uploadController.cancelUpload);
uploadRouter.get("/:id", requireAuth, canManageUploads, uploadController.getUpload);
uploadRouter.post(
  "/",
  requireAuth,
  canManageUploads,
  uploadLimit,
  dailyUploadLimit,
  memoryUpload.single("file"),
  rejectLockedUploadPeriod,
  uploadController.handleUpload
);
