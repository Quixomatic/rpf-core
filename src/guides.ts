import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The agent guides: one set of Markdown files, two front ends. The CLI ships them as its built-in Claude Code skills
 * (its build copies them into the package's skills/ folder) and the Forge MCP server serves the same files as MCP
 * resources, so the guidance can't drift between the two.
 *
 * Where they are: next to this module's package (guides/, when running from source) or, inside the built CLI, the
 * package's skills/ folder (dist/../skills). FORGE_GUIDES_DIR overrides both.
 */

/** A guide folder holds one subfolder per skill, each with a SKILL.md. */
function isGuideDir(d: string): boolean {
    if (!existsSync(d) || !statSync(d).isDirectory()) return false;
    return readdirSync(d).some((n) => existsSync(join(d, n, 'SKILL.md')));
}

/** The folder of the guides ('' when this install has none). */
export function guidesDir(): string {
    if (process.env.FORGE_GUIDES_DIR) return resolve(process.env.FORGE_GUIDES_DIR);
    const here = dirname(fileURLToPath(import.meta.url));
    for (const c of [join(here, '..', 'guides'), join(here, '..', 'skills')]) if (isGuideDir(c)) return c;
    return '';
}

export interface GuideFile {
    /** Path inside the guides folder, forward slashes: "react-portal/references/cli.md". */
    path: string;
    /** The skill (top folder) the file belongs to. */
    skill: string;
    /** The first Markdown heading, else the frontmatter name, else the file name. */
    title: string;
    /** The frontmatter description (SKILL.md), else the first paragraph's first sentence. */
    description: string;
}

function walk(dir: string, root: string, out: string[]): void {
    for (const name of readdirSync(dir).sort()) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, root, out);
        else if (name.endsWith('.md')) out.push(relative(root, full).split(sep).join('/'));
    }
}

function describe(path: string, text: string): { title: string; description: string } {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    const meta: Record<string, string> = {};
    if (fm)
        for (const line of fm[1].split(/\r?\n/)) {
            const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
            if (kv) meta[kv[1]] = kv[2].trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
        }
    const body = fm ? text.slice(fm[0].length) : text;
    const h = /^#\s+(.+)$/m.exec(body);
    const title = (h && h[1].trim()) || meta.name || path;
    let description = meta.description || '';
    if (!description) {
        const para = body
            .split(/\r?\n\r?\n/)
            .map((x) => x.trim())
            .find((x) => x && !x.startsWith('#') && !x.startsWith('```') && !x.startsWith('|'));
        description = para ? para.replace(/\s+/g, ' ').split(/(?<=\.)\s/)[0] : '';
    }
    return { title, description: description.length > 300 ? description.slice(0, 299) + '…' : description };
}

/** Every guide file, sorted by path. */
export function listGuides(dir: string = guidesDir()): GuideFile[] {
    if (!dir) return [];
    const paths: string[] = [];
    walk(dir, dir, paths);
    return paths.map((path) => ({
        path,
        skill: path.split('/')[0],
        ...describe(path, readFileSync(join(dir, path), 'utf8')),
    }));
}

/** One guide file's text (null when there's no such file; paths can't leave the guides folder). */
export function readGuide(path: string, dir: string = guidesDir()): string | null {
    if (!dir || !/^[A-Za-z0-9-]+(\/[A-Za-z0-9-]+)*\.md$/.test(path)) return null;
    const full = join(dir, ...path.split('/'));
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
}
