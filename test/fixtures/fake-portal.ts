/**
 * A fake instance for the re-pull tests (test/repull.ts, test/repull-git.ts): GET /workspace/snapshot serves a small
 * portal (two pages, one component) from a mutable state, the way someone editing the portal elsewhere changes it.
 * content=false leaves content fields out, as the server does. No writes.
 */

export const APP = { id: 'a'.repeat(32), scope: 'x_acme_lab', name: 'Acme lab' };
export const SET = { id: 'b'.repeat(32), name: 'Acme lab set' };
const PORTAL_ID = 'p'.repeat(32);
const CONTENT = ['client_script', 'css', 'script', 'options_schema_json', 'content_text'];

/** The portal as the instance has it now. */
export interface FakeState {
    pages: Record<string, { title: string; mod: number }>;
    main: string;
    rev: number;
}

/** A fresh state: pages home and about, the acme/card component at revision 1. */
export function fakeState(): FakeState {
    return {
        pages: {
            home: { title: 'Welcome', mod: 1 },
            about: { title: 'About us', mod: 1 },
        },
        main: 'export default function Card() {\n    return <div>card</div>;\n}\n',
        rev: 1,
    };
}

/** A structure record as the snapshot returns it (the hash stands in for the server's owned-field hash). */
function rec(table: string, id: string, fields: Record<string, string>, mod: number): any {
    return {
        table,
        id,
        scope: APP.id,
        modCount: mod,
        updatedOn: `2026-12-02 10:00:0${mod}`,
        updatedBy: mod > 1 ? 'someone.else' : 'admin',
        hash: 'h-' + JSON.stringify(fields),
        fields,
    };
}

/**
 * The whole snapshot now.
 * @param s the state
 * @param content false: a metadata read (content fields left out)
 */
export function snapshot(s: FakeState, content: boolean): any {
    const pages = Object.entries(s.pages).map(([route, p], i) =>
        rec(
            'x_312987_portal_page',
            String(i + 1).padStart(32, 'g'),
            { route_pattern: route, name: route, title: p.title, order: String(i * 100), active: 'true' },
            p.mod
        )
    );
    const compFields: Record<string, string> = {
        name: 'card',
        namespace: 'acme',
        key: 'card',
        unique_id: 'acme/card',
        kind: 'widget',
        description: '',
        tailwind: 'true',
        server_mode: 'none',
        placeable: 'true',
        active: 'true',
        regions_json: '',
        default_options_json: '',
        exports_json: '',
        client_script: s.main,
        css: '',
        script: '',
        options_schema_json: '',
    };
    const comp = {
        ...rec('x_312987_portal_component', 'c'.repeat(32), compFields, s.rev),
        hash: 'h-card-' + s.main.length + '-' + s.rev,
        uniqueId: 'acme/card',
        revision: s.rev,
        files: [],
    };
    if (!content) for (const f of CONTENT) delete comp.fields[f];
    return {
        format: 1,
        reactPortal: '1.75.5',
        instance: 'https://dev000.service-now.com',
        user: 'admin',
        portal: { id: PORTAL_ID, slug: 'lab', name: 'Lab', app: APP },
        schema: {},
        records: [
            rec(
                'x_312987_portal_portal',
                PORTAL_ID,
                { slug: 'lab', name: 'Lab', description: '', active: 'false', settings_json: '' },
                1
            ),
            ...pages,
        ],
        theme: null,
        criteria: [],
        updateSets: [SET],
        images: [],
        components: { total: 1, offset: 0, items: [comp], next: null },
        refs: {},
    };
}

/**
 * A Forge client answering the snapshot from the state; `asked` records each query.
 * @param s the state (read at every call)
 */
export function fakeClient(s: FakeState): { client: any; asked: any[] } {
    const asked: any[] = [];
    return {
        asked,
        client: {
            get: async (path: string, q: any) => {
                if (path !== '/workspace/snapshot') throw new Error('unexpected GET ' + path);
                asked.push(q);
                return snapshot(s, q.content !== 'false');
            },
            post: async () => {
                throw new Error('no writes in this test');
            },
        },
    };
}
