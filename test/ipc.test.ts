import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { MpvError, MpvIpcClient } from '../src/mpv/ipc.ts';

type Handler = (msg: { command: unknown[]; request_id: number }, sock: net.Socket) => void;

let dir: string;
before(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'spmpv-ipc-')); });
after(async () => { await rm(dir, { recursive: true, force: true }); });

let n = 0;
/** A fake mpv: newline-delimited JSON over a unix socket; `handler` answers each request. */
async function fakeServer(handler: Handler) {
    const socketPath = path.join(dir, `s${n++}.sock`);
    const sockets: net.Socket[] = [];
    const server = net.createServer(sock => {
        sockets.push(sock);
        let buf = '';
        sock.on('data', c => {
            buf += c.toString();
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                handler(JSON.parse(line), sock);
            }
        });
    });
    await new Promise<void>(r => server.listen(socketPath, r));
    return {
        socketPath, sockets,
        close: () => new Promise<void>(r => { sockets.forEach(s => s.destroy()); server.close(() => r()); })
    };
}

const reply = (sock: net.Socket, obj: object) => sock.write(JSON.stringify(obj) + '\n');

test('matches responses to requests by request_id, even out of order and split across chunks', async () => {
    const pending: Array<{ id: number; cmd: unknown[]; sock: net.Socket }> = [];
    const srv = await fakeServer((msg, sock) => {
        pending.push({ id: msg.request_id, cmd: msg.command, sock });
        if (pending.length === 2) {
            // answer in reverse order, the second one byte by byte
            const [a, b] = pending;
            reply(b!.sock, { request_id: b!.id, error: 'success', data: `r:${b!.cmd[1]}` });
            const text = JSON.stringify({ request_id: a!.id, error: 'success', data: `r:${a!.cmd[1]}` }) + '\n';
            for (const ch of text) a!.sock.write(ch);
        }
    });
    const ipc = await MpvIpcClient.connect(srv.socketPath);
    const [x, y] = await Promise.all([ipc.getProperty('one'), ipc.getProperty('two')]);
    assert.equal(x, 'r:one');
    assert.equal(y, 'r:two');
    assert.notEqual(pending[0]!.id, pending[1]!.id);
    ipc.close();
    await srv.close();
});

test('rejects with MpvError when mpv reports an error', async () => {
    const srv = await fakeServer((msg, sock) => reply(sock, { request_id: msg.request_id, error: 'property not found' }));
    const ipc = await MpvIpcClient.connect(srv.socketPath);
    await assert.rejects(ipc.getProperty('nope'), (e: unknown) => e instanceof MpvError && e.mpvError === 'property not found');
    ipc.close();
    await srv.close();
});

test('observe_property dispatches property-change by observer id and ignores other ids', async () => {
    const srv = await fakeServer((msg, sock) => {
        reply(sock, { request_id: msg.request_id, error: 'success' });
        if (msg.command[0] === 'observe_property') {
            const id = msg.command[1];
            reply(sock, { event: 'property-change', id: 999, name: 'pause', data: 'other' });
            reply(sock, { event: 'property-change', id, name: msg.command[2], data: true });
        }
    });
    const ipc = await MpvIpcClient.connect(srv.socketPath);
    const seen: unknown[] = [];
    await ipc.observe('pause', v => seen.push(v));
    await new Promise(r => setTimeout(r, 30));
    assert.deepEqual(seen, [true]);
    ipc.close();
    await srv.close();
});

test('events reach listeners; waitFor filters and times out', async () => {
    const srv = await fakeServer((msg, sock) => {
        reply(sock, { request_id: msg.request_id, error: 'success' });
        reply(sock, { event: 'end-file', reason: 'stop' });
        reply(sock, { event: 'end-file', reason: 'error', file_error: 'unrecognized file format' });
    });
    const ipc = await MpvIpcClient.connect(srv.socketPath);
    const all: string[] = [];
    ipc.on('end-file', e => all.push(String(e.reason)));
    const waited = ipc.waitFor('end-file', 1000, e => e.reason === 'error');
    await ipc.command('loadfile', 'x');
    const e = await waited;
    assert.equal(e.file_error, 'unrecognized file format');
    assert.deepEqual(all, ['stop', 'error']);
    await assert.rejects(ipc.waitFor('never', 30), /timed out/);
    ipc.close();
    await srv.close();
});

test('pending requests reject and close listeners fire when the socket closes', async () => {
    const srv = await fakeServer((_msg, sock) => sock.destroy());
    const ipc = await MpvIpcClient.connect(srv.socketPath);
    let closed = 0;
    ipc.onClose(() => closed++);
    await assert.rejects(ipc.command('get_property', 'pause'), /closed/);
    assert.equal(closed, 1);
    assert.equal(ipc.isClosed, true);
    await assert.rejects(ipc.command('quit'), /closed/);
    await srv.close();
});

test('request timeout', async () => {
    const srv = await fakeServer(() => { /* never answers */ });
    const ipc = await MpvIpcClient.connect(srv.socketPath, { requestTimeoutMs: 50 });
    await assert.rejects(ipc.command('get_property', 'pause'), /timed out/);
    ipc.close();
    await srv.close();
});

test('connect retries until the socket appears, and gives up when the process is gone', async () => {
    const socketPath = path.join(dir, 'late.sock');
    const server = net.createServer(() => {});
    setTimeout(() => server.listen(socketPath), 120);
    const ipc = await MpvIpcClient.connect(socketPath, { timeoutMs: 2000 });
    ipc.close();
    await new Promise<void>(r => server.close(() => r()));
    await assert.rejects(MpvIpcClient.connect(path.join(dir, 'missing.sock'), { timeoutMs: 2000, isAlive: () => false }), /mpv exited/);
});
