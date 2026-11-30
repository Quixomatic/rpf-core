import { existsSync, readFileSync } from 'node:fs';
import { ForgeError } from './errors.ts';

/**
 * The format guard on the rpf home's files (.plans/forge-desktop.md §4.3). npm `rpf` and the Forge desktop app's
 * bundled rpf share `~/.rpforge` and can be different versions, so every file that matters carries a `format` number
 * (config.json, credentials.enc's envelope, forge.json, Forge's projects index and chat records). The rule is the same
 * everywhere: a process that finds a file with a newer format than it knows reads what it can and never writes it,
 * so an older rpf can't flatten data a newer one wrote into a shape it doesn't understand.
 *
 * The plan names the field `formatVersion`; the files already had a `format` number from day one, so the guard uses
 * that field instead of adding a second one.
 */

/** The error code a refused write carries (Forge shows its message; the CLI prints it). */
export const FORMAT_TOO_NEW = 'format_too_new';

/**
 * The message for a file written by a newer rpf or Forge.
 * @param file the file's path
 * @param found the format number in the file
 * @param known the newest format this build writes
 * @returns one sentence that says what happened, that nothing changed, and what to update
 */
export function formatTooNewMessage(file: string, found: number, known: number): string {
    return `${file} was written by a newer rpf or Forge app (format ${found}; this one knows up to ${known}), so this one won't change it. Update rpf (npm i -g @quixomatic/rpf) or the Forge app. Nothing was changed.`;
}

/** A refused write: the file on disk has a newer format than this build knows. */
export class FormatTooNewError extends ForgeError {
    readonly file: string;
    readonly found: number;
    readonly known: number;
    /**
     * @param file the file's path
     * @param found the format number in the file
     * @param known the newest format this build writes
     */
    constructor(file: string, found: number, known: number) {
        super(0, FORMAT_TOO_NEW, formatTooNewMessage(file, found, known));
        this.file = file;
        this.found = found;
        this.known = known;
    }
}

/**
 * The `format` number of a JSON file on disk, without trusting anything else in it.
 * @param file the file's path
 * @returns the number, or undefined when the file is missing, isn't JSON, or has no numeric `format`
 */
export function fileFormat(file: string): number | undefined {
    if (!existsSync(file)) return undefined;
    try {
        const v = JSON.parse(readFileSync(file, 'utf8'));
        return v && typeof v.format === 'number' ? v.format : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Throws before a write would replace a file that a newer build wrote.
 * @param file the file about to be written
 * @param known the newest format this build writes for it
 * @throws FormatTooNewError when the file on disk has a higher `format`
 */
export function assertWritable(file: string, known: number): void {
    const found = fileFormat(file);
    if (found !== undefined && found > known) throw new FormatTooNewError(file, found, known);
}
