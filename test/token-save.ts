/**
 * A token refresh whose save fails (the store is locked for a moment) keeps the user signed in: the fresh token is
 * used from memory and saved later, and only the token endpoint's own refusal clears the saved sign-in. Offline
 * against a fake token endpoint.
 *
 *   bun run test/token-save.ts
 */
import { OAuthProvider, type StoredToken, type TokenStore } from '#src/auth.ts';
import { buildConfig } from '#src/config.ts';

let failed = 0;
/** Prints one check. */
const ok = (name: string, cond: boolean, extra: unknown = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`);
};

/** The token endpoint's answer, switched per test; `grants` counts the requests. */
let answer: 'token' | 'refused' | 'gateway' = 'token';
let grants = 0;
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch() {
        grants++;
        if (answer === 'refused') return Response.json({ error: 'invalid_grant' }, { status: 401 });
        if (answer === 'gateway') return new Response('<html>waking up</html>', { status: 503 });
        return Response.json({ access_token: `new-${grants}`, refresh_token: 'refresh-2', expires_in: 1800 });
    },
});

/** A clock the provider reads, so a later use doesn't need a real wait. */
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;

/**
 * A signed-in provider whose access token has expired, over a store whose first `failures` saves throw.
 * @param failures how many saves fail
 * @param instance the instance URL (default: the fake one)
 */
function setup(failures: number, instance = `http://127.0.0.1:${server.port}`) {
    answer = 'token';
    grants = 0;
    const saved: { token: StoredToken | null; saves: number } = {
        token: {
            accessToken: 'old',
            refreshToken: 'refresh-1',
            expiresAt: Date.now() - 1000,
            savedAt: Date.now() - 1_800_000,
            kind: 'oauth-code',
        },
        saves: 0,
    };
    const tokens: TokenStore = {
        where: 'test',
        load: () => saved.token,
        save: (_key, t) => {
            if (++saved.saves <= failures) throw Object.assign(new Error('EPERM: locked'), { code: 'EPERM' });
            saved.token = t;
        },
    };
    const settings: Record<string, string> = { RP_INSTANCE: instance, FORGE_AUTH: 'oauth-code' };
    const config = buildConfig((name) => settings[name] || '', { tokens });
    return { saved, auth: new OAuthProvider('oauth-code', config) };
}

/** The Authorization header, or the error's code. */
async function header(auth: OAuthProvider): Promise<string> {
    try {
        return (await auth.headers()).Authorization!;
    } catch (e) {
        return `error ${(e as { code?: string }).code}`;
    }
}

{
    const { saved, auth } = setup(1);
    const first = await header(auth);
    ok('a save that fails once: signed in with the fresh token', first === 'Bearer new-1', first);
    ok('… the saved sign-in is not cleared', saved.token?.refreshToken === 'refresh-1', saved);
    await header(auth);
    ok('… no new try right away (it may block)', saved.saves === 1, saved);
    ahead += 10_000;
    const later = await header(auth);
    ok('… a later use saves it', later === 'Bearer new-1' && saved.token?.accessToken === 'new-1', saved);
    ok('… with one refresh in all', grants === 1, grants);
}
{
    const { saved, auth } = setup(Infinity);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
        seen.push(await header(auth));
        ahead += 10_000;
    }
    ok(
        'a save that always fails: every request uses the fresh token',
        seen.every((h) => h === 'Bearer new-1'),
        seen
    );
    ok('… the saved sign-in is not cleared', saved.token?.refreshToken === 'refresh-1', saved);
    ahead += 3_600_000;
    const next = await header(auth);
    ok('… and it refreshes again when that one expires', next === 'Bearer new-2', next);
}
{
    const { saved, auth } = setup(1);
    await header(auth);
    saved.token = null;
    ahead += 10_000;
    await header(auth);
    ok('signed out elsewhere before the late save: it stays signed out', saved.token === null, saved);
}
{
    const { saved, auth } = setup(0);
    answer = 'refused';
    const h = await header(auth);
    ok(
        'a refused refresh token: sign in again, the saved one cleared',
        h === 'error login_required' && !saved.token,
        h
    );
}
{
    const { saved, auth } = setup(1);
    answer = 'refused';
    const h = await header(auth);
    ok('… also when clearing it fails', h === 'error login_required', { h, saved });
}
{
    const { saved, auth } = setup(0);
    answer = 'gateway';
    const h = await header(auth);
    ok('a gateway error is not a sign-out', h === 'error oauth_token_failed' && !!saved.token, { h, saved });
    answer = 'token';
    ok('… the next request refreshes', /^Bearer new-/.test(await header(auth)));
    // Port 9 (discard): nothing listens there.
    const off = setup(0, 'http://127.0.0.1:9');
    const o = await header(off.auth);
    ok('no connection is not a sign-out', o === 'error oauth_unreachable' && !!off.saved.token, o);
}

Date.now = realNow;
server.stop(true);
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
