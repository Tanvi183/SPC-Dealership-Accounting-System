/** Receipt upload rules: small photos/PDFs only, type checked by content (not by the file name). */
export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;
export const RECEIPT_PATH = /^\/api\/receipts\/[a-z0-9]+$/i;

export function sniffReceiptType(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  }
  return null;
}
