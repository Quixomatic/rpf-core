import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentPage, type BrowserOptions, type DevPage } from '#src/dev/agent.ts';
import { crop, decodePng, encodePng } from '#src/compare/image.ts';
import { modelImage, pageImageEncoder } from '#src/compare/model-image.ts';
import { annotationCrop, type Annotation, type AnnotationRect } from './annotation.ts';
import { annotationFolder, annotationShotPath, readAnnotation } from './store.ts';

/**
 * The screenshot of a preview annotation: the picked spot cropped from its page, rendered again in a page of the
 * workspace's agent browser. Kept apart from store.ts so the dev server can save annotations without loading the
 * browser driver.
 */

/** How a screenshot is taken (Forge passes its own browser; the MCP its agent browser; tests an open page). */
export interface AnnotationShotRun {
    /** An open dev page (tests); otherwise a page of the workspace's agent browser. */
    page?: DevPage;
    browser?: BrowserOptions;
}

/** The result of taking an annotation's screenshot. */
export interface AnnotationShot {
    annotation: Annotation;
    /** The model's copy (base64) and its type and size. */
    image: { data: string; mimeType: string; width: number; height: number };
    /** Where it is saved, relative to the workspace. */
    path: string;
}

/**
 * In the page: restores the viewport's scroll (window and the main region's scroller), finds each picked element
 * again by its selector across open shadow roots, and returns their rectangles now (null where an element is gone).
 */
const MEASURE = `async (scroll, selectors) => {
    window.scrollTo(scroll.x, scroll.y);
    const host = document.querySelector('rp-dev-portal');
    const root = host && host.shadowRoot;
    let main = root ? root.querySelector('[data-rp-region="main"]') : null;
    while (main) {
        const cs = getComputedStyle(main);
        if (/(auto|scroll)/.test(cs.overflowY) && main.scrollHeight > main.clientHeight) break;
        main = main.parentElement;
    }
    if (main) main.scrollTop = scroll.main;
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 150)));
    const all = [];
    const walk = (r) => { for (const el of r.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(document);
    return selectors.map((sel) => {
        if (!sel) return null;
        let el = null;
        try { el = all.find((x) => x.matches && x.matches(sel)) || null; } catch (_) { el = null; }
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
}`;

/**
 * Crops the screenshot of an annotation from a page that already shows its route at its viewport: scroll restored,
 * elements measured again (layout can shift a little between two renders; a missing element keeps its recorded
 * rectangle), regions at their recorded rectangles, the union cropped with padding (T3 unionRects).
 * @param page the open page
 * @param a the annotation
 * @returns the crop as a PNG (base64) and the rectangle, or null when nothing picked is on screen
 */
export async function cropAnnotation(
    page: Pick<DevPage, 'evaluate' | 'screenshot'>,
    a: Annotation
): Promise<{ png: string; rect: AnnotationRect } | null> {
    const vp = a.viewport;
    const found: (AnnotationRect | null)[] =
        (await page.evaluate(
            `(${MEASURE})(${JSON.stringify({ x: vp.scrollX, y: vp.scrollY, main: vp.mainScrollTop })}, ${JSON.stringify(
                a.elements.map((t) => t.element.selector)
            )})`
        )) || [];
    const rects = [...a.elements.map((t, i) => found[i] || t.rect), ...a.regions.map((r) => r.rect)];
    const rect = annotationCrop(rects, vp);
    if (!rect) return null;
    const full = decodePng(Buffer.from(await page.screenshot({}), 'base64'));
    // The page renders at device scale 1, so viewport CSS pixels are image pixels; clip to the image all the same.
    const box = {
        x: Math.min(rect.x, full.width - 1),
        y: Math.min(rect.y, full.height - 1),
        width: Math.max(1, Math.min(rect.width, full.width - rect.x)),
        height: Math.max(1, Math.min(rect.height, full.height - rect.y)),
    };
    return { png: encodePng(crop(full, box)).toString('base64'), rect: box };
}

/**
 * Takes an annotation's screenshot: opens its page (read-only) at its route, width, height and mode in a page of the
 * workspace's agent browser (key `annotate`, so the agent's own page keeps its route), crops the picked spot, and
 * saves `shot.png` (full size) and `shot.webp` (the model's copy, at most 1024 px wide; PNG where WebP can't be
 * encoded). The annotation's `screenshot` is updated on disk.
 *
 * Deviation from T3 (which captures the live webview): the Preview is another origin inside Forge's page, so its
 * pixels can't be read there; the spot is rendered again from the same URL and viewport. Open menus or typed values
 * are not reproduced; the record's HTML and styles describe the element as the user saw it.
 * @param dir the workspace folder
 * @param id the annotation id
 * @param run the page or browser to use
 * @returns the screenshot, or null when nothing picked is on screen
 * @throws when the annotation is unknown or the dev server isn't running
 */
export async function takeAnnotationShot(
    dir: string,
    id: string,
    run: AnnotationShotRun = {}
): Promise<AnnotationShot | null> {
    const a = readAnnotation(dir, id);
    if (!a) throw new Error(`No annotation ${id} (annotation_list lists them)`);
    const page =
        run.page ||
        (await agentPage(dir, { ...(run.browser || {}), pageKey: run.browser?.pageKey ?? 'annotate' })).page;
    if (!run.page) {
        const u = new URL(a.pageUrl);
        await page.colorScheme(a.viewport.theme);
        await page.open({
            route: u.pathname + u.search,
            width: a.viewport.width,
            height: a.viewport.height,
            theme: a.viewport.theme,
        });
    }
    const shot = await cropAnnotation(page, a);
    if (!shot) return null;
    const folder = annotationFolder(dir, a.id)!;
    writeFileSync(join(folder, 'shot.png'), Buffer.from(shot.png, 'base64'));
    const img = await modelImage({ data: shot.png, mimeType: 'image/png' }, { encoder: pageImageEncoder(page) });
    // Without a WebP encoder the full-size PNG is the file on record (the model still gets the shrunk copy).
    const webp = img.mimeType === 'image/webp';
    const file = webp ? 'shot.webp' : 'shot.png';
    if (webp) writeFileSync(join(folder, file), Buffer.from(img.data, 'base64'));
    const updated: Annotation = {
        ...a,
        screenshot: {
            file,
            mimeType: webp ? 'image/webp' : 'image/png',
            width: webp ? img.width : shot.rect.width,
            height: webp ? img.height : shot.rect.height,
            cropRect: shot.rect,
        },
    };
    writeFileSync(join(folder, 'annotation.json'), JSON.stringify(updated, null, 2) + '\n');
    return {
        annotation: updated,
        image: { data: img.data, mimeType: img.mimeType, width: img.width, height: img.height },
        path: annotationShotPath(a.id, file),
    };
}
