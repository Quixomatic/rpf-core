/**
 * options.schema.json → the stage's form fields (pure, so it is unit-tested without a browser). Only the top-level
 * properties become fields; anything the form can't edit directly (nested objects, arrays of objects, unions) is a
 * JSON field, so every option stays reachable.
 */

export type FieldKind = 'text' | 'textarea' | 'number' | 'integer' | 'boolean' | 'select' | 'list' | 'json' | 'color';

export interface StageField {
    name: string;
    label: string;
    description: string;
    kind: FieldKind;
    /** select: the allowed values (as given in the schema). */
    choices: { value: unknown; label: string }[];
    /** The schema default (or the component.json default). */
    defaultValue: unknown;
    min?: number;
    max?: number;
}

/** A label from a property name: `showHeader` → "Show header". */
export function labelOf(name: string): string {
    const words = name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim()
        .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The fields of a schema, in property order.
 * @param schema the options schema (or null)
 * @param defaults component.json defaults (used when the schema has no default)
 */
export function stageFields(schema: unknown, defaults: Record<string, unknown> = {}): StageField[] {
    const props = schema && typeof schema === 'object' ? (schema as any).properties : null;
    const out: StageField[] = [];
    const names = new Set<string>();
    if (props && typeof props === 'object')
        for (const [name, raw] of Object.entries(props as Record<string, any>)) {
            names.add(name);
            const p = raw && typeof raw === 'object' ? raw : {};
            const type = Array.isArray(p.type) ? p.type.find((t: string) => t !== 'null') : p.type;
            const enumValues: unknown[] | null = Array.isArray(p.enum)
                ? p.enum
                : Array.isArray(p.oneOf) && p.oneOf.every((o: any) => o && 'const' in o)
                  ? p.oneOf.map((o: any) => o.const)
                  : null;
            const enumLabels: string[] =
                Array.isArray(p.oneOf) && enumValues && !Array.isArray(p.enum)
                    ? p.oneOf.map((o: any) => String(o.title ?? o.const))
                    : Array.isArray(p['x-enum-labels'])
                      ? p['x-enum-labels'].map(String)
                      : // enumNames: the react-jsonschema-form convention, used by existing components' schemas.
                        Array.isArray(p.enumNames)
                        ? p.enumNames.map(String)
                        : [];
            let kind: FieldKind = 'json';
            if (enumValues) kind = 'select';
            else if (type === 'boolean') kind = 'boolean';
            else if (type === 'integer') kind = 'integer';
            else if (type === 'number') kind = 'number';
            else if (type === 'string')
                kind =
                    p.format === 'color' || p['x-widget'] === 'color'
                        ? 'color'
                        : p.format === 'textarea' || p['x-widget'] === 'textarea' || (p.maxLength || 0) > 200
                          ? 'textarea'
                          : 'text';
            else if (type === 'array' && p.items && ['string', 'number', 'integer'].includes(p.items.type))
                kind = 'list';
            out.push({
                name,
                label: String(p.title || labelOf(name)),
                description: String(p.description || ''),
                kind,
                choices: (enumValues || []).map((v, i) => ({ value: v, label: enumLabels[i] || String(v) })),
                defaultValue: 'default' in p ? p.default : defaults[name],
                min: typeof p.minimum === 'number' ? p.minimum : undefined,
                max: typeof p.maximum === 'number' ? p.maximum : undefined,
            });
        }
    // Defaults the schema doesn't describe: still editable, as JSON.
    for (const [name, v] of Object.entries(defaults || {}))
        if (!names.has(name))
            out.push({
                name,
                label: labelOf(name),
                description: 'Not in options.schema.json',
                kind:
                    typeof v === 'boolean'
                        ? 'boolean'
                        : typeof v === 'number'
                          ? 'number'
                          : typeof v === 'string'
                            ? 'text'
                            : 'json',
                choices: [],
                defaultValue: v,
            });
    return out;
}

/**
 * Turns a form input back into an option value of the field's kind (undefined = clear it, falling back to the
 * default). JSON fields that don't parse throw, so the form can show the error and keep the last good value.
 */
export function parseFieldValue(field: StageField, input: string | boolean): unknown {
    if (field.kind === 'boolean') return !!input;
    const text = String(input);
    if (text === '') return undefined;
    if (field.kind === 'number' || field.kind === 'integer') {
        const n = Number(text);
        if (!Number.isFinite(n)) throw new Error(`${field.label}: not a number`);
        return field.kind === 'integer' ? Math.trunc(n) : n;
    }
    if (field.kind === 'select') {
        const hit = field.choices.find((c) => String(c.value) === text);
        return hit ? hit.value : text;
    }
    if (field.kind === 'list')
        return text
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    if (field.kind === 'json') return JSON.parse(text);
    return text;
}

/** The text an input shows for a value (the inverse of parseFieldValue). */
export function fieldText(field: StageField, value: unknown): string {
    if (value === undefined || value === null) return '';
    if (field.kind === 'list' && Array.isArray(value)) return value.join(', ');
    if (field.kind === 'json') return JSON.stringify(value, null, 2);
    return String(value);
}
