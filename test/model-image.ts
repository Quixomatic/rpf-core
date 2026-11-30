/**
 * The model's copy of screenshots and reference images (compare/model-image.ts): the width cap, never upscaling, the
 * aspect ratio, the full-resolution and maxWidth options, WebP vs PNG, the fallbacks when no encoder is at hand or it
 * fails, and that pixel diffs keep running on the full-size images. With Chrome / Edge, the in-page WebP encoder on a
 * real screenshot (skipped without one). No instance, no model.
 *
 *   bun run test/model-image.ts
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, decodePng, encodePng, fill, type Rgba } from '../src/compare/image.ts';
import { pixelDiff } from '../src/compare/pixels.ts';
import {
    imageSize,
    MODEL_IMAGE_MAX_WIDTH,
    modelImage,
    modelImageFormat,
    modelImageMaxWidth,
    modelImageSize,
    pageImageEncoder,
    type ImageEncoder,
} from '../src/compare/model-image.ts';
import { DevPage, findBrowser, imageEncoderPage, openBrowser } from '../src/dev/agent.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(
        `${cond ? 'ok  ' : 'FAIL'}  ${name}${extra !== '' && !cond ? `  (${JSON.stringify(extra).slice(0, 600)})` : ''}`
    );
};

/** A test screenshot: white with a few colored blocks, so shrinking has something to average. */
function shot(width: number, height: number): Rgba {
    const img = blank(width, height);
    fill(img, { x: 0, y: 0, width, height: 60 }, [11, 92, 171, 255]);
    fill(img, { x: 40, y: 100, width: Math.floor(width / 3), height: 200 }, [230, 230, 230, 255]);
    fill(img, { x: width - 200, y: height - 120, width: 160, height: 80 }, [200, 30, 30, 255]);
    return img;
}

/* ---------------- Size math and arguments ---------------- */

{
    ok('default cap is 1024', MODEL_IMAGE_MAX_WIDTH === 1024);
    const s = modelImageSize(1280, 800);
    ok('1280×800 → 1024×640', s.width === 1024 && s.height === 640 && s.scaled, s);
    const tall = modelImageSize(1440, 5000);
    ok(
        'aspect kept on a full-page shot',
        tall.width === 1024 && tall.height === Math.round((5000 * 1024) / 1440),
        tall
    );
    const phone = modelImageSize(390, 844);
    ok(
        '390 px phone width stays as it is (never upscaled)',
        phone.width === 390 && phone.height === 844 && !phone.scaled
    );
    const edge = modelImageSize(1024, 700);
    ok('exactly 1024 wide stays', edge.width === 1024 && !edge.scaled);
    const full = modelImageSize(2560, 1600, Infinity);
    ok('Infinity keeps full resolution', full.width === 2560 && full.height === 1600 && !full.scaled);
    const custom = modelImageSize(2560, 1600, 1568);
    ok('a custom width', custom.width === 1568 && custom.height === 980, custom);

    ok('fullResolution: true → no limit', modelImageMaxWidth({ fullResolution: true }) === Infinity);
    ok('no arguments → 1024', modelImageMaxWidth({}) === 1024);
    ok('maxWidth honored', modelImageMaxWidth({ maxWidth: 1568 }) === 1568);
    ok('maxWidth clamped low', modelImageMaxWidth({ maxWidth: 10 }) === 256);
    ok('maxWidth clamped high', modelImageMaxWidth({ maxWidth: 99999 }) === 8192);
    ok('fullResolution wins over maxWidth', modelImageMaxWidth({ fullResolution: true, maxWidth: 800 }) === Infinity);
    ok('format defaults to webp', modelImageFormat(undefined) === 'webp' && modelImageFormat('gif') === 'webp');
    ok('format png on request', modelImageFormat('png') === 'png');
}

/* ---------------- Pure-JS path (no encoder): PNG ---------------- */

{
    const src = shot(1280, 800);
    const png = encodePng(src);
    const before = Buffer.from(png);
    ok('imageSize reads a PNG header', JSON.stringify(imageSize(png)) === '{"width":1280,"height":800}');

    const m = await modelImage({ data: png.toString('base64'), mimeType: 'image/png' });
    ok('no encoder + webp asked → PNG', m.mimeType === 'image/png', m.mimeType);
    ok('shrunk to 1024×640', m.width === 1024 && m.height === 640, { w: m.width, h: m.height });
    ok('source size reported', m.sourceWidth === 1280 && m.sourceHeight === 800);
    const out = decodePng(Buffer.from(m.data, 'base64'));
    ok('the PNG really is 1024×640', out.width === 1024 && out.height === 640);
    ok('smaller than the full PNG', m.bytes < png.length, { full: png.length, small: m.bytes });
    ok('input buffer untouched', Buffer.compare(before, png) === 0);

    const keep = await modelImage({ data: png }, { maxWidth: Infinity, format: 'png' });
    ok('full resolution + png → the same bytes', keep.data === png.toString('base64') && keep.width === 1280);

    const phonePng = encodePng(shot(390, 844));
    const phone = await modelImage({ data: phonePng, mimeType: 'image/png' }, { format: 'png' });
    ok('a 390 px PNG goes unchanged', phone.data === phonePng.toString('base64') && phone.width === 390);
    const phoneWebp = await modelImage({ data: phonePng, mimeType: 'image/png' });
    ok('a 390 px PNG with webp asked but no encoder goes unchanged', phoneWebp.mimeType === 'image/png');

    // Pixel diff math runs on the full-size images, before and after a model copy is made.
    const live = shot(1280, 800);
    fill(live, { x: 600, y: 400, width: 100, height: 50 }, [0, 0, 0, 255]);
    const d1 = pixelDiff(decodePng(png), live);
    await modelImage({ data: png }, {});
    const d2 = pixelDiff(decodePng(png), live);
    ok(
        'pixel diff unchanged and on full-size pixels',
        d1.percent === d2.percent && d1.changed === d2.changed && d1.width === 1280,
        { d1: d1.percent, d2: d2.percent, w: d1.width }
    );
}

/* ---------------- Encoders: WebP choice and fallbacks ---------------- */

{
    const png = encodePng(shot(1280, 800));
    const calls: any[] = [];
    // A fake encoder that returns a minimal VP8X WebP header of the asked size (enough for imageSize).
    const fakeWebp = (w: number, h: number) => {
        const b = Buffer.alloc(30);
        b.write('RIFF', 0);
        b.write('WEBP', 8);
        b.write('VP8X', 12);
        b.writeUIntLE(w - 1, 24, 3);
        b.writeUIntLE(h - 1, 27, 3);
        return b.toString('base64');
    };
    const enc: ImageEncoder = async (input, o) => {
        calls.push({ mime: input.mimeType, ...o });
        return fakeWebp(o.width, o.height);
    };
    const m = await modelImage({ data: png, mimeType: 'image/png' }, { encoder: enc });
    ok('encoder + webp → image/webp', m.mimeType === 'image/webp', m);
    ok(
        'encoder asked for 1024×640 webp at 0.8',
        calls[0]?.width === 1024 &&
            calls[0]?.height === 640 &&
            calls[0]?.format === 'webp' &&
            calls[0]?.quality === 0.8,
        calls[0]
    );
    ok('webp size read back', m.width === 1024 && m.height === 640);

    calls.length = 0;
    const p = await modelImage({ data: encodePng(shot(390, 844)), mimeType: 'image/png' }, { encoder: enc });
    ok(
        'a small PNG is still converted to webp at its own size',
        calls[0]?.width === 390 && p.mimeType === 'image/webp',
        calls[0]
    );

    calls.length = 0;
    const ready = await modelImage({ data: fakeWebp(800, 600), mimeType: 'image/webp' }, { encoder: enc });
    ok('a small WebP already in the right format goes as it is', !calls.length && ready.width === 800);

    const broken: ImageEncoder = async () => {
        throw new Error('page navigated');
    };
    const fb = await modelImage({ data: png, mimeType: 'image/png' }, { encoder: broken });
    ok('a failing encoder falls back to a shrunk PNG', fb.mimeType === 'image/png' && fb.width === 1024, fb.mimeType);

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const j = await modelImage({ data: jpeg, mimeType: 'image/jpeg' }, { encoder: broken });
    ok(
        'an unreadable non-PNG goes unchanged when it cannot be re-encoded',
        j.mimeType === 'image/jpeg' && j.bytes === 8
    );
}

/* ---------------- In-page encoder on a real browser ---------------- */

let browserPath = '';
try {
    browserPath = findBrowser();
} catch {
    browserPath = '';
}
if (!browserPath) console.log('skip  in-page WebP encoder: no Chrome / Edge / Chromium');
else {
    const TMP = mkdtempSync(join(tmpdir(), 'rpf-model-image-'));
    const browser = await openBrowser({ headless: true, profileDir: join(TMP, 'browser') });
    try {
        const dev = new DevPage(browser, {
            url: 'about:blank',
            enterUrl: 'about:blank',
            slug: 'test',
            pid: process.pid,
            startedAt: '',
        });
        await dev.init();
        const encoder = pageImageEncoder(dev);
        const png = encodePng(shot(1280, 800));
        const w = await modelImage({ data: png, mimeType: 'image/png' }, { encoder });
        ok('browser: WebP at 1024×640', w.mimeType === 'image/webp' && w.width === 1024 && w.height === 640, {
            mime: w.mimeType,
            w: w.width,
            h: w.height,
        });
        const wb = Buffer.from(w.data, 'base64');
        ok(
            'browser: real RIFF/WEBP bytes',
            wb.subarray(0, 4).toString() === 'RIFF' && wb.subarray(8, 12).toString() === 'WEBP'
        );
        ok('browser: WebP much smaller than the full PNG', w.bytes < png.length, { png: png.length, webp: w.bytes });
        const p = await modelImage({ data: png, mimeType: 'image/png' }, { encoder, format: 'png' });
        ok('browser: png format shrinks to a PNG', p.mimeType === 'image/png' && p.width === 1024);
        const full = await modelImage({ data: png, mimeType: 'image/png' }, { encoder, maxWidth: Infinity });
        ok(
            'browser: full resolution WebP keeps 1280×800',
            full.mimeType === 'image/webp' && full.width === 1280 && full.height === 800
        );
        // ref_view / ref_compare before any dev page (B9 hr2: PNG): a blank page in the attached browser encodes.
        const port = readFileSync(join(TMP, 'browser', 'DevToolsActivePort'), 'utf8')
            .split(/\r?\n/)[0]!
            .trim();
        const attach = `http://127.0.0.1:${port}`;
        const none = await imageEncoderPage(join(TMP, 'ws-none'));
        ok('encoder page: none without an open page or a browser at hand (never launches one)', none === null);
        const ep = await imageEncoderPage(join(TMP, 'ws'), attach);
        ok('encoder page: a blank page in the attached browser', !!ep);
        const again = await imageEncoderPage(join(TMP, 'ws'), attach);
        ok('encoder page: reused on the next call', again === ep);
        if (ep) {
            const e = await modelImage({ data: png, mimeType: 'image/png' }, { encoder: pageImageEncoder(ep) });
            ok('encoder page: WebP at 1024×640 without a dev page', e.mimeType === 'image/webp' && e.width === 1024, {
                mime: e.mimeType,
                w: e.width,
            });
        }
    } finally {
        await browser.close().catch(() => {});
        try {
            rmSync(TMP, { recursive: true, force: true });
        } catch {
            // Windows may hold the profile briefly.
        }
    }
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
