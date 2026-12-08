/**
 * The Studio Library's sample trees as code (React Portal's docs:api puts them on the API manifest entries as
 * `sample`): `lookup_api` prints the same "how to use it" JSX people see in Studio's Library. A port of React
 * Portal's packages/portal-host/src/studio/library/jsx-print.js (Prettier style: 4 spaces, 120 columns, single
 * quotes in JS, double quotes in JSX attributes). Pure.
 *
 *   node  = string | number | { $: type, props?, children? }
 *   type  = an export of the module ('Tabs'), another module's export ('components:button#Button'), or an HTML tag
 *   prop  = JSON, a node (printed as an element), or { $fn: name } (printed `() => {}`)
 */

/** The print width. */
const WIDTH = 120;
const IND = '    ';

/** A sample element node. */
export interface SampleNode {
    $: string;
    props?: Record<string, unknown>;
    children?: unknown[];
}

/**
 * Whether a value is a sample element node.
 * @param v any value
 * @returns true for { $: type }
 */
export function isSampleNode(v: unknown): v is SampleNode {
    return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as any).$ === 'string';
}

/**
 * Whether a value is a function-prop marker.
 * @param v any value
 * @returns true for { $fn: name }
 */
function isFn(v: unknown): boolean {
    return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as any).$fn === 'string';
}

/**
 * A node type's module and export: `components:button#Button` → ['components:button', 'Button']; a bare name is the
 * sample's own module; a lowercase name is an HTML tag (module '').
 * @param type the node type
 * @param own the sample's module id
 * @returns [module, name]
 */
export function splitType(type: string, own: string): [string, string] {
    const hash = type.lastIndexOf('#');
    if (hash > 0) return [type.slice(0, hash), type.slice(hash + 1)];
    if (/^[a-z][a-z0-9-]*$/.test(type)) return ['', type];
    return [own.includes('#') ? own.slice(0, own.indexOf('#')) : own, type];
}

/**
 * A JS string literal (single quotes unless double quotes need fewer escapes, as Prettier picks).
 * @param s the text
 * @returns the literal
 */
function jsString(s: string): string {
    if (s.includes("'") && !s.includes('"')) return '"' + s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n') + '"';
    return "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
}

/**
 * A JS value as source.
 * @param v the value
 * @param indent the current indentation
 * @param own the sample's module id
 * @returns the source
 */
function printJs(v: unknown, indent: string, own: string): string {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (isSampleNode(v)) return printNode(v, indent, own);
    if (isFn(v)) return '() => {}';
    if (typeof v === 'string') return jsString(v);
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) {
        if (!v.length) return '[]';
        const parts = v.map((x) => printJs(x, indent + IND, own));
        const flat = '[' + parts.join(', ') + ']';
        const kind = (x: unknown) =>
            Array.isArray(x) ? 'a' : x && typeof x === 'object' && !isSampleNode(x) && !isFn(x) ? 'o' : '';
        const objects =
            v.length > 1 && v.every((x) => kind(x) && kind(x) === kind(v[0]) && Object.keys(x as object).length > 1);
        if (!objects && !flat.includes('\n') && indent.length + flat.length <= WIDTH - 10) return flat;
        return '[\n' + parts.map((p) => indent + IND + p + ',').join('\n') + '\n' + indent + ']';
    }
    if (typeof v === 'object') {
        const o = v as Record<string, unknown>;
        const keys = Object.keys(o);
        if (!keys.length) return '{}';
        const parts = keys.map(
            (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : jsString(k)) + ': ' + printJs(o[k], indent + IND, own)
        );
        const flat = '{ ' + parts.join(', ') + ' }';
        if (!flat.includes('\n') && indent.length + flat.length <= WIDTH - 10) return flat;
        return '{\n' + parts.map((p) => indent + IND + p + ',').join('\n') + '\n' + indent + '}';
    }
    return String(v);
}

/**
 * One JSX attribute.
 * @param name the prop
 * @param v the value
 * @param indent the attribute line's indentation
 * @param own the sample's module id
 * @returns the attribute, or null for undefined
 */
function printAttr(name: string, v: unknown, indent: string, own: string): string | null {
    if (v === undefined) return null;
    if (v === true) return name;
    if (typeof v === 'string' && !v.includes('"') && !v.includes('\n')) return name + '="' + v + '"';
    return name + '={' + printJs(v, indent, own) + '}';
}

/**
 * JSX text (braces and angle brackets as an expression).
 * @param s the text
 * @returns the JSX text
 */
function jsxText(s: string): string {
    return /[{}<>]/.test(s) ? '{' + jsString(s) + '}' : s;
}

/**
 * A node as JSX, Prettier-style.
 * @param node the node or text
 * @param indent the node's indentation
 * @param own the sample's module id
 * @returns the JSX
 */
export function printNode(node: unknown, indent: string, own: string): string {
    if (typeof node === 'string') return jsxText(node);
    if (typeof node === 'number') return '{' + node + '}';
    if (!isSampleNode(node)) return '';
    const tag = splitType(node.$, own)[1];
    const props = node.props || {};
    const children = (node.children || []).filter((c) => c !== null && c !== undefined && c !== '');
    const attrs = Object.keys(props)
        .map((k) => printAttr(k, props[k], indent + IND, own))
        .filter((a): a is string => a !== null);
    const oneLine = attrs.every((a) => !a.includes('\n'));
    const open = '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '');
    const onlyText = children.length === 1 && (typeof children[0] === 'string' || typeof children[0] === 'number');
    if (oneLine) {
        if (!children.length && indent.length + open.length + 3 <= WIDTH) return open + ' />';
        // Prettier keeps text inline only with at most one attribute.
        if (onlyText && attrs.length <= 1) {
            const line = open + '>' + printNode(children[0], indent, own) + '</' + tag + '>';
            if (indent.length + line.length <= WIDTH) return line;
        }
    }
    const head =
        oneLine && indent.length + open.length + 1 <= WIDTH
            ? open
            : '<' + tag + '\n' + attrs.map((a) => indent + IND + a).join('\n') + '\n' + indent;
    if (!children.length) return head + (head === open ? ' />' : '/>');
    const body = children
        .map((c) => indent + IND + (typeof c === 'string' ? jsxText(c.trim()) : printNode(c, indent + IND, own)))
        .join('\n');
    return head + '>\n' + body + '\n' + indent + '</' + tag + '>';
}

/**
 * The import lines a tree needs (runtime, kit, then records; names sorted).
 * @param tree the sample tree
 * @param own the sample's module id
 * @returns the import lines
 */
export function importLines(tree: unknown, own: string): string[] {
    const by: Record<string, Set<string>> = {};
    const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (isSampleNode(v)) {
            const [mod, name] = splitType(v.$, own);
            if (mod) (by[mod] = by[mod] || new Set()).add(name);
            Object.values(v.props || {}).forEach(walk);
            (v.children || []).forEach(walk);
        } else if (v && typeof v === 'object') Object.values(v as object).forEach(walk);
    };
    walk(tree);
    const rank = (m: string) => (m === '@portal/runtime' ? 0 : /:app\//.test(m) ? 2 : 1);
    return Object.keys(by)
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
        .map((m) => {
            const names = [...by[m]!].sort();
            const flat = 'import { ' + names.join(', ') + " } from '" + m + "';";
            return flat.length <= WIDTH
                ? flat
                : 'import {\n' + names.map((n) => IND + n + ',').join('\n') + "\n} from '" + m + "';";
        });
}

/**
 * A sample tree as code: the imports, a blank line, the JSX.
 * @param tree the sample tree
 * @param own the module id the sample belongs to (`components:tabs`, `@portal/runtime`)
 * @returns the code
 */
export function sampleCode(tree: unknown, own: string): string {
    const imports = importLines(tree, own);
    return (imports.length ? imports.join('\n') + '\n\n' : '') + printNode(tree, '', own);
}
