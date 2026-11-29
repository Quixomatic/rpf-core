import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ForgeClient } from '../client.ts';
import { samePrettier } from '../workspace/layout.ts';
import type { DevProblem } from '../../../dev-host/src/protocol.ts';
import type { Library } from './library.ts';
import type { WorkspaceComponent } from './structure.ts';

/**
 * Server script staging for `rpf dev` (.plans/rpf-dev-and-forge.md §8, D5). A component whose server.js differs
 * from the instance's (or that has no record there yet) runs through the instance's staging table: rpf stages the
 * local script (`POST rp_forge/dev/stage`), then sends that component's server calls to `rp_forge/dev/initialize |
 * execute` with the stage id. Unchanged components keep using the real `rp/instances/*` routes.
 *
 * When staging is off or refused (property, production, rights), each affected component gets one notice in the
 * dev host's problems overlay instead of failing silently.
 */

/** A server call error in the instance's shape. */
export interface StageError {
    status: number;
    code: string;
    message: string;
    details?: unknown;
}

export type StageAnswer = { ok: true; stageId: string; hash: string } | { ok: false; error: StageError };

interface Availability {
    available: boolean;
    code?: string;
    message?: string;
    /** The instance's x_312987_portal.dev.server_script_preview property ({ name, value }), when it answered. */
    property?: unknown;
    /** The instance's production verdict, when it answered. */
    production?: unknown;
    /** When rpf read it (ISO). */
    checkedAt?: string;
}

export interface StagingOptions {
    client: ForgeClient;
    /** The workspace's application (new components are staged into it). */
    app: { id: string; scope: string } | null;
    /** The workspace's component folders (re-read by the server after edits). */
    workspace: () => Map<string, WorkspaceComponent>;
    library: Library;
    log: (line: string) => void;
    /** Called when the problems change (the server pushes them to the page). */
    onProblems: () => void;
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export class Staging {
    private status: Availability | null = null;
    /** When the status was read: "unavailable" is re-read after 15 s (an admin may turn the property on), "available" after 5 min. */
    private statusAt = 0;
    private statusLoad: Promise<Availability> | null = null;
    /** uid → the instance's server.js ('' none, null = no component record). */
    private remote = new Map<string, Promise<string | null>>();
    /** uid → the current stage (by local script hash). */
    private stages = new Map<string, { hash: string; answer: Promise<StageAnswer> }>();
    /** uid → notice shown in the overlay. */
    private notices = new Map<string, DevProblem>();

    constructor(private o: StagingOptions) {}

    /** GET rp_forge/dev/status, cached (15 s while unavailable, 5 min while available; reset() asks again). */
    availability(): Promise<Availability> {
        if (this.status) {
            const ttl = this.status.available ? 300_000 : 15_000;
            if (Date.now() - this.statusAt < ttl) return Promise.resolve(this.status);
            this.status = null;
            this.statusLoad = null;
        }
        if (!this.statusLoad)
            this.statusLoad = this.o.client
                .get('/dev/status')
                .then(
                    (s: any): Availability => ({
                        available: !!s.available,
                        code: s.code,
                        message: s.message,
                        property: s.property,
                        production: s.production,
                    })
                )
                .catch((e: any) => ({
                    available: false,
                    code: e && e.code === 'not_found' ? 'dev_preview_missing' : (e && e.code) || 'dev_status_failed',
                    message:
                        e && (e.status === 404 || e.code === 'not_found')
                            ? "this instance's React Portal has no server script staging yet (update React Portal)"
                            : String((e && e.message) || e),
                }))
                .then((s: Availability) => {
                    this.statusAt = Date.now();
                    return (this.status = { ...s, checkedAt: new Date(this.statusAt).toISOString() });
                });
        return this.statusLoad;
    }

    /**
     * What the instance says about server script preview (GET rp_forge/dev/status), for dev_status: available,
     * the reason when not (code, message), the property and the production verdict, and when it was read.
     * @param fresh read it again instead of using the cached answer
     * @returns the instance's answer (or why it couldn't be read)
     */
    async instanceStatus(fresh = false): Promise<Availability> {
        if (fresh) {
            this.status = null;
            this.statusLoad = null;
        }
        return this.availability();
    }

    /** Forget instance scripts, stages and the status (`r` / library refresh). */
    reset(): void {
        this.status = null;
        this.statusLoad = null;
        this.remote.clear();
        this.stages.clear();
        this.notices.clear();
    }

    /** Overlay notices about server scripts that can't run. */
    problems(): DevProblem[] {
        return Array.from(this.notices.values());
    }

    private notice(uid: string, message: string | null): void {
        const had = this.notices.get(uid);
        if (message === null) {
            if (had) {
                this.notices.delete(uid);
                this.o.onProblems();
            }
            return;
        }
        if (had && had.message === message) return;
        this.notices.set(uid, { level: 'warning', component: uid, file: 'server.js', message });
        this.o.onProblems();
    }

    /** The local server.js of a component: the workspace folder, else the library cache (the instance's own). */
    private async localScript(uid: string): Promise<{ script: string; workspace: boolean } | null> {
        const ws = this.o.workspace().get(uid);
        if (ws) {
            const f = join(ws.dir, 'server.js');
            return { script: existsSync(f) ? readFileSync(f, 'utf8') : '', workspace: true };
        }
        try {
            const lib = await this.o.library.ensure(uid);
            const f = join(lib.dir, 'server.js');
            return { script: existsSync(f) ? readFileSync(f, 'utf8') : '', workspace: false };
        } catch {
            return null;
        }
    }

    /** The instance's current server.js of a component (null when it has no record there). */
    private remoteScript(uid: string): Promise<string | null> {
        let p = this.remote.get(uid);
        if (!p) {
            p = this.o.client
                .get('/component/source', { ref: uid, paths: 'server.js' })
                .then((src: any) => {
                    const f = (src.files || []).find((x: any) => x.path === 'server.js');
                    return f && f.content != null ? String(f.content) : '';
                })
                .catch((e: any) => {
                    if (e && (e.status === 404 || e.code === 'not_found')) return null;
                    // Unknown (network, rights): don't cache, treat as unchanged so the real route answers.
                    this.remote.delete(uid);
                    return '\u0000unknown';
                });
            this.remote.set(uid, p);
        }
        return p;
    }

    /**
     * Does this workspace component's server.js need staging? True when the component has no record on the
     * instance, or its local server.js differs from the instance's (compared after Prettier, as pull writes it).
     * Library components never do (their files are the instance's).
     */
    async changed(uid: string): Promise<boolean> {
        const ws = this.o.workspace().get(uid);
        if (!ws || ws.serverMode === 'none') return false;
        const local = await this.localScript(uid);
        if (!local) return false;
        const remote = await this.remoteScript(uid);
        if (remote === '\u0000unknown') return false;
        if (remote === null) return true;
        if (remote === local.script) return false;
        return !(await samePrettier('server.js', local.script, remote));
    }

    /**
     * The current stage of a component's local server.js: staged once per content (a save re-stages), concurrent
     * callers share one request. Failures become an overlay notice and an instance-shaped error.
     */
    /**
     * What runs staged right now, for the diagnostics dock and agents: per component the script hash and the
     * stage outcome (stage ids stay server-side), plus whether staging is available.
     * @returns { available, components: [{ uid, hash, ok, code? }] }
     */
    async summary(): Promise<{
        available: boolean | null;
        message?: string;
        components: { uid: string; hash: string; ok: boolean | null; code?: string }[];
    }> {
        const components = await Promise.all(
            Array.from(this.stages.entries()).map(async ([uid, s]) => {
                // A stage still in flight reports ok: null instead of holding the status request up.
                const a = await Promise.race([s.answer, new Promise<null>((r) => setTimeout(() => r(null), 50))]);
                return {
                    uid,
                    hash: s.hash.slice(0, 12),
                    ok: a ? a.ok : null,
                    code: a && !a.ok ? a.error.code : undefined,
                };
            })
        );
        return {
            available: this.status ? this.status.available : null,
            message: this.status && !this.status.available ? this.status.message || this.status.code : undefined,
            components,
        };
    }

    async stage(uid: string): Promise<StageAnswer> {
        const avail = await this.availability();
        if (!avail.available) {
            const error = {
                status: 409,
                code: 'dev_no_server',
                message: `The server script of ${uid} isn't on the instance and can't run staged: ${avail.message || avail.code}`,
            };
            this.notice(
                uid,
                `server.js isn't on the instance and server script preview is unavailable: ${avail.message || avail.code}`
            );
            return { ok: false, error };
        }
        const local = await this.localScript(uid);
        if (!local) {
            const error = { status: 404, code: 'dev_no_server', message: `${uid}: no local server.js` };
            return { ok: false, error };
        }
        const hash = sha(local.script);
        const cur = this.stages.get(uid);
        if (cur && cur.hash === hash) return cur.answer;
        const ws = this.o.workspace().get(uid);
        const body: Record<string, unknown> = {
            component: uid,
            script: local.script,
            meta: { serverMode: ws ? ws.serverMode : undefined, name: ws ? ws.name : undefined },
        };
        // A new workspace component lands in the workspace's app; existing components run in their own app (the
        // instance decides and refuses a mismatch).
        if (local.workspace && this.o.app) body.app = this.o.app.id;
        const answer: Promise<StageAnswer> = this.o.client
            .post('/dev/stage', body)
            .then((r: any) => {
                this.notice(uid, null);
                this.o.log(`staged ${uid} (${String(r.hash).slice(0, 12)}${r.unchanged ? ', unchanged' : ''})`);
                return { ok: true as const, stageId: String(r.stageId), hash: String(r.hash) };
            })
            .catch((e: any) => {
                const error: StageError = {
                    status: (e && e.status) || 502,
                    code: (e && e.code) || 'dev_stage_failed',
                    message: String((e && e.message) || e),
                    details: e && e.details,
                };
                // The instance turned staging off (or is refusing it) since the status was read: read it again next time.
                if (String(error.code).startsWith('dev_preview')) this.status = null;
                const level = e && e.details && Array.isArray(e.details.levelErrors) ? e.details.levelErrors[0] : null;
                this.notice(
                    uid,
                    `server.js couldn't be staged: ${error.message}${level && level.line ? ` (line ${level.line})` : ''}`
                );
                this.stages.delete(uid);
                return { ok: false as const, error };
            });
        this.stages.set(uid, { hash, answer });
        return answer;
    }

    /**
     * A saved server.js: re-stage it when it now differs from the instance (or forget the stage when it matches
     * again). Returns true when the component's instances should re-initialize.
     */
    async saved(uid: string): Promise<boolean> {
        this.remote.delete(uid);
        if (!(await this.changed(uid))) {
            const cur = this.stages.get(uid);
            this.stages.delete(uid);
            this.notice(uid, null);
            // Back to the instance's script: clear the staged copy now instead of leaving it until expiry.
            if (cur)
                void cur.answer
                    .then((a) => (a.ok ? this.o.client.post('/dev/release', { stageId: a.stageId }) : null))
                    .catch(() => {});
            return !!cur;
        }
        // Staged or refused (the refusal is now an overlay notice): either way the instances re-initialize.
        await this.stage(uid);
        return true;
    }

    /** At start: a notice for every changed or new workspace server script when staging is unavailable. */
    async preflight(): Promise<string[]> {
        const out: string[] = [];
        for (const [uid, ws] of this.o.workspace()) {
            if (ws.serverMode === 'none') continue;
            if (await this.changed(uid)) out.push(uid);
        }
        if (out.length) {
            const avail = await this.availability();
            if (!avail.available)
                for (const uid of out)
                    this.notice(
                        uid,
                        `server.js differs from the instance (or is new) and server script preview is unavailable: ${avail.message || avail.code}`
                    );
        }
        return out;
    }
}
