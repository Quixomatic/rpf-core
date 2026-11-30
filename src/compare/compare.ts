import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { importPortal } from '#src/workspace/layout.ts';
import { agentPage, type BrowserOptions, type DevPage } from '#src/dev/agent.ts';
import { MAX_SHOT_HEIGHT } from '#src/refs/capture.ts';
import {
    RefError,
    getRef,
    licenseNote,
    mainImage,
    resolveInRef,
    type RefEntry,
    type RefLicense,
} from '#src/refs/refs.ts';
import { crop, decodePng, encodePng, isPng, type Box, type Rgba } from './image.ts';
import { fitWidth, pixelDiff, type ChangedBox } from './pixels.ts';
import { composite } from './composite.ts';
import { styleDiff, styleLines, type StyleDiff, type StylesSnapshot } from './styles.ts';
import { referenceFacts } from './source.ts';
import { sourceDiff, sourceLines, type SourceDiff } from './source-diff.ts';
import { fullShot, liveStructure, liveStyles } from './live.ts';
import { compareDir, newEvidenceId, pruneEvidence } from './evidence.ts';

export {
    compareDir,
    evidenceExists,
    evidenceFile,
    keepScreenshot,
    listEvidence,
    readEvidence,
    EVIDENCE_ID,
} from './evidence.ts';

/**
 * ref_compare (.plans/forge-portal-builder.md §9.3): a reference against the live dev page, in up to three layers.
 *
 *   source  the reference's own code (source.ts facts) against our computed styles, structure and routes: exact
 *           mismatches with the reference's file and line. First whenever the reference has source (a linked or
 *           copied folder, or a capture's dom.html): "if it has source code in the references it doesn't have to guess".
 *   styles  a capture's styles.json against the same landmarks measured on our page.
 *   pixels  the reference image against our page shot at the same width and mode: diff %, the five largest changed
 *           areas with the elements under them, the diff image, and one labeled composite for vision models.
 *
 * Results are kept in `.forge/compare/<id>/` (result.json, reference.png, live.png, diff.png, composite.png; local,
 * never pushed), so `plan_check` can cite a compare id as evidence and Forge's Compare tab can show the images.
 */

export type CompareKind = 'all' | 'source' | 'styles' | 'pixels';
export const COMPARE_KINDS: readonly CompareKind[] = ['all', 'source', 'styles', 'pixels'];

/** What ref_compare takes. */
export interface CompareInput {
    /** The reference id. */
    ref: string;
    /** The portal route of our page ('' = home), as dev_open takes it. */
    route?: string;
    /** CSS width (default: the reference's first captured width, an image's own width, else 1440). */
    width?: number;
    mode?: 'light' | 'dark';
    /** Compare only this element's area (a selector as dev_inspect takes it; the same box is cut from both images). */
    region?: string;
    kind?: CompareKind;
    /** A specific image of the reference (default: the capture at the width and mode, else its main image). */
    file?: string;
    /** Pixel threshold 0–1 (default the harness's 40 of 255). */
    threshold?: number;
}

/** How a compare runs (the MCP and the CLI pass browser options; tests pass an open page). */
export interface CompareRun {
    /** An open dev page to use instead of the workspace's agent browser. */
    page?: DevPage;
    browser?: BrowserOptions;
    log?: (line: string) => void;
}

/** One changed area with what is under it on our page. */
export interface CompareBox extends ChangedBox {
    elements: { element: string; text: string }[];
}

/** A compare result (result.json, and what the tools return). */
export interface CompareResult {
    id: string;
    kind: 'compare';
    ref: string;
    refTitle: string;
    license: RefLicense;
    route: string;
    width: number;
    mode: 'light' | 'dark';
    region?: string;
    layers: CompareKind[];
    createdAt: string;
    /** The reference image compared (a file of the reference). */
    referenceImage?: string;
    source?: SourceDiff | { skipped: string };
    styles?: StyleDiff | { skipped: string };
    pixels?:
        | {
              percent: number;
              changed: number;
              total: number;
              width: number;
              height: number;
              sizes: { reference: { width: number; height: number }; live: { width: number; height: number } };
              boxes: CompareBox[];
              note?: string;
          }
        | { skipped: string };
    composite?: { scale: number; shownHeight: number; cropped: boolean };
    /** Files in the result's folder. */
    files: { live?: string; reference?: string; diff?: string; composite?: string };
    /** The findings as lines, source first (what the model reads). */
    summary: string[];
    notes: string[];
}

/** The page routes of the workspace's portal.mjs ([] for a component workspace or an unreadable file). */
export async function workspaceRoutes(dir: string): Promise<string[]> {
    const f = join(dir, 'portal.mjs');
    if (!existsSync(f)) return [];
    try {
        const def = await importPortal(f);
        return (Array.isArray(def?.pages) ? def.pages : []).map((p: any) => String(p?.route || '')).filter(Boolean);
    } catch {
        return [];
    }
}

/**
 * The reference image for a width and mode: the capture `<width>-<mode>.png`, else the capture of that mode nearest
 * the width, else the main image.
 */
function pickImage(r: RefEntry, width: number | undefined, mode: string, file?: string): string {
    if (file) return file;
    const shots = r.files
        .map((f) => /^(\d+)-(light|dark)\.png$/.exec(f))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => ({ f: m[0], w: Number(m[1]), mode: m[2] }));
    const same = shots.filter((s) => s.mode === mode);
    const pool = same.length ? same : shots;
    if (pool.length) {
        if (!width) return pool.sort((a, b) => b.w - a.w)[0]!.f;
        return pool.sort((a, b) => Math.abs(a.w - width) - Math.abs(b.w - width))[0]!.f;
    }
    return mainImage(r);
}

/**
 * A reference image as RGBA: PNG decoded directly; JPEG, WebP and GIF converted to PNG in the dev page (a canvas),
 * since pngjs reads PNG only.
 */
async function loadImage(buf: Buffer, file: string, page: DevPage | null): Promise<Rgba> {
    if (isPng(buf)) return decodePng(buf);
    if (!page) throw new RefError('not_png', `${file} isn't a PNG and no browser is open to convert it`);
    const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[
        extname(file).toLowerCase()
    ];
    if (!mime) throw new RefError('not_image', `${file} is not an image`);
    const png = await page.evaluate(`new Promise((ok, fail) => {
        const img = new Image();
        img.onload = () => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); ok(c.toDataURL('image/png').split(',')[1]); };
        img.onerror = () => fail(new Error('the image could not be decoded'));
        img.src = 'data:${mime};base64,${buf.toString('base64')}';
    })`);
    return decodePng(Buffer.from(String(png), 'base64'));
}

/**
 * Runs a comparison and saves it.
 * @param dir the workspace folder
 * @param input the reference, route, width, mode, region, layers
 * @param run an open page (tests) or browser options
 * @returns the result (also in `.forge/compare/<id>/result.json`)
 * @throws RefError for an unknown reference, a bad region, nothing to compare
 */
export async function compareReference(dir: string, input: CompareInput, run: CompareRun = {}): Promise<CompareResult> {
    const r = getRef(dir, input.ref);
    if (!r) throw new RefError('not_found', `No reference "${input.ref}" (ref_list lists them)`);
    const kind: CompareKind = input.kind || 'all';
    const mode = input.mode === 'dark' ? 'dark' : 'light';
    const log = run.log || (() => {});
    const wants = (k: CompareKind) => kind === 'all' || kind === k;
    const notes: string[] = [];
    const id = newEvidenceId('cmp');
    const folder = join(compareDir(dir), id);

    // The reference image (pixels): none for a source folder unless a file is named.
    let imageFile = '';
    let refImage: Rgba | null = null;
    let imageSkip = '';
    if (wants('pixels')) {
        imageFile = pickImage(r, input.width, mode, input.file);
        if (!imageFile) imageSkip = `"${r.id}" has no image to compare pixels with`;
    }
    const width = Math.round(
        input.width ||
            (imageFile && /^(\d+)-/.exec(imageFile) ? Number(/^(\d+)-/.exec(imageFile)![1]) : 0) ||
            r.widths?.[0] ||
            0
    );

    const page =
        run.page || (await agentPage(dir, { ...(run.browser || {}), pageKey: run.browser?.pageKey ?? 'compare' })).page;
    if (imageFile) {
        const { abs } = resolveInRef(dir, r, imageFile);
        refImage = await loadImage(readFileSync(abs), imageFile, page);
    }
    const w = width || refImage?.width || 1440;
    log(`opening ${input.route || '(home)'} at ${w}px, ${mode}`);
    // The color scheme too, as the capture browser took the reference (pages that follow the system scheme).
    await page.colorScheme(mode);
    await page.open({ route: input.route || '', width: w, height: 900, theme: mode });

    const result: CompareResult = {
        id,
        kind: 'compare',
        ref: r.id,
        refTitle: r.title,
        license: r.license,
        route: input.route || '',
        width: w,
        mode,
        ...(input.region ? { region: input.region } : {}),
        layers: [],
        createdAt: new Date().toISOString(),
        ...(imageFile ? { referenceImage: imageFile } : {}),
        files: {},
        summary: [],
        notes,
    };

    // Source first: exact values from the reference's code.
    if (wants('source')) {
        try {
            const facts = referenceFacts(dir, r.id);
            const [styles, structure] = [await liveStyles(page), await liveStructure(page)];
            result.source = sourceDiff(
                facts,
                { styles, structure },
                { width: w, mode, routes: await workspaceRoutes(dir) }
            );
            result.layers.push('source');
        } catch (e) {
            result.source = { skipped: String((e as Error)?.message || e) };
        }
    }
    if (wants('styles')) {
        const f = r.files.includes('styles.json') ? resolveInRef(dir, r, 'styles.json').abs : '';
        if (!f) result.styles = { skipped: `"${r.id}" has no styles.json (only URL and instance captures do)` };
        else {
            const reference = JSON.parse(readFileSync(f, 'utf8')) as StylesSnapshot;
            if (reference.viewport?.width && Math.abs(reference.viewport.width - w) > 1)
                notes.push(`styles.json was measured at ${reference.viewport.width}px; our page at ${w}px.`);
            result.styles = styleDiff(reference, await liveStyles(page));
            result.layers.push('styles');
        }
    }
    mkdirSync(folder, { recursive: true });
    if (wants('pixels')) {
        if (!refImage) result.pixels = { skipped: imageSkip || 'no reference image' };
        else {
            const shot = await fullShot(page, w, MAX_SHOT_HEIGHT);
            let live = decodePng(Buffer.from(shot.png, 'base64'));
            let reference = fitWidth(refImage, live.width);
            let offset = { x: 0, y: 0 };
            if (input.region) {
                const hits = await page.locate(input.region, 5);
                const hit = hits.find((h) => h.rect.width > 0 && h.rect.height > 0);
                if (!hit) {
                    await page.resize(w, 900);
                    throw new RefError(
                        'bad_region',
                        `No visible element matches ${input.region} on ${input.route || 'the home page'}`
                    );
                }
                const box: Box = hit.rect;
                offset = { x: box.x, y: box.y };
                live = crop(live, box);
                reference = crop(reference, box);
                notes.push(
                    `Region ${input.region}: ${box.width}×${box.height} at ${box.x},${box.y} (the same box cut from the reference).`
                );
            }
            const d = pixelDiff(reference, live, { threshold: input.threshold });
            // What is under each changed area on our page (its center, in page coordinates).
            const under = await page.elementsAt(
                d.boxes.map((b) => ({ x: offset.x + b.x + b.width / 2, y: offset.y + b.y + b.height / 2 }))
            );
            await page.resize(w, 900);
            const boxes: CompareBox[] = d.boxes.map((b, i) => ({
                ...b,
                elements: under[i] ? [{ element: under[i]!.element, text: under[i]!.text.slice(0, 80) }] : [],
            }));
            result.pixels = {
                percent: d.percent,
                changed: d.changed,
                total: d.total,
                width: d.width,
                height: d.height,
                sizes: d.sizes,
                boxes,
                ...(d.note ? { note: d.note } : {}),
            };
            const c = composite(
                crop(reference, { x: 0, y: 0, width: d.width, height: reference.height }),
                live,
                {
                    reference: `REFERENCE · ${r.id} · ${w} · ${mode}`,
                    live: `LIVE · /${input.route || ''} · ${w} · ${mode}`,
                },
                d.boxes
            );
            result.composite = {
                scale: Math.round(c.scale * 1000) / 1000,
                shownHeight: c.shownHeight,
                cropped: c.cropped,
            };
            writeFileSync(join(folder, 'reference.png'), encodePng(reference));
            writeFileSync(join(folder, 'live.png'), encodePng(live));
            writeFileSync(join(folder, 'diff.png'), encodePng(d.diff));
            writeFileSync(join(folder, 'composite.png'), encodePng(c.image));
            result.files = {
                reference: 'reference.png',
                live: 'live.png',
                diff: 'diff.png',
                composite: 'composite.png',
            };
            if (c.cropped)
                notes.push(`The composite shows the top ${c.shownHeight}px; pass region to look further down.`);
            result.layers.push('pixels');
        }
    }
    if (!result.layers.length)
        notes.push(
            'Nothing could be compared: ' +
                [result.source, result.styles, result.pixels]
                    .filter((x: any) => x?.skipped)
                    .map((x: any) => x.skipped)
                    .join('; ')
        );
    result.summary = summarize(result);
    if (r.license === 'study-only') notes.push(licenseNote('study-only'));
    writeFileSync(join(folder, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    pruneEvidence(dir);
    return result;
}

/** The findings as lines, source first, then styles, then pixels (what the model and the CLI read). */
export function summarize(r: CompareResult): string[] {
    const out: string[] = [];
    if (r.source && 'mismatches' in r.source) {
        const s = r.source;
        out.push(
            `Source (${s.facts.files} files, ${s.facts.tokens} tokens, ${s.facts.rules} landmark rules): ${s.mismatches.length} mismatch${s.mismatches.length === 1 ? '' : 'es'} of ${s.checks} checks.`
        );
        out.push(...sourceLines(s, 30).map((l) => `  - ${l}`));
    } else if (r.source) out.push(`Source: skipped (${r.source.skipped}).`);
    if (r.styles && 'mismatches' in r.styles) {
        const s = r.styles;
        out.push(
            `Styles (styles.json): ${s.mismatches.length} mismatch${s.mismatches.length === 1 ? '' : 'es'} of ${s.checks} checks.`
        );
        out.push(...styleLines(s, 25).map((l) => `  - ${l}`));
    } else if (r.styles) out.push(`Styles: skipped (${r.styles.skipped}).`);
    if (r.pixels && 'percent' in r.pixels) {
        const p = r.pixels;
        out.push(
            `Pixels: ${p.percent}% changed (${p.changed} of ${p.total}) at ${r.width}px ${r.mode}. Pixel numbers only rank where to look; judge the composite.`
        );
        p.boxes.forEach((b, i) =>
            out.push(
                `  ${i + 1}. ${b.width}×${b.height} at ${b.x},${b.y} (${Math.round(b.share * 100)}% of the changes)${b.elements[0] ? `: ${b.elements[0].element}${b.elements[0].text ? ` "${b.elements[0].text.slice(0, 50)}"` : ''}` : ''}`
            )
        );
        if (p.note) out.push(`  ${p.note}`);
    } else if (r.pixels) out.push(`Pixels: skipped (${r.pixels.skipped}).`);
    return out;
}

/**
 * The result as the tools return it to a model: numbers and lines, the source mismatches whole (they are the exact
 * fixes), the box list, the evidence id for plan_check. Images are separate (the composite).
 * @param r the result
 */
export function compactResult(r: CompareResult): Record<string, unknown> {
    return {
        compareId: r.id,
        ref: r.ref,
        route: r.route,
        width: r.width,
        mode: r.mode,
        layers: r.layers,
        summary: r.summary,
        ...(r.source && 'mismatches' in r.source ? { sourceMismatches: r.source.mismatches.slice(0, 60) } : {}),
        ...(r.styles && 'mismatches' in r.styles
            ? { styleMismatches: r.styles.mismatches.slice(0, 40), stylesMissing: r.styles.missing }
            : {}),
        ...(r.pixels && 'percent' in r.pixels ? { pixels: { percent: r.pixels.percent, boxes: r.pixels.boxes } } : {}),
        ...(r.notes.length ? { notes: r.notes } : {}),
        evidence: `plan_check { item, status, evidence: "${r.id}", note } records a parity result with this comparison.`,
    };
}
