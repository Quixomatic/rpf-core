import type { Config } from './config.ts';
import { createAuth, type AuthProvider } from './auth.ts';
import { ForgeError } from './errors.ts';
import { forgeFetch } from './transport.ts';

export { ForgeError };

/**
 * Thin client for the instance's Forge API (/api/x_312987_portal/rp_forge). Every request carries
 * X-RP-Client (forge-mcp, or rpforge from the CLI, plus X-RP-Client-Version when set), and the instance's one kill
 * switch (x_312987_portal.forge.mcp.enabled) covers every rp_forge route and both clients' Studio API calls. Calls run as the user the configured sign-in resolves to (FORGE_AUTH,
 * auth.ts): their Studio roles apply. The MCP tools and the workspace engine both go through this client.
 */

export const API_BASE = '/api/x_312987_portal/rp_forge';

/** now-sdk query's defaults (@servicenow/sdk-api connector.js QUERY_DEFAULT_LIMIT / QUERY_DEFAULT_TIMEOUT_MS). */
export const TABLE_API_DEFAULT_LIMIT = 100;
export const TABLE_API_TIMEOUT_MS = 30000;

/**
 * The next page's offset from a Table API Link header (`<url…sysparm_offset=20…>;rel="next"`), parsed as now-sdk
 * parses it.
 * @param link the Link header (null when absent)
 * @returns the offset, or null when there is no next page
 */
export function nextOffsetOf(link: string | null): number | null {
    if (!link) return null;
    const m = link.match(/<[^>]*sysparm_offset=(\d+)[^>]*>;\s*rel="next"/);
    if (!m) return null;
    const n = parseInt(m[1]!, 10);
    return Number.isNaN(n) ? null : n;
}

/** The X-RP-Client value: rpforge for the CLI (an rpforge/… clientVersion), else forge-mcp. */
export function clientName(config: Config): 'forge-mcp' | 'rpforge' {
    if (config.clientName) return config.clientName;
    return /^rpforge\//.test(config.clientVersion || '') ? 'rpforge' : 'forge-mcp';
}

/** A 401, or a redirect to a login page (session / certificate sign-in that didn't take). */
function unauthenticated(res: Response): boolean {
    if (res.status === 401) return true;
    if (res.status >= 300 && res.status < 400) {
        const to = res.headers.get('location') || '';
        return /login|logout|auth|saml|sso/i.test(to) || !to;
    }
    return false;
}

/** The platform's own error message ({ error: { message, detail } }), when the body is JSON. */
function platformDetail(parsed: any): string {
    const e = parsed && (parsed.error || (parsed.result && parsed.result.error));
    if (!e) return '';
    const m = [e.message, e.detail].filter((x) => x && typeof x === 'string');
    return m.join(' – ').slice(0, 200);
}

export class ForgeClient {
    readonly auth: AuthProvider;

    constructor(private config: Config) {
        this.auth = createAuth(config);
    }

    /**
     * One authenticated request to the instance: the sign-in's headers, the forge-mcp header, the client
     * certificate when configured. After a 401 the provider gets a fresh credential (OAuth refresh / re-grant)
     * and the request is sent once more. `forge: false` leaves X-RP-Client off (kill switch tests); `timeoutMs`
     * overrides the configured timeout for this request.
     * @param pathOrUrl an instance path or a full URL
     * @param init method, body, JSON body flag, the forge header and a timeout
     * @returns the response (redirects not followed)
     */
    async send(
        pathOrUrl: string | URL,
        init: { method?: string; body?: string; json?: boolean; forge?: boolean; timeoutMs?: number } = {}
    ): Promise<Response> {
        const url = pathOrUrl instanceof URL ? pathOrUrl : new URL(this.config.instance + pathOrUrl);
        const attempt = async (): Promise<Response> => {
            const h: Record<string, string> = { Accept: 'application/json', ...(await this.auth.headers()) };
            if (init.forge !== false) {
                h['X-RP-Client'] = clientName(this.config);
                if (this.config.clientVersion) h['X-RP-Client-Version'] = this.config.clientVersion;
            }
            if (init.json) h['Content-Type'] = 'application/json';
            return forgeFetch(
                url,
                {
                    method: init.method || 'GET',
                    headers: h,
                    body: init.body,
                    redirect: 'manual',
                    signal: AbortSignal.timeout(init.timeoutMs || this.config.timeoutMs),
                },
                this.config
            );
        };
        let res = await attempt();
        if (unauthenticated(res) && (await this.auth.recover())) {
            await res.body?.cancel().catch(() => {});
            res = await attempt();
        }
        return res;
    }

    /** A 401 (or login redirect) / platform 403 as a ForgeError naming the sign-in kind and the likely cause. */
    authError(res: Response, detail = ''): ForgeError {
        const status = unauthenticated(res) ? 401 : res.status;
        const what = status === 401 ? 'rejected the credentials' : 'refused the request';
        return new ForgeError(
            status,
            status === 401 ? 'unauthenticated' : 'forbidden',
            `The instance ${what} (FORGE_AUTH=${this.auth.kind}, HTTP ${res.status}${detail ? ': ' + detail : ''}). ${this.auth.hint(status)}`
        );
    }

    /**
     * Switch the user's current application (the platform's application picker), the same call Studio's
     * "Switch to <app>" button makes: PUT /api/now/ui/concoursepicker/application { app_id }.
     */
    async switchApp(appId: string): Promise<void> {
        const res = await this.send(new URL(this.config.instance + '/api/now/ui/concoursepicker/application'), {
            method: 'PUT',
            json: true,
            body: JSON.stringify({ app_id: appId }),
        });
        if (unauthenticated(res)) throw this.authError(res);
        if (!res.ok)
            throw new ForgeError(
                res.status,
                `http_${res.status}`,
                `Could not switch the application (HTTP ${res.status})`
            );
    }

    async request<T = any>(
        method: 'GET' | 'POST',
        path: string,
        query?: Record<string, unknown>,
        body?: unknown
    ): Promise<T> {
        const url = new URL(this.config.instance + API_BASE + path);
        for (const [k, v] of Object.entries(query || {})) {
            if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
        }
        const res = await this.send(url, {
            method,
            json: body !== undefined,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await res.text();
        let parsed: any = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch {
            // ServiceNow HTML error pages (wrong URL, login redirect) land here.
        }
        if (unauthenticated(res)) throw this.authError(res, platformDetail(parsed));
        // Scripted REST wraps the handler's body in { result }; platform errors are { error, status }.
        const envelope = parsed && typeof parsed === 'object' && 'result' in parsed ? parsed.result : parsed;
        if (!res.ok) {
            const e = (envelope && envelope.error) || (parsed && parsed.error) || null;
            if (res.status === 400 && e && /Requested URI does not represent any resource/.test(String(e.message)))
                throw path === '/status'
                    ? new ForgeError(404, 'forge_api_missing', 'The Forge API is not installed on this instance')
                    : new ForgeError(
                          404,
                          'forge_route_missing',
                          `The instance's Forge API has no ${path} route: update React Portal on the instance (this forge-mcp is newer)`
                      );
            // A 403 without Forge's own code is the platform's (the rp_forge ACL, an access policy, a token scope).
            if (res.status === 403 && !(e && e.code)) throw this.authError(res, platformDetail(parsed));
            throw new ForgeError(
                res.status,
                (e && e.code) || `http_${res.status}`,
                (e && (e.message || e.detail)) || `HTTP ${res.status}`,
                e && e.details
            );
        }
        if (!envelope) throw new ForgeError(502, 'bad_response', `Unexpected non-JSON response (HTTP ${res.status})`);
        return (envelope.data !== undefined ? envelope.data : envelope) as T;
    }

    /**
     * Read-only Table API rows (GET /api/now/table/<table>), paged, raw values. Only for diagnostics the Forge
     * API has no read for (workspace_check updateSet: sys_update_xml); the platform's ACLs apply (reading
     * update sets needs admin).
     */
    async tableRead(table: string, query: string, fields: string[], max = 20000): Promise<Record<string, string>[]> {
        const out: Record<string, string>[] = [];
        const page = 1000;
        for (let offset = 0; offset < max; offset += page) {
            const url = new URL(this.config.instance + '/api/now/table/' + table);
            url.searchParams.set('sysparm_query', query);
            url.searchParams.set('sysparm_fields', fields.join(','));
            url.searchParams.set('sysparm_limit', String(page));
            url.searchParams.set('sysparm_offset', String(offset));
            url.searchParams.set('sysparm_exclude_reference_link', 'true');
            const res = await this.send(url);
            if (unauthenticated(res)) throw this.authError(res);
            if (!res.ok)
                throw new ForgeError(
                    res.status,
                    `http_${res.status}`,
                    `Table API read of ${table} failed (HTTP ${res.status}${res.status === 403 ? ': the user may not read it' : ''})`
                );
            const body: any = await res.json().catch(() => null);
            const rows: Record<string, string>[] = (body && body.result) || [];
            out.push(...rows);
            if (rows.length < page) break;
        }
        return out;
    }

    /** The instance URL this client talks to (cache keys, messages). */
    get instance(): string {
        return this.config.instance;
    }

    /** The resolved configuration (proxy, certificates, timeouts), for code that mints a UI session from it. */
    get configuration(): Config {
        return this.config;
    }

    /**
     * One request to a platform REST API (not the Forge API) as the signed-in user: the platform's ACLs apply. Used by
     * the client-side discovery tools (stats, GraphQL, Table API reads), which the Forge API has no route for.
     * @param method GET or POST
     * @param path the platform path, e.g. /api/now/stats/incident
     * @param query query parameters (empty values left out)
     * @param body a JSON body (POST)
     * @returns the parsed body and the response headers
     * @throws ForgeError for HTTP errors (the platform's own message when it sent one)
     */
    async platform(
        method: 'GET' | 'POST',
        path: string,
        query?: Record<string, unknown>,
        body?: unknown
    ): Promise<{ body: any; headers: Headers }> {
        const url = new URL(this.config.instance + path);
        for (const [k, v] of Object.entries(query || {}))
            if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
        const res = await this.send(url, {
            method,
            json: body !== undefined,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await res.text();
        let parsed: any = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch {
            // An HTML error page (wrong URL, login redirect).
        }
        if (unauthenticated(res)) throw this.authError(res, platformDetail(parsed));
        if (!res.ok) {
            const detail = platformDetail(parsed);
            throw new ForgeError(
                res.status,
                `http_${res.status}`,
                `${method} ${path} failed (HTTP ${res.status}${detail ? ': ' + detail : res.status === 403 ? ': the user may not read it' : ''})`
            );
        }
        if (parsed === null) throw new ForgeError(502, 'bad_response', `Unexpected non-JSON response from ${path}`);
        return { body: parsed, headers: res.headers };
    }

    /**
     * Counts from the platform Aggregate API (GET /api/now/stats/<table>) as the user: a total, or counts per value
     * of one field.
     * @param table the table
     * @param o the encoded query, the group-by field and whether to send display values
     * @returns the API's `result` (an object for a plain count, an array of groups with groupBy)
     */
    async stats(table: string, o: { query?: string; groupBy?: string; displayValue?: boolean } = {}): Promise<any> {
        const r = await this.platform('GET', '/api/now/stats/' + encodeURIComponent(table), {
            sysparm_query: o.query,
            sysparm_count: 'true',
            sysparm_group_by: o.groupBy,
            sysparm_display_value: o.groupBy ? (o.displayValue === false ? 'false' : 'all') : undefined,
        });
        return r.body && 'result' in r.body ? r.body.result : r.body;
    }

    /**
     * The platform GraphQL API (POST /api/now/graphql) as the user. The caller refuses mutations first (the discovery
     * tools never send one).
     * @param query the GraphQL document
     * @param variables its variables
     * @returns the response body ({ data, errors })
     */
    async graphql(query: string, variables?: Record<string, unknown>): Promise<any> {
        const r = await this.platform('POST', '/api/now/graphql', undefined, { query, variables: variables || {} });
        return r.body;
    }

    /**
     * One page of Table API rows (GET /api/now/table/<table>), as `useTableQuery` reads them, plus the total count.
     * @param table the table
     * @param o encoded query, fields, limit, offset and display value mode
     * @returns the rows and X-Total-Count (null when the platform didn't send it)
     */
    async tableQuery(
        table: string,
        o: { query?: string; fields?: string[]; limit?: number; offset?: number; displayValue?: string } = {}
    ): Promise<{ rows: Record<string, unknown>[]; total: number | null }> {
        const r = await this.tableApiQuery(table, { ...o, limit: o.limit || 10 });
        return { rows: r.rows, total: r.total };
    }

    /**
     * One page of Table API rows exactly as `now-sdk query` reads them (@servicenow/sdk-api Connector.queryTable):
     * GET /api/now/table/<table> with sysparm_query, sysparm_limit (default 100), sysparm_offset,
     * sysparm_display_value (default false), sysparm_exclude_reference_link=true and sysparm_fields, a 30 s timeout,
     * the stored credential's headers (one retry after a 401), and the next page's offset from the Link header. Runs
     * as the signed-in user: the platform's ACLs apply, app-scope caller fences don't.
     * @param table the table
     * @param o encoded query, fields, limit, offset, display value mode, noCount, timeout
     * @returns the rows, X-Total-Count (null when absent; counted before row ACLs) and the next offset (null at the end)
     * @throws ForgeError with the HTTP status (401 / 403 tell the caller to fall back)
     */
    async tableApiQuery(
        table: string,
        o: {
            query?: string;
            fields?: string[];
            limit?: number;
            offset?: number;
            displayValue?: string;
            noCount?: boolean;
            timeoutMs?: number;
        } = {}
    ): Promise<{ rows: Record<string, unknown>[]; total: number | null; nextOffset: number | null }> {
        const url = new URL(this.config.instance + '/api/now/table/' + encodeURIComponent(table));
        // now-sdk's parameters, in its order (buildQueryParams).
        url.searchParams.set('sysparm_query', o.query || '');
        url.searchParams.set('sysparm_limit', String(o.limit ?? TABLE_API_DEFAULT_LIMIT));
        url.searchParams.set('sysparm_offset', String(o.offset || 0));
        url.searchParams.set('sysparm_display_value', o.displayValue || 'false');
        url.searchParams.set('sysparm_exclude_reference_link', 'true');
        if (o.noCount) url.searchParams.set('sysparm_no_count', 'true');
        if (o.fields && o.fields.length) url.searchParams.set('sysparm_fields', o.fields.join(','));
        const timeoutMs = o.timeoutMs || TABLE_API_TIMEOUT_MS;
        let res: Response;
        try {
            res = await this.send(url, { timeoutMs });
        } catch (e) {
            if ((e as Error)?.name === 'TimeoutError')
                throw new ForgeError(
                    504,
                    'timeout',
                    `Table API request timed out after ${timeoutMs}ms for table '${table}'`
                );
            throw e;
        }
        const text = await res.text();
        let parsed: any = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch {
            // An HTML error page (wrong URL, login redirect).
        }
        if (unauthenticated(res)) throw this.authError(res, platformDetail(parsed));
        if (!res.ok) {
            const detail = platformDetail(parsed);
            throw new ForgeError(
                res.status,
                `http_${res.status}`,
                `Table API request failed for ${table}: HTTP ${res.status}${detail ? ' – ' + detail : ''}`
            );
        }
        if (parsed === null)
            throw new ForgeError(502, 'bad_response', 'Unexpected non-JSON response from the Table API');
        const total = parseInt(res.headers.get('x-total-count') || '', 10);
        return {
            rows: Array.isArray(parsed.result) ? parsed.result : [],
            total: Number.isFinite(total) ? total : null,
            nextOffset: nextOffsetOf(res.headers.get('link')),
        };
    }

    get<T = any>(path: string, query?: Record<string, unknown>): Promise<T> {
        return this.request<T>('GET', path, query);
    }

    post<T = any>(path: string, body: unknown): Promise<T> {
        return this.request<T>('POST', path, undefined, body);
    }
}
