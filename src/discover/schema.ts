import type { ForgeClient } from '#src/client.ts';
import { ForgeError } from '#src/errors.ts';

/**
 * Table schema through the platform Table API as the signed-in user, for rpf's own query checks (data_query,
 * data_sample, plan checks): the extends chain and table facts from sys_db_object, every field of the table and its
 * parents from sys_dictionary (the approach of James's instance MCP, SiemensAUS mcp-server api/schema.ts, extended to
 * the parents). Where the user can't read the dictionary, the Forge API's GET /table answers instead (field types and
 * references, no attributes). Memoized per client for five minutes.
 */

/** One field as the checks need it. */
export interface FieldInfo {
    /** The dictionary internal type (string, reference, journal_input, …). */
    type: string;
    /** The referenced table, for reference fields. */
    reference?: string;
    /** The dictionary attributes ('' when unknown). */
    attributes: string;
    /** The table in the chain that defines the field. */
    table: string;
}

/** A table's facts (sys_db_object) and fields. */
export interface TableSchema {
    table: string;
    /** The table and its parents, nearest first (sn_hr_core_case → sn_hr_core_case, task). */
    chain: string[];
    /** The display field ('' when the dictionary marks none). */
    displayField: string;
    fields: Record<string, FieldInfo>;
    /** Where the fields came from: the dictionary (Table API) or the Forge API's describe (GET /table). */
    source: 'sys_dictionary' | 'forge-api';
}

/** sys_db_object facts that decide whether another app's scripts may read a table. */
export interface TableAccess {
    table: string;
    /** sys_id of the table's scope ('global' for global tables). */
    scopeId: string;
    /** The scope name (sn_hr_core, global). */
    scope: string;
    /** '' (none), '1' (caller tracking) or '2' (caller restriction). */
    callerAccess: string;
    /** 'public' (all application scopes), 'package_private' (this scope only) or '' (global default). */
    access: string;
    /** "Can read" for other scopes (true unless turned off). */
    readAccess: boolean;
}

const TTL = 300_000;
/** Parents followed at most (dot-walks of super_class in one sys_db_object read). */
const CHAIN_DEPTH = 6;

const schemaMemo = new WeakMap<ForgeClient, Map<string, { at: number; value: Promise<TableSchema | null> }>>();

/**
 * The value of a Table API cell (raw values; reference links are excluded, so a cell is a string).
 * @param row the row
 * @param field the field
 */
const cell = (row: Record<string, unknown>, field: string) => {
    const v = row[field];
    return v && typeof v === 'object' ? String((v as any).value ?? '') : String(v ?? '');
};

/**
 * The extends chain of a table from sys_db_object (one read: super_class dot-walked CHAIN_DEPTH levels, repeated from
 * the deepest parent when the chain is longer).
 * @param client the client
 * @param table the table
 * @returns the chain, nearest first; null when the table doesn't exist or sys_db_object can't be read
 */
export async function tableChainOf(client: ForgeClient, table: string): Promise<string[] | null> {
    const chain: string[] = [];
    let current = table;
    for (let round = 0; round < 4 && current; round++) {
        const walk: string[] = [];
        let path = '';
        for (let i = 0; i < CHAIN_DEPTH; i++)
            walk.push((path = path ? path + '.super_class' : 'super_class') + '.name');
        const r = await client.tableApiQuery('sys_db_object', {
            query: `name=${current}`,
            fields: ['name', ...walk],
            limit: 1,
            noCount: true,
        });
        const row = r.rows[0];
        if (!row) return chain.length ? chain : null;
        if (!chain.length) chain.push(cell(row, 'name') || current);
        current = '';
        for (const f of walk) {
            const name = cell(row, f);
            if (!name) break;
            chain.push(name);
            current = name;
        }
        // Only a chain that filled every level may go on: continue from its deepest table.
        if (chain.length - 1 < (round + 1) * CHAIN_DEPTH) break;
    }
    return chain;
}

/**
 * The fields of a table and its parents from sys_dictionary (the nearest table wins), read with the Table API.
 * @param client the client
 * @param chain the table and its parents
 * @returns field → info and the display field; null when the dictionary answered nothing
 */
async function dictionaryFields(
    client: ForgeClient,
    chain: string[]
): Promise<{ fields: Record<string, FieldInfo>; displayField: string } | null> {
    const fields: Record<string, FieldInfo> = {};
    const rank: Record<string, number> = {};
    let displayField = '';
    let displayRank = Infinity;
    let offset: number | null = 0;
    let pages = 0;
    while (offset !== null && pages++ < 5) {
        const r: Awaited<ReturnType<ForgeClient['tableApiQuery']>> = await client.tableApiQuery('sys_dictionary', {
            query: `nameIN${chain.join(',')}^elementISNOTEMPTY`,
            fields: ['name', 'element', 'internal_type', 'reference', 'attributes', 'display'],
            limit: 1000,
            offset,
            noCount: true,
        });
        for (const row of r.rows) {
            const field = cell(row, 'element');
            const owner = cell(row, 'name');
            const at = chain.indexOf(owner);
            if (!field || at < 0) continue;
            if (cell(row, 'display') === 'true' && at < displayRank) {
                displayField = field;
                displayRank = at;
            }
            if (rank[field] !== undefined && rank[field]! <= at) continue;
            rank[field] = at;
            const reference = cell(row, 'reference');
            fields[field] = {
                type: cell(row, 'internal_type'),
                ...(reference ? { reference } : {}),
                attributes: cell(row, 'attributes'),
                table: owner,
            };
        }
        offset = r.nextOffset;
    }
    return Object.keys(fields).length ? { fields, displayField } : null;
}

/**
 * The schema from the Forge API's describe (GET /table): for users who can't read the dictionary.
 * @param client the client
 * @param table the table
 * @returns the schema, or null when the route can't describe it
 */
async function routeSchema(client: ForgeClient, table: string): Promise<TableSchema | null> {
    try {
        const d: any = await client.get('/table', { name: table });
        if (!d || !Array.isArray(d.fields)) return null;
        const fields: Record<string, FieldInfo> = {};
        for (const f of d.fields)
            fields[String(f.name)] = {
                type: String(f.type || ''),
                ...(f.reference ? { reference: String(f.reference) } : {}),
                // The route already applied the attribute rules: carry its verdict as an attribute the rule matches.
                attributes: f.sensitive ? 'encrypted=true' : '',
                table,
            };
        return {
            table,
            chain: [table, ...(Array.isArray(d.extends) ? d.extends.map(String) : [])],
            displayField: String(d.displayField || ''),
            fields,
            source: 'forge-api',
        };
    } catch {
        return null;
    }
}

/**
 * A table's schema: the chain and fields from sys_db_object and sys_dictionary (Table API), else the Forge API's
 * describe. Memoized per client for five minutes.
 * @param client the client
 * @param table the table
 * @returns the schema, or null when neither source can describe the table (it may not exist)
 */
export function tableSchema(client: ForgeClient, table: string): Promise<TableSchema | null> {
    let m = schemaMemo.get(client);
    if (!m) schemaMemo.set(client, (m = new Map()));
    const hit = m.get(table);
    if (hit && Date.now() - hit.at < TTL) return hit.value;
    const value = (async (): Promise<TableSchema | null> => {
        try {
            const chain = await tableChainOf(client, table);
            if (chain) {
                const d = await dictionaryFields(client, chain);
                if (d)
                    return { table, chain, displayField: d.displayField, fields: d.fields, source: 'sys_dictionary' };
            }
        } catch {
            // No read access to the metadata tables: the route below.
        }
        return routeSchema(client, table);
    })();
    m.set(table, { at: Date.now(), value });
    return value;
}

/**
 * Why a field path (`caller_id.department.name`) isn't valid on a table: every hop must be a field, every hop but
 * the last a reference. `ref_<table>` hops (a parent's query on an extension's field) switch to that table;
 * `variables.<name>` (catalog variables) can't be checked against the dictionary and passes.
 * @param client the client
 * @param table the starting table
 * @param path the field path
 * @returns '' when valid, else the reason
 */
export async function fieldPathProblem(client: ForgeClient, table: string, path: string): Promise<string> {
    const parts = path.split('.');
    let current = table;
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        const s = await tableSchema(client, current);
        if (!s) return `${current} can't be described`;
        if (part === 'variables' && i < parts.length - 1) return '';
        const ext = part.match(/^ref_([a-z0-9_]+)$/);
        if (ext && i < parts.length - 1) {
            const target = await tableSchema(client, ext[1]!);
            if (!target || target.chain.indexOf(current) < 0) return `${part}: ${ext[1]} doesn't extend ${current}`;
            current = ext[1]!;
            continue;
        }
        const f = s.fields[part];
        if (!f) return `${part} isn't a field of ${current}`;
        if (i === parts.length - 1) break;
        if (!f.reference) return `${part} on ${current} isn't a reference, so it can't be dot-walked`;
        current = f.reference;
    }
    return '';
}

/**
 * The field a path ends on (its last hop's dictionary entry), or null when the path doesn't resolve.
 * @param client the client
 * @param table the starting table
 * @param path the field path
 */
export async function fieldAt(client: ForgeClient, table: string, path: string): Promise<FieldInfo | null> {
    const parts = path.split('.');
    let current = table;
    for (let i = 0; i < parts.length; i++) {
        const s = await tableSchema(client, current);
        const f = s ? s.fields[parts[i]!] : undefined;
        if (!f) return null;
        if (i === parts.length - 1) return f;
        if (!f.reference) return null;
        current = f.reference;
    }
    return null;
}

/**
 * A table's scope and the caller settings that decide whether another app's scripts may read it (sys_db_object).
 * @param client the client
 * @param table the table
 * @returns the facts, or null when the table isn't there or sys_db_object can't be read
 */
export async function tableAccess(client: ForgeClient, table: string): Promise<TableAccess | null> {
    try {
        const r = await client.tableApiQuery('sys_db_object', {
            query: `name=${table}`,
            fields: ['name', 'sys_scope', 'sys_scope.scope', 'caller_access', 'access', 'read_access'],
            limit: 1,
            noCount: true,
        });
        const row = r.rows[0];
        if (!row) return null;
        return {
            table,
            scopeId: cell(row, 'sys_scope'),
            scope: cell(row, 'sys_scope.scope') || cell(row, 'sys_scope'),
            callerAccess: cell(row, 'caller_access'),
            access: cell(row, 'access'),
            readAccess: cell(row, 'read_access') !== 'false',
        };
    } catch {
        return null;
    }
}

/**
 * Whether an app scope holds an allowed read privilege on a table (sys_scope_privilege, the caller access records).
 * @param client the client
 * @param scopeId the reading app's scope sys_id
 * @param table the table
 * @returns true / false, or null when sys_scope_privilege can't be read
 */
export async function hasReadPrivilege(client: ForgeClient, scopeId: string, table: string): Promise<boolean | null> {
    try {
        const r = await client.tableApiQuery('sys_scope_privilege', {
            query: `source_scope=${scopeId}^target_name=${table}^operation=read^status=allowed`,
            fields: ['sys_id'],
            limit: 1,
            noCount: true,
        });
        return r.rows.length > 0;
    } catch {
        return null;
    }
}

/**
 * The sys_id of an app scope by its name (sys_scope).
 * @param client the client
 * @param scope the scope name (x_312987_portal)
 * @returns the sys_id
 * @throws ForgeError 404 when there is no such scope
 */
export async function scopeIdOf(client: ForgeClient, scope: string): Promise<string> {
    const r = await client.tableApiQuery('sys_scope', {
        query: `scope=${scope}`,
        fields: ['sys_id'],
        limit: 1,
        noCount: true,
    });
    const id = r.rows[0] ? cell(r.rows[0], 'sys_id') : '';
    if (!id) throw new ForgeError(404, 'not_found', `No application scope "${scope}"`);
    return id;
}
