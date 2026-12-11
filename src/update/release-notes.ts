import { compareVersions } from './versions.ts';

/**
 * What changed in a release, for the update offer. Every rpf package is released in lockstep and keeps its own
 * CHANGELOG.md, so a release's notes are gathered from all of them: the desktop app's release workflow does it from the
 * packages it ships, `rpf update` and `rpf forge` from the packages' public CHANGELOGs (fetchReleaseNotes).
 *
 * Items are one line of inline Markdown each (bold leads, `code`, links). CHANGELOG entries are written for the people
 * working on a package too, so what doesn't concern someone updating is left out: lockstep entries without changes,
 * tests, modules of the library, and the details nested under an entry.
 */

/** The changes of one part of the product, as the user knows it ("Forge", "CLI and MCP"). */
export interface ReleaseNotesSection {
    /** '' when the notes came without headings. */
    title: string;
    items: string[];
}

/** One version's notes. */
export interface ReleaseNotes {
    version: string;
    /** ISO date (or time), when known. */
    releasedAt?: string;
    sections: ReleaseNotesSection[];
    /** How many items the version has, including any that were cut from `sections`. */
    totalItems: number;
}

/** A package whose CHANGELOG goes into the notes, and the section its items belong to. */
export interface NotesPackage {
    /** The repository's name, and the npm name without its scope (the CLI's npm name is `rpf`). */
    repo: string;
    section: string;
}

/** The packages an npm install of rpf brings, in the order their notes are listed. */
export const NPM_NOTES_PACKAGES: NotesPackage[] = [
    { repo: 'rpf-forge', section: 'Forge' },
    { repo: 'rpf-core', section: 'CLI and MCP' },
    { repo: 'rpf-cli', section: 'CLI and MCP' },
    { repo: 'rpf-mcp', section: 'CLI and MCP' },
    { repo: 'rpf-dev-host', section: 'Preview' },
];

/** The packages the desktop app ships: the same, and the app itself. */
export const APP_NOTES_PACKAGES: NotesPackage[] = [
    ...NPM_NOTES_PACKAGES,
    { repo: 'rpf-desktop', section: 'Desktop app' },
];

/** Versions the notes hold: the offered one and the ones before it. */
export const NOTES_VERSIONS = 5;
/** Characters per item; longer ones keep their first whole sentences. */
export const ITEM_LENGTH_LIMIT = 320;

/* ---------------- One CHANGELOG ---------------- */

/** One version's section of a CHANGELOG. */
export interface ChangelogVersion {
    version: string;
    releasedAt?: string;
    /** The items for users, one line each. */
    items: string[];
}

/** A `## 1.2.3` heading with any suffix ("(unreleased)", "(2026-12-09)"). */
const VERSION_HEADING = /^## v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?=\s|$)(.*)$/;

/**
 * The text with its code spans blanked out (same length), so a search in it only finds prose.
 * @param text inline Markdown
 */
function withoutCode(text: string): string {
    return text.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, (span) => '\0'.repeat(span.length));
}

/**
 * Splits inline Markdown into sentences (a full stop inside a code span ends nothing).
 * @param text one item
 */
function sentences(text: string): string[] {
    const out: string[] = [];
    let start = 0;
    for (const m of withoutCode(text).matchAll(/[.!?]["')*]*\s+(?=["'(*[]*[A-Z\0])/g)) {
        const end = m.index + m[0].length;
        out.push(text.slice(start, end).trim());
        start = end;
    }
    out.push(text.slice(start).trim());
    return out.filter(Boolean);
}

/**
 * An entry as a user reads it, or '' when it isn't for users.
 * @param entry the entry's text on one line
 */
function userItem(entry: string): string {
    if (/^(?:\*\*)?(?:lockstep release|tests?:)/i.test(entry)) return '';
    // An entry about a module or function of the library ("`dev/snapshot.ts` (new): ...", "`searchCatalog` uses ..."):
    // the tool or command that uses it has its own entry.
    if (/^`(?:[\w./-]+\.(?:ts|tsx|mjs)|[a-z]+[A-Z]\w*(?:\([^`]*\))?)`/.test(entry)) return '';
    return escapeProse(
        sentences(entry)
            .filter((s) => !/^tests?:|`test\//i.test(s) && !/^no (?:code )?changes? in this package\.?$/i.test(s))
            .join(' ')
            // "(rpf-core)" after an entry says where the code is.
            .replace(/\s*\(rpf-[a-z-]+(?: \d+\.\d+\.\d+)?\)/g, '')
    );
}

/**
 * Escapes what prose would lose or turn into something else when rendered: `<button>` is an HTML tag to Markdown, and
 * a bare `@name` notifies a GitHub user when the notes are published as a release.
 * @param text inline Markdown
 */
function escapeProse(text: string): string {
    const prose = withoutCode(text);
    return text
        .replace(/<(?!https?:)/g, (lt, at: number) => (prose[at] === '<' ? '\\<' : lt))
        .replace(/@[\w/.-]*\w/g, (name, at: number, whole: string) => {
            // Positions moved by the escapes above: look at the prose of the text as it is now.
            const here = withoutCode(whole);
            return here[at] === '@' && !/\w/.test(here[at - 1] ?? '') ? `\`${name}\`` : name;
        });
}

/**
 * Reads a CHANGELOG's versions in file order (newest first), keeping the entries for users.
 * @param changelog the CHANGELOG.md text
 */
export function changelogVersions(changelog: string): ChangelogVersion[] {
    const versions: ChangelogVersion[] = [];
    /** The top-level entries of the version being read, with what is nested under each. */
    let entries: { text: string; nested: string[] }[] = [];
    let open = false;
    const flush = () => {
        const current = versions[versions.length - 1];
        for (const e of entries) {
            // "Library parity:" is only a title for its nested entries; otherwise those are details.
            const texts = /:$/.test(e.text) && e.nested.length ? e.nested : [e.text];
            for (const t of texts) {
                const item = userItem(t);
                if (item) current?.items.push(item);
            }
        }
        entries = [];
    };
    for (const raw of changelog.split(/\r?\n/)) {
        const heading = VERSION_HEADING.exec(raw);
        if (heading) {
            flush();
            const date = /\d{4}-\d{2}-\d{2}/.exec(heading[2]!)?.[0];
            versions.push({ version: heading[1]!, ...(date ? { releasedAt: date } : {}), items: [] });
            open = false;
            continue;
        }
        const line = raw.trim();
        if (!versions.length) continue;
        if (!line || /^#{1,6} /.test(line)) {
            open = false;
            continue;
        }
        const bullet = /^(\s*)[-*] +(.*)$/.exec(raw);
        const last = entries[entries.length - 1];
        if (bullet && bullet[1] && last) last.nested.push(bullet[2]!.trim());
        else if (bullet) entries.push({ text: bullet[2]!.trim(), nested: [] });
        else if (open && last) {
            if (last.nested.length) last.nested[last.nested.length - 1] += ` ${line}`;
            else last.text += ` ${line}`;
        } else entries.push({ text: line, nested: [] });
        open = true;
    }
    flush();
    return versions;
}

/* ---------------- Items ---------------- */

/**
 * An item within the length limit: its first whole sentences, or when the first alone is too long, cut between words
 * with an ellipsis (closing a bold or code span the cut left open).
 * @param item inline Markdown
 * @param limit the most characters
 */
export function shortenItem(item: string, limit = ITEM_LENGTH_LIMIT): string {
    if (item.length <= limit) return item;
    let kept = '';
    for (const s of sentences(item)) {
        if (kept.length + s.length + 1 > limit) break;
        kept += (kept ? ' ' : '') + s;
    }
    if (kept) return kept;
    let cut = item.slice(0, limit - 6).replace(/\s+\S*$/, '');
    // A link cut in half would show its raw Markdown.
    cut = cut.replace(/\[[^\]]*(?:\]\([^)]*)?$/, '').trimEnd();
    if ((cut.match(/`/g)?.length ?? 0) % 2) cut += '`';
    if ((withoutCode(cut).match(/\*\*/g)?.length ?? 0) % 2) cut += '**';
    return `${cut}…`;
}

/**
 * An item as plain text (a terminal): no Markdown marks, a link as its label.
 * @param item inline Markdown
 */
export function plainItem(item: string): string {
    return item
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/\*\*/g, '')
        .replace(/`/g, '')
        .replace(/\\([\\`*_<[\]])/g, '$1');
}

/** Words too common to say that two entries are about the same change. */
const COMMON = new Set(
    'the and for from with when its it is are was not now new that this they them than then into onto has have can'.split(
        ' '
    )
);

/** What an item is about, for finding the same change in another package's CHANGELOG. */
interface Subject {
    /** Its first five words as written. */
    lead: string;
    /** The words of its first sentence that mean something. */
    words: Set<string>;
}

/**
 * What an item is about.
 * @param item inline Markdown
 */
function subject(item: string): Subject {
    const words = plainItem(sentences(item)[0] ?? '')
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .map((w) => w.replace(/[.-]+$/, ''))
        .filter(Boolean);
    return {
        lead: words.length >= 5 ? words.slice(0, 5).join(' ') : '',
        words: new Set(words.filter((w) => w.length > 2 && !COMMON.has(w))),
    };
}

/**
 * Whether two items tell the same change: they start with the same words, or most of the shorter one's words are in
 * the other.
 * @param a one item's subject
 * @param b the other's
 */
function sameChange(a: Subject, b: Subject): boolean {
    if (a.lead && a.lead === b.lead) return true;
    const [small, large] = a.words.size <= b.words.size ? [a.words, b.words] : [b.words, a.words];
    // A handful of words is shared by chance.
    if (small.size < 4) return small.size > 0 && small.size === large.size && [...small].every((w) => large.has(w));
    let shared = 0;
    for (const w of small) if (large.has(w)) shared++;
    return shared / small.size >= 0.7;
}

/* ---------------- All packages ---------------- */

/** The packages' CHANGELOG texts, by repository name. */
export type Changelogs = Record<string, string | undefined>;

/**
 * Gathers a version's notes, and those of the versions before it, from the packages' CHANGELOGs: newest version first,
 * the packages in their order, grouped into sections. A change that several packages list is kept once, in the words of
 * the package closest to the user (the library's entry goes first).
 * @param packages the packages, in order
 * @param changelogs their CHANGELOG texts
 * @param version the version offered or being released
 * @param o.keep how many versions at most
 * @param o.after only versions newer than this one
 * @returns the notes (a version without items for users is left out), and the packages that have no section for the
 *   version
 */
export function gatherReleaseNotes(
    packages: NotesPackage[],
    changelogs: Changelogs,
    version: string,
    o: { keep?: number; after?: string } = {}
): { notes: ReleaseNotes[]; missing: string[] } {
    const read = packages.map((p) => ({ ...p, versions: changelogVersions(changelogs[p.repo] ?? '') }));
    const missing = read.filter((p) => !p.versions.some((v) => v.version === version)).map((p) => p.repo);
    const wanted = [...new Set(read.flatMap((p) => p.versions.map((v) => v.version)))]
        .filter((v) => compareVersions(v, version) <= 0 && (!o.after || compareVersions(v, o.after) > 0))
        .sort((a, b) => compareVersions(b, a))
        .slice(0, o.keep ?? NOTES_VERSIONS);

    const notes: ReleaseNotes[] = [];
    for (const v of wanted) {
        const found = read.flatMap((p) => {
            const at = p.versions.find((x) => x.version === v);
            return (at?.items ?? []).map((text) => ({ repo: p.repo, section: p.section, text, about: subject(text) }));
        });
        const kept = found.filter(
            (item, i) =>
                !found.some((other, j) => {
                    if (i === j || !sameChange(item.about, other.about)) return false;
                    // Two entries of one package are two changes, unless they are the same words.
                    if (item.repo === other.repo) return j < i && item.text === other.text;
                    const library = (x: { repo: string }) => x.repo === 'rpf-core';
                    return library(item) !== library(other) ? library(item) : j < i;
                })
        );
        const sections: ReleaseNotesSection[] = [];
        for (const item of kept) {
            let s = sections.find((x) => x.title === item.section);
            if (!s) sections.push((s = { title: item.section, items: [] }));
            s.items.push(shortenItem(item.text));
        }
        if (!kept.length) continue;
        const releasedAt = read
            .flatMap((p) => p.versions)
            .find((x) => x.version === v && x.releasedAt !== undefined)?.releasedAt;
        notes.push({ version: v, ...(releasedAt ? { releasedAt } : {}), sections, totalItems: kept.length });
    }
    return { notes, missing };
}

/* ---------------- The published CHANGELOGs ---------------- */

/** The part of fetch used here (injected in tests). */
export type NotesFetch = (
    url: string,
    init: { signal: AbortSignal }
) => Promise<{ ok: boolean; text(): Promise<string> }>;

/**
 * A package's CHANGELOG as published: the release's tag, or the main branch.
 * @param repo the repository
 * @param ref a tag or branch
 */
export const changelogUrl = (repo: string, ref: string): string =>
    `https://raw.githubusercontent.com/Quixomatic/${repo}/${ref}/CHANGELOG.md`;

/**
 * The notes for an offered version, from the packages' public CHANGELOGs. Never throws and never takes longer than the
 * timeout: the offer and the update don't depend on it. A package whose CHANGELOG can't be read is left out.
 * @param version the offered version
 * @param o.fetchImpl fetch
 * @param o.timeoutMs for all packages together
 * @param o.after only versions newer than this one
 * @returns the notes (none when offline), and whether every package's CHANGELOG was read and has the version
 */
export async function fetchReleaseNotes(
    version: string,
    o: { fetchImpl: NotesFetch; timeoutMs?: number; after?: string; packages?: NotesPackage[] }
): Promise<{ notes: ReleaseNotes[]; complete: boolean }> {
    const packages = o.packages ?? NPM_NOTES_PACKAGES;
    const signal = AbortSignal.timeout(o.timeoutMs ?? 5000);
    // Also raced: a fetch that ignores its signal must not hold the caller.
    const late = new Promise<undefined>((resolve) => {
        if (signal.aborted) resolve(undefined);
        else signal.addEventListener('abort', () => resolve(undefined), { once: true });
    });
    const read = async (repo: string): Promise<string | undefined> => {
        for (const ref of [`v${version}`, 'main']) {
            try {
                const res = await o.fetchImpl(changelogUrl(repo, ref), { signal });
                if (res.ok) return await res.text();
            } catch {
                // Offline or late; with time left, the next address is tried.
            }
        }
        return undefined;
    };
    const texts = await Promise.all(packages.map((p) => Promise.race([read(p.repo), late])));
    const changelogs: Changelogs = Object.fromEntries(packages.map((p, i) => [p.repo, texts[i]]));
    const { notes, missing } = gatherReleaseNotes(packages, changelogs, version, { after: o.after });
    return { notes, complete: missing.length === 0 };
}
