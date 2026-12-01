import type { OutgoingAttachment } from '@chatmail/core';
import { isHeic } from './decode.ts';

export { isHeic };

type Reply = { id: number; ok: true; width: number; height: number; rgba: Uint8ClampedArray } | { id: number; ok: false; error: string };

let worker: Worker | undefined;
let seq = 0;
const pending = new Map<number, { resolve(r: Reply): void }>();

function heicWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => {
      pending.get(e.data.id)?.resolve(e.data);
      pending.delete(e.data.id);
    };
  }
  return worker;
}

/** Converts a HEIC photo to a JPEG (decoded in a worker, encoded with a canvas). */
export async function heicToJpeg(bytes: Uint8Array, quality = 0.9): Promise<Blob> {
  const id = ++seq;
  const reply = await new Promise<Reply>((resolve) => {
    pending.set(id, { resolve });
    const copy = bytes.slice();
    heicWorker().postMessage({ id, bytes: copy }, [copy.buffer]);
  });
  if (!reply.ok) throw new Error(reply.error);
  const canvas = document.createElement('canvas');
  canvas.width = reply.width;
  canvas.height = reply.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(reply.rgba), reply.width, reply.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Could not encode the converted photo as JPEG.');
  return blob;
}

/**
 * Whether this webview displays HEIC itself. Only Apple's WebKit (macOS) does;
 * Windows' WebView2 and Linux's WebKitGTK do not.
 */
export function webviewShowsHeic(): boolean {
  const ua = navigator.userAgent;
  return /Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
}

/**
 * HEIC photos are converted to JPEG before sending: many recipients' mail programs
 * (Outlook on Windows, most web mail) cannot show HEIC. If conversion fails, the original is sent.
 */
export async function convertHeicForSending(file: OutgoingAttachment): Promise<OutgoingAttachment> {
  if (!isHeic(file.mimeType, file.filename)) return file;
  try {
    const jpeg = await heicToJpeg(file.content);
    return { filename: file.filename.replace(/\.hei[cf]$/i, '') + '.jpg', mimeType: 'image/jpeg', content: new Uint8Array(await jpeg.arrayBuffer()) };
  } catch {
    return file;
  }
}
