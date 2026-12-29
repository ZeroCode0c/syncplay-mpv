import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { main, type CliDeps } from '../src/commands.ts';
import { configPath, saveConfig } from '../src/config.ts';
import { setLang } from '../src/i18n.ts';

let root: string;
const realFetch = globalThis.fetch;
before(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'spmpv-cmd-')); });
after(async () => { await rm(root, { recursive: true, force: true }); });
afterEach(() => { globalThis.fetch = realFetch; setLang('en'); });

let n = 0;
function harness(extraEnv: NodeJS.ProcessEnv = {}) {
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: path.join(root, `c${n++}`), LANG: 'C', ...extraEnv };
    const out: string[] = [];
    const err: string[] = [];
    const calls: Array<{ url: string; method: string; auth: string; body: unknown }> = [];
    const responses: Record<string, { status: number; body?: unknown }> = {};
    globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
        calls.push({ url, method: init.method, auth: init.headers.Authorization ?? '', body: init.body ? JSON.parse(init.body) : undefined });
        const key = `${init.method} ${new URL(url).pathname}`;
        const r = responses[key] ?? { status: 404, body: 'not found' };
        return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
    }) as typeof fetch;
    const deps: CliDeps = {
        core: {} as CliDeps['core'],
        parseInviteUrl: () => { throw new Error('unused'); },
        redeemInvite: async () => { throw new Error('unused'); },
        env, isTTY: false,
        stdout: s => out.push(s), stderr: s => err.push(s)
    };
    return { env, out, err, calls, responses, run: (argv: string[]) => main(argv, deps) };
}

test('login authenticates by name and stores token, user and device id with mode 600', async () => {
    const h = harness({ SYNCPLAY_MPV_PASSWORD: 'pw' });
    h.responses['POST /Users/AuthenticateByName'] = { status: 200, body: { AccessToken: 'tok', User: { Id: 'u1', Name: 'me' } } };
    assert.equal(await h.run(['login', '--server', 'media.example:8096/', '--user', 'me']), 0);
    assert.equal(h.calls[0]!.url, 'http://media.example:8096/Users/AuthenticateByName');
    assert.deepEqual(h.calls[0]!.body, { Username: 'me', Pw: 'pw' });
    const cfg = JSON.parse(await readFile(configPath(h.env), 'utf8'));
    assert.equal(cfg.server, 'http://media.example:8096');
    assert.equal(cfg.token, 'tok');
    assert.equal(cfg.userId, 'u1');
    assert.match(cfg.deviceId, /^[0-9a-f]{32}$/);
    assert.match(h.calls[0]!.auth, new RegExp(`DeviceId="${cfg.deviceId}"`));
    assert.equal((await stat(configPath(h.env))).mode & 0o777, 0o600);
});

test('wrong password reports unauthorized with exit code 1', async () => {
    const h = harness({ SYNCPLAY_MPV_PASSWORD: 'bad' });
    h.responses['POST /Users/AuthenticateByName'] = { status: 401, body: 'nope' };
    assert.equal(await h.run(['login', '--server', 'http://media.example', '--user', 'me']), 1);
    assert.match(h.err.join(''), /rejected the credentials/);
});

test('invite prints an absolute link on stdout using the last group', async () => {
    const h = harness();
    await saveConfig({ server: 'https://media.example/jf', token: 'tok', deviceId: 'd', lastGroupId: 'g1' }, h.env);
    h.responses['POST /jf/SyncPlay/Invites'] = { status: 200, body: { Token: 'T', GroupId: 'g1', ExpiresAt: '2026-01-01T00:00:00Z', MaxUses: 5, Uses: 0, JoinPath: 'web/#/syncplay/join?invite=T' } };
    assert.equal(await h.run(['invite', '--max-uses', '5']), 0);
    assert.deepEqual(h.calls[0]!.body, { GroupId: 'g1', MaxUses: 5 });
    assert.deepEqual(h.out, ['https://media.example/jf/web/#/syncplay/join?invite=T\n']);
    assert.match(h.calls[0]!.auth, /Token="tok"/);
});

test('invite without a known group is a usage error', async () => {
    const h = harness();
    await saveConfig({ server: 'http://media.example', token: 'tok', deviceId: 'd' }, h.env);
    assert.equal(await h.run(['invite']), 2);
    assert.match(h.err.join(''), /--group ID/);
});

test('commands that need a login say so', async () => {
    const h = harness();
    assert.equal(await h.run(['list']), 2);
    assert.match(h.err.join(''), /Not logged in/);
});

test('list prints groups as tab separated rows', async () => {
    const h = harness();
    await saveConfig({ server: 'http://media.example', token: 'tok', deviceId: 'd' }, h.env);
    h.responses['GET /SyncPlay/List'] = { status: 200, body: [
        { GroupId: 'g1', GroupName: 'Night', State: 'Idle', Participants: ['a', 'b'], LastUpdatedAt: '', Mode: 'Hybrid' }
    ] };
    assert.equal(await h.run(['list']), 0);
    assert.deepEqual(h.out, ['GroupId\tMode\tState\tName\tParticipants\n', 'g1\tHybrid\tIdle\tNight\ta, b\n']);
});

test('lang shows, saves and resets; output follows the saved language', async () => {
    const h = harness();
    await h.run(['lang']);
    assert.match(h.out.join(''), /English \(en\), from the default/);
    assert.equal(await h.run(['lang', 'es_ES.UTF-8']), 0);
    assert.equal(JSON.parse(await readFile(configPath(h.env), 'utf8')).lang, 'es');
    h.out.length = 0;
    await h.run(['lang']);
    assert.match(h.out.join(''), /Español \(es\), según la configuración guardada/);
    assert.equal(await h.run(['lang', '--reset']), 0);
    assert.equal(JSON.parse(await readFile(configPath(h.env), 'utf8')).lang, undefined);
    assert.equal(await h.run(['lang', 'xx']), 2);
});

test('usage errors exit 2 in the resolved language', async () => {
    const h = harness({ SYNCPLAY_MPV_LANG: 'es' });
    assert.equal(await h.run(['join']), 2);
    assert.match(h.err.join(''), /necesita un enlace de invitación/);
});

test('a handover link that says nothing useful is a usage error', async () => {
    const h = harness();
    assert.equal(await h.run(['syncplay-mpv://join']), 2);
    assert.match(h.err.join(''), /neither which group to join nor which invite/);
    h.err.length = 0;
    assert.equal(await h.run(['syncplay-mpv://leave?group=g1']), 2);
    assert.match(h.err.join(''), /Unknown action/);
});

test('help and version go to stdout', async () => {
    const h = harness();
    assert.equal(await h.run(['--help']), 0);
    assert.match(h.out.join(''), /syncplay-mpv join <invite-url>/);
    h.out.length = 0;
    assert.equal(await h.run(['--version']), 0);
    assert.match(h.out.join(''), /^syncplay-mpv \S+\n$/);
});
