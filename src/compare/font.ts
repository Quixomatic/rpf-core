import { fill, type Rgba } from './image.ts';

/**
 * A 5×7 bitmap font for the composite's labels ("REFERENCE · ESC-HOME · 1440 · LIGHT"), so labeling needs no canvas,
 * no font files and no browser. Uppercase letters, digits and a few signs; lowercase is drawn as uppercase and
 * anything else as a space. Each glyph is seven rows of five bits, top row first.
 */
const GLYPHS: Record<string, string> = {
    A: '01110 10001 10001 11111 10001 10001 10001',
    B: '11110 10001 10001 11110 10001 10001 11110',
    C: '01110 10001 10000 10000 10000 10001 01110',
    D: '11110 10001 10001 10001 10001 10001 11110',
    E: '11111 10000 10000 11110 10000 10000 11111',
    F: '11111 10000 10000 11110 10000 10000 10000',
    G: '01110 10001 10000 10111 10001 10001 01111',
    H: '10001 10001 10001 11111 10001 10001 10001',
    I: '01110 00100 00100 00100 00100 00100 01110',
    J: '00111 00010 00010 00010 00010 10010 01100',
    K: '10001 10010 10100 11000 10100 10010 10001',
    L: '10000 10000 10000 10000 10000 10000 11111',
    M: '10001 11011 10101 10101 10001 10001 10001',
    N: '10001 10001 11001 10101 10011 10001 10001',
    O: '01110 10001 10001 10001 10001 10001 01110',
    P: '11110 10001 10001 11110 10000 10000 10000',
    Q: '01110 10001 10001 10001 10101 10010 01101',
    R: '11110 10001 10001 11110 10100 10010 10001',
    S: '01111 10000 10000 01110 00001 00001 11110',
    T: '11111 00100 00100 00100 00100 00100 00100',
    U: '10001 10001 10001 10001 10001 10001 01110',
    V: '10001 10001 10001 10001 10001 01010 00100',
    W: '10001 10001 10001 10101 10101 10101 01010',
    X: '10001 10001 01010 00100 01010 10001 10001',
    Y: '10001 10001 01010 00100 00100 00100 00100',
    Z: '11111 00001 00010 00100 01000 10000 11111',
    '0': '01110 10001 10011 10101 11001 10001 01110',
    '1': '00100 01100 00100 00100 00100 00100 01110',
    '2': '01110 10001 00001 00010 00100 01000 11111',
    '3': '11111 00010 00100 00010 00001 10001 01110',
    '4': '00010 00110 01010 10010 11111 00010 00010',
    '5': '11111 10000 11110 00001 00001 10001 01110',
    '6': '00110 01000 10000 11110 10001 10001 01110',
    '7': '11111 00001 00010 00100 01000 01000 01000',
    '8': '01110 10001 10001 01110 10001 10001 01110',
    '9': '01110 10001 10001 01111 00001 00010 01100',
    '.': '00000 00000 00000 00000 00000 01100 01100',
    ',': '00000 00000 00000 00000 01100 00100 01000',
    ':': '00000 01100 01100 00000 01100 01100 00000',
    '-': '00000 00000 00000 11111 00000 00000 00000',
    _: '00000 00000 00000 00000 00000 00000 11111',
    '/': '00001 00010 00010 00100 01000 01000 10000',
    '·': '00000 00000 00000 01100 01100 00000 00000',
    '@': '01110 10001 10111 10101 10111 10000 01110',
    '#': '01010 11111 01010 01010 11111 01010 00000',
    '%': '11001 11010 00010 00100 01000 01011 10011',
    '(': '00010 00100 01000 01000 01000 00100 00010',
    ')': '01000 00100 00010 00010 00010 00100 01000',
    '|': '00100 00100 00100 00100 00100 00100 00100',
    '×': '00000 10001 01010 00100 01010 10001 00000',
    '=': '00000 00000 11111 00000 11111 00000 00000',
    '+': '00000 00100 00100 11111 00100 00100 00000',
};

/** Glyph rows as bit masks, parsed once. */
const PARSED = new Map<string, number[]>(
    Object.entries(GLYPHS).map(([ch, rows]) => [ch, rows.split(' ').map((r) => parseInt(r, 2))])
);

/** The width of a text line in pixels at a scale (5 pixels per glyph plus 1 between them). */
export function textWidth(text: string, scale: number): number {
    return text.length ? (text.length * 6 - 1) * scale : 0;
}

/** The height of a text line in pixels at a scale. */
export const textHeight = (scale: number) => 7 * scale;

/**
 * Draws a line of text.
 * @param img the image (changed in place)
 * @param text the text (drawn uppercase)
 * @param x left edge
 * @param y top edge
 * @param scale pixels per font dot
 * @param color RGBA
 */
export function drawText(
    img: Rgba,
    text: string,
    x: number,
    y: number,
    scale: number,
    color: [number, number, number, number]
): void {
    let cx = x;
    for (const raw of text) {
        const rows = PARSED.get(raw.toUpperCase());
        if (rows)
            rows.forEach((bits, ry) => {
                for (let rx = 0; rx < 5; rx++)
                    if (bits & (1 << (4 - rx)))
                        fill(img, { x: cx + rx * scale, y: y + ry * scale, width: scale, height: scale }, color);
            });
        cx += 6 * scale;
    }
}
