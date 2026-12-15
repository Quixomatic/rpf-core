import {
    currentComponent,
    isComponentWorkspace,
    readStageFile,
    stageStructure,
    stateOf,
    STAGE_DEFAULT_THEME,
    STAGE_FILE,
    writeStageFile,
} from './stage.ts';
import { cleanStageState, type StageFile, type StageInfo } from './stage-protocol.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    watch,
    writeFileSync,
    type FSWatcher,
} from 'node:fs';
import { dirname, extname, join, normalize, relative, sep } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Config } from '#src/config.ts';
import type { ForgeClient } from '#src/client.ts';
import { readManifest, instanceKey } from '#src/workspace/manifest.ts';
import { ensureForgeDir } from '#src/workspace/layout.ts';
import { saveAnnotation } from '#src/annotations/store.ts';
import type { DevBoot, DevComponent, DevEvent, DevProblem, DevUser } from '#src/dev/protocol.ts';
import { compileComponent, type CompileResult } from './compile.ts';
import { Library } from './library.ts';
import { mintSession, type DevSession } from './session.ts';
import { frameworkInput, portalInput, Sheet } from './tailwind.ts';
import {
    applyInstanceAudience,
    cssVarsOf,
    instanceMenuIds,
    readStructure,
    workspaceComponents,
    type Structure,
    type WorkspaceComponent,
} from './structure.ts';
import { forgeFetch } from '#src/transport.ts';
import { Staging, type StageError } from './staging.ts';
import { WireIds, wireId } from './wire-ids.ts';
import type { DevPhase } from './phase.ts';
import { graphqlRequestRefusal, isDocumentType, PROXIED_DOCUMENT_CSP, readOnlyGetRefusal } from './guard.ts';

/**
 * `rpf dev`'s local server (.plans/rpf-dev-and-forge.md §3, §6, §9): serves the clean-room dev host, the
 * workspace's structure as boot JSON, locally compiled components and the portal utilities sheet, proxies data
 * calls to the instance with the session it holds, and pushes rebuilds to the page over SSE.
 *
 * Hardening (§6.3): 127.0.0.1 only, a Host check against DNS rebinding, a per-run secret cookie set by
 * /__rpf/enter (SameSite=Strict, so other sites can't ride it), no CORS headers, rp_forge unreachable from the
 * browser. Secrets never reach the browser or the log.
 */

export interface DevServerOptions {
    /** The workspace folder (portal.mjs, components/, themes/, forge.workspace.json). */
    dir: string;
    config: Config;
    client: ForgeClient;
    /** The dev host's built assets (boot.js, chunks, css/, kit-candidates.json). */
    assetsDir: string;
    port?: number;
    /** Rotate the persisted run key. */
    newKey?: boolean;
    /** Progress lines (stderr). */
    log: (line: string) => void;
    /**
     * Origins allowed to show the portal in a frame (`frame-ancestors`), besides this server itself: `rpf forge`
     * passes its own origin for the Preview tab. Unset: only this server may frame its pages.
     */
    frameAncestors?: string[];
    /**
     * Asked about each write a read-only browser makes (`rpf forge`'s "Browser writes", design §11): resolve true to
     * let it through to the instance, false to refuse it as declined (`rpf_write_declined`), null to keep the
     * read-only refusal. The request waits (parked) until the promise settles. Unset: read-only browsers never write.
     */
    onBrowserWrite?: (write: BrowserWrite) => Promise<boolean | null>;
    /**
     * Startup progress (phase.ts): called as the server reads the workspace, signs in, reads the user and theme,
     * compiles (once per compiled component) and opens its port, so Forge's Preview can say what it waits for.
     */
    onPhase?: (phase: DevPhase) => void;
}

/** A write a read-only browser attempted (what Forge's approval row shows). */
export interface BrowserWrite {
    method: string;
    path: string;
    /** Table API writes: the table and the record (sys_id) when the path names them. */
    table?: string;
    sysId?: string;
    /** Field names in a JSON body (never their values). */
    fields?: string[];
    /** Server actions: the action name. */
    action?: string;
    /** Why rpf would refuse it in read-only mode. */
    reason: string;
}

export interface DevServer {
    url: string;
    /** Opens the run: sets the secret cookie, then redirects to the portal. Never log it. */
    enterUrl: string;
    stats(): Record<string, unknown>;
    close(): Promise<void>;
}

const MIME: Record<string, string> = {
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.map': 'application/json; charset=utf-8',
};

/** Request headers never forwarded upstream (hop-by-hop, the browser's identity, compression we'd have to undo). */
const DROP_REQ = new Set([
    'host',
    'connection',
    'cookie',
    'origin',
    'referer',
    'x-usertoken',
    'accept-encoding',
    'content-length',
    'transfer-encoding',
    'upgrade',
    'keep-alive',
    'sec-fetch-site',
    'sec-fetch-mode',
    'sec-fetch-dest',
]);
/** Response headers never passed back (cookies stay in the jar; the instance's security headers are its own). */
const DROP_RES = new Set([
    'set-cookie',
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'connection',
    'content-security-policy',
    'strict-transport-security',
    'x-frame-options',
    'access-control-allow-origin',
    'access-control-allow-credentials',
]);

/** Paths proxied to the instance (data APIs and the images components show). */
function proxied(path: string): boolean {
    if (path.startsWith('/api/x_312987_portal/rp_forge')) return false;
    return (
        path.startsWith('/api/') ||
        path.endsWith('.iix') ||
        path.startsWith('/sys_attachment.do') ||
        // Platform processors widgets call directly (GlideAjax-style xmlhttp.do).
        path === '/xmlhttp.do' ||
        // AMB (record watch) over HTTP long-polling: the dev host's own Bayeux client (runtime/amb.ts).
        path === '/amb' ||
        path.startsWith('/x-312987-portal/') ||
        path.startsWith('/images/') ||
        // db_image records (portal logos, banners) are served at the instance root by name.
        /^\/[^/]+\.(svg|png|jpe?g|gif|webp|ico)$/i.test(path)
    );
}

/** Mean of a list (0 for none). */
const mean = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);

/**
 * Starts the dev server: mints the session, reads the structure, compiles everything the portal names (and their
 * record imports, transitively), builds the sheet, then listens.
 */
export async function startDevServer(o: DevServerOptions): Promise<DevServer> {
    const t0 = Date.now();
    const manifest = readManifest(o.dir);
    const inst = manifest ? manifest.instances[instanceKey(o.config.instance)] : undefined;
    const ids: Record<string, string> = {};
    if (inst) for (const [k, r] of Object.entries(inst.records || {})) ids[k] = (r as any).id;
    for (const [uid, d] of Object.entries((inst && inst.dependencies) || {})) ids['component:' + uid] = (d as any).id;
    const forgeDir = ensureForgeDir(o.dir);
    // The run key and port persist per workspace (.forge/dev/run.json, owner-only, gitignored), so a browser that
    // entered once keeps working across restarts. `rpf dev --new-key` rotates the key.
    const runFile = join(forgeDir, 'dev', 'run.json');
    let saved: { key?: string; port?: number } = {};
    try {
        saved = JSON.parse(readFileSync(runFile, 'utf8'));
    } catch {
        saved = {};
    }
    const secret =
        !o.newKey && /^[0-9a-f]{64}$/.test(String(saved.key || ''))
            ? String(saved.key)
            : randomBytes(32).toString('hex');
    const library = new Library(o.client, join(forgeDir, 'dev', 'lib'));

    // The page's CSP, with who may frame it: this server, plus Forge's origin when Forge runs the server.
    const ancestors = (o.frameAncestors || []).filter((x) => /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(x));
    const csp = `${CSP}; frame-ancestors 'self'${ancestors.map((a) => ' ' + a).join('')}`;
    let wsComponents: Map<string, WorkspaceComponent> = workspaceComponents(o.dir);
    // A component workspace (.plans/component-workspaces.md §5): no portal.mjs; the stage builds a one-page portal
    // around the current component from stage.json.
    const stageMode = isComponentWorkspace(o.dir);
    let stageFile: StageFile = stageMode ? readStageFile(o.dir) : { components: {} };
    let stageUid = '';
    let stageMeta: { component: string; kind: string; note: string } | null = null;
    let portalList: any[] | null = null;

    /** Portals the stage can take a theme from (GET rp_forge/portals, read once per run). */
    async function stagePortals(): Promise<
        { slug: string; name: string; theme: { key: string; name: string } | null }[]
    > {
        if (!portalList) {
            const r: any = await o.client.get('/portals');
            portalList = Array.isArray(r) ? r : (r && r.portals) || [];
        }
        // The list's `theme` is the theme's sys_id; `themeInfo` carries its key and name.
        return (portalList || []).map((p: any) => {
            const t = p.themeInfo && p.themeInfo.key ? p.themeInfo : null;
            return {
                slug: String(p.slug || ''),
                name: String(p.name || p.slug || ''),
                theme: t ? { key: String(t.key), name: String(t.name || t.key) } : null,
            };
        });
    }

    /** The stage's portal for the current component and its state (theme key resolved from the picked portal). */
    async function stageStructureNow(): Promise<Structure> {
        // stage.json's current wins (a switch sets it); the last shown one is the fallback.
        stageUid = currentComponent(wsComponents, stageFile, stageFile.current || stageUid);
        const st = stateOf(stageFile, stageUid);
        let key = st.theme || '';
        if (!key && st.themePortal) {
            try {
                const p = (await stagePortals()).find((x) => x.slug === st.themePortal);
                key = p && p.theme ? p.theme.key : '';
            } catch (e: any) {
                o.log(`stage: portals not available (${e && e.message})`);
            }
        }
        // No theme picked (or the portal has none): a neutral preset, so the kit's tokens exist as on any portal.
        const s = stageStructure(wsComponents, stageUid, st, key || STAGE_DEFAULT_THEME);
        stageMeta = s.stage;
        return s;
    }

    /** Reports a startup phase (a throwing listener never stops the boot). */
    const phase = (p: DevPhase) => {
        try {
            o.onPhase?.(p);
        } catch {
            // the listener's problem
        }
    };
    phase({ step: 'structure' });
    let structure: Structure = stageMode ? await stageStructureNow() : await readStructure(o.dir, ids);
    // Server scripts that aren't on the instance (changed or new) run staged (D5, §8).
    const staging = new Staging({
        client: o.client,
        app: inst && inst.app && inst.app.id ? { id: inst.app.id, scope: inst.app.scope } : null,
        workspace: () => wsComponents,
        library,
        log: o.log,
        onProblems: () => emit({ type: 'problems', problems: problems() }),
    });
    o.log(`structure: ${structure.pages.length} pages, ${structure.components.size} components named`);

    phase({ step: 'session' });
    const session: DevSession = await mintSession(o.config, o.client.auth, structure.slug);
    o.log(
        session.mode === 'session'
            ? 'session: browsing session minted (cookies + X-UserToken held by rpf)'
            : 'session: header-signing mode (no UI session for this sign-in kind: record watch is off)'
    );

    /* ---------------- Upstream ---------------- */
    const stats = { proxied: 0, proxyMs: [] as number[], compiles: 0, compileMs: [] as number[], errors: 0 };
    // Aborted by close(): requests still waiting on the instance (AMB's long poll) end with the server.
    const closing = new AbortController();

    /** One request to the instance with the browsing session (or the profile's header). */
    async function upstream(
        path: string,
        init: { method?: string; headers?: Record<string, string>; body?: any } = {}
    ) {
        const send = async () => {
            const h: Record<string, string> = { ...(init.headers || {}), ...(await session.headers()) };
            const cookie = session.cookie();
            if (cookie) h.Cookie = cookie;
            if (session.token) h['X-UserToken'] = session.token;
            const res = await forgeFetch(
                o.config.instance + path,
                {
                    method: init.method || 'GET',
                    headers: h,
                    body: init.body,
                    redirect: 'manual',
                    duplex: 'half',
                    signal: closing.signal,
                } as any,
                o.config
            );
            session.absorb(res);
            return res;
        };
        let res = await send();
        const loc = res.headers.get('location') || '';
        if (res.status === 401 || (res.status >= 300 && res.status < 400 && /login|logout/i.test(loc))) {
            await res.body?.cancel().catch(() => {});
            if (await session.remint()) res = await send();
        }
        return res;
    }

    /** JSON from the instance (unwrapping scripted REST's { result }), or null. */
    async function upstreamJson(path: string): Promise<any> {
        try {
            const res = await upstream(path, { headers: { Accept: 'application/json' } });
            if (!res.ok) return null;
            const j: any = await res.json();
            const r = j && typeof j === 'object' && 'result' in j ? j.result : j;
            return r && r.data !== undefined ? r.data : r;
        } catch {
            return null;
        }
    }

    /* ---------------- User, runtime switches, theme ---------------- */
    const onInstance = !!(inst && inst.portal && inst.portal.id);
    let user: DevUser | null = null;
    let runtime = { onloadV2: true, documentTitle: true };
    phase({ step: 'user' });
    const boot = onInstance
        ? await upstreamJson(`/api/x_312987_portal/rp/portals/${encodeURIComponent(structure.slug)}/bootstrap`)
        : null;
    if (boot && boot.user) {
        user = boot.user;
        if (boot.runtime)
            runtime = {
                onloadV2: boot.runtime.onloadV2 !== false,
                documentTitle: boot.runtime.documentTitle !== false,
            };
    }
    if (!user) user = await userFromTable(upstreamJson, o.config.user || '');
    o.log(`user: ${user.userName} (${user.roles.length} roles)${boot ? ', from the portal bootstrap' : ''}`);
    // Menu items with condition scripts or user criteria: the instance's own resolution for this user decides them
    // (read once per run; a condition's result doesn't depend on local edits). Null = portal not on the instance.
    const menuVisible = boot && boot.menus ? instanceMenuIds(boot.menus) : null;
    {
        const { hidden } = applyInstanceAudience(structure.menus, menuVisible);
        if (hidden) o.log(`menus: ${hidden} item(s) hidden by the instance's conditions / criteria for this user`);
    }

    /** The theme from themes/<key>/ (tokens.json, theme.css, theme.json), else from the instance through Forge. */
    async function readTheme(): Promise<DevBoot['theme']> {
        const key = structure.theme;
        if (!key) return null;
        const tdir = join(o.dir, 'themes', key);
        if (existsSync(join(tdir, 'tokens.json'))) {
            const tokens = JSON.parse(readFileSync(join(tdir, 'tokens.json'), 'utf8'));
            const meta = existsSync(join(tdir, 'theme.json'))
                ? JSON.parse(readFileSync(join(tdir, 'theme.json'), 'utf8'))
                : {};
            const css = existsSync(join(tdir, 'theme.css')) ? readFileSync(join(tdir, 'theme.css'), 'utf8') : '';
            return {
                key,
                name: meta.name || key,
                tokens: tokens.light || tokens,
                tokensDark: tokens.dark || null,
                css,
            };
        }
        // A theme the workspace only references (another app's, e.g. React Portal's presets): a record, so it's
        // fetched from the instance like a library component (GET rp_forge/theme: { revision, files: tokens.json,
        // theme.css }), cached per revision in .forge/dev/themes/<key>/<revision>/, and used as is.
        try {
            const t: any = await o.client.get('/theme', { ref: key });
            const file = (name: string): string => {
                const f = Array.isArray(t && t.files) ? t.files.find((x: any) => x && x.path === name) : null;
                return f && typeof f.content === 'string' ? f.content : '';
            };
            const cache = join(forgeDir, 'dev', 'themes', key, String((t && t.revision) || 0));
            mkdirSync(cache, { recursive: true });
            writeFileSync(join(cache, 'tokens.json'), file('tokens.json') || '{}');
            writeFileSync(join(cache, 'theme.css'), file('theme.css'));
            const tokens = JSON.parse(file('tokens.json') || '{}');
            return {
                key,
                name: (t && t.name) || key,
                tokens: tokens.light || tokens,
                tokensDark: tokens.dark || null,
                css: file('theme.css'),
            };
        } catch (e: any) {
            // Offline / no access: the newest cached revision, else no theme (logged, shown as a problem).
            const dir = join(forgeDir, 'dev', 'themes', key);
            const revs = existsSync(dir)
                ? readdirSync(dir)
                      .filter((r) => /^\d+$/.test(r))
                      .sort((a, b) => Number(b) - Number(a))
                : [];
            if (revs.length) {
                const tokens = JSON.parse(readFileSync(join(dir, revs[0], 'tokens.json'), 'utf8') || '{}');
                return {
                    key,
                    name: key,
                    tokens: tokens.light || tokens,
                    tokensDark: tokens.dark || null,
                    css: readFileSync(join(dir, revs[0], 'theme.css'), 'utf8'),
                };
            }
            o.log(`theme ${key}: not available (${e && e.message})`);
            return null;
        }
    }
    let theme = await readTheme();

    /* ---------------- Components ---------------- */
    const compiled = new Map<string, CompileResult>();
    const meta = new Map<string, DevComponent>();
    const missing = new Map<string, string>();
    const assets = o.assetsDir;
    const sheet = new Sheet(portalInput(), { cssDir: join(assets, 'css') });
    const framework = new Sheet(frameworkInput(), { cssDir: join(assets, 'css') });
    const kitCandidatesFile = join(assets, 'kit-candidates.json');
    if (existsSync(kitCandidatesFile)) await sheet.add(JSON.parse(readFileSync(kitCandidatesFile, 'utf8')));

    /** Compiles one component (workspace folder or library cache) and records its meta. */
    async function compileOne(uid: string): Promise<CompileResult | null> {
        const ws = wsComponents.get(uid);
        let dir: string;
        if (ws) {
            dir = ws.dir;
            meta.set(uid, {
                uniqueId: uid,
                name: ws.name,
                kind: ws.kind as any,
                serverMode: ws.serverMode as any,
                regions: ws.regions,
                defaults: ws.defaults,
                source: 'workspace',
                id: ids['component:' + uid] || '',
                cssVars: cssVarsOf(ws.optionsSchema),
            });
        } else {
            try {
                const lib = await library.ensure(uid);
                dir = lib.dir;
                meta.set(uid, {
                    uniqueId: uid,
                    name: lib.meta.name,
                    kind: lib.meta.kind as any,
                    serverMode: lib.meta.serverMode as any,
                    regions: lib.meta.regions,
                    defaults: lib.meta.defaultOptions,
                    source: 'library',
                    id: lib.meta.id,
                    cssVars: cssVarsOf(lib.meta.optionsSchema),
                });
            } catch (e: any) {
                missing.set(uid, String(e && e.message ? e.message : e));
                return null;
            }
        }
        const r = await compileComponent({ uniqueId: uid, dir });
        stats.compiles++;
        stats.compileMs.push(r.ms);
        compiled.set(uid, r);
        missing.delete(uid);
        return r;
    }

    /** Compiles the given components and, transitively, every record import they name (8 at a time). */
    /**
     * Compiles the components (and what they import) that aren't compiled yet, 8 at a time.
     * @param start the component uids to start from
     * @param force recompile ones already compiled
     * @param progress called after each compiled component with the count so far and the components known so far
     * @returns the uids compiled
     */
    async function compileClosure(
        start: Iterable<string>,
        force = false,
        progress?: (done: number, total: number) => void
    ): Promise<string[]> {
        const queue = Array.from(start);
        const seen = new Set<string>();
        const done: string[] = [];
        let finished = 0;
        const worker = async () => {
            while (queue.length) {
                const uid = queue.shift() as string;
                if (seen.has(uid)) continue;
                seen.add(uid);
                let r = compiled.get(uid) || null;
                if (!r || force) {
                    r = await compileOne(uid);
                    done.push(uid);
                }
                if (r) for (const d of r.records) queue.push(d.replace(/^(components|utilities):/, ''));
                finished++;
                // Known so far: everything taken (finished or in flight) plus what waits in the queue.
                if (progress) progress(finished, seen.size + new Set(queue.filter((q) => !seen.has(q))).size);
            }
        };
        await Promise.all(Array.from({ length: 8 }, worker));
        return done;
    }

    /** Offers every compiled component's candidates and the placements' classes to the sheet. */
    async function feedSheet(): Promise<boolean> {
        const all = new Set<string>();
        for (const r of compiled.values()) for (const c of r.candidates) all.add(c);
        const walk = (regions: Record<string, any[]>) => {
            for (const list of Object.values(regions || {}))
                for (const p of list) {
                    for (const c of String(p.classes || '').split(/\s+/)) if (c) all.add(c);
                    if (p.children) walk(p.children);
                }
        };
        walk(structure.regions);
        for (const p of structure.pages) {
            walk(p.regions);
            for (const v of p.variants) walk(v.regions);
        }
        for (const p of structure.panels) walk(p.regions);
        return sheet.add(all);
    }

    phase({ step: 'compile', done: 0, total: structure.components.size });
    await compileClosure(structure.components, false, (done, total) => phase({ step: 'compile', done, total }));
    await feedSheet();
    o.log(
        `compiled ${compiled.size} components in ${Date.now() - t0} ms total (${missing.size} missing); sheet ${(
            (await sheet.text()).length / 1024
        ).toFixed(0)} KB`
    );

    let gen = 1;

    /** Overlay problems: compile errors, missing components. */
    function problems(): DevProblem[] {
        const out: DevProblem[] = [];
        for (const r of compiled.values())
            for (const e of r.errors)
                out.push({
                    level: 'error',
                    component: r.uniqueId,
                    file: e.file,
                    line: e.line,
                    column: e.column,
                    message: e.message,
                });
        for (const [uid, why] of missing)
            out.push({ level: 'error', component: uid, message: `Not available: ${why}` });
        if (session.mode === 'header')
            out.push({ level: 'warning', message: 'Record watch is off: this sign-in kind has no UI session' });
        for (const p of staging.problems()) out.push(p);
        return out;
    }

    /**
     * The boot JSON for the page.
     * @param readOnly whether this browser is read-only (the dock then offers nothing that saves)
     */
    function bootJson(readOnly: boolean): DevBoot {
        const components: Record<string, DevComponent> = {};
        for (const [k, v] of meta) components[k] = v;
        return {
            gen,
            instance: o.config.instance,
            portal: {
                id: (inst && inst.portal && inst.portal.id) || 'local:portal',
                slug: structure.slug,
                name: structure.name,
                homeRoute: structure.home,
                settings: structure.settings,
                roles: structure.roles,
                onInstance,
            },
            user: user as DevUser,
            theme,
            layout: structure.layout,
            layoutOptions: structure.layoutOptions,
            regions: structure.regions,
            pages: structure.pages,
            panels: structure.panels,
            menus: applyInstanceAudience(structure.menus, menuVisible).menus,
            cellRenderers: structure.cellRenderers,
            components,
            runtime,
            stage: stageMode ? stageMeta : null,
            session: session.mode,
            readOnly,
            sheet: `/__rpf/sheet/${gen}/${sheet.rev}.css`,
            problems: problems(),
        };
    }

    /* ---------------- Theme fonts ---------------- */

    /**
     * A curated web font as the real host self-hosts it: its `portal-font-<key>` ES module (FAMILY + FACES with the
     * woff2 bytes), fetched from the instance with the session and cached in .forge/dev/fonts/<React Portal
     * version>/ (James, 2026-11-27: fonts come from the instance; nothing bundled, nothing new stored there).
     */
    async function fontModule(key: string): Promise<string> {
        return hostChunk('fonts', `portal-font-${key}`, (t) => /FACES/.test(t));
    }

    /**
     * One of the real host's standalone ES chunks (a font module), fetched
     * from the instance with the session and cached in .forge/dev/<folder>/<React Portal version>/<name>.js. These
     * chunks import nothing, so the browser loads them as they are; nothing of them is in the npm package.
     * @param folder cache folder under .forge/dev ('fonts')
     * @param name the chunk name (`portal-code`, `portal-font-inter`)
     * @param valid a sanity check on the text (beyond having an export list)
     */
    async function hostChunk(folder: string, name: string, valid: (text: string) => boolean): Promise<string> {
        const version = String((inst && inst.reactPortal) || 'unknown').replace(/[^0-9A-Za-z._-]/g, '_');
        const file = join(forgeDir, 'dev', folder, version, `${name}.js`);
        if (existsSync(file)) return readFileSync(file, 'utf8');
        const up = await upstream(`/uxasset/externals/@x-312987/portal-host/${name}.jsdbx`, {
            headers: { Accept: '*/*' },
        });
        if (!up.ok) throw new Error(`${name}: HTTP ${up.status}`);
        // The module as served, minus its source map comment (the map isn't served locally).
        const text = (await up.text()).replace(/^\/\/# sourceMappingURL=.*$/m, '');
        if (!/export\s*\{/.test(text) || !valid(text)) throw new Error(`${name}: not the expected module`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
        return text;
    }

    /* ---------------- SSE ---------------- */
    const clients = new Set<ServerResponse>();
    function emit(e: DevEvent): void {
        const line = `data: ${JSON.stringify(e)}\n\n`;
        for (const c of clients) c.write(line);
    }

    /* ---------------- Watcher ---------------- */
    let timer: NodeJS.Timeout | null = null;
    const changed = new Set<string>();
    let watcher: FSWatcher | null = null;
    try {
        watcher = watch(o.dir, { recursive: true }, (_ev, file) => {
            if (!file) return;
            const rel = String(file).split(sep).join('/');
            // .plans/ and references/ are the user's own (plans, design references): never part of the portal.
            if (/^(\.forge|node_modules|\.git|\.plans|references)\//.test(rel)) return;
            changed.add(rel);
            if (timer) clearTimeout(timer);
            // Editors write in bursts (temp file, rename, chmod): one rebuild per burst.
            timer = setTimeout(rebuild, 60);
        });
    } catch (e: any) {
        o.log(`watch: unavailable (${e && e.message}); restart rpf dev after edits`);
    }

    let rebuilding = Promise.resolve();
    function rebuild(): void {
        const files = Array.from(changed);
        changed.clear();
        rebuilding = rebuilding
            .then(() => applyChanges(files))
            .catch((e) => o.log(`rebuild failed: ${e && e.message}`));
    }

    /** Classifies changed files and rebuilds what they touch. */
    async function applyChanges(files: string[]): Promise<void> {
        const t = Date.now();
        const uids = new Set<string>();
        const serverUids = new Set<string>();
        let structureChanged = false;
        let themeChanged = false;
        for (const f of files) {
            const m = /^components\/@([^/]+)\/([^/]+)\/(.+)$/.exec(f);
            if (m) {
                // server.js runs on the instance, or staged when it differs (D5): no client rebuild, a re-stage.
                if (m[3] === 'server.js') serverUids.add(`${m[1]}/${m[2]}`);
                if (/(^|\/)server\.js$|\.server\.(js|ts)$/.test(m[3])) continue;
                uids.add(`${m[1]}/${m[2]}`);
                if (stageMode && /^(component|regions)\.json$|^options\.schema\.json$/.test(m[3]))
                    structureChanged = true;
            } else if (f === 'portal.mjs' && !stageMode) structureChanged = true;
            else if (f === STAGE_FILE && stageMode) {
                // Our own writes (PUT /__rpf/stage/state) already rebuilt: only a hand edit counts.
                const fresh = readStageFile(o.dir);
                if (JSON.stringify(fresh) !== JSON.stringify(stageFile)) {
                    stageFile = fresh;
                    structureChanged = true;
                    themeChanged = true;
                }
            } else if (f.startsWith('themes/')) themeChanged = true;
        }
        if (structureChanged) {
            try {
                if (stageMode) wsComponents = workspaceComponents(o.dir);
                structure = stageMode ? await stageStructureNow() : await readStructure(o.dir, ids);
                await compileClosure(structure.components);
            } catch (e: any) {
                emit({
                    type: 'problems',
                    problems: [{ level: 'error', file: 'portal.mjs', message: String(e && e.message) }],
                });
                return;
            }
        }
        if (uids.size) {
            wsComponents = workspaceComponents(o.dir);
            for (const uid of uids) await compileOne(uid);
            // New record imports of the changed components.
            await compileClosure(uids);
        }
        if (themeChanged) theme = await readTheme();
        const restaged: string[] = [];
        if (serverUids.size) {
            wsComponents = workspaceComponents(o.dir);
            for (const uid of serverUids) if (await staging.saved(uid)) restaged.push(uid);
            for (const uid of restaged) uids.add(uid);
        }
        if (!uids.size && !structureChanged && !themeChanged) return;
        await feedSheet();
        gen++;
        const ms = Date.now() - t;
        if (structureChanged || themeChanged) emit({ type: 'structure', gen });
        else emit({ type: 'remount', gen, changed: Array.from(uids), ms });
        emit({ type: 'problems', problems: problems() });
        o.log(
            `rebuilt ${Array.from(uids).join(', ') || (structureChanged ? 'structure' : 'theme')} in ${ms} ms (gen ${gen})`
        );
    }

    /* ---------------- HTTP ---------------- */
    /** A free port: the asked one, else the last one this workspace used, else any. */
    const tryPort = (want: number) =>
        new Promise<number>((res) => {
            const probe = createServer();
            probe.once('error', () => res(-1));
            probe.listen(want, '127.0.0.1', () => {
                const p = (probe.address() as any).port;
                probe.close(() => res(p));
            });
        });
    let port = o.port ? await tryPort(o.port) : saved.port ? await tryPort(saved.port) : -1;
    if (port < 0 && o.port) throw new Error(`port ${o.port} is in use`);
    if (port < 0) port = await tryPort(0);
    try {
        mkdirSync(dirname(runFile), { recursive: true });
        writeFileSync(runFile, JSON.stringify({ key: secret, port }, null, 2), { mode: 0o600 });
    } catch {
        // Not persisted: the next run gets a new key.
    }
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    const secretBuf = Buffer.from(secret);

    /** The run secret cookie is present and right (constant-time compare). */
    function authorized(req: IncomingMessage): boolean {
        const m = /(?:^|;\s*)rpf_run=([0-9a-f]{64})/.exec(String(req.headers.cookie || ''));
        if (!m) return false;
        const b = Buffer.from(m[1]);
        return b.length === secretBuf.length && timingSafeEqual(b, secretBuf);
    }

    function send(
        res: ServerResponse,
        status: number,
        body: string | Buffer,
        type = 'text/plain; charset=utf-8',
        extra: Record<string, string> = {}
    ) {
        res.writeHead(status, {
            'Content-Type': type,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            ...extra,
        });
        res.end(body);
    }

    /** Reads a request body (capped at 8 MB: attachments go through the proxy as streams instead). */
    function readBody(req: IncomingMessage): Promise<Buffer> {
        const early = bodies.get(req);
        if (early) return Promise.resolve(early);
        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let n = 0;
            req.on('data', (c: Buffer) => {
                n += c.length;
                if (n > 8 * 1024 * 1024) {
                    reject(new Error('body too large'));
                    req.destroy();
                } else chunks.push(c);
            });
            req.on('end', () => resolve(Buffer.concat(chunks)));
            req.on('error', reject);
        });
    }

    /** Whether the request comes from a browser that entered with mode=readonly (the rpf_ro cookie). */
    const isReadOnlyBrowser = (req: IncomingMessage): boolean =>
        /(?:^|;\s*)rpf_ro=1(?:;|$)/.test(String(req.headers.cookie || ''));

    /** When the page saved annotations in the last minute (ms), for ANNOTATIONS_PER_MINUTE. */
    let annotationSaves: number[] = [];

    /** Request bodies read ahead by the read-only check, so the handler that runs next still gets them. */
    const bodies = new WeakMap<IncomingMessage, Buffer>();

    /**
     * Read-only browsers (entered with mode=readonly: rpf's agent tools by default): reads go through, writes are
     * refused before anything reaches the instance (guard.ts). GETs and HEADs pass only when they're reads rpf knows
     * (readOnlyGetRefusal: a GET can write on ServiceNow, through GlideAjax, `sys_action`, processors or scripted
     * REST). Allowed besides those: AMB (record watch), the batched message and property reads, GraphQL requests
     * whose every operation is a query (parsed, never matched as text), and server calls that only read (initialize,
     * refresh, get). Everything else, Table API writes and `update` actions included, is a 403 rpf_read_only.
     * @param req the request
     * @param url the request URL (path and query)
     * @returns the refusal body, or null when the request may proceed
     */
    async function readOnlyRefusal(req: IncomingMessage, url: URL): Promise<Record<string, unknown> | null> {
        if (!isReadOnlyBrowser(req)) return null;
        const path = url.pathname;
        const method = String(req.method || 'GET');
        const refuse = (why: string) => ({
            error: { status: 403, code: 'rpf_read_only', message: `rpf dev read-only browser: ${why}` },
        });
        if (method === 'GET' || method === 'HEAD') {
            const why = readOnlyGetRefusal(path, url.searchParams, proxied(path));
            return why ? refuse(why) : null;
        }
        if (path === '/amb' || path === '/__rpf/server/initialize' || path === '/__rpf/lib/refresh') return null;
        if (path === '/api/x_312987_portal/rp/messages' || path === '/api/x_312987_portal/rp/properties') return null;
        const body = await readBody(req);
        bodies.set(req, body);
        if (path === '/api/now/graphql') {
            const why = graphqlRequestRefusal(method, url.searchParams, body);
            return why ? refuse(why) : null;
        }
        if (path.startsWith('/__rpf/server/execute/')) {
            let action = '';
            try {
                action = String(JSON.parse(body.toString('utf8') || '{}').action || '');
            } catch {
                action = '';
            }
            return action === 'get' || action === 'initialize'
                ? null
                : refuse(`the server action "${action || '?'}" may write (only initialize, refresh and get run)`);
        }
        return refuse(`${method} ${path} is a write`);
    }

    /**
     * The read-only check plus the optional approval hook: a write a read-only browser makes is handed to
     * `onBrowserWrite` (Forge parks it until the user answers); without the hook, or when it returns null, the
     * read-only refusal stands.
     * @param req the request
     * @param url the request URL (path and query)
     * @returns the refusal body, or null when the request may proceed
     */
    async function writeRefusal(req: IncomingMessage, url: URL): Promise<Record<string, unknown> | null> {
        const path = url.pathname;
        const refused = await readOnlyRefusal(req, url);
        if (!refused || !o.onBrowserWrite) return refused;
        const body = bodies.get(req);
        let json: any = null;
        try {
            json = body && body.length ? JSON.parse(body.toString('utf8')) : null;
        } catch {
            json = null;
        }
        const table = /^\/api\/now\/(?:v\d+\/)?table\/([a-z0-9_]+)(?:\/([0-9a-f]{32}))?/.exec(path);
        const write: BrowserWrite = {
            method: String(req.method || ''),
            path,
            ...(table ? { table: table[1], ...(table[2] ? { sysId: table[2] } : {}) } : {}),
            ...(json && typeof json === 'object' && !Array.isArray(json)
                ? { fields: Object.keys(json).slice(0, 40) }
                : {}),
            ...(path.startsWith('/__rpf/server/execute/') && json?.action ? { action: String(json.action) } : {}),
            reason: String((refused as any).error?.message || ''),
        };
        let decision: boolean | null = null;
        try {
            decision = await o.onBrowserWrite(write);
        } catch {
            decision = null;
        }
        if (decision === true) return null;
        if (decision === false)
            return {
                error: { status: 403, code: 'rpf_write_declined', message: 'rpf dev: the user declined this write' },
            };
        return refused;
    }

    /** Forwards one request to the instance with the session. */
    async function proxy(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
        const t = Date.now();
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (!DROP_REQ.has(k) && typeof v === 'string') headers[k] = v;
        const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
        const body = hasBody ? await readBody(req) : undefined;
        const up = await upstream(path, { method: req.method, headers, body });
        const out: Record<string, string> = {};
        up.headers.forEach((v, k) => {
            if (!DROP_RES.has(k)) out[k] = v;
        });
        // The instance's own CSP was dropped above: a document it serves (HTML, SVG, XML, or untyped) renders on this
        // origin sandboxed, never as this origin (guard.ts, T2).
        if (isDocumentType(up.headers.get('content-type'))) out['content-security-policy'] = PROXIED_DOCUMENT_CSP;
        const buf = Buffer.from(await up.arrayBuffer());
        stats.proxied++;
        stats.proxyMs.push(Date.now() - t);
        res.writeHead(up.status, out);
        res.end(buf);
    }

    /** Route params of a portal-relative page path against the local routes (the most specific wins). */
    function routeParamsOf(page: string): Record<string, string> {
        const target = page === '' ? structure.home : page;
        let best: { score: number; params: Record<string, string> } | null = null;
        for (const p of structure.pages) {
            const m = matchRoute(p.route, String(target || ''));
            if (m && (!best || m.score > best.score)) best = m;
        }
        return best ? best.params : {};
    }

    /** What the dev host says an instance runs: { id, uid, options } (sent only to rpf, never upstream). */
    type Meta = { id?: string; uid?: string; options?: Record<string, unknown> };

    /** A ForgeError (or anything thrown) as an instance-shaped error. */
    const errorOf = (e: any): StageError => ({
        status: (e && e.status) || 502,
        code: (e && e.code) || 'rpf_dev',
        message: String((e && e.message) || e),
        details: e && e.details,
    });

    /**
     * Should this instance run staged? Its placement isn't on the instance (local id), or its component's
     * server.js differs from the instance's / has no record there.
     */
    async function stagedFor(rootId: string, uid: string): Promise<boolean> {
        if (!uid) return false;
        if (!rootId || rootId.startsWith('local:')) return true;
        return staging.changed(uid);
    }

    /** The components a request's embed path names (outermost first), as uids. */
    const pathOf = (i: any): string[] =>
        Array.isArray(i && i.path) ? i.path.map((u: unknown) => String(u).replace(/^components:/, '')) : [];

    /**
     * Staged initialize for some instances: one stage per component, then one rp_forge/dev/initialize batch.
     * @returns instance id → InstanceResult-shaped answer
     */
    async function stagedInitialize(
        entries: { id: string; uid: string; options: Record<string, unknown>; embed?: any }[],
        body: any
    ): Promise<Record<string, unknown>> {
        const out: Record<string, unknown> = {};
        const runs: Record<string, unknown>[] = [];
        for (const e of entries) {
            const s = await staging.stage(e.uid);
            if (!s.ok) {
                out[e.id] = { ok: false, error: s.error };
                continue;
            }
            const run: Record<string, unknown> = { id: e.id, stageId: s.stageId, options: e.options };
            if (e.embed) run.embed = e.embed;
            runs.push(run);
        }
        if (!runs.length) return out;
        // Ids go out in the instance's id alphabet (a keyless local placement's `#n` isn't in it) and come back
        // under their own names.
        const alias = new WireIds();
        for (const run of runs) run.id = alias.out(String(run.id));
        try {
            const r: any = await o.client.post('/dev/initialize', {
                portal: structure.slug,
                page: body.page,
                params: routeParamsOf(String(body.page || '')),
                context: body.context,
                instances: runs,
            });
            Object.assign(out, alias.back((r && r.instances) || {}));
            // An id the instance left out of its answer was skipped (it refuses ids it can't take): say that,
            // instead of the dev host's generic "initialize failed".
            for (const run of runs) {
                const id = alias.original(String(run.id));
                if (!(id in out))
                    out[id] = {
                        ok: false,
                        error: {
                            status: 502,
                            code: 'dev_skipped',
                            message: `The instance skipped this instance id (${id}): it returned no result for it`,
                        },
                    };
            }
        } catch (e: any) {
            for (const run of runs) out[alias.original(String(run.id))] = { ok: false, error: errorOf(e) };
        }
        return out;
    }

    /** /__rpf/server/*: on-load and action calls, routed to the real runtime routes or to staged runs (D5). */
    async function serverCall(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const json = (status: number, v: unknown) => send(res, status, JSON.stringify(v), MIME['.json']);
        const metaOf = (id: string): Meta => (body.meta && typeof body.meta === 'object' ? body.meta[id] || {} : {});
        if (path === '/__rpf/server/initialize') {
            const real: any[] = [];
            const staged: { id: string; uid: string; options: Record<string, unknown>; embed?: any }[] = [];
            for (const i of body.instances || []) {
                const isEmbed = typeof i !== 'string';
                const id = isEmbed ? String(i.id) : String(i);
                const rootId = isEmbed ? String(i.placement || '') : id;
                const m = metaOf(id);
                const uid = String(m.uid || (isEmbed ? pathOf(i).slice(-1)[0] || '' : ''));
                if (await stagedFor(rootId, uid))
                    staged.push({
                        id,
                        uid,
                        options: m.options || (isEmbed && i.options) || {},
                        embed: isEmbed ? { root: rootId, path: pathOf(i), keys: i.keys || [] } : undefined,
                    });
                else real.push(i);
            }
            const out: Record<string, unknown> = {};
            if (real.length) {
                const tUp = Date.now();
                const up = await upstream('/api/x_312987_portal/rp/instances/initialize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: JSON.stringify({
                        portal: structure.slug,
                        page: body.page,
                        instances: real,
                        context: body.context,
                    }),
                });
                const j: any = await up.json().catch(() => null);
                if (process.env.RPF_DEBUG)
                    o.log(`initialize ${real.length} instance(s) page=${body.page}: ${Date.now() - tUp} ms upstream`);
                const data = j && j.result ? j.result.data || j.result : null;
                if (!up.ok || !data)
                    for (const i of real) {
                        const id = typeof i === 'string' ? i : i.id;
                        out[id] = {
                            ok: false,
                            error: (j && j.result && j.result.error) || {
                                status: up.status,
                                code: 'http_' + up.status,
                                message: 'initialize failed',
                            },
                        };
                    }
                else {
                    Object.assign(out, data.instances || {});
                    for (const i of real) {
                        const id = typeof i === 'string' ? i : i.id;
                        if (!(id in out))
                            out[id] = {
                                ok: false,
                                error: {
                                    status: 502,
                                    code: 'dev_skipped',
                                    message: `The instance returned no result for this instance id (${id})`,
                                },
                            };
                    }
                }
                // An embed the deployed parent build doesn't import is a 404 on the instance: a new import in a
                // workspace component. Its server side runs staged instead (the leaf's own script).
                for (const i of real) {
                    if (typeof i === 'string') continue;
                    const r: any = out[i.id];
                    if (!r || r.ok || !r.error || r.error.status !== 404) continue;
                    const m = metaOf(String(i.id));
                    const uid = String(m.uid || pathOf(i).slice(-1)[0] || '');
                    if (!uid) continue;
                    staged.push({
                        id: String(i.id),
                        uid,
                        options: m.options || i.options || {},
                        embed: { root: String(i.placement || ''), path: pathOf(i), keys: i.keys || [] },
                    });
                }
            }
            if (staged.length) Object.assign(out, await stagedInitialize(staged, body));
            return json(200, { instances: out });
        }
        const m = /^\/__rpf\/server\/execute\/(.+)$/.exec(path);
        if (m) {
            const target = decodeURIComponent(m[1]);
            const meta: Meta = body.meta && typeof body.meta === 'object' ? body.meta : {};
            const uid = String(meta.uid || (body.embed ? pathOf(body.embed).slice(-1)[0] || '' : ''));
            const forward = { ...body, portal: structure.slug };
            delete forward.meta;
            /** One staged run of this call (stage, then rp_forge/dev/execute), answered in the real route's envelope. */
            const runStaged = async () => {
                const s = await staging.stage(uid);
                if (!s.ok) return json(s.error.status, { result: { error: s.error, meta: {} } });
                try {
                    const r: any = await o.client.post('/dev/execute', {
                        stageId: s.stageId,
                        portal: structure.slug,
                        page: body.page,
                        params: routeParamsOf(String(body.page || '')),
                        action: body.action,
                        input: body.input,
                        context: body.context,
                        options: meta.options || (body.embed && body.embed.options) || {},
                        // The same wire name the instance's initialize got (WireIds), so both runs agree.
                        instanceId: wireId(String(meta.id || target)),
                        embed: body.embed
                            ? { root: target, path: pathOf(body.embed), keys: body.embed.keys || [] }
                            : undefined,
                    });
                    return json(200, {
                        result: {
                            data: r.data,
                            options: r.options,
                            meta: { messages: r.messages, deps: r.deps, cache: r.cache, staged: r.stageId },
                        },
                    });
                } catch (e: any) {
                    const err = errorOf(e);
                    return json(err.status, { result: { error: err, meta: {} } });
                }
            };
            if (await stagedFor(target, uid)) return runStaged();
            const up = await upstream(`/api/x_312987_portal/rp/instances/${encodeURIComponent(target)}/execute`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(forward),
            });
            const text = await up.text();
            // An embed the deployed parent doesn't import (404): run the leaf staged, as initialize does.
            if (up.status === 404 && body.embed && uid) return runStaged();
            return send(res, up.status, text, MIME['.json']);
        }
        return json(404, { error: { status: 404, code: 'not_found', message: path } });
    }

    /** The page shell (same path shape as UI Builder's site page). */
    function shellHtml(): string {
        return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(structure.name)} | rpf dev</title>
<link rel="icon" href="data:,">
<script type="module" src="/__rpf/host/boot.js"></script>
</head><body style="margin:0"><rp-dev-portal style="display:block;height:100vh"></rp-dev-portal></body></html>`;
    }

    /** The stage chrome page (component workspaces): the dev host's stage entry around a frame of the portal. */
    function stageHtml(): string {
        return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stage | rpf dev</title>
<link rel="icon" href="data:,">
<script type="module" src="/__rpf/host/stage.js"></script>
</head><body><div id="rpf-stage"></div></body></html>`;
    }

    /** Rebuilds the stage portal (component or state changed) and tells the frame. */
    async function applyStage(): Promise<void> {
        structure = await stageStructureNow();
        await compileClosure(structure.components);
        theme = await readTheme();
        await feedSheet();
        gen++;
        emit({ type: 'structure', gen });
        emit({ type: 'problems', problems: problems() });
    }

    /** GET /__rpf/stage/info: the components, the current one's state, the slug the frame renders under. */
    async function stageInfo(): Promise<StageInfo> {
        const server = await staging.availability().catch(() => null);
        return {
            slug: structure.slug,
            current: stageUid,
            components: Array.from(wsComponents.values())
                .sort((a, b) => a.uniqueId.localeCompare(b.uniqueId))
                .map((c) => ({
                    uniqueId: c.uniqueId,
                    name: c.name,
                    kind: c.kind,
                    serverMode: c.serverMode,
                    defaults: c.defaults,
                    optionsSchema: c.optionsSchema,
                })),
            state: stateOf(stageFile, stageUid),
            server: server ? { available: !!server.available, message: server.message } : { available: false },
            instance: o.config.instance,
        };
    }

    /** The stage's own routes ('' handled → true). */
    async function stageRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
        const path = url.pathname;
        if (path === '/__rpf/stage') {
            send(res, 200, stageHtml(), MIME['.html'], { 'Content-Security-Policy': csp });
            return true;
        }
        if (path === '/__rpf/stage/info') {
            const asked = url.searchParams.get('c') || '';
            if (asked && asked !== stageUid && wsComponents.has(asked)) {
                stageFile.current = asked;
                await writeStageFile(o.dir, stageFile);
                await (rebuilding = rebuilding.then(applyStage));
            }
            send(res, 200, JSON.stringify(await stageInfo()), MIME['.json']);
            return true;
        }
        if (path === '/__rpf/stage/state' && req.method === 'PUT') {
            let body: any = null;
            try {
                body = JSON.parse((await readBody(req)).toString('utf8') || 'null');
            } catch {
                body = null;
            }
            const uid = body && typeof body.component === 'string' ? body.component : '';
            if (!uid || !wsComponents.has(uid)) {
                send(res, 400, JSON.stringify({ error: `No component "${uid}" in this workspace` }), MIME['.json']);
                return true;
            }
            stageFile.components[uid] = cleanStageState(body.state);
            stageFile.current = uid;
            await writeStageFile(o.dir, stageFile);
            await (rebuilding = rebuilding.then(applyStage));
            send(res, 200, JSON.stringify({ slug: structure.slug, gen }), MIME['.json']);
            return true;
        }
        if (path === '/__rpf/stage/portals') {
            send(res, 200, JSON.stringify(await stagePortals()), MIME['.json']);
            return true;
        }
        if (path === '/__rpf/stage/themes') {
            const r: any = await o.client.get('/themes');
            const list = (Array.isArray(r) ? r : (r && r.themes) || []).filter((t: any) => t && t.active !== false);
            send(
                res,
                200,
                JSON.stringify(list.map((t: any) => ({ key: String(t.key), name: String(t.name || t.key) }))),
                MIME['.json']
            );
            return true;
        }
        return false;
    }

    const server = createServer(async (req, res) => {
        try {
            const host = String(req.headers.host || '');
            if (!hosts.has(host)) return send(res, 403, 'rpf dev: wrong Host');
            const url = new URL(req.url || '/', `http://${host}`);
            const path = url.pathname;
            if (path === '/__rpf/enter') {
                const k = url.searchParams.get('k') || '';
                if (k.length !== secret.length || !timingSafeEqual(Buffer.from(k), secretBuf))
                    return send(res, 403, 'rpf dev: bad key');
                // `to` may only be a path on this server (never an open redirect).
                const asked = url.searchParams.get('to') || '';
                const to = /^\/(?!\/)[^\\]*$/.test(asked)
                    ? asked
                    : stageMode
                      ? '/__rpf/stage'
                      : `/x/312987/portal/site/${encodeURIComponent(structure.slug)}`;
                res.writeHead(302, {
                    // mode=readonly (agents' browsers): rpf refuses this browser's writes (readOnlyRefusal).
                    'Set-Cookie': [
                        `rpf_run=${secret}; HttpOnly; SameSite=Strict; Path=/`,
                        url.searchParams.get('mode') === 'readonly'
                            ? 'rpf_ro=1; HttpOnly; SameSite=Strict; Path=/'
                            : 'rpf_ro=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
                    ] as any,
                    Location: to,
                    'Cache-Control': 'no-store',
                });
                return res.end();
            }
            if (!authorized(req))
                return send(
                    res,
                    403,
                    '<!doctype html><meta charset="utf-8"><title>rpf dev</title><body style="font:15px system-ui;max-width:640px;margin:60px auto;line-height:1.5"><h2>rpf dev: this browser has no run key</h2><p>This local preview only opens through the link <code>rpf dev</code> printed in its terminal (it carries a key, so other websites cannot use your instance session through it).</p><p>Open that link, or run <code>rpf dev --open</code> to launch the browser with it. The key is kept per workspace, so the link keeps working across restarts.</p></body>',
                    MIME['.html']
                );
            const origin = req.headers.origin;
            if (
                req.method !== 'GET' &&
                req.method !== 'HEAD' &&
                origin &&
                !hosts.has(origin.replace(/^https?:\/\//, ''))
            )
                return send(res, 403, 'rpf dev: cross-origin request refused');

            if (path.startsWith('/x/312987/portal/site/')) {
                // One workspace = one portal: another portal's URL gets a clear page, never this portal rendered
                // under that URL.
                const asked = decodeURIComponent(path.slice('/x/312987/portal/site/'.length).split('/')[0] || '');
                // The stage renders under whichever portal slug its theme came from: any slug opens it.
                if (asked && asked !== structure.slug && !stageMode)
                    return send(
                        res,
                        404,
                        `<!doctype html><meta charset="utf-8"><title>rpf dev</title><body style="font:15px system-ui;max-width:640px;margin:60px auto;line-height:1.5"><h2>rpf dev: this server serves "${escapeHtml(structure.slug)}"</h2><p>The portal <code>${escapeHtml(asked)}</code> isn't in this workspace (${escapeHtml(structure.name)}). Each <code>rpf dev</code> server previews its own workspace's portal: run <code>rpf dev</code> in the workspace of <code>${escapeHtml(asked)}</code>, or <code>rpf pull</code> it into one first.</p><p><a href="/x/312987/portal/site/${encodeURIComponent(structure.slug)}">Open ${escapeHtml(structure.name)}</a></p></body>`,
                        MIME['.html']
                    );
                return send(res, 200, shellHtml(), MIME['.html'], { 'Content-Security-Policy': csp });
            }
            if (stageMode && path.startsWith('/__rpf/stage') && (await stageRoute(req, res, url))) return;
            if (path === '/__rpf/api/boot')
                return send(res, 200, JSON.stringify(bootJson(isReadOnlyBrowser(req))), MIME['.json']);
            if (path === '/__rpf/events') {
                res.writeHead(200, {
                    'Content-Type': 'text/event-stream',
                    'Cache-Control': 'no-store',
                    Connection: 'keep-alive',
                });
                res.write(`data: ${JSON.stringify({ type: 'problems', problems: problems() })}\n\n`);
                clients.add(res);
                req.on('close', () => clients.delete(res));
                return;
            }
            if (path === '/__rpf/status')
                return send(
                    res,
                    200,
                    JSON.stringify({
                        ...statsJson(),
                        staging: await staging.summary(),
                        // The instance's own answer (GET rp_forge/dev/status), so agents check instead of guessing
                        // why a server script didn't run. ?fresh=1 reads it again.
                        instance: {
                            serverScriptPreview: await staging.instanceStatus(url.searchParams.get('fresh') === '1'),
                        },
                        problems: problems(),
                        stage: stageMode
                            ? { url: '/__rpf/stage', component: stageUid, slug: structure.slug }
                            : undefined,
                    }),
                    MIME['.json']
                );
            const c = /^\/__rpf\/c\/(\d+)\/([a-z][a-z0-9_-]*)\/([a-z][a-z0-9-]*)\.js$/.exec(path);
            if (c) {
                const uid = `${c[2]}/${c[3]}`;
                let r = compiled.get(uid);
                if (!r) {
                    await compileClosure([uid]);
                    r = compiled.get(uid);
                    if (r && (await feedSheet())) emit({ type: 'css', gen, changed: [uid] });
                }
                if (!r)
                    return send(
                        res,
                        404,
                        `export const deps = []; export const css = ''; export function factory() { throw new Error(${JSON.stringify(`rpf dev: ${uid}: ${missing.get(uid) || 'not found'}`)}); }`,
                        MIME['.js']
                    );
                if (!r.ok) {
                    const msg = r.errors
                        .map((e) => `${e.file || ''}${e.line ? ':' + e.line : ''} ${e.message}`)
                        .join('\n');
                    return send(
                        res,
                        200,
                        `export const deps = []; export const css = ''; export function factory() { throw new Error(${JSON.stringify(`Compile error in ${uid}:\n${msg}`)}); }`,
                        MIME['.js']
                    );
                }
                return send(res, 200, r.module, MIME['.js']);
            }
            if (/^\/__rpf\/sheet\//.test(path)) return send(res, 200, await sheet.text(), MIME['.css']);
            const fm = /^\/__rpf\/fonts\/([a-z0-9-]{2,40})\.js$/.exec(path);
            if (fm)
                return send(res, 200, await fontModule(fm[1]), MIME['.js'], {
                    'Cache-Control': 'private, max-age=86400',
                });
            if (path === '/__rpf/framework.css') return send(res, 200, await framework.text(), MIME['.css']);
            if (path.startsWith('/__rpf/host/')) {
                const rel = normalize(decodeURIComponent(path.slice('/__rpf/host/'.length)));
                const abs = join(assets, rel);
                if (relative(assets, abs).startsWith('..') || !existsSync(abs)) return send(res, 404, 'not found');
                return send(res, 200, readFileSync(abs), MIME[extname(abs)] || 'application/octet-stream', {
                    'Cache-Control': 'no-cache',
                });
            }
            // Preview annotations from this page without Forge (the dock's Annotate): saved to the workspace's
            // .forge/annotations/ for `rpf annotations` and the MCP's annotation_read. A local file, no instance write,
            // so it's answered here and not by writeRefusal, which would ask the user to approve it as one. A read-only
            // browser saves nothing, and a page saves at a person's pace.
            if (path === '/__rpf/annotations' && req.method === 'POST') {
                const refuse = (status: number, error: string) =>
                    send(res, status, JSON.stringify({ error }), MIME['.json']);
                if (isReadOnlyBrowser(req))
                    return refuse(
                        403,
                        'annotations are off in the read-only preview. Annotate in your own browser tab or in Forge.'
                    );
                const minuteAgo = Date.now() - 60_000;
                annotationSaves = annotationSaves.filter((t) => t > minuteAgo);
                if (annotationSaves.length >= ANNOTATIONS_PER_MINUTE)
                    return refuse(429, 'too many annotations in a minute. Try again shortly.');
                annotationSaves.push(Date.now());
                let body: unknown = null;
                try {
                    body = JSON.parse((await readBody(req)).toString('utf8') || 'null');
                } catch {
                    body = null;
                }
                try {
                    const a = saveAnnotation(o.dir, body, 'page');
                    o.log(`annotation saved: ${a.id}`);
                    return send(res, 200, JSON.stringify({ id: a.id }), MIME['.json']);
                } catch (e: any) {
                    return send(res, 400, JSON.stringify({ error: String(e?.message || e) }), MIME['.json']);
                }
            }
            const refused = await writeRefusal(req, url);
            if (refused) return send(res, 403, JSON.stringify(refused), MIME['.json']);
            if (path.startsWith('/__rpf/server/')) return await serverCall(req, res, path);
            if (path === '/__rpf/lib/refresh' && req.method === 'POST') {
                library.reset();
                staging.reset();
                await compileClosure(structure.components, true);
                await feedSheet();
                gen++;
                emit({ type: 'remount', gen, changed: [], ms: 0 });
                return send(res, 200, '{"ok":true}', MIME['.json']);
            }
            if (proxied(path)) return await proxy(req, res, path + url.search);
            return send(res, 404, 'rpf dev: not found');
        } catch (e: any) {
            stats.errors++;
            o.log(`error: ${req.method} ${String(req.url).split('?')[0]}: ${e && e.message}`);
            if (!res.headersSent)
                send(
                    res,
                    502,
                    JSON.stringify({ error: { status: 502, code: 'rpf_dev', message: String(e && e.message) } }),
                    MIME['.json']
                );
            else res.end();
        }
    });
    phase({ step: 'listen' });
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));

    function statsJson(): Record<string, unknown> {
        return {
            gen,
            slug: structure.slug,
            name: structure.name,
            onInstance,
            components: compiled.size,
            missing: Array.from(missing.keys()),
            sheetCandidates: sheet.size,
            proxied: stats.proxied,
            proxyMsMean: mean(stats.proxyMs),
            compiles: stats.compiles,
            compileMsMean: mean(stats.compileMs),
            errors: stats.errors,
            session: session.mode,
        };
    }

    const url = `http://127.0.0.1:${port}`;
    // For agents and rpf's own tools (rpf preview, the MCP dev tools): where this run is and how to enter it.
    // Owner-only, removed on a clean exit; a stale file is detected by its pid.
    const sessionFile = join(forgeDir, 'dev', 'session.json');
    try {
        const info = {
            url,
            enterUrl: `${url}/__rpf/enter?k=${secret}`,
            slug: structure.slug,
            pid: process.pid,
            startedAt: new Date().toISOString(),
        };
        writeFileSync(sessionFile, JSON.stringify(info, null, 2), { mode: 0o600 });
    } catch {
        // Agents then fall back to run.json (key + port).
    }
    o.log(`ready in ${Date.now() - t0} ms`);
    // In the background: which workspace server scripts differ from the instance, and whether staging is available.
    void staging
        .preflight()
        .then(async (list) => {
            if (!list.length) return;
            const a = await staging.availability();
            o.log(
                `server.js not on the instance: ${list.join(', ')} (${a.available ? 'run staged' : 'staging unavailable: ' + (a.message || a.code)})`
            );
        })
        .catch((e) => o.log(`staging preflight failed: ${e && e.message}`));
    return {
        url,
        enterUrl: `${url}/__rpf/enter?k=${secret}`,
        stats: statsJson,
        async close() {
            if (watcher) watcher.close();
            rmSync(sessionFile, { force: true });
            closing.abort();
            for (const c of clients) c.end();
            await closeServer(server);
        },
    };
}

/** How long close() lets requests in flight finish before it cuts every connection. */
export const CLOSE_GRACE_MS = 500;

/**
 * Stops listening and resolves once the server is closed, without waiting on the browsers: server.close() alone waits
 * for every open connection, and a preview keeps some open forever (keep-alive sockets in the browser's pool, the
 * live-reload stream, a long poll), which held the in-app update at "updating". Idle connections close at once,
 * the rest after CLOSE_GRACE_MS.
 * @param server the dev server's http server
 */
export function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
    return new Promise<void>((r) => {
        const cut = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE_MS);
        cut.unref();
        server.close(() => {
            clearTimeout(cut);
            r();
        });
        server.closeIdleConnections();
    });
}

/** Annotations a page may save per minute: more than anyone writes, far fewer than a script would. */
const ANNOTATIONS_PER_MINUTE = 20;

/**
 * The page's CSP: everything from this origin; blob: for workers some libraries create; inline styles for the kit;
 * 'unsafe-eval' because record forms run the platform's client scripts with new Function, as the instance's own CSP
 * allows.
 */
const CSP =
    "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'";

function escapeHtml(s: string): string {
    return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

/**
 * The signed-in user when no portal bootstrap is available: sys_user by user name (or the session's own row) plus
 * the names of its roles. ACLs apply; a user who can't read sys_user_has_role gets no roles (and a warning).
 */
async function userFromTable(get: (path: string) => Promise<any>, userName: string): Promise<DevUser> {
    const q = userName ? `user_name=${userName}` : 'sys_id=javascript:gs.getUserID()';
    const rows = await get(
        `/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=sys_id,user_name,name,first_name,last_name,email,title,time_zone,preferred_language&sysparm_query=${encodeURIComponent(q)}`
    );
    const u = (Array.isArray(rows) && rows[0]) || {};
    const roleRows = u.sys_id
        ? await get(
              `/api/now/table/sys_user_has_role?sysparm_limit=1000&sysparm_fields=role.name&sysparm_query=${encodeURIComponent(`user=${u.sys_id}^state=active`)}`
          )
        : [];
    const roles = Array.from(
        new Set((Array.isArray(roleRows) ? roleRows : []).map((r: any) => r['role.name']).filter(Boolean))
    ) as string[];
    return {
        sysId: u.sys_id || '',
        userName: u.user_name || userName,
        name: u.name || userName,
        firstName: u.first_name || '',
        lastName: u.last_name || '',
        email: u.email || '',
        title: u.title || '',
        avatar: null,
        roles,
        timeZone: u.time_zone || '',
        language: u.preferred_language || 'en',
        isImpersonating: false,
    };
}

/**
 * One route pattern against a portal-relative path (the dev host's own matcher, runtime/host.ts): a score (static
 * 100, param 10, splat 1) and the params, or null.
 * @param pattern the page route ('opportunity/:id')
 * @param path the path ('opportunity/abc')
 */
function matchRoute(pattern: string, path: string): { score: number; params: Record<string, string> } | null {
    if (pattern === '') return path === '' ? { score: 1000, params: {} } : null;
    const ps = pattern.split('/');
    const segs = path === '' ? [] : path.split('/');
    const params: Record<string, string> = {};
    let score = 0;
    for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p === '*') {
            params['*'] = segs.slice(i).join('/');
            return { score: score + 1, params };
        }
        if (i >= segs.length) return null;
        if (p.startsWith(':')) {
            params[p.slice(1)] = segs[i];
            score += 10;
        } else if (p === segs[i]) score += 100;
        else return null;
    }
    return segs.length === ps.length ? { score, params } : null;
}
