import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_DIR } from '#src/workspace/layout.ts';
import { ANNOTATION_ID, normalizeAnnotation, type Annotation } from './annotation.ts';

/**
 * The annotation store of a workspace (.plans/forge-portal-builder.md §7.6): every preview annotation is a folder
 * `.forge/annotations/<id>/` with `annotation.json` and, once taken, its screenshot (`shot.png` full size, `shot.webp`
 * the model's copy at most 1024 px wide). Local, never pushed. Forge saves here when the user sends an annotation,
 * `rpf dev` saves here from its own page (the dock's Annotate), and the MCP's `annotation_read` / `rpf annotations`
 * read from here, so Claude Code sees the same annotations Forge's agent does.
 */

/** The folder annotations live in. */
export const annotationsDir = (dir: string) => join(dir, FORGE_DIR, 'annotations');

/** Annotations kept per workspace (the oldest go when a new one is saved). */
export const KEEP_ANNOTATIONS = 100;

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

/** Removes the oldest annotations beyond KEEP_ANNOTATIONS. */
function prune(dir: string): void {
    const root = annotationsDir(dir);
    if (!existsSync(root)) return;
    const ids = readdirSync(root)
        .filter((n) => ANNOTATION_ID.test(n))
        .sort();
    for (const id of ids.slice(0, Math.max(0, ids.length - KEEP_ANNOTATIONS)))
        rmSync(join(root, id), { recursive: true, force: true });
}

/**
 * Saves an annotation (checked and clamped first, its component folders filled in).
 * @param dir the workspace folder
 * @param raw the annotation as the page sent it
 * @returns the saved annotation
 * @throws when it isn't a valid annotation
 */
export function saveAnnotation(dir: string, raw: unknown): Annotation {
    const a = normalizeAnnotation(raw);
    if (!a) throw new Error('Not a valid annotation (an id, the page URL and at least one element or region)');
    const enriched = enrichAnnotation(dir, a);
    const folder = annotationFolder(dir, a.id)!;
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'annotation.json'), JSON.stringify(enriched, null, 2) + '\n');
    prune(dir);
    return enriched;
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
    const root = annotationsDir(dir);
    if (!existsSync(root)) return [];
    const ids = readdirSync(root)
        .filter((n) => ANNOTATION_ID.test(n) && statSync(join(root, n)).isDirectory())
        .sort()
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
