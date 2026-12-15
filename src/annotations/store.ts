import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_DIR } from '#src/workspace/layout.ts';
import { ANNOTATION_ID, normalizeAnnotation, type Annotation, type AnnotationSource } from './annotation.ts';

/**
 * The annotation store of a workspace (.plans/forge-portal-builder.md §7.6): every preview annotation is a folder
 * `.forge/annotations/<id>/` with `annotation.json` and, once taken, its screenshot (`shot.png` full size, `shot.webp`
 * the model's copy at most 1024 px wide). Local, never pushed. Forge saves here when the user sends an annotation,
 * `rpf dev` saves here from its own page (the dock's Annotate), and the MCP's `annotation_read` / `rpf annotations`
 * read from here, so Claude Code sees the same annotations Forge's agent does.
 */

/** The folder annotations live in. */
export const annotationsDir = (dir: string) => join(dir, FORGE_DIR, 'annotations');

/** Annotations kept per workspace (the oldest go when a new one is saved, once they're PROTECT_MS old). */
export const KEEP_ANNOTATIONS = 100;
/**
 * An annotation this recent is never cleaned up: a burst of saves (a script on the page) can't push out what the user
 * just made. The folder may then hold more than KEEP_ANNOTATIONS, up to MAX_ANNOTATIONS.
 */
export const PROTECT_MS = 24 * 60 * 60 * 1000;
/** The most a workspace holds; a save beyond it is refused. */
export const MAX_ANNOTATIONS = 2 * KEEP_ANNOTATIONS;

/** The folder of one annotation, or null for a malformed id. */
export function annotationFolder(dir: string, id: string): string | null {
    return ANNOTATION_ID.test(String(id || '')) ? join(annotationsDir(dir), id) : null;
}

/**
 * The workspace folder of a component's files, as `components/<id>/`, when the workspace has it.
 * @param dir the workspace folder
 * @param component the component's unique id (`acme/card` or `@acme/card`)
 */
export function componentFolder(dir: string, component: string): string | null {
    const id = String(component || '').replace(/^@/, '');
    if (!id || id.includes('..') || /[\\:]/.test(id)) return null;
    for (const rel of [`components/@${id}`, `components/${id}`])
        if (existsSync(join(dir, rel, 'component.json'))) return rel + '/';
    return null;
}

/**
 * Fills in what only the workspace knows: each element's component folder (`files`).
 * @param dir the workspace folder
 * @param a the annotation
 * @returns the annotation with `files` set where the component is the workspace's own
 */
export function enrichAnnotation(dir: string, a: Annotation): Annotation {
    return {
        ...a,
        elements: a.elements.map((t) => {
            const p = t.element.portal;
            const files = p?.placement ? componentFolder(dir, p.placement.component) : null;
            return files && p ? { ...t, element: { ...t.element, portal: { ...p, files } } } : t;
        }),
    };
}

/** When an annotation was saved, in ms: the store's own stamp, else the file's time (annotations before 1.0.14). */
function savedTime(root: string, id: string): number {
    const file = join(root, id, 'annotation.json');
    try {
        const at = Date.parse(String(JSON.parse(readFileSync(file, 'utf8')).savedAt || ''));
        return Number.isFinite(at) ? at : statSync(file).mtimeMs;
    } catch {
        return 0;
    }
}

/** The saved annotations' ids and times, oldest first (the id settles equal times). */
function savedIds(dir: string): { id: string; at: number }[] {
    const root = annotationsDir(dir);
    if (!existsSync(root)) return [];
    return readdirSync(root)
        .filter((n) => ANNOTATION_ID.test(n) && statSync(join(root, n)).isDirectory())
        .map((id) => ({ id, at: savedTime(root, id) }))
        .sort((x, y) => x.at - y.at || x.id.localeCompare(y.id));
}

/** Removes the oldest annotations beyond KEEP_ANNOTATIONS, leaving those younger than PROTECT_MS. */
function prune(dir: string): void {
    const saved = savedIds(dir);
    const before = Date.now() - PROTECT_MS;
    for (const { id, at } of saved.slice(0, Math.max(0, saved.length - KEEP_ANNOTATIONS)))
        if (at < before) rmSync(join(annotationsDir(dir), id), { recursive: true, force: true });
}

/** What makes two saves of one id the same annotation: everything but what the store adds afterwards. */
function contentOf(a: Annotation): string {
    const { via: _via, savedAt: _savedAt, screenshot: _screenshot, ...rest } = a;
    return JSON.stringify(rest);
}

/**
 * Saves an annotation (checked and clamped first, its component folders filled in). The page's word is taken only for
 * what the user could have written: its `files` are dropped and looked up here, and `via` and `savedAt` are ours. An
 * id is written once: the same annotation again is a repeat and changes nothing, a different one is refused.
 * @param dir the workspace folder
 * @param raw the annotation as the page sent it
 * @param via who hands it over (default `page`, the one trusted less)
 * @returns the saved annotation
 * @throws when it isn't a valid annotation, its id is taken, or the workspace holds MAX_ANNOTATIONS already
 */
export function saveAnnotation(dir: string, raw: unknown, via: AnnotationSource = 'page'): Annotation {
    const a = normalizeAnnotation(raw);
    if (!a) throw new Error('Not a valid annotation (an id, the page URL and at least one element or region)');
    for (const t of a.elements) if (t.element.portal) delete t.element.portal.files;
    const saved: Annotation = { ...enrichAnnotation(dir, a), screenshot: null, via, savedAt: new Date().toISOString() };
    const folder = annotationFolder(dir, a.id)!;
    const file = join(folder, 'annotation.json');
    if (!existsSync(file) && savedIds(dir).length >= MAX_ANNOTATIONS)
        throw new Error(
            `This workspace holds ${MAX_ANNOTATIONS} annotations already; delete some in .forge/annotations/`
        );
    mkdirSync(folder, { recursive: true });
    try {
        // wx: create only, so an id can't be replaced even by two saves at once.
        writeFileSync(file, JSON.stringify(saved, null, 2) + '\n', { flag: 'wx' });
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const existing = readAnnotation(dir, a.id);
        if (existing && contentOf(existing) === contentOf(saved)) return existing;
        throw new Error(`Annotation ${a.id} exists already`);
    }
    prune(dir);
    return saved;
}

/**
 * One saved annotation, or null.
 * @param dir the workspace folder
 * @param id the annotation id
 */
export function readAnnotation(dir: string, id: string): Annotation | null {
    const folder = annotationFolder(dir, id);
    if (!folder) return null;
    try {
        return normalizeAnnotation(JSON.parse(readFileSync(join(folder, 'annotation.json'), 'utf8')));
    } catch {
        return null;
    }
}

/**
 * A file of an annotation's folder (its screenshot), or null.
 * @param dir the workspace folder
 * @param id the annotation id
 * @param file `shot.webp` or `shot.png`
 */
export function annotationFile(dir: string, id: string, file: string): Buffer | null {
    const folder = annotationFolder(dir, id);
    if (!folder || !/^shot\.(webp|png)$/.test(file)) return null;
    const abs = join(folder, file);
    return existsSync(abs) ? readFileSync(abs) : null;
}

/** The path of an annotation's screenshot relative to the workspace (forward slashes). */
export const annotationShotPath = (id: string, file: string) => `${FORGE_DIR}/annotations/${id}/${file}`;

/** One line of the annotation list. */
export interface AnnotationSummary {
    id: string;
    createdAt: string;
    route: string;
    comment: string;
    targets: { elements: number; regions: number };
    components: string[];
    viewport: string;
    screenshot: string | null;
}

/**
 * The saved annotations, newest first.
 * @param dir the workspace folder
 * @param limit the most to return (default 50)
 */
export function listAnnotations(dir: string, limit = 50): AnnotationSummary[] {
    const ids = savedIds(dir)
        .map((x) => x.id)
        .reverse()
        .slice(0, Math.max(1, limit));
    const out: AnnotationSummary[] = [];
    for (const id of ids) {
        const a = readAnnotation(dir, id);
        if (!a) continue;
        const components = new Set<string>();
        for (const t of a.elements)
            if (t.element.portal?.placement) components.add(t.element.portal.placement.component);
        for (const r of a.regions) for (const p of r.placements) components.add(p.component);
        out.push({
            id,
            createdAt: a.createdAt,
            route: a.route ? '/' + a.route : '(home)',
            comment: a.comment.length > 120 ? a.comment.slice(0, 119) + '…' : a.comment,
            targets: { elements: a.elements.length, regions: a.regions.length },
            components: [...components],
            viewport: `${a.viewport.width}×${a.viewport.height} ${a.viewport.theme}`,
            screenshot: a.screenshot ? annotationShotPath(id, a.screenshot.file) : null,
        });
    }
    return out;
}
