import { REACT_PORTAL_STYLE } from '#src/workspace/layout.ts';
import type { ThemeTokens } from '#src/color/theme.ts';
import { COMPONENT_KEY_RE, COMPONENT_NAMESPACE_RE } from './component-id.ts';

/**
 * `rpforge init` answers → the Forge create_portal request. Pure (no I/O), shared by the CLI and its tests. The
 * answers are what the wizard asks (or an --answers file holds); saved without secrets to .forge/init-answers.json so
 * the same portal can be made again on another instance.
 */

export const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const ICON = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** The shared component id rules (./component-id.ts, generated from the server's lib/component-id.ts). */
export const COMPONENT_NS = COMPONENT_NAMESPACE_RE;
export const COMPONENT_KEY = COMPONENT_KEY_RE;
export const LAYOUT_OPTIONS = ['frame', 'texture', 'contentPadding', 'subheader', 'subheaderTint'] as const;

export type SourceKind = 'template' | 'portal' | 'empty';

export interface MenuEdit {
    drop?: string[];
    rename?: Record<string, string>;
}

export interface InitAnswers {
    /** The owning application: sys_id, `global` (plain Global) or a scope name exactly one application holds. */
    app?: string;
    /**
     * The workspace's component namespace (forge.workspace.json `namespace`). Required for global applications and
     * plain Global, which have no unique scope name; optional otherwise. Local only: never sent to create_portal.
     */
    namespace?: string;
    /** An in-progress update set of that app (name or sys_id), or { create: name } for a new one. */
    updateSet?: string | { create: string };
    name?: string;
    slug?: string;
    description?: string;
    source?: {
        kind?: SourceKind;
        /** Template or portal slug (template: default = the instance's default template). */
        portal?: string;
        /** 'all' | 'none' | page routes (template default all, portal default none). */
        pages?: 'all' | 'none' | string[];
        variants?: boolean;
        viewRules?: boolean;
        criteria?: boolean;
    };
    /** Layout component unique id (default: the source's; the default portal's for empty). */
    layout?: string;
    layoutOptions?: Record<string, string>;
    contentWidth?: string;
    theme?: {
        /** A theme or preset key (default: the source's theme; Starter for empty). */
        key?: string;
        /** An editable copy of that theme for this portal. */
        copy?: boolean;
        /** The new theme's name (copy or brand color). */
        name?: string;
        /** Generate from a brand color instead (tokens made locally). */
        color?: string;
        tint?: 'neutral' | 'tinted';
        contrast?: 'AA' | 'AAA';
        radius?: string;
    };
    brand?: { icon?: string; logo?: string; footer?: string };
    navigation?: {
        /** A copied page's route to be the home page. */
        home?: string;
        /** Per menu key: false = leave it out; { drop, rename } by item label or sys_id. */
        menus?: Record<string, false | MenuEdit>;
        /** Side panel keys to keep (default: all). */
        panels?: string[];
    };
    access?: { roles?: string[]; can?: string[]; cannot?: string[] };
    /** The workspace folder (absolute or relative to where init runs). */
    folder?: string;
    extras?: {
        prettierrc?: boolean;
        gitignore?: boolean;
        git?: boolean;
        readme?: boolean;
        skills?: boolean;
        /** The root tsconfig.json (editor types, workspace/types.ts). */
        tsconfig?: boolean;
    };
}

/** The --answers file's JSON schema (rpforge init --answers-schema). */
export const ANSWERS_SCHEMA = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'rpforge init answers',
    type: 'object',
    additionalProperties: false,
    properties: {
        app: {
            type: 'string',
            description:
                'Owning application: sys_id, "global" for plain Global, or a scope name exactly one application holds',
        },
        namespace: {
            type: 'string',
            maxLength: 40,
            description: 'Component namespace of the workspace (required for global applications and plain Global)',
        },
        updateSet: {
            description: 'An in-progress update set (name or sys_id), or { create: "<name>" }',
            oneOf: [
                { type: 'string' },
                {
                    type: 'object',
                    additionalProperties: false,
                    required: ['create'],
                    properties: { create: { type: 'string', maxLength: 80 } },
                },
            ],
        },
        name: { type: 'string', maxLength: 100 },
        slug: { type: 'string', pattern: SLUG.source },
        description: { type: 'string', maxLength: 1000 },
        source: {
            type: 'object',
            additionalProperties: false,
            properties: {
                kind: { enum: ['template', 'portal', 'empty'] },
                portal: { type: 'string' },
                pages: { oneOf: [{ enum: ['all', 'none'] }, { type: 'array', items: { type: 'string' } }] },
                variants: { type: 'boolean' },
                viewRules: { type: 'boolean' },
                criteria: { type: 'boolean' },
            },
        },
        layout: { type: 'string' },
        layoutOptions: { type: 'object', additionalProperties: { type: 'string' } },
        contentWidth: { type: 'string' },
        theme: {
            type: 'object',
            additionalProperties: false,
            properties: {
                key: { type: 'string' },
                copy: { type: 'boolean' },
                name: { type: 'string', maxLength: 100 },
                color: { type: 'string' },
                tint: { enum: ['neutral', 'tinted'] },
                contrast: { enum: ['AA', 'AAA'] },
                radius: { type: 'string' },
            },
        },
        brand: {
            type: 'object',
            additionalProperties: false,
            properties: { icon: { type: 'string' }, logo: { type: 'string' }, footer: { type: 'string' } },
        },
        navigation: {
            type: 'object',
            additionalProperties: false,
            properties: {
                home: { type: 'string' },
                menus: {
                    type: 'object',
                    additionalProperties: {
                        oneOf: [
                            { const: false },
                            {
                                type: 'object',
                                additionalProperties: false,
                                properties: {
                                    drop: { type: 'array', items: { type: 'string' } },
                                    rename: { type: 'object', additionalProperties: { type: 'string' } },
                                },
                            },
                        ],
                    },
                },
                panels: { type: 'array', items: { type: 'string' } },
            },
        },
        access: {
            type: 'object',
            additionalProperties: false,
            properties: {
                roles: { type: 'array', items: { type: 'string' } },
                can: { type: 'array', items: { type: 'string' } },
                cannot: { type: 'array', items: { type: 'string' } },
            },
        },
        folder: { type: 'string' },
        extras: {
            type: 'object',
            additionalProperties: false,
            properties: {
                prettierrc: { type: 'boolean' },
                gitignore: { type: 'boolean' },
                git: { type: 'boolean' },
                readme: { type: 'boolean' },
                skills: { type: 'boolean' },
                tsconfig: { type: 'boolean' },
            },
        },
    },
} as const;

/** Problems in an answers object, checked against ANSWERS_SCHEMA (types, enums, unknown keys, patterns). */
export function answersProblems(v: unknown): string[] {
    const out: string[] = [];
    const walk = (val: unknown, schema: any, path: string): void => {
        if (schema.oneOf) {
            const save = out.length;
            let ok = false;
            for (const s of schema.oneOf) {
                walk(val, s, path);
                const failed = out.length > save;
                out.length = save;
                if (!failed) {
                    ok = true;
                    break;
                }
            }
            if (!ok) out.push(`${path}: not one of the allowed shapes`);
            return;
        }
        if ('const' in schema) {
            if (val !== schema.const) out.push(`${path}: must be ${JSON.stringify(schema.const)}`);
            return;
        }
        if (schema.enum) {
            if (!schema.enum.includes(val)) out.push(`${path}: one of ${schema.enum.join(', ')}`);
            return;
        }
        const t = schema.type;
        if (t === 'string') {
            if (typeof val !== 'string') return void out.push(`${path}: must be a string`);
            if (schema.maxLength && val.length > schema.maxLength)
                out.push(`${path}: at most ${schema.maxLength} characters`);
            if (schema.pattern && !new RegExp(schema.pattern).test(val))
                out.push(`${path}: must match ${schema.pattern}`);
            return;
        }
        if (t === 'boolean') {
            if (typeof val !== 'boolean') out.push(`${path}: must be true or false`);
            return;
        }
        if (t === 'array') {
            if (!Array.isArray(val)) return void out.push(`${path}: must be a list`);
            val.forEach((x, i) => walk(x, schema.items, `${path}[${i}]`));
            return;
        }
        if (t === 'object') {
            if (!val || typeof val !== 'object' || Array.isArray(val))
                return void out.push(`${path}: must be an object`);
            const o = val as Record<string, unknown>;
            for (const r of schema.required || []) if (o[r] === undefined) out.push(`${path}.${r}: required`);
            for (const k of Object.keys(o)) {
                const sub = schema.properties && schema.properties[k];
                if (sub) walk(o[k], sub, `${path}.${k}`);
                else if (schema.additionalProperties && typeof schema.additionalProperties === 'object')
                    walk(o[k], schema.additionalProperties, `${path}.${k}`);
                else if (schema.additionalProperties === false) out.push(`${path}.${k}: unknown key`);
            }
        }
    };
    walk(v, ANSWERS_SCHEMA, 'answers');
    return out;
}

/** A slug from a portal name: lowercase, dashes, 2-40 characters ('HR Portal' → 'hr-portal'). */
export function slugFromName(name: string): string {
    let s = String(name || '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .substring(0, 40)
        .replace(/-+$/, '');
    if (s.length === 1) s = s + '-portal';
    return s;
}

/** The default update set name for a new set ("<Portal name> (React Portal)", the house convention). */
export function defaultUpdateSetName(portalName: string): string {
    return `${String(portalName || 'Portal').trim()} (React Portal)`.substring(0, 80);
}

/** Merge answer layers (later wins, one level deep for objects; lists and scalars replace). */
export function mergeAnswers(...layers: (InitAnswers | undefined)[]): InitAnswers {
    const out: Record<string, any> = {};
    for (const layer of layers) {
        if (!layer) continue;
        for (const [k, v] of Object.entries(layer)) {
            if (v === undefined) continue;
            const cur = out[k];
            if (
                v &&
                typeof v === 'object' &&
                !Array.isArray(v) &&
                cur &&
                typeof cur === 'object' &&
                !Array.isArray(cur)
            ) {
                const merged: Record<string, unknown> = { ...cur };
                for (const [k2, v2] of Object.entries(v)) if (v2 !== undefined) merged[k2] = v2;
                out[k] = merged;
            } else out[k] = v;
        }
    }
    return out as InitAnswers;
}

export interface CreateBody {
    [k: string]: unknown;
}

/**
 * The create_portal body for the answers. `tokens` = the theme generated from the brand color (theme.color), made
 * locally before this is called; `updateSetRef` = the set the create switches to (an existing set's sys_id).
 */
export function createRequest(
    a: InitAnswers,
    o: { tokens?: ThemeTokens; updateSetRef: string; requestId?: string; planHash?: string; dryRun: boolean }
): CreateBody {
    const name = String(a.name || '').trim();
    const body: CreateBody = {
        dryRun: o.dryRun,
        app: a.app,
        updateSet: o.updateSetRef,
        name,
        slug: a.slug || slugFromName(name),
    };
    if (a.description) body.description = a.description;
    if (o.requestId) body.requestId = o.requestId;
    if (o.planHash) body.planHash = o.planHash;
    const src = a.source || {};
    const kind: SourceKind = src.kind || 'template';
    body.source = src.portal && kind !== 'empty' ? { kind, portal: src.portal } : { kind };
    if (kind !== 'empty') {
        const include: Record<string, unknown> = {};
        if (src.pages !== undefined) include.pages = src.pages;
        for (const f of ['variants', 'viewRules', 'criteria'] as const)
            if (typeof src[f] === 'boolean') include[f] = src[f];
        const nav = a.navigation || {};
        if (nav.panels) include.panels = nav.panels;
        if (nav.menus && Object.keys(nav.menus).length) include.menus = nav.menus;
        if (Object.keys(include).length) body.include = include;
        if (nav.home) body.homePage = nav.home;
    }
    if (a.layout) body.layout = a.layout;
    const settings: Record<string, unknown> = {};
    if (a.layoutOptions && Object.keys(a.layoutOptions).length) settings.layoutOptions = a.layoutOptions;
    if (a.contentWidth) settings.contentWidth = a.contentWidth;
    if (Object.keys(settings).length) body.settings = settings;
    const th = a.theme || {};
    if (th.color) {
        if (!o.tokens) throw new Error('theme.color needs the generated tokens');
        body.theme = { tokens: o.tokens, name: th.name || `${name} theme`, brand: th.color };
    } else if (th.key || th.copy) {
        body.theme = th.copy ? { ref: th.key || '', copy: true, name: th.name || undefined } : th.key;
    }
    const br = a.brand || {};
    if (br.icon || br.logo !== undefined) {
        const brand: Record<string, string> = {};
        if (br.icon) brand.icon = br.icon;
        if (br.logo !== undefined) brand.logo = br.logo;
        body.brand = brand;
    }
    if (br.footer !== undefined) body.chrome = { footer: { text: br.footer } };
    const ac = a.access || {};
    const access: Record<string, unknown> = {};
    if (ac.roles) access.roles = ac.roles;
    if (ac.can) access.can = ac.can;
    if (ac.cannot) access.cannot = ac.cannot;
    if (Object.keys(access).length) body.access = access;
    return body;
}

/** What `init` writes as .prettierrc.json: React Portal's style (the one the workspace engine has built in). */
export function prettierrcText(): string {
    return JSON.stringify(REACT_PORTAL_STYLE, null, 4) + '\n';
}

/** Problems with the required answers, each naming the flag that supplies it (non-interactive runs). */
export function missingAnswers(a: InitAnswers): string[] {
    const out: string[] = [];
    if (!a.app) out.push('--app');
    if (!a.updateSet) out.push('--update-set (or --new-update-set)');
    if (!a.name) out.push('--name');
    if (a.source && a.source.kind === 'portal' && !a.source.portal) out.push('--source <portal>');
    return out;
}

/** Answer values that are present but wrong (local checks before any instance call). */
export function invalidAnswers(a: InitAnswers): string[] {
    const out: string[] = [];
    const name = String(a.name || '').trim();
    if (a.name !== undefined && (!name || name.length > 100)) out.push('name: 1-100 characters');
    const slug = a.slug || (name ? slugFromName(name) : '');
    if (name && !SLUG.test(slug))
        out.push(`slug "${slug}": 2-40 characters, lowercase letters, digits and dashes (pass --slug)`);
    if (a.brand && a.brand.icon && !ICON.test(a.brand.icon))
        out.push(`brand icon "${a.brand.icon}": a Lucide icon name (lowercase, dashes)`);
    if (a.brand && a.brand.logo && !/^(https:\/\/|\/)/.test(a.brand.logo))
        out.push('brand logo: must start with https:// or /');
    if (a.theme && a.theme.color && (a.theme.key || a.theme.copy))
        out.push('theme: a brand color or a theme key (with copy), not both');
    return out;
}
