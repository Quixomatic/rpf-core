import type { AppKind } from '#src/apps.ts';
import type { ForgeClient } from '#src/client.ts';
import type { TableSchema } from './normalize.ts';

/** Shapes of GET /workspace/snapshot (src/server/forge/workspace.ts). */

export interface AppRef {
    id: string;
    scope: string;
    name: string;
    /** From instances that resolve applications (apps.ts derives it otherwise). */
    kind?: AppKind;
    label?: string;
}

export interface SnapRecord {
    table: string;
    id: string;
    scope: string;
    modCount: number;
    updatedOn: string;
    updatedBy: string;
    /**
     * Placements and menu items, from servers that send it: sys_created_on, the runtime's tie-breaker for
     * equal-order siblings (serialize.ts instanceOrder). Not part of any hash.
     */
    createdOn?: string;
    hash: string;
    fields: Record<string, string>;
}

export interface SnapComponent extends SnapRecord {
    uniqueId: string;
    revision: number;
    files: SnapRecord[];
}

export interface CompRef {
    id: string;
    uniqueId: string;
    scope: string;
    active: boolean;
    revision: number;
    build: string;
}

export interface SnapImage {
    id: string;
    name: string;
    scope: string;
    active: boolean;
    modCount: number;
    updatedOn: string;
    contentType: string;
    size: number;
    sha256: string;
}

export interface Snapshot {
    format: number;
    /** 'component': a component workspace's snapshot (portal is then { id: '', slug: '', name: '', app }). */
    kind?: 'component';
    /** Component snapshots: where each component is placed (the push warning). */
    usage?: Record<string, { portal: string; slug: string; placements: number }[]>;
    /** Component snapshots: asked components that don't exist on the instance. */
    missing?: string[];
    /** Component snapshots: asked components owned by another application. */
    foreign?: { uid: string; app: string }[];
    reactPortal: string;
    instance: string;
    user: string;
    portal: { id: string; slug: string; name: string; app: AppRef };
    schema: Record<string, TableSchema>;
    records: SnapRecord[];
    theme: { id: string; key: string; scope: string; revision: number; pulled: boolean } | null;
    criteria: { id: string; name: string; unique: boolean }[];
    updateSets: { id: string; name: string; isDefault?: boolean; writable?: boolean }[];
    images: SnapImage[];
    components: SnapComponent[];
    refs: Record<string, CompRef>;
}

export interface SnapImageContent {
    id: string;
    name: string;
    contentType: string;
    size: number;
    sha256: string;
    base64: string;
}

/** What a snapshot reads: a portal (slug or sys_id), or an application's listed components. */
export type SnapshotTarget = string | { app: string; components: string[] };

/**
 * Every chunk of one portal's snapshot (or of a component workspace's: app + components, no portal), merged
 * (structure from the first, components from all).
 */
export async function fetchSnapshot(
    client: ForgeClient,
    target: SnapshotTarget,
    opts: { budgetKb?: number; content?: boolean } = {}
): Promise<Snapshot> {
    const where =
        typeof target === 'string'
            ? { portal: target }
            : { app: target.app, components: target.components.join(',') || undefined };
    let offset = 0;
    let first: any = null;
    const components: SnapComponent[] = [];
    const refs: Record<string, CompRef> = {};
    for (let guard = 0; guard < 200; guard++) {
        const chunk: any = await client.get('/workspace/snapshot', {
            ...where,
            offset,
            budgetKb: opts.budgetKb,
            content: opts.content === false ? 'false' : undefined,
        });
        if (!first) first = chunk;
        components.push(...chunk.components.items);
        Object.assign(refs, chunk.refs || {});
        if (chunk.components.next === null || chunk.components.next === undefined) break;
        if (chunk.components.next <= offset) throw new Error('snapshot paging did not advance');
        offset = chunk.components.next;
    }
    if (typeof target !== 'string' && !first.app)
        throw new Error(
            'The instance does not support component workspaces (React Portal with Forge feature "component-workspaces" needed)'
        );
    return {
        format: first.format,
        ...(typeof target === 'string'
            ? {}
            : {
                  kind: 'component' as const,
                  usage: first.usage || {},
                  missing: first.missing || [],
                  foreign: first.foreign || [],
              }),
        reactPortal: first.reactPortal,
        instance: first.instance,
        user: first.user,
        // A component snapshot has no portal: an empty one with the app keeps portal-keyed code working.
        portal: first.portal || { id: '', slug: '', name: '', app: first.app },
        schema: first.schema,
        records: first.records,
        theme: first.theme,
        criteria: first.criteria || [],
        updateSets: first.updateSets || [],
        images: first.images || [],
        components,
        refs,
    };
}

export function fetchImage(client: ForgeClient, portal: string, name: string): Promise<SnapImageContent> {
    return client.get('/workspace/image', { portal, name });
}
