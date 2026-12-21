const DEFAULT_JPEG_QUALITY = 0.82;

/** Shrink a photo in the browser before it is uploaded. */
export async function compressImage(
  file: Blob,
  maxSide: number,
  quality: number = DEFAULT_JPEG_QUALITY,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const longestSide = Math.max(bitmap.width, bitmap.height, 1);
    const scale = Math.min(1, maxSide / longestSide);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable");
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Could not compress image"));
      }, "image/jpeg", quality);
    });
    return blob;
  } finally {
    bitmap.close();
  }
}

export async function compressImageToDataUrl(
  file: Blob,
  maxSide: number,
  quality: number = DEFAULT_JPEG_QUALITY,
): Promise<string> {
  const blob = await compressImage(file, maxSide, quality);
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read compressed image"));
    };
    reader.onerror = () => reject(new Error("Could not read compressed image"));
    reader.readAsDataURL(blob);
  });
}
