import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parsePortalData } from './portal-data.ts';

/**
 * A workspace's Prettier configuration, read as data. Prettier itself also takes configurations that are programs (a
 * script file, or the name of a package or file to load) and plugins, which it runs; rpf formats as part of looking at
 * a workspace, so it takes only plain settings. A configuration that is a program is left out, with a notice, and the
 * workspace is formatted in React Portal's style.
 */

/** Where Prettier looks in each folder, in its order. */
const CONFIG_FILES = [
    'package.json',
    'package.yaml',
    '.prettierrc',
    '.prettierrc.json',
    '.prettierrc.yaml',
    '.prettierrc.yml',
    '.prettierrc.json5',
    '.prettierrc.js',
    '.prettierrc.ts',
    '.prettierrc.mjs',
    '.prettierrc.mts',
    '.prettierrc.cjs',
    '.prettierrc.cts',
    'prettier.config.js',
    'prettier.config.ts',
    'prettier.config.mjs',
    'prettier.config.mts',
    'prettier.config.cjs',
    'prettier.config.cts',
    '.prettierrc.toml',
];

/** A workspace's configuration: its settings (null: none that can be used), and what was left out. */
export interface PrettierChoice {
    options: Record<string, unknown> | null;
    /** What to tell the person ('' when everything was used). */
    notice: string;
}

/** The parts of Prettier this uses. */
interface PrettierLike {
    resolveConfig(file: string, o: { config: string }): Promise<Record<string, unknown> | null>;
}

const DEFAULTS = "formatting uses React Portal's style";

/**
 * The value a configuration file holds, read without running anything.
 * @param file the file's path
 * @param name its name
 * @returns the value; undefined when the file has none (a package.json without `prettier`)
 */
async function readValue(file: string, name: string): Promise<unknown> {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    if (name === 'package.json') return (JSON.parse(text) as { prettier?: unknown } | null)?.prettier;
    if (name.endsWith('.json')) return JSON.parse(text);
    // JSON5 is written the way JavaScript writes plain data.
    if (name.endsWith('.json5')) return parsePortalData(`export default ${text}`);
    // TOML always holds a table, never the name of something to load.
    if (name.endsWith('.toml')) return {};
    // Prettier's own reader for these files (JSON is YAML too), so both read the same thing.
    const yaml = (await import('prettier/plugins/yaml')) as unknown as {
        __parsePrettierYamlConfig(text: string): unknown;
    };
    const value = yaml.__parsePrettierYamlConfig(text);
    return name === 'package.yaml' ? (value as { prettier?: unknown } | null)?.prettier : value;
}

/**
 * The configuration for a file, from the nearest folder that has one (as Prettier looks for it).
 * @param from a file path in the workspace
 * @param prettier Prettier
 */
export async function prettierChoice(from: string, prettier: PrettierLike): Promise<PrettierChoice> {
    for (let dir = dirname(from); ; dir = dirname(dir)) {
        for (const name of CONFIG_FILES) {
            const file = join(dir, name);
            if (!existsSync(file)) continue;
            if (/\.[cm]?[jt]s$/.test(name))
                return {
                    options: null,
                    notice: `${file} is a script, which rpf doesn't run: ${DEFAULTS}. Use .prettierrc.json instead.`,
                };
            let value: unknown;
            try {
                value = await readValue(file, name);
            } catch (e) {
                // A broken package.json is somebody else's problem; a broken Prettier file is worth a word.
                if (name.startsWith('package.')) continue;
                return {
                    options: null,
                    notice: `${file} couldn't be read (${(e as Error).message.split('\n')[0]}): ${DEFAULTS}.`,
                };
            }
            if (value === undefined || value === null) {
                if (name.startsWith('package.')) continue;
                return { options: {}, notice: '' };
            }
            if (typeof value !== 'object' || Array.isArray(value))
                return {
                    options: null,
                    notice: `${file} names a configuration to load, which rpf doesn't do: ${DEFAULTS}. Put the settings in the file itself.`,
                };
            // Known to be plain settings: Prettier reads it again for its `overrides`.
            const { plugins, ...options } = (await prettier.resolveConfig(from, { config: file })) ?? {};
            if (!Array.isArray(plugins) || !plugins.length) return { options, notice: '' };
            // A parser that came with a plugin isn't there without it.
            delete options.parser;
            return {
                options,
                notice: `${file} names Prettier plugins, which rpf doesn't load: its other settings are used.`,
            };
        }
        if (dirname(dir) === dir) return { options: null, notice: '' };
    }
}
