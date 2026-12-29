import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MpvMediaLoader, type LoaderIpc } from '../src/mpv/MpvMediaLoader.ts';
import { MpvSyncPlayer } from '../src/mpv/MpvSyncPlayer.ts';
import type { MpvEvent } from '../src/mpv/ipc.ts';
import { FakeClock, FakeMpv, tick } from './helpers.ts';

/** FakeMpv has no waitFor; this is the same one-shot wait the real IPC gives. */
function loaderIpc(mpv: FakeMpv): LoaderIpc {
    return {
        command: (...a: unknown[]) => mpv.command(...a),
        getProperty: <T>(n: string) => mpv.getProperty<T>(n),
        on: (e: string, cb: (ev: MpvEvent) => void) => mpv.on(e, cb),
        waitFor: (event: string, timeoutMs: number) => new Promise<MpvEvent>((resolve, reject) => {
            const off = mpv.on(event, (ev: MpvEvent) => { clearTimeout(timer); off(); resolve(ev); });
            const timer = setTimeout(() => { off(); reject(new Error(`timed out waiting for mpv event ${event}`)); }, timeoutMs);
        })
    } as LoaderIpc;
}

async function setup(opts: { onNoFirstFrame?: () => void } = {}) {
    const mpv = new FakeMpv();
    const clock = new FakeClock();
    const player = new MpvSyncPlayer(mpv, { now: clock.now, echoWindowMs: 1500, seekTimeoutMs: 200 });
    await player.init();
    await tick();
    const loader = new MpvMediaLoader(loaderIpc(mpv), player, {
        localFile: '/copia/propia.mkv',
        streamUrl: () => 'unused',
        loadTimeoutMs: 120,
        onNoFirstFrame: opts.onNoFirstFrame
    });
    return { mpv, loader };
}

test('a file that loads but never shows a frame does not kill the session', async () => {
    let warned = 0;
    const { mpv, loader } = await setup({ onNoFirstFrame: () => { warned++; } });

    // mpv abre el archivo y anuncia duración, pero su ventana está rota: ningún fotograma,
    // así que playback-restart no llega nunca (mpv#18868 con NVIDIA en Wayland).
    const loading = loader.load({ kind: 'Local', playlistItemId: 'x' }, 0);
    await tick();
    mpv.emit('file-loaded');

    await loading; // sobre todo: esto no rechaza
    assert.equal(warned, 1, 'avisa una vez de que no hay imagen');
});

test('with a first frame there is nothing to warn about', async () => {
    let warned = 0;
    const { mpv, loader } = await setup({ onNoFirstFrame: () => { warned++; } });

    const loading = loader.load({ kind: 'Local', playlistItemId: 'x' }, 0);
    await tick();
    mpv.emit('file-loaded');
    mpv.emit('playback-restart');

    await loading;
    assert.equal(warned, 0);
});

test('a file mpv cannot open is still an error', async () => {
    const { mpv, loader } = await setup();
    const loading = loader.load({ kind: 'Local', playlistItemId: 'x' }, 0);
    await tick();
    mpv.emit('end-file', { reason: 'error', file_error: 'loading failed' });
    await assert.rejects(loading, /could not open the media/);
});
