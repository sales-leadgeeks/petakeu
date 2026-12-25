/** The server's limit for a logo, `MAX_REPORT_LOGO_BYTES`. */
export const MAX_LOGO_BYTES = 128 * 1024;
const LARGEST_SIDE = 480;

const asDataUri = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gambar tidak dapat dibaca."));
    reader.readAsDataURL(blob);
  });

/** Reads a picture as a data URI, made smaller when it is larger than a letterhead needs. */
export async function readLogoFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type)) throw new Error("Pilih gambar PNG atau JPEG.");
  if (file.size <= MAX_LOGO_BYTES) return asDataUri(file);
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error("Gambar tidak dapat dibaca.");
  const scale = Math.min(1, LARGEST_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  // Transparency matters more than size; a photo that is still too large becomes a JPEG.
  for (const [type, quality] of [["image/png", 1], ["image/jpeg", 0.85]] as const) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob && blob.size <= MAX_LOGO_BYTES) return asDataUri(blob);
  }
  throw new Error("Gambar terlalu besar. Pilih yang lebih kecil dari 128 KB.");
}
