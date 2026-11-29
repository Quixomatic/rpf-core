import { blank, crop, fill, outline, paste, scale, type Box, type Rgba } from './image.ts';
import { drawText, textHeight, textWidth } from './font.ts';

/**
 * The composite image for vision models (.plans/forge-portal-builder.md §9.3): the reference and the live page side
 * by side in one picture, each under a label, with the largest changed areas outlined and numbered on both halves.
 * One image instead of two keeps Forge's "two newest images" rule (design §24) and the token cost down.
 */

/** The composite never exceeds this size (a vision model's sweet spot; larger images are only downscaled by it). */
export const COMPOSITE_MAX = { width: 1600, height: 1600 };

const GAP = 12;
const LABEL_SCALE = 2;
const LABEL_PAD = 8;
const BG: [number, number, number, number] = [228, 228, 231, 255];
const LABEL_BG: [number, number, number, number] = [24, 24, 27, 255];
const LABEL_FG: [number, number, number, number] = [250, 250, 250, 255];
const BOX: [number, number, number, number] = [234, 88, 12, 255];

/** The composite and how it was made. */
export interface Composite {
    image: Rgba;
    /** Image pixels per page pixel (≤ 1). */
    scale: number;
    /** Page pixels from the top that are shown; the rest was cut to stay within COMPOSITE_MAX. */
    shownHeight: number;
    cropped: boolean;
}

/**
 * Builds the composite.
 * @param reference the reference image (at the live width)
 * @param live the live shot
 * @param labels the two labels ("REFERENCE · ESC-HOME · 1440 · LIGHT", "LIVE · /HR · 1440 · LIGHT")
 * @param boxes changed areas in page pixels, outlined and numbered 1… on both halves
 */
export function composite(
    reference: Rgba,
    live: Rgba,
    labels: { reference: string; live: string },
    boxes: Box[] = []
): Composite {
    const w = Math.max(reference.width, live.width);
    const labelH = textHeight(LABEL_SCALE) + LABEL_PAD * 2;
    const s = Math.min(1, (COMPOSITE_MAX.width - GAP * 3) / (w * 2));
    const fullH = Math.max(reference.height, live.height);
    const shownHeight = Math.min(fullH, Math.floor((COMPOSITE_MAX.height - labelH - GAP * 2) / s));
    const sw = Math.max(1, Math.round(w * s));
    const sh = Math.max(1, Math.round(shownHeight * s));
    const image = blank(sw * 2 + GAP * 3, sh + labelH + GAP * 2, BG);
    const halves: [Rgba, string, number][] = [
        [reference, labels.reference, GAP],
        [live, labels.live, GAP * 2 + sw],
    ];
    for (const [src, label, x] of halves) {
        // A shorter page leaves the rest of its half in the background color.
        const part = crop(src, { x: 0, y: 0, width: w, height: shownHeight });
        const scaled = scale(part, Math.round(part.width * s), Math.round(part.height * s));
        fill(image, { x, y: GAP, width: sw, height: labelH }, LABEL_BG);
        drawText(image, fitLabel(label, sw - LABEL_PAD * 2), x + LABEL_PAD, GAP + LABEL_PAD, LABEL_SCALE, LABEL_FG);
        paste(image, scaled, x, GAP + labelH);
        boxes.forEach((b, i) => {
            const bx = {
                x: x + b.x * s,
                y: GAP + labelH + b.y * s,
                width: Math.max(4, b.width * s),
                height: Math.max(4, b.height * s),
            };
            if (bx.y >= image.height) return;
            outline(image, bx, BOX, 2);
            // The number in a small tag at the box's top-left corner.
            const tag = String(i + 1);
            fill(image, { x: bx.x, y: bx.y, width: textWidth(tag, 2) + 6, height: textHeight(2) + 6 }, BOX);
            drawText(image, tag, bx.x + 3, bx.y + 3, 2, LABEL_FG);
        });
    }
    return { image, scale: s, shownHeight, cropped: shownHeight < fullH };
}

/** Cuts a label to fit a width at the label scale (with "..." when cut). */
function fitLabel(label: string, width: number): string {
    const max = Math.floor((width / LABEL_SCALE + 1) / 6);
    return label.length <= max ? label : label.slice(0, Math.max(0, max - 3)) + '...';
}
