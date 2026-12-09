// Shrinks a phone photo in the browser before it is saved: at most 1400px on the long side,
// WebP where the browser can write it (JPEG otherwise). A 5 MB photo usually ends near 150 KB.
// It also reads the photo's colour, which becomes the book's spine on the shelf.

import { spineColorFromPixels } from "./shared.js";

const MAX_INPUT_BYTES = 40 * 1024 * 1024;

export class ImageError extends Error {
  constructor(code) {
    super(code);
    this.name = "ImageError";
    this.code = code;
  }
}

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch { /* fall back to an <img>, which some browsers decode more formats with */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new ImageError("unreadable");
  }
}

function readColor(canvas) {
  try {
    const tiny = document.createElement("canvas");
    tiny.width = 12;
    tiny.height = 18;
    const ctx = tiny.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, 12, 18);
    return spineColorFromPixels(ctx.getImageData(0, 0, 12, 18).data);
  } catch {
    return null;
  }
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareImage(file, { maxSide = 1400, quality = 0.82 } = {}) {
  if (!file) throw new ImageError("unreadable");
  if (file.type && !file.type.startsWith("image/")) throw new ImageError("not-image");
  if (file.size > MAX_INPUT_BYTES) throw new ImageError("too-large");

  const decoded = await decode(file);
  try {
    if (!decoded.width || !decoded.height) throw new ImageError("unreadable");
    const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#ffffff"; // transparent PNGs get a white page, not black
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(decoded.source, 0, 0, width, height);

    let blob = await toBlob(canvas, "image/webp", quality);
    let ext = "webp";
    if (!blob || blob.type !== "image/webp") {
      blob = await toBlob(canvas, "image/jpeg", quality);
      ext = "jpg";
    }
    if (!blob) throw new ImageError("unreadable");
    return { blob, ext, width, height, color: readColor(canvas) };
  } finally {
    decoded.close();
  }
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
