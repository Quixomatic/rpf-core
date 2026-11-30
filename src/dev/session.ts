import type { Config } from '#src/config.ts';
import type { AuthProvider } from '#src/auth.ts';
import { forgeFetch } from '#src/transport.ts';

/**
 * The browsing session `rpf dev` holds on the user's behalf (.plans/rpf-dev-and-forge.md §6.2). The browser never
 * sees instance cookies: they live in this jar, and the proxy adds them (plus X-UserToken = the session's g_ck)
 * to every forwarded request.
 *
 * Minting: one REST call with the profile's own auth header returns the platform's session cookies; a UI page then
 * yields the session's g_ck. Proven for basic auth (v1 spike); bearer / apikey / mTLS go through the same code and
 * fall back to per-request header signing when no g_ck can be read (§6.2 fallback: REST works, AMB doesn't).
 */

export interface DevSession {
    /** Cookie header value for upstream requests ('' in header-signing mode). */
    cookie(): string;
    /** The session's X-UserToken ('' in header-signing mode). */
    token: string;
    /** Extra headers for every upstream request (the profile's auth in header-signing mode). */
    headers(): Promise<Record<string, string>>;
    /** Stores Set-Cookie headers of an upstream response. */
    absorb(res: Response): void;
    /** 'session' = cookie + token; 'header' = per-request auth header (no AMB). */
    mode: 'session' | 'header';
    /** Re-mints after a 401 / login redirect. */
    remint(): Promise<boolean>;
}

/** A tiny cookie jar keyed by name (one instance origin, so no domain/path bookkeeping is needed). */
class Jar {
    private map = new Map<string, string>();
    /** Reads every Set-Cookie of a response; expired / deleted cookies are removed. */
    absorb(res: Response): void {
        const list: string[] = (res.headers as any).getSetCookie ? (res.headers as any).getSetCookie() : [];
        for (const line of list) {
            const first = line.split(';')[0];
            const eq = first.indexOf('=');
            if (eq <= 0) continue;
            const name = first.slice(0, eq).trim();
            const value = first.slice(eq + 1).trim();
            const expired = /max-age=0\b/i.test(line) || /expires=Thu, 01 Jan 1970/i.test(line);
            if (expired || value === '' || value === '""') this.map.delete(name);
            else this.map.set(name, value);
        }
    }
    header(): string {
        return Array.from(this.map.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
    }
    clear(): void {
        this.map.clear();
    }
    get size(): number {
        return this.map.size;
    }
}

/** The g_ck the platform writes into its UI pages (`var g_ck = '…'`), or ''. */
export function readGck(html: string): string {
    const m = /\bg_ck\s*=\s*['"]([0-9a-f]{20,})['"]/i.exec(html);
    return m ? m[1] : '';
}

/**
 * Mints the browsing session.
 * @param config the profile's resolved configuration
 * @param auth the profile's auth provider (headers for the minting call)
 * @param slug the portal slug (its site page carries g_ck; `/navpage.do` is the fallback)
 */
export async function mintSession(config: Config, auth: AuthProvider, slug: string): Promise<DevSession> {
    const jar = new Jar();
    let token = '';
    let mode: 'session' | 'header' = 'header';

    const mint = async (): Promise<boolean> => {
        jar.clear();
        token = '';
        const h = await auth.headers();
        // A REST call with the profile's auth: the platform answers with a fresh session's cookies.
        const r1 = await forgeFetch(
            config.instance + '/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=sys_id',
            { headers: { Accept: 'application/json', ...h }, redirect: 'manual' },
            config
        );
        jar.absorb(r1);
        await r1.body?.cancel().catch(() => {});
        if (!r1.ok || !jar.size) {
            mode = 'header';
            return r1.ok;
        }
        // A UI page of that session carries its g_ck (X-UserToken). navpage.do redirects on newer releases (to a
        // workspace or the app manager), so the Next Experience home is the last fallback; without a slug (reference
        // captures) the site page has none.
        const pages = [
            ...(slug ? [`/x/312987/portal/site/${encodeURIComponent(slug)}`] : []),
            '/navpage.do',
            '/now/nav/ui/home',
        ];
        for (const path of pages) {
            const r2 = await forgeFetch(
                config.instance + path,
                { headers: { Cookie: jar.header(), Accept: 'text/html' }, redirect: 'manual' },
                config
            );
            jar.absorb(r2);
            const html = await r2.text().catch(() => '');
            token = readGck(html);
            if (token) break;
        }
        mode = token ? 'session' : 'header';
        return true;
    };

    await mint();
    return {
        cookie: () => (mode === 'session' ? jar.header() : ''),
        get token() {
            return mode === 'session' ? token : '';
        },
        async headers() {
            return mode === 'session' ? {} : await auth.headers();
        },
        absorb: (res: Response) => {
            if (mode === 'session') jar.absorb(res);
        },
        get mode() {
            return mode;
        },
        remint: mint,
    } as DevSession;
}
