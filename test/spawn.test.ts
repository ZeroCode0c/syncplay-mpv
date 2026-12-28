import { test } from 'node:test';
import assert from 'node:assert/strict';
import { userIpcSocket } from '../src/mpv/spawn.ts';

test('userIpcSocket finds the socket the user gave mpv, last one wins', () => {
    assert.equal(userIpcSocket(['--vo=null']), null);
    assert.equal(userIpcSocket(['--input-ipc-server=/tmp/a.sock']), '/tmp/a.sock');
    assert.equal(userIpcSocket(['--input-ipc-server', '/tmp/b.sock', '--fs']), '/tmp/b.sock');
    assert.equal(userIpcSocket(['--input-ipc-server=/tmp/a.sock', '--input-ipc-server=/tmp/c.sock']), '/tmp/c.sock');
    assert.equal(userIpcSocket(['--input-ipc-server=']), null);
});
