import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { replaceFile } from '#src/fs-replace.ts';

/**
 * Design references (.plans/forge-portal-builder.md §7): the user's study material in `<workspace>/references/`,
 * gitignored and skipped by the workspace engine (layout.ts LOCAL_DIRS), never sent to the instance.
 *
 *   references/
 *   ├── index.json          { version: 1, refs: [summary…] } (kept in step with each ref.json; hand edits are fine)
 *   ├── esc-home/           kind url / instance: <width>-<mode>.png, dom.html (scripts removed), styles.json, ref.json
 *   ├── brand/              kind image: the dropped images and ref.json
 *   └── channelguide-site/  kind source: a link to a folder ({ source: { path } }, read-only) or copied files
 *
 * Everything here is local file work: the CLI (`rpf refs`), the MCP tools (`ref_list`, `ref_read`, `ref_view`,
 * `ref_add`) and Forge's References tab call the same functions. Reads of a linked folder follow the file tools'
 * realpath rule (no `..`, no symlink escape) and never write.
 */

/** What a reference is. */
export type RefKind = 'image' | 'url' | 'source' | 'instance';

/**
 * What the user may do with it (§7.3): `own` allows porting code, `permissive` allows reuse under its license,
 * `study-only` (the default) means match the look and behavior and write our own code.
 */
export type RefLicense = 'own' | 'permissive' | 'study-only';

export const REF_LICENSES: readonly RefLicense[] = ['study-only', 'own', 'permissive'];

/** Every new reference starts as study material (§7.3). */
export const DEFAULT_LICENSE: RefLicense = 'study-only';

/** One reference: the full ref.json (index.json keeps the same fields minus notes and per-file captions). */
export interface RefEntry {
    id: string;
    title: string;
    kind: RefKind;
    /** Files in the reference folder (forward slashes); empty for a folder link. */
    files: string[];
    /** Where it came from: a captured URL, or a linked folder (absolute real path). */
    source: { url?: string; path?: string };
    license: RefLicense;
    tags: string[];
    createdAt: string;
    updatedAt?: string;
    /** The user's notes ("match the header and the card grid"). */
    notes?: string;
    /** A vision model's description of the main image, cached for models without vision (§10). */
    description?: string;
    /** Descriptions of other images, by file. */
    descriptions?: Record<string, string>;
    /** URL captures: the widths and modes taken. */
    widths?: number[];
    modes?: string[];
    /** URL captures: the whole page was captured, inner scroll containers included. */
    fullPage?: boolean;
    capturedAt?: string;
}

/** index.json. */
export interface RefIndex {
    version: 1;
    refs: RefEntry[];
}

/** Reference ids: lowercase words joined by '-', as in `esc-home`. */
export const REF_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Image types a reference can be viewed as (the composer's attachment types, T3's chatAttachment.ts). */
export const REF_IMAGE_TYPES: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
};

/** Lines one ref_read call returns at most. */
export const REF_READ_MAX_LINES = 2000;
/** Entries a folder listing returns at most. */
const LIST_MAX = 500;
/** Folders a listing never descends into. */
const LIST_SKIP = new Set(['node_modules', '.git', '.forge', 'dist', '.next', 'build', 'coverage']);

/** A reference error with a code the CLI and the tools report. */
export class RefError extends Error {
    constructor(
        readonly code: string,
        message: string
    ) {
        super(message);
    }
}

/** The references folder of a workspace. */
export function refsDir(dir: string): string {
    return join(dir || '.', 'references');
}

/** Whether a file name is an image a reference can show. */
export function isRefImage(name: string): boolean {
    return !!REF_IMAGE_TYPES[extname(name).toLowerCase()];
}

/** Reads JSON, or null when missing or unreadable. */
function readJsonFile<T>(file: string): T | null {
    if (!existsSync(file)) return null;
    try {
        return JSON.parse(readFileSync(file, 'utf8')) as T;
    } catch {
        return null;
    }
}

/** Writes JSON atomically (temp file + rename), creating the folder. */
function writeJsonFile(file: string, value: unknown): void {
    mkdirSync(join(file, '..'), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    replaceFile(tmp, file);
}

/** A reference entry with its fields normalized (hand-edited files may miss some). */
function normalize(r: any): RefEntry | null {
    if (!r || typeof r !== 'object' || !REF_ID.test(String(r.id || ''))) return null;
    const license = REF_LICENSES.includes(r.license) ? r.license : DEFAULT_LICENSE;
    const kind: RefKind = ['image', 'url', 'source', 'instance'].includes(r.kind) ? r.kind : 'source';
    return {
        ...r,
        id: String(r.id),
        title: String(r.title || r.id),
        kind,
        files: Array.isArray(r.files) ? r.files.map(String) : [],
        source: r.source && typeof r.source === 'object' ? r.source : {},
        license,
        tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
        createdAt: String(r.createdAt || ''),
    };
}

/**
 * The index: index.json's entries merged with each reference's ref.json (ref.json wins), plus reference folders that
 * have a ref.json but are missing from the index (a hand-made or half-written reference still shows).
 * @param dir the workspace folder
 */
export function listRefs(dir: string): RefEntry[] {
    const root = refsDir(dir);
    if (!existsSync(root)) return [];
    const idx = readJsonFile<any>(join(root, 'index.json'));
    const listed: any[] = Array.isArray(idx?.refs) ? idx.refs : Array.isArray(idx) ? idx : [];
    const out: RefEntry[] = [];
    const seen = new Set<string>();
    for (const raw of listed) {
        const id = String(raw?.id || '');
        if (!REF_ID.test(id) || seen.has(id)) continue;
        const full = readJsonFile<any>(join(root, id, 'ref.json'));
        const r = normalize({ ...raw, ...(full || {}) });
        if (!r) continue;
        seen.add(id);
        out.push(r);
    }
    for (const name of readdirSync(root).sort()) {
        if (seen.has(name) || !REF_ID.test(name)) continue;
        const full = normalize(readJsonFile<any>(join(root, name, 'ref.json')));
        if (full && full.id === name) {
            seen.add(name);
            out.push(full);
        }
    }
    return out;
}

/**
 * One reference, or null.
 * @param dir the workspace folder
 * @param id the reference id
 */
export function getRef(dir: string, id: string): RefEntry | null {
    if (!REF_ID.test(String(id || ''))) return null;
    return listRefs(dir).find((r) => r.id === id) || null;
}

/** The index summary of an entry: everything except the notes and per-file captions (kept in ref.json). */
function summary(r: RefEntry): RefEntry {
    const { notes: _n, descriptions: _d, ...rest } = r;
    return rest;
}

/**
 * Writes a reference's ref.json and its index entry (added, or replaced in place).
 * @param dir the workspace folder
 * @param r the entry
 */
export function saveRef(dir: string, r: RefEntry): RefEntry {
    const root = refsDir(dir);
    mkdirSync(join(root, r.id), { recursive: true });
    writeJsonFile(join(root, r.id, 'ref.json'), r);
    const idx = readJsonFile<any>(join(root, 'index.json'));
    const refs: any[] = Array.isArray(idx?.refs) ? idx.refs : [];
    const i = refs.findIndex((x) => x?.id === r.id);
    if (i < 0) refs.push(summary(r));
    else refs[i] = summary(r);
    writeJsonFile(join(root, 'index.json'), { version: 1, refs } satisfies RefIndex);
    return r;
}

/**
 * A free reference id from a wanted name or title: lowercase words joined by '-', with -2, -3… when taken.
 * @param dir the workspace folder
 * @param wanted an id, a title or a file name
 */
export function freeRefId(dir: string, wanted: string): string {
    const base =
        String(wanted || '')
            .toLowerCase()
            .replace(/\.[a-z0-9]{1,5}$/, '')
            .replace(/^https?:\/\//, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48)
            .replace(/-+$/, '') || 'reference';
    const taken = new Set([
        ...listRefs(dir).map((r) => r.id),
        ...(existsSync(refsDir(dir)) ? readdirSync(refsDir(dir)) : []),
    ]);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** A safe file name inside a reference folder (no folders, no leading dots, ref.json reserved). */
function safeFileName(name: string): string {
    const clean =
        basename(String(name || 'file'))
            .replace(/[^A-Za-z0-9._ -]+/g, '-')
            .replace(/^[.\s]+/, '')
            .slice(0, 120) || 'file';
    return clean.toLowerCase() === 'ref.json' ? 'ref-file.json' : clean;
}

/** What `addFiles` takes. */
export interface AddFilesInput {
    /** The files: bytes, or a path to copy from. */
    files: { name: string; bytes?: Uint8Array; path?: string }[];
    title?: string;
    /** A wanted id (made free with -2… when taken); default from the title or the first file name. */
    id?: string;
    /** Add to an existing reference instead of creating one. */
    into?: string;
    license?: RefLicense;
    notes?: string;
    tags?: string[];
    /** Where the files came from (a chat attachment, a URL the user typed). */
    source?: { url?: string; path?: string };
}

/**
 * Copies files into a new reference (kind image when they are all images, else source), or into an existing one.
 * @param dir the workspace folder
 * @param input the files and metadata
 * @returns the saved entry
 * @throws RefError for no files, an unknown `into`, or an unreadable source path
 */
export function addFiles(dir: string, input: AddFilesInput): RefEntry {
    if (!input.files?.length) throw new RefError('no_files', 'No files to add');
    const now = new Date().toISOString();
    const existing = input.into ? getRef(dir, input.into) : null;
    if (input.into && !existing) throw new RefError('not_found', `No reference "${input.into}"`);
    if (existing?.source.path)
        throw new RefError('linked', `"${existing.id}" links a folder; add files to a new reference`);
    const id = existing?.id || freeRefId(dir, input.id || input.title || input.files[0]!.name);
    const folder = join(refsDir(dir), id);
    mkdirSync(folder, { recursive: true });
    const files = [...(existing?.files || [])];
    for (const f of input.files) {
        let name = safeFileName(f.name);
        // Never overwrite a file of the reference: name.png, name-2.png…
        for (let n = 2; files.includes(name) || existsSync(join(folder, name)); n++)
            name = safeFileName(f.name).replace(/(\.[^.]*)?$/, (ext) => `-${n}${ext || ''}`);
        if (f.bytes) writeFileSync(join(folder, name), f.bytes);
        else if (f.path) {
            if (!existsSync(f.path) || !statSync(f.path).isFile())
                throw new RefError('unreadable', `${f.path} is not a readable file`);
            cpSync(f.path, join(folder, name));
        } else continue;
        files.push(name);
    }
    const kind: RefKind = existing?.kind || (files.every(isRefImage) ? 'image' : 'source');
    return saveRef(dir, {
        ...(existing || {}),
        id,
        title: existing?.title || input.title?.trim() || basename(input.files[0]!.name).replace(/\.[^.]+$/, '') || id,
        kind,
        files,
        source: existing?.source || input.source || {},
        license: input.license || existing?.license || DEFAULT_LICENSE,
        tags: existing?.tags || input.tags || [],
        createdAt: existing?.createdAt || now,
        ...(existing ? { updatedAt: now } : {}),
        ...((input.notes ?? existing?.notes) ? { notes: input.notes ?? existing?.notes } : {}),
    });
}

/**
 * Links a folder as a `source` reference (a link, not a copy: §7.4). The real path is stored; reads stay inside it.
 * @param dir the workspace folder
 * @param input the folder (absolute) and metadata
 * @throws RefError when the path isn't an absolute folder
 */
export function linkFolder(
    dir: string,
    input: { path: string; title?: string; id?: string; license?: RefLicense; notes?: string; tags?: string[] }
): RefEntry {
    const p = String(input.path || '').trim();
    if (!p || !isAbsolute(p)) throw new RefError('bad_path', 'Give the folder as an absolute path');
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new RefError('bad_path', `${p} is not a folder`);
    const real = realpathSync.native(p);
    const ws = existsSync(dir) ? realpathSync.native(dir) : resolve(dir);
    // Linking the workspace itself (or a folder inside it) would just duplicate what the file tools already read.
    if (inside(ws, real))
        throw new RefError('bad_path', 'That folder is inside the workspace; the file tools read it already');
    const id = freeRefId(dir, input.id || input.title || basename(real));
    return saveRef(dir, {
        id,
        title: input.title?.trim() || basename(real),
        kind: 'source',
        files: [],
        source: { path: real },
        license: input.license || DEFAULT_LICENSE,
        tags: input.tags || [],
        createdAt: new Date().toISOString(),
        ...(input.notes ? { notes: input.notes } : {}),
    });
}

/** What `updateRef` may change. */
export interface RefPatch {
    title?: string;
    license?: RefLicense;
    notes?: string;
    tags?: string[];
    /** The main image's description ('' clears it). */
    description?: string;
    /** One image's description (merged into `descriptions`; the main image's also sets `description`). */
    describe?: { file: string; text: string };
}

/**
 * Changes a reference's metadata.
 * @param dir the workspace folder
 * @param id the reference
 * @param patch the fields to change
 * @throws RefError for an unknown reference or license
 */
export function updateRef(dir: string, id: string, patch: RefPatch): RefEntry {
    const r = getRef(dir, id);
    if (!r) throw new RefError('not_found', `No reference "${id}"`);
    if (patch.license && !REF_LICENSES.includes(patch.license))
        throw new RefError('bad_license', `License is one of ${REF_LICENSES.join(', ')}`);
    const next: RefEntry = { ...r, updatedAt: new Date().toISOString() };
    if (patch.title !== undefined) next.title = patch.title.trim().slice(0, 120) || r.id;
    if (patch.license) next.license = patch.license;
    if (patch.notes !== undefined) {
        if (patch.notes.trim()) next.notes = patch.notes.slice(0, 8000);
        else delete next.notes;
    }
    if (patch.tags)
        next.tags = patch.tags
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 20);
    if (patch.description !== undefined) {
        if (patch.description.trim()) next.description = patch.description.trim().slice(0, 8000);
        else delete next.description;
    }
    if (patch.describe) {
        const text = patch.describe.text.trim().slice(0, 8000);
        next.descriptions = { ...(r.descriptions || {}), [patch.describe.file]: text };
        if (patch.describe.file === mainImage(r)) next.description = text;
    }
    return saveRef(dir, next);
}

/**
 * Deletes a reference folder and its index entry. Only for the user's own Remove in Forge (or `rpf refs remove`):
 * the agent tools never delete. A linked folder's target is never touched.
 * @param dir the workspace folder
 * @param id the reference
 */
export function removeRef(dir: string, id: string): void {
    if (!REF_ID.test(String(id || ''))) throw new RefError('not_found', `No reference "${id}"`);
    const root = refsDir(dir);
    rmSync(join(root, id), { recursive: true, force: true });
    const idx = readJsonFile<any>(join(root, 'index.json'));
    if (idx && Array.isArray(idx.refs))
        writeJsonFile(join(root, 'index.json'), { version: 1, refs: idx.refs.filter((x: any) => x?.id !== id) });
}

/**
 * The reference's main image: the widest light capture, else the first image file.
 * @param r the entry
 * @returns a file name, or '' when it has no image
 */
export function mainImage(r: Pick<RefEntry, 'files'>): string {
    const shots = r.files
        .map((f) => /^(\d+)-(light|dark)\.png$/.exec(f))
        .filter((m): m is RegExpExecArray => !!m)
        .sort((a, b) => Number(b[1]) - Number(a[1]) || (a[2] === 'light' ? -1 : 1));
    if (shots.length) return shots[0]![0];
    return r.files.find(isRefImage) || '';
}

/** True when `child` is `root` or inside it (both absolute). */
function inside(root: string, child: string): boolean {
    const rel = relative(root, child);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * The folder a reference reads from (its own folder, or the linked folder) as a real path.
 * @throws RefError when a linked folder is gone
 */
function baseOf(dir: string, r: RefEntry): string {
    const base = r.source.path ? r.source.path : join(refsDir(dir), r.id);
    if (!existsSync(base))
        throw new RefError(
            'missing',
            `${r.source.path ? 'The linked folder' : 'The reference folder'} ${base} is gone`
        );
    return realpathSync.native(base);
}

/**
 * Resolves a path inside a reference with the file tools' rule: relative, followed through symlinks with realpath,
 * and inside the reference's folder (or its linked folder).
 * @param dir the workspace folder
 * @param r the entry
 * @param p the path (relative; '' for the folder)
 * @returns the absolute real path and the path relative to the folder
 * @throws RefError for an absolute path, an escape, or a missing file
 */
export function resolveInRef(dir: string, r: RefEntry, p: string): { abs: string; rel: string } {
    const base = baseOf(dir, r);
    const raw = String(p || '')
        .trim()
        .replace(/\\/g, '/');
    if (isAbsolute(raw) || /^[a-z]:/i.test(raw)) throw new RefError('bad_path', 'Paths are relative to the reference');
    const joined = resolve(base, raw || '.');
    if (!inside(base, joined)) throw new RefError('bad_path', `${raw} is outside the reference`);
    if (!existsSync(joined)) throw new RefError('not_found', `${raw || '.'} not found in ${r.id}`);
    const abs = realpathSync.native(joined);
    // A symlink inside the folder must not lead out of it.
    if (!inside(base, abs)) throw new RefError('bad_path', `${raw} leads outside the reference (symlink)`);
    return { abs, rel: relative(base, abs).split(sep).join('/') || '.' };
}

/** One entry of a folder listing. */
export interface RefListing {
    path: string;
    type: 'file' | 'dir';
    bytes?: number;
}

/** Lists a folder (depth-first, sorted, skipping build and VCS folders), up to LIST_MAX entries. */
function listFolder(base: string, start: string): { entries: RefListing[]; truncated: boolean } {
    const entries: RefListing[] = [];
    let truncated = false;
    const walk = (d: string, depth: number) => {
        let names: string[];
        try {
            names = readdirSync(d).sort();
        } catch {
            return;
        }
        for (const name of names) {
            if (entries.length >= LIST_MAX) {
                truncated = true;
                return;
            }
            const full = join(d, name);
            let st;
            try {
                st = statSync(full);
            } catch {
                continue;
            }
            const rel = relative(base, full).split(sep).join('/');
            if (st.isDirectory()) {
                if (LIST_SKIP.has(name)) continue;
                entries.push({ path: rel + '/', type: 'dir' });
                if (depth < 6) walk(full, depth + 1);
            } else if (name !== 'ref.json') entries.push({ path: rel, type: 'file', bytes: st.size });
        }
    };
    walk(start, 0);
    return { entries, truncated };
}

/** What `readRefFile` returns: a folder listing or a page of a text file. */
export type RefReadResult =
    | { id: string; path: string; kind: 'folder'; entries: RefListing[]; truncated: boolean; license: RefLicense }
    | {
          id: string;
          path: string;
          kind: 'text';
          totalLines: number;
          from: number;
          to: number;
          content: string;
          license: RefLicense;
      }
    | { id: string; path: string; kind: 'binary'; bytes: number; image: boolean; license: RefLicense; hint: string };

/**
 * Reads a reference: no path lists its files (a linked folder's tree); a text file comes back with line paging; a
 * binary file says so (images: use ref_view). Read-only.
 * @param dir the workspace folder
 * @param id the reference
 * @param o path (relative to the reference), from / to (1-based lines)
 * @throws RefError for an unknown reference or a refused path
 */
export function readRefFile(
    dir: string,
    id: string,
    o: { path?: string; from?: number; to?: number } = {}
): RefReadResult {
    const r = getRef(dir, id);
    if (!r) throw new RefError('not_found', `No reference "${id}" (ref_list lists them)`);
    const { abs, rel } = resolveInRef(dir, r, o.path || '');
    const st = statSync(abs);
    if (st.isDirectory())
        return { id, path: rel, kind: 'folder', ...listFolder(baseOf(dir, r), abs), license: r.license };
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0) || isRefImage(abs))
        return {
            id,
            path: rel,
            kind: 'binary',
            bytes: st.size,
            image: isRefImage(abs),
            license: r.license,
            hint: isRefImage(abs) ? `View it with ref_view { id: "${id}", file: "${rel}" }` : 'A binary file',
        };
    const lines = buf.toString('utf8').split('\n');
    const from = Math.max(1, Math.floor(o.from || 1));
    const to = Math.min(
        lines.length,
        Math.max(from, Math.floor(o.to || from + REF_READ_MAX_LINES - 1)),
        from + REF_READ_MAX_LINES - 1
    );
    return {
        id,
        path: rel,
        kind: 'text',
        totalLines: lines.length,
        from,
        to,
        content: lines.slice(from - 1, to).join('\n'),
        license: r.license,
    };
}

/** What `viewRef` returns: the image bytes plus its cached description. */
export interface RefView {
    id: string;
    file: string;
    mimeType: string;
    base64: string;
    bytes: number;
    /** The cached description of this image ('' when none was made yet). */
    description: string;
    license: RefLicense;
}

/**
 * One image of a reference (default: its main image) as base64, with the cached description.
 * @param dir the workspace folder
 * @param id the reference
 * @param file a file of the reference (default mainImage)
 * @throws RefError for an unknown reference, no image, or a non-image file
 */
export function viewRef(dir: string, id: string, file?: string): RefView {
    const r = getRef(dir, id);
    if (!r) throw new RefError('not_found', `No reference "${id}" (ref_list lists them)`);
    const want = file || mainImage(r);
    if (!want) throw new RefError('no_image', `"${id}" has no image (ref_read lists its files)`);
    const { abs, rel } = resolveInRef(dir, r, want);
    const mimeType = REF_IMAGE_TYPES[extname(abs).toLowerCase()];
    if (!mimeType)
        throw new RefError('not_image', `${rel} is not an image (png, jpeg, gif, webp); read it with ref_read`);
    const buf = readFileSync(abs);
    return {
        id,
        file: rel,
        mimeType,
        base64: buf.toString('base64'),
        bytes: buf.length,
        description: r.descriptions?.[rel] || (rel === mainImage(r) ? r.description || '' : ''),
        license: r.license,
    };
}

/** The license rule the tools repeat with every read (§7.3). */
export function licenseNote(license: RefLicense): string {
    if (license === 'own') return "The user's own material: porting its code is allowed.";
    if (license === 'permissive') return 'Permissively licensed: reuse follows its license; keep attribution.';
    return 'study-only: match the look and behavior and write your own code; never paste its source into components (quote identifiers and measurements only).';
}
