import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HybridSessionEvents } from '@syncplay/shared/contracts';
import { attachOsd, statusText } from '../src/osd.ts';
import { setLang } from '../src/i18n.ts';

function fakeSession() {
    const listeners = new Map<string, Set<(p: unknown) => void>>();
    return {
        on<K extends keyof HybridSessionEvents>(event: K, cb: (p: HybridSessionEvents[K]) => void) {
            let s = listeners.get(event);
            if (!s) listeners.set(event, s = new Set());
            s.add(cb as (p: unknown) => void);
            return () => { s.delete(cb as (p: unknown) => void); };
        },
        emit<K extends keyof HybridSessionEvents>(event: K, p: HybridSessionEvents[K]) { listeners.get(event)?.forEach(cb => cb(p)); },
        count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0)
    };
}

test('leader changes, members, sync actions and source status become messages', () => {
    const s = fakeSession();
    const shown: string[] = [];
    const off = attachOsd(s, { notify: m => shown.push(m), selfSessionId: () => 'me' });
    s.emit('leader', { SessionId: 'other', UserName: 'Ana', Epoch: 1, Score: 90, Reason: 'initial' });
    s.emit('leader', { SessionId: 'other', UserName: 'Ana', Epoch: 1, Score: 91, Reason: 'initial' }); // same epoch: no repeat
    s.emit('leader', { SessionId: 'me', UserName: 'Me', Epoch: 2, Score: 99, Reason: 'better-candidate' });
    s.emit('groupUpdate', { GroupId: 'g', Type: 'UserJoined', Data: 'Luis' });
    s.emit('groupUpdate', { GroupId: 'g', Type: 'PlayQueue', Data: {} });
    s.emit('syncAction', 'SpeedToSync x1.05');
    s.emit('source', { SessionId: 'me', PlaylistItemId: 'p', Kind: 'Local', Status: 'Aligned', OffsetTicks: -12_340_000, Scale: 1, Confidence: 0.83 });
    assert.deepEqual(shown, [
        'Timing leader: Ana (initial)',
        'You are the timing leader (better-candidate)',
        'Luis joined',
        'Sync: SpeedToSync x1.05',
        'Source: aligned (offset -1234 ms, scale 1.0000, confidence 83%)'
    ]);
    off();
    assert.equal(s.count(), 0);
});

test('messages follow the active language', () => {
    setLang('es');
    try {
        const s = fakeSession();
        const shown: string[] = [];
        attachOsd(s, { notify: m => shown.push(m), selfSessionId: () => null });
        s.emit('groupUpdate', { GroupId: 'g', Type: 'UserLeft', Data: 'Luis' });
        s.emit('source', { SessionId: 'x', PlaylistItemId: 'p', Kind: 'Local', Status: 'Incompatible', OffsetTicks: 0, Scale: 1 });
        assert.deepEqual(shown, ['Luis salió', 'Fuente: este archivo no corresponde al elemento del grupo']);
    } finally {
        setLang('en');
    }
});

test('status text lists members with leader marker, guest tag and own diff', () => {
    const text = statusText({
        GroupId: 'g', Mode: 'Hybrid', State: 'Playing',
        Leader: { SessionId: 'a', UserName: 'Ana', Epoch: 3, Score: 120, Reason: 'initial' },
        Members: [
            { SessionId: 'a', UserName: 'Ana', IsGuest: false, IsLeader: true, Score: 120.4, IsBuffering: false, ToleranceMs: 150 },
            { SessionId: 'me', UserName: 'Luis', IsGuest: true, IsLeader: false, Score: 80, IsBuffering: true, ToleranceMs: 300,
                Source: { SessionId: 'me', PlaylistItemId: 'p', Kind: 'Local', Status: 'ExactMatch', OffsetTicks: 0, Scale: 1 } }
        ]
    }, 'me', 42.4);
    assert.equal(text, [
        'Group: Playing · leader Ana',
        '* Ana: -, score 120',
        '  Luis (you) [guest]: ExactMatch, score 80 (buffering)',
        'Your difference: 42 ms'
    ].join('\n'));
    assert.equal(statusText(null, null, null), 'No group state yet');
});
