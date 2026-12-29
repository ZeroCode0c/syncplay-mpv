import type { MediaLoader, MediaSourceRequest } from '@syncplay/shared/contracts';
import type { MpvEvent, MpvIpcClient } from './ipc.ts';
import type { MpvSyncPlayer } from './MpvSyncPlayer.ts';

export type LoaderIpc = Pick<MpvIpcClient, 'command' | 'getProperty' | 'waitFor' | 'on'>;

export interface MpvMediaLoaderOptions {
    /** Local file played for every `Local` request. */
    localFile?: string;
    /** Builds the stream URL for `Stream`/`Transcode` requests (mpv plays the original file, no transcoding). */
    streamUrl(itemId: string): string;
    loadTimeoutMs?: number;
    onLoaded?(req: MediaSourceRequest, path: string): void;
    /** mpv loaded the file but never showed a frame: the picture is broken, the session is not. */
    onNoFirstFrame?(): void;
}

export class MpvMediaLoader implements MediaLoader {
    private readonly ipc: LoaderIpc;
    private readonly player: MpvSyncPlayer;
    private readonly opts: MpvMediaLoaderOptions;

    constructor(ipc: LoaderIpc, player: MpvSyncPlayer, opts: MpvMediaLoaderOptions) {
        this.ipc = ipc;
        this.player = player;
        this.opts = opts;
    }

    async load(req: MediaSourceRequest, startPositionMs: number): Promise<void> {
        let path: string;
        if (req.kind === 'Local') {
            if (!this.opts.localFile) throw new Error('the group asked for a local file but none was given');
            path = this.opts.localFile;
        } else {
            path = this.opts.streamUrl(req.itemId);
        }
        const timeout = this.opts.loadTimeoutMs ?? 30_000;
        const start = Math.max(0, startPositionMs) / 1000;

        this.player.beginLoad();
        try {
            const loaded = this.waitLoaded(timeout);
            const restarted = this.ipc.waitFor('playback-restart', timeout);
            restarted.catch(() => undefined);
            try {
                // Global options instead of loadfile's per-file option list: the index argument
                // before it only exists since mpv 0.38, and LTS distributions ship older builds.
                await this.ipc.command('set_property', 'start', start.toFixed(3));
                await this.ipc.command('set_property', 'pause', true);
                await this.ipc.command('loadfile', path, 'replace');
            } catch (err) {
                loaded.cancel();
                throw err;
            }
            await loaded.promise;
            await this.waitForDuration(timeout);
            /*
             * mpv emits playback-restart when the first frame is ready, which is the moment to
             * seek from. A broken video output never gets there: on Wayland with NVIDIA, the
             * driver attaches its own colour-management surface and mpv's second one is a fatal
             * protocol error, so the compositor drops mpv's window (mpv#18868). The file is
             * loaded all the same and the group can still be followed by the clock, so this is
             * worth waiting for and not worth dying for.
             */
            await restarted.catch(() => this.opts.onNoFirstFrame?.());
        } finally {
            await this.player.endLoad();
        }
        this.opts.onLoaded?.(req, path);
    }

    async unload(): Promise<void> {
        await this.ipc.command('stop').catch(() => undefined);
    }

    /** file-loaded resolves; end-file with reason=error rejects. */
    private waitLoaded(timeoutMs: number): { promise: Promise<void>; cancel(): void } {
        let cancel = () => {};
        const promise = new Promise<void>((resolve, reject) => {
            const offs: Array<() => void> = [];
            const done = (fn: () => void) => { clearTimeout(timer); offs.forEach(o => o()); fn(); };
            offs.push(this.ipc.on('file-loaded', () => done(resolve)));
            offs.push(this.ipc.on('end-file', (e: MpvEvent) => {
                if (e.reason === 'error') done(() => reject(new Error(`mpv could not open the media (${String(e.file_error ?? 'error')})`)));
            }));
            const timer = setTimeout(() => done(() => reject(new Error('timed out loading media'))), timeoutMs);
            cancel = () => done(resolve);
        });
        return { promise, cancel };
    }

    private async waitForDuration(timeoutMs: number): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const d = await this.ipc.getProperty('duration').catch(() => null);
            if (typeof d === 'number' && d > 0) return;
            await new Promise(r => setTimeout(r, 50));
        }
    }
}
