import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { FORGE_DIR } from '#src/workspace/layout.ts';

/**
 * The evidence store of the visual comparison (.plans/forge-portal-builder.md §9.4): every ref_compare result and every
 * kept screenshot is a folder `.forge/compare/<id>/` (result.json plus its images; local, never pushed). plan_check
 * cites these ids as evidence, Forge's Compare tab and Build plan thumbnails show their images. Only file work here,
 * no image or color code, so Forge's server can read evidence without loading the comparison itself.
 */

/** The folder compare results and evidence live in. */
export const compareDir = (dir: string) => join(dir, FORGE_DIR, 'compare');

/** Compare ids (`cmp-…`) and kept screenshots (`shot-…`). */
export const EVIDENCE_ID = /^(cmp|shot)-[0-9]{14}-[0-9a-f]{6}$/;

/** Results kept per workspace (older ones are removed when a new one is saved). */
export const KEEP_RESULTS = 60;

/** A new evidence id: kind, UTC timestamp, random suffix (sortable by time). */
export function newEvidenceId(kind: 'cmp' | 'shot', now = new Date()): string {
    const t = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    return `${kind}-${t}-${randomBytes(3).toString('hex')}`;
}

/** Removes the oldest results beyond KEEP_RESULTS (the facts cache stays). */
export function pruneEvidence(dir: string): void {
    const root = compareDir(dir);
    if (!existsSync(root)) return;
    const ids = readdirSync(root)
        .filter((n) => EVIDENCE_ID.test(n))
        .sort();
    for (const id of ids.slice(0, Math.max(0, ids.length - KEEP_RESULTS)))
        rmSync(join(root, id), { recursive: true, force: true });
}

/**
 * Keeps a screenshot as evidence (dev_screenshot `keep: true`): `.forge/compare/shot-…/live.png` with a small
 * result.json, citable by plan_check like a compare id.
 * @param dir the workspace folder
 * @param png base64 PNG
 * @param meta what it shows (url, title, route)
 * @returns the evidence id
 */
export function keepScreenshot(dir: string, png: string, meta: Record<string, unknown> = {}): string {
    const id = newEvidenceId('shot');
    const folder = join(compareDir(dir), id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'live.png'), Buffer.from(png, 'base64'));
    writeFileSync(
        join(folder, 'result.json'),
        JSON.stringify(
            { id, kind: 'shot', createdAt: new Date().toISOString(), files: { live: 'live.png' }, ...meta },
            null,
            2
        ) + '\n'
    );
    pruneEvidence(dir);
    return id;
}

/**
 * A saved result (compare or kept screenshot), or null.
 * @param dir the workspace folder
 * @param id the evidence id
 */
export function readEvidence(
    dir: string,
    id: string
): (Record<string, any> | ({ id: string; kind: 'shot' } & Record<string, any>)) | null {
    if (!EVIDENCE_ID.test(String(id || ''))) return null;
    const f = join(compareDir(dir), id, 'result.json');
    if (!existsSync(f)) return null;
    try {
        return JSON.parse(readFileSync(f, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * A file of a saved result (an image), or null for an unknown id or file.
 * @param dir the workspace folder
 * @param id the evidence id
 * @param file live.png, reference.png, diff.png or composite.png
 */
export function evidenceFile(dir: string, id: string, file: string): Buffer | null {
    if (!EVIDENCE_ID.test(String(id || '')) || !/^(live|reference|diff|composite)\.png$/.test(file)) return null;
    const f = join(compareDir(dir), id, file);
    return existsSync(f) ? readFileSync(f) : null;
}

/**
 * Saved results, newest first (summary fields only).
 * @param dir the workspace folder
 * @param o only this reference; at most `limit`
 */
export function listEvidence(dir: string, o: { ref?: string; limit?: number } = {}): Record<string, any>[] {
    const root = compareDir(dir);
    if (!existsSync(root)) return [];
    // Newest first by createdAt (ms), not by id: ids carry one-second precision plus a random suffix, so two
    // results saved in the same second would otherwise come back in random order (a flaky CI failure).
    const records: any[] = [];
    for (const id of readdirSync(root).filter((n) => EVIDENCE_ID.test(n))) {
        const r: any = readEvidence(dir, id);
        if (r && !(o.ref && r.ref !== o.ref)) records.push(r);
    }
    records.sort(
        (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || (b.id < a.id ? -1 : 1)
    );
    const out: Record<string, any>[] = [];
    for (const r of records) {
        out.push({
            id: r.id,
            kind: r.kind,
            ...(r.ref ? { ref: r.ref, route: r.route, width: r.width, mode: r.mode } : {}),
            createdAt: r.createdAt,
            files: r.files,
            ...(r.pixels && 'percent' in r.pixels ? { percent: r.pixels.percent } : {}),
            ...(r.source && 'mismatches' in r.source ? { sourceMismatches: r.source.mismatches.length } : {}),
            ...(r.styles && 'mismatches' in r.styles ? { styleMismatches: r.styles.mismatches.length } : {}),
        });
        if (out.length >= (o.limit ?? 50)) break;
    }
    return out;
}

/**
 * Whether evidence exists: a saved compare or screenshot id, or an image file inside the workspace.
 * @param dir the workspace folder
 * @param evidence the id or path
 */
export function evidenceExists(dir: string, evidence: string): boolean {
    const e = String(evidence || '').trim();
    if (!e) return false;
    if (EVIDENCE_ID.test(e)) return !!readEvidence(dir, e);
    if (!/\.(png|jpe?g|webp|gif)$/i.test(e)) return false;
    const abs = isAbsolute(e) ? e : resolve(dir, e);
    const rel = relative(resolve(dir), abs);
    return !rel.startsWith('..') && !isAbsolute(rel) && existsSync(abs) && statSync(abs).isFile();
}
