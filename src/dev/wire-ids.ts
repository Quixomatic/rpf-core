/**
 * Instance ids on the wire to the instance's staged runs (rp_forge/dev/initialize | execute). The instance only
 * takes ids of `[A-Za-z0-9:_~./-]{1,255}` (dev-stage.ts INSTANCE_ID) and silently skips any other, but rpf dev's
 * local placement ids carry a `#` when the placement has no key (`local:placement:page:home/app/grid#1`). Those
 * go out under an alias in that alphabet and their results come back under the real id.
 */

/** The instance's instance id alphabet (src/server/forge/dev-stage.ts INSTANCE_ID). */
export const INSTANCE_ID = /^[A-Za-z0-9:_~./-]{1,255}$/;

/**
 * The wire name of an instance id: itself when the instance takes it; otherwise `#` becomes `~h`, any other
 * character outside the alphabet `~` + its hex code + `~`, cut to 255 characters. Deterministic, so an
 * initialize and a later execute of the same instance agree.
 * @param id the instance id rpf dev uses
 * @returns the id the instance gets
 */
export function wireId(id: string): string {
    if (INSTANCE_ID.test(id)) return id;
    const out = id.replace(/[^A-Za-z0-9:_./-]/g, (c) =>
        c === '#' ? '~h' : c === '~' ? '~~' : `~${c.codePointAt(0)!.toString(16)}~`
    );
    return (out || '~empty').slice(0, 255);
}

/** One batch's aliases: wire names out, results back under the real ids (collisions in a batch get a suffix). */
export class WireIds {
    private toWire = new Map<string, string>();
    private fromWire = new Map<string, string>();

    /**
     * The wire name for an id of this batch.
     * @param id the real id
     * @returns its alias (unique within the batch)
     */
    out(id: string): string {
        const had = this.toWire.get(id);
        if (had) return had;
        let w = wireId(id);
        for (let n = 2; this.fromWire.has(w); n++) w = `${wireId(id).slice(0, 248)}~${n}`;
        this.toWire.set(id, w);
        this.fromWire.set(w, id);
        return w;
    }

    /**
     * The real id behind a wire name (the name itself when it isn't an alias of this batch).
     * @param wire the wire name
     * @returns the real id
     */
    original(wire: string): string {
        return this.fromWire.get(wire) ?? wire;
    }

    /**
     * An answer keyed by wire names, keyed by the real ids again.
     * @param answer instance id (wire) → result
     * @returns real instance id → result
     */
    back<T>(answer: Record<string, T>): Record<string, T> {
        const out: Record<string, T> = {};
        for (const [k, v] of Object.entries(answer || {})) out[this.original(k)] = v;
        return out;
    }
}
