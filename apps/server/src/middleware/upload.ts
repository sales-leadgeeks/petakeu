import multer from "multer";

/** Size is checked while receiving; what the file is, the service decides from its content. */
export const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5, fieldSize: 1024 }
});
