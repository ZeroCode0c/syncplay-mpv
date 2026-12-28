import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authHeader, HttpError, JellyfinApi, normalizeServerUrl, type FetchLike } from '../src/api.ts';

const device = { client: 'syncplay-mpv', deviceName: 'test box', deviceId: 'dev1', version: '1.0.0' };

test('authorization header follows the MediaBrowser scheme, token optional', () => {
    assert.equal(authHeader(device), 'MediaBrowser Client="syncplay-mpv", Device="test%20box", DeviceId="dev1", Version="1.0.0"');
    assert.match(authHeader(device, 'tok'), /, Token="tok"$/);
});

test('normalizeServerUrl', () => {
    assert.equal(normalizeServerUrl('media.example:8096'), 'http://media.example:8096');
    assert.equal(normalizeServerUrl('https://media.example/jf/web/'), 'https://media.example/jf');
    assert.equal(normalizeServerUrl('https://media.example///'), 'https://media.example');
});

function recorder(responses: Array<{ status: number; body?: unknown }>) {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
    const f: FetchLike = async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
        const r = responses.shift() ?? { status: 204 };
        return { ok: r.status < 300, status: r.status, text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)) };
    };
    return { calls, f };
}

test('SyncPlay requests: New with Mode Hybrid, SetNewQueue, Join, Invites', async () => {
    const { calls, f } = recorder([{ status: 204 }, { status: 204 }, { status: 204 },
        { status: 200, body: { Token: 'T', GroupId: 'g', ExpiresAt: 'x', MaxUses: 10, Uses: 0, JoinPath: 'web/#/syncplay/join?invite=T' } }]);
    const api = new JellyfinApi('https://media.example/jf', device, 'tok', f);
    await api.newHybridGroup('Night');
    await api.setNewQueue(['item1']);
    await api.joinGroup('g');
    const inv = await api.createInvite('g', 60);
    assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), [
        'POST https://media.example/jf/SyncPlay/New',
        'POST https://media.example/jf/SyncPlay/SetNewQueue',
        'POST https://media.example/jf/SyncPlay/Join',
        'POST https://media.example/jf/SyncPlay/Invites'
    ]);
    assert.deepEqual(calls[0]!.body, { GroupName: 'Night', Mode: 'Hybrid' });
    assert.deepEqual(calls[1]!.body, { PlayingQueue: ['item1'], PlayingItemPosition: 0, StartPositionTicks: 0 });
    assert.deepEqual(calls[2]!.body, { GroupId: 'g' });
    assert.deepEqual(calls[3]!.body, { GroupId: 'g', ExpiresInMinutes: 60 });
    assert.match(calls[0]!.headers.Authorization!, /Token="tok"/);
    assert.equal(api.inviteLink(inv), 'https://media.example/jf/web/#/syncplay/join?invite=T');
});

test('errors carry status and path', async () => {
    const { f } = recorder([{ status: 403, body: 'forbidden' }]);
    const api = new JellyfinApi('http://media.example', device, 'tok', f);
    await assert.rejects(api.listGroups(), (e: unknown) => e instanceof HttpError && e.status === 403 && e.path === 'SyncPlay/List');
});

test('authenticateByName sends no token', async () => {
    const { calls, f } = recorder([{ status: 200, body: { AccessToken: 'a', User: { Id: 'u', Name: 'me' } } }]);
    const res = await new JellyfinApi('http://media.example', device, undefined, f).authenticateByName('me', 'pw');
    assert.equal(res.AccessToken, 'a');
    assert.deepEqual(calls[0]!.body, { Username: 'me', Pw: 'pw' });
    assert.doesNotMatch(calls[0]!.headers.Authorization!, /Token=/);
});
