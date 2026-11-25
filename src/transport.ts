import { readFileSync } from 'node:fs';
import type { Config } from './config.ts';

/**
 * Every HTTP request to the instance goes through `forgeFetch`, the one place that differs between Bun and Node:
 * a client certificate (mTLS, or a private CA) is Bun fetch's `tls` option on Bun, and an undici Agent dispatcher
 * on Node (undici's own fetch, so the dispatcher always matches its version). Plain requests use the global fetch on
 * both.
 */

export const isBun = typeof (globalThis as any).Bun !== 'undefined';

export interface TlsOptions {
    cert?: string;
    key?: string;
    passphrase?: string;
    ca?: string;
}

let tlsCache: { key: string; value: TlsOptions | undefined } | null = null;

/** The TLS material when a client certificate or CA is configured (read once per configuration). */
export function tlsOptions(c: Config): TlsOptions | undefined {
    const key = [c.tls.certFile, c.tls.keyFile, c.tls.caFile].join('|');
    if (tlsCache && tlsCache.key === key) return tlsCache.value;
    let value: TlsOptions | undefined;
    if (c.tls.certFile && c.tls.keyFile) {
        value = { cert: readFileSync(c.tls.certFile, 'utf8'), key: readFileSync(c.tls.keyFile, 'utf8') };
        if (c.tls.passphrase) value.passphrase = c.tls.passphrase;
        if (c.tls.caFile) value.ca = readFileSync(c.tls.caFile, 'utf8');
    } else if (c.tls.caFile) value = { ca: readFileSync(c.tls.caFile, 'utf8') };
    tlsCache = { key, value };
    return value;
}

const agents = new Map<TlsOptions, unknown>();

/** fetch with the configuration's TLS options, on Bun or Node. */
export async function forgeFetch(url: string | URL, init: RequestInit, c: Config): Promise<Response> {
    const tls = tlsOptions(c);
    if (!tls) return fetch(url, init);
    if (isBun) return fetch(url, { ...init, tls } as RequestInit);
    const undici: any = await import('undici');
    let dispatcher = agents.get(tls);
    if (!dispatcher) {
        dispatcher = new undici.Agent({ connect: { ...tls } });
        agents.set(tls, dispatcher);
    }
    return (await undici.fetch(url, { ...init, dispatcher })) as unknown as Response;
}
