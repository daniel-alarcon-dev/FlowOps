import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { storedImages } from "@shared/schema";
import { PHOTO_MIME_TYPES, isPhotoDataUrl } from "@shared/photos";
import { canAccessEstablishment } from "@shared/access";
import { db } from "./db";

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF87_SIGNATURE = Buffer.from("GIF87a");
const GIF89_SIGNATURE = Buffer.from("GIF89a");

const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set(PHOTO_MIME_TYPES);

export const IMAGE_CACHE_CONTROL = "private, max-age=86400";

export interface SessionActor {
  id: string;
  role: string;
  establishment: string;
  isSystemAdmin: boolean;
}

function hasSignature(buffer: Buffer, signature: Buffer): boolean {
  return buffer.length >= signature.length && buffer.subarray(0, signature.length).equals(signature);
}

/** Detect JPEG, PNG, WebP, GIF, or AVIF from the file bytes. */
export function mimeTypeFromImageBytes(buffer: Buffer): string | null {
  if (hasSignature(buffer, JPEG_SIGNATURE)) return "image/jpeg";
  if (hasSignature(buffer, PNG_SIGNATURE)) return "image/png";
  if (
    buffer.length >= 12
    && buffer.subarray(0, 4).toString("ascii") === "RIFF"
    && buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (hasSignature(buffer, GIF87_SIGNATURE) || hasSignature(buffer, GIF89_SIGNATURE)) return "image/gif";
  if (
    buffer.length >= 12
    && buffer.subarray(4, 8).toString("ascii") === "ftyp"
    && buffer.subarray(8, 12).toString("ascii").startsWith("avi")
  ) {
    return "image/avif";
  }
  return null;
}

export function imagePublicPath(id: string): string {
  return `/api/images/${id}`;
}

export function storedImageIdFromUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const match = /^\/api\/images\/([^/]+)$/.exec(value);
  return match?.[1];
}

export function decodePhotoDataUrl(value: string): { mimeType: string; bytes: Buffer } {
  if (!isPhotoDataUrl(value)) {
    throw Object.assign(new Error("Photo must be a base64-encoded image"), { status: 400 });
  }
  const comma = value.indexOf(",");
  const bytes = Buffer.from(value.slice(comma + 1), "base64");
  const mimeType = mimeTypeFromImageBytes(bytes);
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
    throw Object.assign(new Error("Only JPEG, PNG, WebP, GIF and AVIF images are allowed"), { status: 400 });
  }
  return { mimeType, bytes };
}

export async function insertStoredImage(input: {
  mimeType: string;
  bytes: Buffer;
  establishment: string;
}): Promise<string> {
  const [created] = await db.insert(storedImages).values({
    mimeType: input.mimeType,
    bytes: input.bytes,
    establishment: input.establishment,
  }).returning({ id: storedImages.id });
  if (!created) {
    throw Object.assign(new Error("Failed to store image"), { status: 500 });
  }
  return created.id;
}

export async function deleteStoredImage(id: string): Promise<void> {
  await db.delete(storedImages).where(eq(storedImages.id, id));
}

function imageEtag(bytes: Buffer): string {
  return `"${createHash("sha256").update(bytes).digest("hex")}"`;
}

export async function sendStoredImage(req: Request, res: Response, actor: SessionActor, id: string): Promise<void> {
  const [image] = await db.select().from(storedImages).where(eq(storedImages.id, id)).limit(1);
  if (!image || !canAccessEstablishment(actor, image.establishment)) {
    res.status(404).json({ message: "Image not found" });
    return;
  }

  const bytes = Buffer.isBuffer(image.bytes) ? image.bytes : Buffer.from(image.bytes);
  const etag = imageEtag(bytes);
  res.setHeader("Cache-Control", IMAGE_CACHE_CONTROL);
  res.setHeader("ETag", etag);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'");
  res.setHeader("Content-Type", image.mimeType);

  if (req.headers["if-none-match"] === etag) {
    res.status(304).end();
    return;
  }

  res.status(200).send(bytes);
}
