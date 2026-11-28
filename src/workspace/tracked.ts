import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { InstanceState } from './manifest.ts';

/**
 * Which components a component workspace holds (.plans/component-workspaces.md §2). Shared by pull, status and
 * push, so all three ask the instance for the same list.
 */

/**
 * The component uniqueIds of a workspace folder (components/@<ns>/<key>/ with a component.json), sorted.
 * @param dir the workspace folder
 */
export function localComponentIds(dir: string): string[] {
    const out: string[] = [];
    const root = join(dir, 'components');
    if (!existsSync(root)) return out;
    for (const ns of readdirSync(root))
        if (ns.startsWith('@'))
            for (const key of readdirSync(join(root, ns)))
                if (existsSync(join(root, ns, key, 'component.json'))) out.push(`${ns.slice(1)}/${key}`);
    return out.sort();
}

/**
 * What a component workspace asks the instance for: the tracked list, components the base knows, local component
 * folders and any newly asked ones. New local folders are created by a push; until then the instance reports them
 * missing, which is expected.
 * @param dir the workspace folder
 * @param inst the instance state (undefined before the first pull)
 * @param extra uniqueIds asked for now
 */
export function trackedComponents(dir: string, inst: InstanceState | undefined, extra: string[] = []): string[] {
    const set = new Set<string>(extra);
    for (const u of (inst && inst.components) || []) set.add(u);
    for (const k of Object.keys((inst && inst.records) || {})) if (k.startsWith('component:')) set.add(k.slice(10));
    for (const u of localComponentIds(dir)) set.add(u);
    return Array.from(set).sort();
}
