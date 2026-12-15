import { parse, type Expression, type Property, type SpreadElement } from 'acorn';

/**
 * Reads a portal.mjs as data. The file is JavaScript syntax (comments, unquoted keys, single quotes, trailing commas)
 * but holds one plain value, so it is parsed and its literals are read; nothing in it ever runs. A workspace can come
 * from a clone, a ZIP or a link, and opening one must not run code from it.
 */

/** A portal.mjs that isn't plain data, with where the problem is (`line` and `column` count from 1). */
export class PortalDataError extends Error {
    readonly code = 'portal_not_data';
    /**
     * @param line the line of the problem
     * @param column the column of the problem
     * @param problem what is wrong there
     */
    constructor(
        readonly line: number,
        readonly column: number,
        readonly problem: string
    ) {
        super(`portal.mjs:${line}:${column}: ${problem}`);
    }
}

/** What each kind of code is called in the message; anything else is named by its syntax type. */
const NAMES: Record<string, string> = {
    ArrowFunctionExpression: 'a function',
    FunctionExpression: 'a function',
    FunctionDeclaration: 'a function',
    ClassExpression: 'a class',
    ClassDeclaration: 'a class',
    CallExpression: 'a function call',
    NewExpression: 'a "new" expression',
    ImportExpression: 'an import',
    ImportDeclaration: 'an import',
    Identifier: 'a variable',
    MemberExpression: 'a property lookup',
    SpreadElement: 'a spread (...)',
    TemplateLiteral: 'a template string with ${ }',
    TaggedTemplateExpression: 'a tagged template string',
    ConditionalExpression: 'a condition (? :)',
    LogicalExpression: 'an operator',
    BinaryExpression: 'an operator',
    UnaryExpression: 'an operator',
    UpdateExpression: 'an operator',
    AssignmentExpression: 'an assignment',
    SequenceExpression: 'a comma expression',
    VariableDeclaration: 'a variable declaration',
    ExportNamedDeclaration: 'a named export',
    ExportAllDeclaration: 'a re-export',
};

/** A syntax node's type and place, which is all the refusals need. */
interface Place {
    type: string;
    loc?: { start: { line: number; column: number } } | null;
}

/** The refusal for a piece of code, at its place. */
function refuse(node: Place, problem?: string): PortalDataError {
    const at = node.loc?.start ?? { line: 1, column: 0 };
    return new PortalDataError(
        at.line,
        at.column + 1,
        problem ?? `portal.mjs holds plain data only; ${NAMES[node.type] ?? `this (${node.type})`} isn't allowed here`
    );
}

/**
 * An object member as key and value.
 * @param p the member
 * @throws PortalDataError for spreads, getters, methods, shorthand, computed keys and `__proto__`
 */
function member(p: Property | SpreadElement): [string, unknown] {
    if (p.type === 'SpreadElement') throw refuse(p);
    if (p.kind !== 'init' || p.method)
        throw refuse(p, "portal.mjs holds plain data only; a method or getter isn't allowed");
    if (p.computed) throw refuse(p, "portal.mjs holds plain data only; a computed key ([ ]) isn't allowed");
    if (p.shorthand) throw refuse(p.value);
    const key = p.key.type === 'Identifier' ? p.key.name : String((p.key as { value?: unknown }).value);
    // In an object literal this key sets the prototype, and a copy of the object would too.
    if (key === '__proto__') throw refuse(p, 'the key "__proto__" isn\'t allowed');
    return [key, value(p.value)];
}

/**
 * The value an expression writes out literally.
 * @param node the expression
 * @throws PortalDataError for anything that would have to be evaluated
 */
function value(node: Expression): unknown {
    switch (node.type) {
        case 'Literal':
            // Regular expressions and BigInts are literals too, but not data a portal can hold.
            if (node.regex || node.bigint)
                throw refuse(node, `${node.regex ? 'a regular expression' : 'a BigInt'} isn't plain data`);
            return node.value;
        case 'TemplateLiteral':
            if (node.expressions.length) throw refuse(node);
            return node.quasis[0]!.value.cooked;
        case 'UnaryExpression': {
            const n = node.argument;
            if ((node.operator === '-' || node.operator === '+') && n.type === 'Literal' && typeof n.value === 'number')
                return node.operator === '-' ? -n.value : n.value;
            throw refuse(node);
        }
        case 'ArrayExpression':
            return node.elements.map((e) => {
                if (!e) throw refuse(node, "an array with an empty slot isn't allowed");
                if (e.type === 'SpreadElement') throw refuse(e);
                return value(e);
            });
        case 'ObjectExpression':
            // fromEntries defines the keys, so none of them can reach a setter.
            return Object.fromEntries(node.properties.map(member));
        default:
            throw refuse(node);
    }
}

/**
 * The value a portal.mjs exports, read without running it.
 * @param text the file's text
 * @returns the data after `export default`
 * @throws PortalDataError with the line and column of a syntax error or of the first thing that isn't plain data
 */
export function parsePortalData(text: string): unknown {
    let body;
    try {
        body = parse(text, { ecmaVersion: 'latest', sourceType: 'module', locations: true }).body;
    } catch (e) {
        const err = e as Error & { loc?: { line: number; column: number } };
        if (!err.loc) throw e;
        // acorn ends its message with its own "(line:column)".
        throw new PortalDataError(err.loc.line, err.loc.column + 1, err.message.replace(/ \(\d+:\d+\)$/, ''));
    }
    for (const s of body) if (s.type !== 'ExportDefaultDeclaration') throw refuse(s);
    const only = body[0];
    if (!only) throw new PortalDataError(1, 1, 'portal.mjs has no `export default`');
    // A second `export default` is a syntax error, so there is exactly one statement here.
    return value((only as { declaration: Expression }).declaration);
}
