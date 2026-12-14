export const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"] as const;
export const MAX_PHOTO_LENGTH = 2_000_000;

const photoHeaders: ReadonlySet<string> = new Set(PHOTO_MIME_TYPES.map((type) => `data:${type};base64`));
const base64Payload = /^[A-Za-z0-9+/]+={0,2}$/;

export function isPhotoDataUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_PHOTO_LENGTH) return false;
  const comma = value.indexOf(",");
  if (comma < 0 || !photoHeaders.has(value.slice(0, comma))) return false;
  const data = value.slice(comma + 1);
  return data.length >= 4 && data.length % 4 === 0 && base64Payload.test(data);
}
