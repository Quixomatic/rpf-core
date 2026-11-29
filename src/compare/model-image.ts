import { decodePng, encodePng, isPng, scale } from './image.ts';

/**
 * The copy of a screenshot or reference image that goes to the model. Claude (and most vision models) bill images by
 * their pixel size (Anthropic: about width × height / 750 tokens, and anything over ~1568 px on the long edge is
 * downscaled by the API anyway), so model-facing images are sent at most MODEL_IMAGE_MAX_WIDTH wide, aspect kept, never
 * upscaled, and as WebP where the receiver reads it. Pixel diffs, evidence and references on disk stay full size: only
 * this copy shrinks.
 *
 * WebP is encoded by a browser page (a canvas), since the repo has no WebP encoder in Node; without one the image is
 * shrunk in pure JS and sent as PNG.
 */

/** The widest image sent to the model by default (CSS-pixel screenshots at 1280 or 1440 shrink to this). */
export const MODEL_IMAGE_MAX_WIDTH = 1024;
/** WebP quality (0–1): text stays readable at 0.8, at a fraction of the PNG's bytes. */
export const MODEL_WEBP_QUALITY = 0.8;

/** How the model-facing image is encoded. */
export type ModelImageFormat = 'webp' | 'png';

/** An image ready for a tool result. */
export interface ModelImage {
    /** base64 file bytes */
    data: string;
    mimeType: string;
    width: number;
    height: number;
    /** The source image's size, before shrinking */
    sourceWidth: number;
    sourceHeight: number;
    bytes: number;
}

/**
 * Re-encodes an image (any format the browser decodes) at a new size, returning base64 file bytes. A DevPage provides
 * one through {@link pageImageEncoder}.
 */
export type ImageEncoder = (
    input: { data: string; mimeType: string },
    out: { width: number; height: number; format: ModelImageFormat; quality: number }
) => Promise<string>;

/** Options for {@link modelImage}. */
export interface ModelImageOptions {
    /** The widest image to send (default MODEL_IMAGE_MAX_WIDTH; Infinity = full resolution) */
    maxWidth?: number;
    /** webp (default) or png */
    format?: ModelImageFormat;
    /** A browser encoder: needed for WebP and for shrinking images that aren't PNG */
    encoder?: ImageEncoder | null;
}

/**
 * The size an image is sent at: at most `maxWidth` wide with the aspect ratio kept, never larger than the source.
 * @param width source width
 * @param height source height
 * @param maxWidth the widest allowed (Infinity or a non-positive / non-number value keeps the size)
 * @returns the target size, and whether it differs from the source
 */
export function modelImageSize(
    width: number,
    height: number,
    maxWidth: number = MODEL_IMAGE_MAX_WIDTH
): { width: number; height: number; scaled: boolean } {
    if (!(maxWidth > 0) || !Number.isFinite(maxWidth) || width <= maxWidth) return { width, height, scaled: false };
    const w = Math.max(1, Math.floor(maxWidth));
    return { width: w, height: Math.max(1, Math.round((height * w) / width)), scaled: true };
}

/**
 * The widest image a tool call asked for: `fullResolution: true` means no limit, a `maxWidth` number is clamped to
 * 256–8192, else the default.
 * @param args the tool arguments (fullResolution, maxWidth)
 */
export function modelImageMaxWidth(args: { fullResolution?: unknown; maxWidth?: unknown } = {}): number {
    if (args.fullResolution === true) return Infinity;
    const n = Number(args.maxWidth);
    if (args.maxWidth !== undefined && Number.isFinite(n)) return Math.max(256, Math.min(8192, Math.floor(n)));
    return MODEL_IMAGE_MAX_WIDTH;
}

/**
 * The image format a tool call asked for (Forge pins `imageFormat` per provider; other clients get WebP).
 * @param value the `imageFormat` argument
 */
export function modelImageFormat(value: unknown): ModelImageFormat {
    return value === 'png' ? 'png' : 'webp';
}

/** Width and height read from a PNG's IHDR chunk (0 × 0 for anything else). */
function pngSize(buf: Uint8Array): { width: number; height: number } {
    if (!isPng(buf) || buf.length < 24) return { width: 0, height: 0 };
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** Width and height of a WebP (VP8, VP8L or VP8X header; 0 × 0 when unreadable). */
function webpSize(buf: Uint8Array): { width: number; height: number } {
    const tag = (o: number) => String.fromCharCode(buf[o]!, buf[o + 1]!, buf[o + 2]!, buf[o + 3]!);
    if (buf.length < 30 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return { width: 0, height: 0 };
    const chunk = tag(12);
    const b = (i: number) => buf[i]!;
    if (chunk === 'VP8X')
        return {
            width: 1 + (b(24) | (b(25) << 8) | (b(26) << 16)),
            height: 1 + (b(27) | (b(28) << 8) | (b(29) << 16)),
        };
    if (chunk === 'VP8L')
        return {
            width: 1 + (b(21) | ((b(22) & 0x3f) << 8)),
            height: 1 + (((b(22) >> 6) | (b(23) << 2) | ((b(24) & 0x0f) << 10)) & 0x3fff),
        };
    if (chunk === 'VP8 ') return { width: (b(26) | (b(27) << 8)) & 0x3fff, height: (b(28) | (b(29) << 8)) & 0x3fff };
    return { width: 0, height: 0 };
}

/**
 * An image's pixel size from its header (PNG and WebP; 0 × 0 for other formats).
 * @param buf the file bytes
 */
export function imageSize(buf: Uint8Array): { width: number; height: number } {
    return isPng(buf) ? pngSize(buf) : webpSize(buf);
}

/**
 * The model's copy of an image: shrunk to `maxWidth` (aspect kept, never upscaled) and encoded as WebP when asked and
 * an encoder is at hand, else as PNG. An image already within the width and in the wanted format goes as it is. When
 * the encoder fails (the page navigated, a canvas error), the PNG path is used; an image that isn't a PNG and can't be
 * re-encoded goes unchanged.
 * @param input the image (base64 or bytes) and its type
 * @param o maxWidth, format, encoder
 * @returns the image for the tool result
 */
export async function modelImage(
    input: { data: string | Uint8Array; mimeType?: string },
    o: ModelImageOptions = {}
): Promise<ModelImage> {
    const buf = typeof input.data === 'string' ? Buffer.from(input.data, 'base64') : Buffer.from(input.data);
    const b64 = typeof input.data === 'string' ? input.data : buf.toString('base64');
    const mimeType = input.mimeType || (isPng(buf) ? 'image/png' : 'image/webp');
    const format = o.format || 'webp';
    const want = format === 'webp' ? 'image/webp' : 'image/png';
    const src = imageSize(buf);
    const target = modelImageSize(src.width, src.height, o.maxWidth ?? MODEL_IMAGE_MAX_WIDTH);
    const asIs = (): ModelImage => ({
        data: b64,
        mimeType,
        width: src.width,
        height: src.height,
        sourceWidth: src.width,
        sourceHeight: src.height,
        bytes: buf.length,
    });
    // Nothing to do: the right size and format already (or a size we can't read and no encoder to read it with).
    if (!target.scaled && mimeType === want && src.width) return asIs();
    if (o.encoder) {
        try {
            const size = src.width ? target : { width: 0, height: 0 };
            const data = await o.encoder(
                { data: b64, mimeType },
                { width: size.width, height: size.height, format, quality: MODEL_WEBP_QUALITY }
            );
            const out = Buffer.from(data, 'base64');
            const got = imageSize(out);
            if (out.length && got.width)
                return {
                    data,
                    mimeType: want,
                    width: got.width,
                    height: got.height,
                    sourceWidth: src.width || got.width,
                    sourceHeight: src.height || got.height,
                    bytes: out.length,
                };
        } catch {
            // Fall through to the pure-JS PNG path.
        }
    }
    if (!isPng(buf)) return asIs();
    if (!target.scaled) return asIs();
    const png = encodePng(scale(decodePng(buf), target.width, target.height));
    return {
        data: png.toString('base64'),
        mimeType: 'image/png',
        width: target.width,
        height: target.height,
        sourceWidth: src.width,
        sourceHeight: src.height,
        bytes: png.length,
    };
}

/**
 * The in-page script that re-encodes an image with a canvas: decodes it (any format Chrome reads), draws it at the
 * target size with high-quality smoothing (0 × 0 keeps the size) and returns base64 of the new file.
 */
const ENCODE_SCRIPT = `async (src, mime, w, h, type, quality) => {
  const bin = atob(src);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const width = w || bmp.width;
  const height = h || bmp.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await canvas.convertToBlob({ type, quality });
  if (blob.type !== type) throw new Error('this browser cannot encode ' + type);
  const out = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
  return btoa(s);
}`;

/**
 * An {@link ImageEncoder} that runs in a browser page (a DevPage of the agent browser, or any page with `evaluate`).
 * The page's DOM is untouched: the canvas is an OffscreenCanvas.
 * @param page the page
 */
export function pageImageEncoder(page: {
    evaluate(expression: string, timeoutMs?: number): Promise<any>;
}): ImageEncoder {
    return async (input, out) => {
        const args = [input.data, input.mimeType, out.width, out.height, `image/${out.format}`, out.quality];
        const r = await page.evaluate(`(${ENCODE_SCRIPT})(${args.map((a) => JSON.stringify(a)).join(', ')})`, 30000);
        if (typeof r !== 'string' || !r) throw new Error('the page returned no image');
        return r;
    };
}
