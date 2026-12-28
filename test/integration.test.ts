/*
 * Optional integration test with a real mpv and ffmpeg: SYNCPLAY_MPV_IT=1 npm test
 * (make it). Generates a 10 s clip, drives mpv through MpvSyncPlayer/MpvMediaLoader and
 * runs runSession with a fake shared core (no server involved).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { HybridSessionOptions, HybridSyncSessionApi, HybridSessionEvents, Transport } from '@syncplay/shared/contracts';
import { decodePcm8k, probeDurationMs } from '../src/media/ffmpeg.ts';
import { MpvMediaLoader } from '../src/mpv/MpvMediaLoader.ts';
import { MpvSyncPlayer, type UserAction } from '../src/mpv/MpvSyncPlayer.ts';
import { spawnMpv, type MpvProcess } from '../src/mpv/spawn.ts';
import { runSession, type SharedCore } from '../src/run.ts';

const enabled = process.env.SYNCPLAY_MPV_IT === '1';
const NULL_OUT = ['--vo=null', '--ao=null', '--force-window=no', '--no-config', '--msg-level=all=no'];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await cond()) return;
        await sleep(25);
    }
    throw new Error('condition not met in time');
}

describe('real mpv', { skip: !enabled && 'set SYNCPLAY_MPV_IT=1 to run' }, () => {
    let dir: string;
    let clip: string;
    before(async () => {
        dir = await mkdtemp(path.join(os.tmpdir(), 'spmpv-it-'));
        clip = path.join(dir, 'clip.mkv');
        execFileSync('ffmpeg', ['-v', 'error', '-y',
            '-f', 'lavfi', '-i', 'testsrc=duration=10:size=160x120:rate=25',
            '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10:sample_rate=48000',
            '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'flac', '-shortest', clip]);
    });
    after(async () => { await rm(dir, { recursive: true, force: true }); });

    test('ffprobe duration and ffmpeg 8 kHz window decode', async () => {
        const d = await probeDurationMs(clip);
        assert.ok(d !== null && Math.abs(d - 10_000) < 200, `duration ${d}`);
        const pcm = await decodePcm8k(clip, 2000, 2);
        assert.ok(Math.abs(pcm.length - 16_000) < 400, `samples ${pcm.length}`);
        assert.ok(pcm.some(x => Math.abs(x) > 0.1), 'has signal');
    });

    test('load, play, pause, seek and speed through MpvSyncPlayer', async () => {
        const mpv: MpvProcess = await spawnMpv({ args: NULL_OUT });
        try {
            const player = new MpvSyncPlayer(mpv.ipc);
            await player.init();
            const actions: UserAction[] = [];
            player.onUserAction(a => actions.push(a));
            const loader = new MpvMediaLoader(mpv.ipc, player, { localFile: clip, streamUrl: () => 'unused' });

            await loader.load({ kind: 'Local', playlistItemId: 'p1' }, 2000);
            assert.equal(player.isPlaying(), false, 'loads paused');
            assert.ok(Math.abs(player.getPositionMs() - 2000) < 100, `start ${player.getPositionMs()}`);
            assert.ok(Math.abs((player.getDurationMs() ?? 0) - 10_000) < 200);

            await player.play();
            await sleep(600);
            assert.equal(player.isPlaying(), true);
            const p = player.getPositionMs();
            assert.ok(p > 2300 && p < 3200, `after play ${p}`);

            await player.pause();
            await until(() => !player.isPlaying());
            await player.seek(6000);
            assert.ok(Math.abs(player.getPositionMs() - 6000) < 100, `after seek ${player.getPositionMs()}`);

            player.setPlaybackRate(1.5);
            await until(async () => (await mpv.ipc.getProperty('speed')) === 1.5);
            const af = await mpv.ipc.getProperty<Array<{ name: string }>>('af');
            assert.ok(af.some(f => f.name === 'scaletempo2'), 'scaletempo2 filter');
            await sleep(300);
            assert.equal(actions.length, 0, 'programmatic actions are not user actions');

            // what a person does in mpv
            await mpv.ipc.setProperty('pause', false);
            await until(() => actions.length > 0);
            assert.deepEqual(actions[0], { type: 'unpause' });
            await until(async () => (await mpv.ipc.getProperty('pause')) === true); // held until the group starts
            await mpv.ipc.command('seek', 3, 'absolute+exact');
            await until(() => actions.length > 1);
            assert.equal(actions[1]!.type, 'seek');
            assert.ok(Math.abs((actions[1] as { positionMs: number }).positionMs - 3000) < 100);
            await sleep(300);
            assert.equal(actions.length, 2, 'the hold-pause is not a user action');

            await assert.rejects(new MpvMediaLoader(mpv.ipc, player, { localFile: path.join(dir, 'missing.mkv'), streamUrl: () => '' })
                .load({ kind: 'Local', playlistItemId: 'p2' }, 0), /could not open/);
        } finally {
            await mpv.quit();
        }
    });

    test('runSession wires the core, forwards user pause and stops when mpv quits', async () => {
        let opts!: HybridSessionOptions;
        const requests: string[] = [];
        let stopped = false;
        let entered = false;
        const listeners = new Map<string, Set<(p: unknown) => void>>();
        const transport: Transport = {
            post: async () => undefined as never, get: async () => undefined as never,
            timeSample: async () => { throw new Error('offline'); },
            onMessage: () => () => {}, getSessionId: () => 'self'
        };
        const session: HybridSyncSessionApi = {
            isLeader: false, state: null,
            start: async () => {},
            stop: async () => { stopped = true; },
            requestPause: async () => { requests.push('pause'); },
            requestUnpause: async () => { requests.push('unpause'); },
            requestSeek: async ms => { requests.push(`seek:${Math.round(ms / 100) * 100}`); },
            requestNext: async () => {}, requestPrevious: async () => {},
            setManualOffsetMs: async ms => { requests.push(`offset:${ms}`); },
            on: <K extends keyof HybridSessionEvents>(e: K, cb: (p: HybridSessionEvents[K]) => void) => {
                let s = listeners.get(e);
                if (!s) listeners.set(e, s = new Set());
                s.add(cb as (p: unknown) => void);
                return () => { s.delete(cb as (p: unknown) => void); };
            }
        };
        const core: SharedCore = {
            createTransport: () => transport,
            createSession: o => { opts = o; return session; },
            spqh1: async (_read, size) => size.toString(16).padStart(16, '0'),
            computeSpfp1: pcm => new Float32Array(Math.floor(pcm.length / 200))
        };
        const done = runSession(core, {
            baseUrl: 'http://127.0.0.1:9', token: 't',
            device: { client: 'syncplay-mpv', deviceName: 'it', deviceId: 'it', version: '0' },
            file: clip, guest: true, mpvArgs: NULL_OUT, verbose: false,
            enter: async () => { entered = true; }
        });
        await until(() => entered, 15_000);
        const decl = await opts.resolveSource({ PlaylistItemId: 'p1' } as never);
        assert.equal(decl.Kind, 'Local');
        assert.equal(decl.FileName, 'clip.mkv');
        assert.ok(decl.DurationTicks && Math.abs(decl.DurationTicks - 100_000_000) < 2_000_000);
        const features = await opts.captureAlignment!(1000, 2);
        assert.ok(features && Math.abs(features.length - 80) <= 2, `features ${features?.length}`);

        await opts.mediaLoader.load({ kind: 'Local', playlistItemId: 'p1' }, 1000);
        await opts.player.play();
        const ipc = (opts.player as unknown as { ipc: MpvProcess['ipc'] }).ipc;
        await sleep(300);
        await ipc.setProperty('pause', true); // the user pauses in mpv
        await until(() => requests.includes('pause'));
        await ipc.command('keypress', 'Alt+RIGHT');
        await until(() => requests.includes('offset:100'));

        await ipc.command('quit');
        assert.equal(await done, 0);
        assert.equal(stopped, true);
    });
});
