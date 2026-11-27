import { createHash } from 'node:crypto';

/**
 * The workspace normalization, mirrored from the instance (src/server/forge/workspace.ts normalizeFields): both
 * sides hash the same owned fields the same way, so a record hash from the snapshot can be checked and, later,
 * compared with a hash of the local files (.plans/forge-local-workspace.md §4).
 *
 * - every value a string ('' for null);
 * - CRLF → LF;
 * - booleans 'true' / 'false';
 * - a *_json field that's empty, '{}' or 'null' is '', otherwise canonical JSON (keys sorted) when it parses.
 */

export interface TableSchema {
    fields: string[];
    booleans: string[];
}

export function sha256(data: string | Uint8Array): string {
    return createHash('sha256').update(data).digest('hex');
}

function sortKeys(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(v as object).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
        return out;
    }
    return v;
}

/** Canonical JSON: object keys sorted (the instance's canonicalJson). */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(sortKeys(value));
}

export const lf = (s: string) => s.replace(/\r\n/g, '\n');

const filled = (v: unknown) =>
    !!v && typeof v === 'object' && (Array.isArray(v) ? v.length > 0 : Object.keys(v as object).length > 0);

/**
 * component.json in the form pull writes it (serialize.ts): defaults left out, so a hand-written file that spells a
 * default out (`"serverMode": "none"`, `"active": true`, `"placeable": true` on a widget, empty `defaults` /
 * `regions` / `exports`) hashes the same as the instance's copy of the same record. Without this a freshly pushed
 * component read as a conflict (both sides "changed" against no base) right after a clean push.
 * @param meta the parsed component.json
 * @returns the canonical meta (unknown keys kept as they are)
 */
export function canonicalComponentMeta(meta: Record<string, unknown>): Record<string, unknown> {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
    const out: Record<string, unknown> = { ...meta };
    if (out.description === undefined || out.description === null) out.description = '';
    out.tailwind = out.tailwind === true || out.tailwind === 'true';
    if (!out.serverMode || out.serverMode === 'none') delete out.serverMode;
    if (out.active === undefined || out.active === true) delete out.active;
    if (out.placeable !== undefined && !!out.placeable === (out.kind === 'widget')) delete out.placeable;
    for (const k of ['regions', 'defaults', 'exports']) if (k in out && !filled(out[k])) delete out[k];
    return out;
}

/**
 * Fields added to a table's schema after workspaces existed: left out of the hash while empty, so records
 * that don't use them keep the hashes stored at their last pull (no spurious changes after an upgrade).
 */
const OMIT_WHEN_EMPTY = ['exports_json'];
/** JSON columns whose names don't end in _json (list cell renderer `options`). */
const JSON_FIELDS = ['options'];

export function normalizeFields(schema: TableSchema, raw: Record<string, string | undefined>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of schema.fields) {
        let v = raw[f] === null || raw[f] === undefined ? '' : String(raw[f]);
        v = lf(v);
        if (schema.booleans.includes(f)) v = v === '1' || v === 'true' ? 'true' : 'false';
        else if (/_json$/.test(f) || JSON_FIELDS.includes(f)) {
            const t = v.trim();
            if (t === '' || t === '{}' || t === 'null') v = '';
            else {
                try {
                    v = canonicalJson(JSON.parse(t));
                } catch {
                    // Not JSON: hashed as stored.
                }
            }
        }
        if (v === '' && OMIT_WHEN_EMPTY.includes(f)) continue;
        out[f] = v;
    }
    return out;
}

export function recordHash(schema: TableSchema, raw: Record<string, string | undefined>): string {
    return sha256(canonicalJson(normalizeFields(schema, raw)));
}

/** Parse a stored JSON field: null when empty, '{}' or not JSON. */
export function parseJsonField(s: string | undefined): any {
    const t = (s || '').trim();
    if (!t || t === 'null') return null;
    try {
        return JSON.parse(t);
    } catch {
        return null;
    }
}

export const isTrue = (s: string | undefined) => s === 'true' || s === '1';
