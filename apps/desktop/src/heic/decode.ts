/**
 * HEIC decoding with libheif (LGPL-3.0), compiled to WebAssembly by libheif-js.
 *
 * Loaded only when a HEIC image needs converting, as a separate chunk, and run in a
 * Web Worker (heic.worker.ts): browsers refuse to compile WebAssembly this large on
 * the main thread, and decoding a 12-megapixel photo would freeze the window.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Libheif = any;

let lib: Promise<Libheif> | undefined;

function loadLibheif(): Promise<Libheif> {
  lib ??= import('libheif-js/libheif-wasm/libheif-bundle.mjs').then(
    ({ default: factory }: { default: (options: object) => unknown }) =>
      new Promise<Libheif>((resolve) => {
        // Emscripten calls onRuntimeInitialized on the module object once the WebAssembly is ready.
        factory({
          onRuntimeInitialized(this: Libheif) {
            resolve(this);
          },
        });
      }),
  );
  return lib;
}

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA pixels, width × height × 4 bytes. */
  rgba: Uint8ClampedArray;
}

/** Decodes the primary image of a HEIC/HEIF file. */
export async function decodeHeic(bytes: Uint8Array): Promise<DecodedImage> {
  const libheif = await loadLibheif();
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  if (!images || images.length === 0) throw new Error('Not a HEIC image, or an unsupported one.');
  const image = images[0];
  try {
    const width: number = image.get_width();
    const height: number = image.get_height();
    const rgba = await new Promise<Uint8ClampedArray>((resolve, reject) =>
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (out: { data: Uint8ClampedArray } | null) =>
        out ? resolve(out.data) : reject(new Error('HEIC decoding failed.')),
      ),
    );
    return { width, height, rgba };
  } finally {
    for (const img of images) img.free?.();
  }
}

export function isHeic(mimeType: string, filename = ''): boolean {
  return /^image\/hei[cf](-sequence)?$/i.test(mimeType) || /\.hei[cf]$/i.test(filename);
}
