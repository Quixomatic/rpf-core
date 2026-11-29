import pixelmatch from 'pixelmatch';
import { crop, scale, type Box, type Rgba } from './image.ts';

/**
 * The pixel layer of ref_compare (.plans/forge-portal-builder.md §9.3, §9.5): pixelmatch over the reference and the
 * live shot, the share of changed pixels and the largest changed areas. Pixel numbers across two different products
 * only rank where to look (§9.3); the source and style layers give the exact values, the model's look decides.
 */

/**
 * The coordinator's parity harness counted a pixel as changed when a channel moved by more than 40 of 255
 * (`pw/crm-diff.py`, threshold 40). pixelmatch 8 measures an OKLab distance where 1 is black against white; 40 / 255
 * keeps the same sensitivity in spirit, with pixelmatch's anti-aliasing detection on top (text edges don't count).
 */
export const DEFAULT_THRESHOLD = 40 / 255;

/** The grid the changed areas are found on (pixels per cell side). */
const CELL = 16;
/** A cell counts as changed when at least this many of its pixels changed (stray anti-aliasing doesn't). */
const CELL_MIN = 4;

/** One changed area: its box in image pixels, how many pixels changed inside it and their share of all changes. */
export interface ChangedBox extends Box {
    pixels: number;
    /** Share of every changed pixel (0–1). */
    share: number;
}

/** What the pixel layer found. */
export interface PixelDiff {
    /** The compared size (the overlap of the two images). */
    width: number;
    height: number;
    sizes: { reference: { width: number; height: number }; live: { width: number; height: number } };
    changed: number;
    total: number;
    /** changed / total in percent, two decimals. */
    percent: number;
    /** The largest changed areas, largest first (at most `maxBoxes`). */
    boxes: ChangedBox[];
    /** The live shot dimmed, changed pixels in the diff color (red), the size of the compared area. */
    diff: Rgba;
    /** Set when the heights differ: what wasn't compared. */
    note?: string;
}

/**
 * Brings a reference image to the live width when they differ (a 2× retina screenshot of a 1440 page, a cropped
 * paste), keeping its aspect ratio, so the two compare at the same scale.
 * @param ref the reference image
 * @param width the live shot's width
 */
export function fitWidth(ref: Rgba, width: number): Rgba {
    if (ref.width === width) return ref;
    return scale(ref, width, Math.max(1, Math.round((ref.height * width) / ref.width)));
}

/**
 * Compares two images pixel by pixel over their overlap (top-left aligned, as the harness did).
 * @param reference the reference image (already at the live width, see fitWidth)
 * @param live the live page's shot
 * @param o threshold (0–1, default DEFAULT_THRESHOLD) and how many boxes to return (default 5)
 */
export function pixelDiff(reference: Rgba, live: Rgba, o: { threshold?: number; maxBoxes?: number } = {}): PixelDiff {
    const width = Math.min(reference.width, live.width);
    const height = Math.min(reference.height, live.height);
    const a = crop(live, { x: 0, y: 0, width, height });
    const b = crop(reference, { x: 0, y: 0, width, height });
    const out = new Uint8Array(width * height * 4);
    // The live shot is the diff's background (dimmed), so the picture shows our page with the changes on it. Changed
    // pixels are pure red; the dimmed background is gray (r = g = b) and anti-aliased pixels light gray, so pure red
    // marks exactly the counted pixels.
    const changed = pixelmatch(a.data, b.data, out, width, height, {
        threshold: o.threshold ?? DEFAULT_THRESHOLD,
        alpha: 0.25,
        diffColor: [255, 0, 0],
        aaColor: [225, 225, 225],
    });
    const diff: Rgba = { width, height, data: out };
    const total = width * height;
    const note =
        reference.height !== live.height
            ? `Heights differ (reference ${reference.height}px, live ${live.height}px): only the top ${height}px were compared.`
            : undefined;
    return {
        width,
        height,
        sizes: {
            reference: { width: reference.width, height: reference.height },
            live: { width: live.width, height: live.height },
        },
        changed,
        total,
        percent: total ? Math.round((changed / total) * 10000) / 100 : 0,
        boxes: changed ? changedBoxes(diff, changed, o.maxBoxes ?? 5) : [],
        diff,
        ...(note ? { note } : {}),
    };
}

/** Whether a diff pixel is a counted change (pure red, see pixelDiff). */
const isChange = (d: Uint8Array, i: number) => d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 0;

/**
 * The largest changed areas of a diff image: changed pixels counted on a 16px grid, neighboring changed cells joined
 * (with a one-cell gap bridged, so a changed card is one box rather than its text lines), each area's box tightened to
 * its changed pixels.
 * @param diff the diff image from pixelDiff
 * @param changedTotal every changed pixel (for the share)
 * @param max how many areas to return
 */
export function changedBoxes(diff: Rgba, changedTotal: number, max: number): ChangedBox[] {
    const cols = Math.ceil(diff.width / CELL);
    const rows = Math.ceil(diff.height / CELL);
    const counts = new Uint32Array(cols * rows);
    for (let y = 0; y < diff.height; y++) {
        const row = ((y / CELL) | 0) * cols;
        for (let x = 0; x < diff.width; x++)
            if (isChange(diff.data, (y * diff.width + x) * 4)) counts[row + ((x / CELL) | 0)]!++;
    }
    const hot = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && counts[r * cols + c]! >= CELL_MIN;
    const seen = new Uint8Array(cols * rows);
    const areas: ChangedBox[] = [];
    for (let r0 = 0; r0 < rows; r0++)
        for (let c0 = 0; c0 < cols; c0++) {
            if (seen[r0 * cols + c0] || !hot(c0, r0)) continue;
            // Flood fill over hot cells, reaching two cells away (bridges a one-cell gap).
            const stack = [[c0, r0]];
            seen[r0 * cols + c0] = 1;
            let minC = c0;
            let maxC = c0;
            let minR = r0;
            let maxR = r0;
            while (stack.length) {
                const [c, r] = stack.pop()!;
                minC = Math.min(minC, c!);
                maxC = Math.max(maxC, c!);
                minR = Math.min(minR, r!);
                maxR = Math.max(maxR, r!);
                for (let dr = -2; dr <= 2; dr++)
                    for (let dc = -2; dc <= 2; dc++) {
                        const nc = c! + dc;
                        const nr = r! + dr;
                        if (!hot(nc, nr) || seen[nr * cols + nc]) continue;
                        seen[nr * cols + nc] = 1;
                        stack.push([nc, nr]);
                    }
            }
            // Tighten to the changed pixels inside the cells.
            const bx0 = minC * CELL;
            const by0 = minR * CELL;
            const bx1 = Math.min(diff.width, (maxC + 1) * CELL);
            const by1 = Math.min(diff.height, (maxR + 1) * CELL);
            let tx0 = bx1;
            let ty0 = by1;
            let tx1 = bx0;
            let ty1 = by0;
            let pixels = 0;
            for (let y = by0; y < by1; y++)
                for (let x = bx0; x < bx1; x++)
                    if (isChange(diff.data, (y * diff.width + x) * 4)) {
                        pixels++;
                        if (x < tx0) tx0 = x;
                        if (y < ty0) ty0 = y;
                        if (x > tx1) tx1 = x;
                        if (y > ty1) ty1 = y;
                    }
            if (!pixels) continue;
            areas.push({
                x: tx0,
                y: ty0,
                width: tx1 - tx0 + 1,
                height: ty1 - ty0 + 1,
                pixels,
                share: Math.round((pixels / Math.max(1, changedTotal)) * 1000) / 1000,
            });
        }
    return areas.sort((p, q) => q.pixels - p.pixels).slice(0, max);
}
