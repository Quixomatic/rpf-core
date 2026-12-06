import { parse } from 'graphql/language/parser';

/**
 * `rpf dev`'s proxy guards (security audit findings T2 to T4): what the dev origin may show of the
 * instance's own documents, which GraphQL documents a read-only browser may send, and which GET requests a read-only
 * browser may make. Pure functions, so the dev server and the data tools share them and tests reach them directly.
 */

/* ---------------- T2: instance documents on the dev origin ---------------- */

/**
 * The CSP rpf adds to every instance response that a browser could render as a document (HTML, SVG, XML). The dev
 * origin holds the run cookie and the proxied session, and the instance's own CSP is dropped on the way through, so
 * an HTML answer from a scripted REST or an SVG attachment would otherwise run script as this origin. `sandbox` gives
 * such a document an opaque origin with scripts, forms and popups off; `default-src 'none'` stops it loading anything.
 * The header changes nothing when the response is used as data (fetch, XHR) or as an image (`<img>`, CSS).
 */
export const PROXIED_DOCUMENT_CSP = "sandbox; default-src 'none'";

/**
 * Whether a proxied response could render as a document: HTML, XHTML, SVG or any XML type, or no type at all (a
 * browser sniffs those, and may find HTML). PDFs, images, JSON, text, scripts and styles are not: a sandbox would
 * only stop Chrome's PDF viewer, which an attachment preview uses.
 * @param contentType the response's Content-Type (null or '' when it has none)
 * @returns true when the response needs PROXIED_DOCUMENT_CSP
 */
export function isDocumentType(contentType: string | null | undefined): boolean {
    const type = (String(contentType || '').split(';')[0] || '').trim().toLowerCase();
    if (!type) return true;
    return (
        type === 'text/html' ||
        type === 'application/xhtml+xml' ||
        type === 'text/xml' ||
        type === 'application/xml' ||
        type === 'text/xsl' ||
        type.endsWith('+xml')
    );
}

/* ---------------- T3: GraphQL operations ---------------- */

/** Token cap for one GraphQL document (the request body is capped at 8 MB already; this bounds the parse). */
const GRAPHQL_MAX_TOKENS = 100000;

/**
 * Why a GraphQL document is refused for a read-only caller ('' when it may run). The document is parsed (graphql-js),
 * so comments, strings, aliases, fragments and odd whitespace can't hide an operation: every operation in it must be a
 * query (the server picks one by operationName, so all of them count). A document that doesn't parse, or that has no
 * operation, is refused too.
 * @param query the document
 * @returns the reason, or ''
 */
export function graphqlDocumentRefusal(query: unknown): string {
    if (typeof query !== 'string' || !query.trim()) return 'The query is empty';
    let doc;
    try {
        doc = parse(query, { noLocation: true, maxTokens: GRAPHQL_MAX_TOKENS });
    } catch (e: any) {
        return `The query is not valid GraphQL (${String((e && e.message) || e).split('\n')[0]})`;
    }
    let operations = 0;
    for (const def of doc.definitions) {
        if (def.kind !== 'OperationDefinition') continue;
        operations++;
        const type = String(def.operation);
        if (type !== 'query') return `GraphQL ${type}s are refused`;
    }
    return operations ? '' : 'The document has no operation';
}

/**
 * Why a GraphQL HTTP request is refused for a read-only browser ('' when it may run): the `query` URL parameters
 * (GET, and POST too, since a server may read them), and for POST the JSON body, a single request object or a batch
 * (an array of them). Anything that isn't one of those shapes is refused, since rpf can't tell what it would run.
 * @param method the HTTP method
 * @param search the URL's query parameters
 * @param body the request body (POST)
 * @returns the reason, or ''
 */
export function graphqlRequestRefusal(method: string, search: URLSearchParams, body?: Buffer | string): string {
    for (const q of search.getAll('query')) {
        const why = graphqlDocumentRefusal(q);
        if (why) return why;
    }
    if (method === 'GET' || method === 'HEAD') return search.has('query') ? '' : 'A GraphQL GET needs a ?query=';
    let json: unknown;
    try {
        json = JSON.parse(String(body === undefined ? '' : body));
    } catch {
        return 'The GraphQL request body is not JSON';
    }
    const list = Array.isArray(json) ? json : [json];
    if (!list.length) return 'The GraphQL batch is empty';
    for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return 'A GraphQL request is not an object';
        const why = graphqlDocumentRefusal((item as Record<string, unknown>).query);
        if (why) return why;
    }
    return '';
}

/* ---------------- T4: read-only GETs ---------------- */

/** A table, scope or other name segment, as ServiceNow names them. */
const NAME = '[A-Za-z0-9_$]+';
/** A sys_id segment. */
const SYS_ID = '[0-9a-f]{32}';

/**
 * The instance GETs a read-only browser makes (an allowlist): the platform's read APIs the dev host and the kit's
 * components use, React Portal's own read routes, attachments and images, and AMB. Every other GET is refused, since
 * a GET can write on ServiceNow: GlideAjax (`/xmlhttp.do`) runs script includes, `*.do` pages take `sys_action`,
 * processors run scripts, and any scripted REST GET may run script that writes.
 */
const READ_ONLY_GETS: RegExp[] = [
    // AMB (record watch) over HTTP long polling.
    /^\/amb$/,
    // Table API reads (the dev host's data helpers, components' useTable / useRecord).
    new RegExp(`^/api/now/(?:v\\d+/)?table/${NAME}(?:/${SYS_ID})?$`),
    // Aggregate API (counts, groups).
    new RegExp(`^/api/now/(?:v\\d+/)?stats/${NAME}$`),
    // Attachment API: the list, one attachment's metadata, its bytes.
    new RegExp(`^/api/now/(?:v\\d+/)?attachment(?:/${SYS_ID}(?:/file)?)?$`),
    // GraphQL (each operation checked: queries only).
    /^\/api\/now\/graphql$/,
    // The UI APIs record forms read through: table metadata, GlideRecord-style reads, an activity entry.
    new RegExp(`^/api/now/ui/meta/${NAME}$`),
    new RegExp(`^/api/now/ui/glideRecord/${NAME}(?:/${SYS_ID})?$`),
    /^\/api\/now\/ui\/stream_entry\/full_entry$/,
    // Service Catalog reads: items (search, one item), categories, catalogs. The cart is left out: reading it
    // creates one.
    new RegExp(`^/api/sn_sc/(?:v\\d+/)?servicecatalog/(?:items|categories|catalogs)(?:/${SYS_ID})?$`),
    new RegExp(`^/api/sn_sc/(?:v\\d+/)?servicecatalog/catalogs/${SYS_ID}/categories$`),
    // React Portal's runtime read routes (rp_runtime: every GET route it defines).
    /^\/api\/x_312987_portal\/rp\/portals$/,
    /^\/api\/x_312987_portal\/rp\/portals\/[^/]+\/(?:bootstrap|page-index)$/,
    /^\/api\/x_312987_portal\/rp\/properties$/,
    /^\/api\/x_312987_portal\/rp\/actions\/classic-(?:form|list)$/,
    /^\/api\/x_312987_portal\/rp\/assets\/[^/]+\/[^/]+\/raw$/,
    /^\/api\/x_312987_portal\/rp\/icons\/lucide$/,
    // Images: the image server, platform images, the app's static files, db_image records at the root.
    /\.iix$/,
    /^\/images\//,
    /^\/x-312987-portal\//,
    /^\/[^/]+\.(?:svg|png|jpe?g|gif|webp|ico)$/i,
];

/** The only parameters a read-only GET of /sys_attachment.do may carry (a download or an inline view). */
const ATTACHMENT_PARAMS = new Set(['sys_id', 'view']);

/** Parameters that make a platform request act (UI actions, processors) rather than read: refused on any GET. */
const ACTION_PARAMS = /^(?:sys_action|sysparm_processor|sysparm_action|sysparm_ck)$/i;

/**
 * Why a read-only browser's GET (or HEAD) is refused ('' when it may run). Only requests rpf would proxy to the
 * instance are judged (anything else is answered locally or is a 404), apart from rpf's own server-call routes, which
 * are POST only. A proxied GET passes when it matches READ_ONLY_GETS, carries no action parameter, and its path has no
 * encoded or Tomcat path-parameter tricks (`;`, `%2e`, `%2f`, `%5c`, backslash) that the instance would resolve to
 * another endpoint than the one checked.
 * @param path the request path (URL-encoded, as the URL parser leaves it)
 * @param search the query parameters
 * @param isProxied whether the dev server would forward this path to the instance
 * @returns the reason, or ''
 */
export function readOnlyGetRefusal(path: string, search: URLSearchParams, isProxied: boolean): string {
    if (path.startsWith('/__rpf/server/') || path.startsWith('/__rpf/lib/'))
        return `${path} runs only as a POST (a GET would run it without the read-only check)`;
    if (!isProxied) return '';
    if (/[;\\]|%2e|%2f|%5c/i.test(path))
        return `the path ${path} has an encoded or ';' segment the instance could route elsewhere`;
    if (path === '/xmlhttp.do') return 'GlideAjax (/xmlhttp.do) runs server script includes, which may write';
    for (const key of search.keys())
        if (ACTION_PARAMS.test(key)) return `GET with "${key}" asks the instance to act, not read`;
    if (path === '/sys_attachment.do') {
        for (const key of search.keys())
            if (!ATTACHMENT_PARAMS.has(key)) return `/sys_attachment.do with "${key}" is more than a download`;
        return search.get('sys_id') ? '' : '/sys_attachment.do without a sys_id';
    }
    if (path === '/api/now/graphql') return graphqlRequestRefusal('GET', search);
    if (READ_ONLY_GETS.some((re) => re.test(path))) return '';
    if (path.startsWith('/api/'))
        return `GET ${path} isn't a read rpf knows: scripted REST and other platform APIs may write on a GET`;
    return `GET ${path} isn't a read rpf knows`;
}
