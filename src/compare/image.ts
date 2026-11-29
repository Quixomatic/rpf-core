import { PNG } from 'pngjs';

/**
 * RGBA images for the visual comparison (.plans/forge-portal-builder.md §9): decode and encode PNG with pngjs (pure JS,
 * MIT), plus the few operations ref_compare needs (crop, scale, pad, paste, fill). No native code, so the same results
 * on every machine and in tests.
 */

/** An RGBA image: width × height pixels, 4 bytes each, row by row. */
export interface Rgba {
    width: number;
    height: number;
    data: Uint8Array;
}

/** A rectangle in image pixels. */
export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * A blank image.
 * @param width pixels
 * @param height pixels
 * @param color RGBA fill (default opaque white)
 */
export function blank(
    width: number,
    height: number,
    color: [number, number, number, number] = [255, 255, 255, 255]
): Rgba {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = color[0];
        data[i + 1] = color[1];
        data[i + 2] = color[2];
        data[i + 3] = color[3];
    }
    return { width, height, data };
}

/**
 * Decodes a PNG.
 * @param buf the file bytes
 * @throws for anything that isn't a readable PNG
 */
export function decodePng(buf: Uint8Array): Rgba {
    const png = PNG.sync.read(Buffer.from(buf));
    return {
        width: png.width,
        height: png.height,
        data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length),
    };
}

/**
 * Encodes a PNG.
 * @param img the image
 * @returns the file bytes
 */
export function encodePng(img: Rgba): Buffer {
    const png = new PNG({ width: img.width, height: img.height });
    png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
    return PNG.sync.write(png, { colorType: 6 });
}

/** Whether bytes start with the PNG signature. */
export function isPng(buf: Uint8Array): boolean {
    return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
}

/**
 * A part of an image (clamped to the image; an empty intersection gives a 1×1 white image).
 * @param img the image
 * @param box the part
 */
export function crop(img: Rgba, box: Box): Rgba {
    const x0 = Math.max(0, Math.min(img.width, Math.floor(box.x)));
    const y0 = Math.max(0, Math.min(img.height, Math.floor(box.y)));
    const x1 = Math.max(x0, Math.min(img.width, Math.floor(box.x + box.width)));
    const y1 = Math.max(y0, Math.min(img.height, Math.floor(box.y + box.height)));
    const w = x1 - x0;
    const h = y1 - y0;
    if (!w || !h) return blank(1, 1);
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        const from = ((y0 + y) * img.width + x0) * 4;
        out.set(img.data.subarray(from, from + w * 4), y * w * 4);
    }
    return { width: w, height: h, data: out };
}

/**
 * Scales an image to a new size with an area average (box filter): good for shrinking screenshots, where text must stay
 * readable rather than sharp.
 * @param img the image
 * @param width the new width
 * @param height the new height
 */
export function scale(img: Rgba, width: number, height: number): Rgba {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (width === img.width && height === img.height) return img;
    const out = new Uint8Array(width * height * 4);
    const sx = img.width / width;
    const sy = img.height / height;
    for (let y = 0; y < height; y++) {
        const ya = y * sy;
        const yb = Math.min(img.height, (y + 1) * sy);
        for (let x = 0; x < width; x++) {
            const xa = x * sx;
            const xb = Math.min(img.width, (x + 1) * sx);
            let r = 0;
            let g = 0;
            let b = 0;
            let a = 0;
            let wsum = 0;
            // Each source pixel the target pixel covers, weighted by how much of it is covered.
            for (let yy = Math.floor(ya); yy < Math.ceil(yb); yy++) {
                const wy = Math.min(yy + 1, yb) - Math.max(yy, ya);
                if (wy <= 0) continue;
                for (let xx = Math.floor(xa); xx < Math.ceil(xb); xx++) {
                    const wx = Math.min(xx + 1, xb) - Math.max(xx, xa);
                    if (wx <= 0) continue;
                    const w = wx * wy;
                    const i = (yy * img.width + xx) * 4;
                    r += img.data[i]! * w;
                    g += img.data[i + 1]! * w;
                    b += img.data[i + 2]! * w;
                    a += img.data[i + 3]! * w;
                    wsum += w;
                }
            }
            const o = (y * width + x) * 4;
            out[o] = Math.round(r / wsum);
            out[o + 1] = Math.round(g / wsum);
            out[o + 2] = Math.round(b / wsum);
            out[o + 3] = Math.round(a / wsum);
        }
    }
    return { width, height, data: out };
}

/**
 * Copies `src` into `dst` at (x, y), clipped to `dst` (alpha is copied, not blended: screenshots are opaque).
 * @param dst the target (changed in place)
 * @param src the image to paste
 * @param x left edge in dst
 * @param y top edge in dst
 */
export function paste(dst: Rgba, src: Rgba, x: number, y: number): void {
    for (let row = 0; row < src.height; row++) {
        const ty = y + row;
        if (ty < 0 || ty >= dst.height) continue;
        const x0 = Math.max(0, x);
        const x1 = Math.min(dst.width, x + src.width);
        if (x1 <= x0) continue;
        const from = (row * src.width + (x0 - x)) * 4;
        dst.data.set(src.data.subarray(from, from + (x1 - x0) * 4), (ty * dst.width + x0) * 4);
    }
}

/**
 * Fills a rectangle.
 * @param img the image (changed in place)
 * @param box the rectangle (clipped)
 * @param color RGBA
 */
export function fill(img: Rgba, box: Box, color: [number, number, number, number]): void {
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(img.width, Math.floor(box.x + box.width));
    const y1 = Math.min(img.height, Math.floor(box.y + box.height));
    for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
            const i = (y * img.width + x) * 4;
            img.data[i] = color[0];
            img.data[i + 1] = color[1];
            img.data[i + 2] = color[2];
            img.data[i + 3] = color[3];
        }
}

/**
 * Draws a rectangle's outline.
 * @param img the image (changed in place)
 * @param box the rectangle
 * @param color RGBA
 * @param thickness line width in pixels
 */
export function outline(img: Rgba, box: Box, color: [number, number, number, number], thickness = 2): void {
    fill(img, { x: box.x, y: box.y, width: box.width, height: thickness }, color);
    fill(img, { x: box.x, y: box.y + box.height - thickness, width: box.width, height: thickness }, color);
    fill(img, { x: box.x, y: box.y, width: thickness, height: box.height }, color);
    fill(img, { x: box.x + box.width - thickness, y: box.y, width: thickness, height: box.height }, color);
}
