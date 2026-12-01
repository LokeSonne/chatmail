/// <reference lib="webworker" />
import { decodeHeic } from './decode.ts';

/** Decodes HEIC off the main thread. Replies with RGBA pixels, transferred rather than copied. */
self.onmessage = async (e: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = e.data;
  try {
    const img = await decodeHeic(bytes);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, width: img.width, height: img.height, rgba: img.rgba }, [img.rgba.buffer]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
