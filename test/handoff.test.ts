import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseCli, UsageError } from '../src/args.ts';
import { isHandoffUrl, parseHandoffUrl } from '../src/handoff.ts';

/*
 * These literals are the contract with the web room that writes the links. The same strings
 * appear in jellyfin-web's own test for buildHandoffUrl; if either side drifts, one of the two
 * suites fails, which is the point of spelling them out rather than generating them.
 */
const GROUP_LINK = 'syncplay-mpv://join?server=https%3A%2F%2Fmedia.example&group=g-1&item=i-9';
const INVITE_LINK = 'syncplay-mpv://join?server=https%3A%2F%2Fmedia.example&invite=https%3A%2F%2Fmedia.example%2Fweb%2F%23%2Fsyncplay%2Fjoin%3Finvite%3Dabc&item=i-9&name=Ana&handover=1';

test('a group link says which server, which group and which item', () => {
    assert.ok(isHandoffUrl(GROUP_LINK));
    assert.deepEqual(parseHandoffUrl(GROUP_LINK), {
        server: 'https://media.example', groupId: 'g-1', itemId: 'i-9',
        inviteUrl: undefined, name: undefined, handover: undefined
    });
});

test('an invite link arrives whole, query and fragment included', () => {
    const parsed = parseHandoffUrl(INVITE_LINK);
    assert.equal(parsed.inviteUrl, 'https://media.example/web/#/syncplay/join?invite=abc');
    assert.equal(parsed.name, 'Ana');
    assert.equal(parsed.itemId, 'i-9');
    // The room says outright that this is the same user on another device, so the client does
    // not ask how to be named.
    assert.equal(parsed.handover, true);
});

test('the desktop can hand over nothing but the link', () => {
    const args = parseCli([ GROUP_LINK ]);
    assert.equal(args.cmd, 'join-group');
    assert.equal(args.cmd === 'join-group' && args.groupId, 'g-1');
    assert.equal(args.cmd === 'join-group' && args.itemId, 'i-9');
    // No file: it is asked for at startup, not demanded on the command line.
    assert.equal(args.cmd === 'join-group' && args.file, undefined);
});

test('a file given alongside the link still wins over the prompt', () => {
    const args = parseCli([ INVITE_LINK, '/tmp/mine.mkv' ]);
    assert.equal(args.cmd, 'join-invite');
    assert.equal(args.cmd === 'join-invite' && args.file, '/tmp/mine.mkv');
});

test('a link with no target, or an action we do not have, is a usage error', () => {
    assert.throws(() => parseHandoffUrl('syncplay-mpv://join'), (e: unknown) => e instanceof UsageError);
    assert.throws(() => parseHandoffUrl('syncplay-mpv://leave?group=g1'), (e: unknown) => e instanceof UsageError);
});
