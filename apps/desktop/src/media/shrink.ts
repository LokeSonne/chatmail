import type { OutgoingAttachment } from '@chatmail/core';

/** Photos are sent at most this many pixels on the longest side, like chat apps do. */
export const MAX_SIDE = 2560;
/** Images over this size are re-encoded even when small enough in pixels. */
export const MAX_BYTES = 2 * 1024 * 1024;
const JPEG_QUALITY = 0.85;

/** An attachment waiting to be sent. `original` is set when it was shrunk, so the user can send the original instead. */
export interface PendingFile extends OutgoingAttachment {
  original?: OutgoingAttachment;
}

/** The size to scale an image to so its longest side is at most `max`. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const k = max / longest;
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

/** Image types we shrink. GIFs may be animated and SVGs are drawings, so they are left alone. */
function shrinkable(mimeType: string): boolean {
  return /^image\/(jpeg|jpg|pjpeg|png|webp)$/i.test(mimeType);
}

function renamed(filename: string, ext: string): string {
  return /\.[^.]+$/.test(filename) ? filename.replace(/\.[^.]+$/, `.${ext}`) : `${filename}.${ext}`;
}

async function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error('could not encode the image');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Shrinks a photo for sending: at most 2560 px on the longest side, JPEG quality 85.
 * PNGs (often screenshots) stay PNG when that is small enough, to keep text crisp.
 * Re-encoding also drops the photo's metadata, such as where it was taken.
 * Returns the file unchanged if it is not a photo, already small, or would not get smaller.
 */
export async function shrinkForSending(file: OutgoingAttachment): Promise<PendingFile> {
  if (!shrinkable(file.mimeType)) return file;
  let bitmap: ImageBitmap;
  try {
    // Browsers apply the photo's EXIF orientation when decoding, so portraits stay upright.
    bitmap = await createImageBitmap(new Blob([file.content as BlobPart], { type: file.mimeType }));
  } catch {
    return file;
  }
  try {
    const tooWide = Math.max(bitmap.width, bitmap.height) > MAX_SIDE;
    if (!tooWide && file.content.byteLength <= MAX_BYTES) return file;
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);

    let content: Uint8Array;
    let mimeType = 'image/jpeg';
    let filename = renamed(file.filename, 'jpg');
    if (/png/i.test(file.mimeType)) {
      const png = await encode(canvas, 'image/png');
      if (png.byteLength <= MAX_BYTES) {
        content = png;
        mimeType = 'image/png';
        filename = file.filename;
      } else {
        // Still too big as PNG (a photo saved as PNG): JPEG, on white in case of transparency.
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size.width, size.height);
        content = await encode(canvas, 'image/jpeg', JPEG_QUALITY);
      }
    } else {
      content = await encode(canvas, 'image/jpeg', JPEG_QUALITY);
    }
    if (content.byteLength >= file.content.byteLength) return file;
    return { filename, mimeType, content, original: file };
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}
