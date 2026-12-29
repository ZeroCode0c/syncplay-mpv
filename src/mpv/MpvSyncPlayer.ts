import type { PlayerEvent, SyncPlayer } from '@syncplay/shared/contracts';
import type { MpvIpcClient } from './ipc.ts';

export type MpvIpc = Pick<MpvIpcClient, 'command' | 'getProperty' | 'setProperty' | 'observe' | 'on'>;

/** An action the person did in mpv (keyboard, mouse, OSC), to be forwarded to the group. */
export type UserAction =
    | { type: 'pause' }
    | { type: 'unpause' }
    | { type: 'seek'; positionMs: number };

export interface MpvSyncPlayerOptions {
    now?: () => number;
    /** How long a programmatic pause/seek waits for its echo from mpv. */
    echoWindowMs?: number;
    /** A programmatic seek is recognised if mpv lands within this distance of the target. */
    seekToleranceMs?: number;
    seekTimeoutMs?: number;
    timeupdateIntervalMs?: number;
    /** Whether to revert a local unpause until the group starts playback (default: always). */
    holdUserUnpause?: () => boolean;
    /**
     * Whether what somebody does in mpv is nobody's business yet (default: never). mpv starts
     * unpaused, so it reports an unpause while the group is still being joined; asking a group
     * that has not answered gets a 403, which is correct of the server and alarming to read.
     */
    holdUserActions?: () => boolean;
    /** Called instead, so whoever is watching can be told why their key did nothing. */
    onHeldAction?(action: UserAction): void;
}

interface Expectation<T> { value: T; until: number }

/**
 * SyncPlayer over mpv. Positions are milliseconds of the local file.
 *
 * Every property change is reported to the core as a PlayerEvent. Changes we caused
 * ourselves (pause/play/seek from the sync core) are recognised by an expectation keyed by
 * the expected value and valid for a short window; any other change is a user action
 * and is reported through onUserAction().
 */
export class MpvSyncPlayer implements SyncPlayer {
    readonly capabilities = { playbackRate: true, preciseSeek: true };

    private timePosMs = 0;
    private timePosAt = 0;
    private paused = true;
    private pausedForCache = false;
    private seeking = false;
    private eof = false;
    private durationMs: number | null = null;
    private speed = 1;
    private loading = false;
    private lastTimeupdate = 0;

    private expectPause: Expectation<boolean> | null = null;
    private expectSeek: Expectation<number> | null = null;
    private seekInProgressProgrammatic = false;
    private seekWaiters: Array<() => void> = [];

    private readonly listeners = new Map<PlayerEvent, Set<() => void>>();
    private readonly userListeners = new Set<(a: UserAction) => void>();
    private readonly unsubscribers: Array<() => void> = [];

    private readonly now: () => number;
    private readonly echoWindowMs: number;
    private readonly seekToleranceMs: number;
    private readonly seekTimeoutMs: number;
    private readonly timeupdateIntervalMs: number;
    private readonly holdUserUnpause: () => boolean;
    private readonly holdUserActions: () => boolean;
    private readonly onHeldAction: (action: UserAction) => void;

    private readonly ipc: MpvIpc;

    constructor(ipc: MpvIpc, opts: MpvSyncPlayerOptions = {}) {
        this.ipc = ipc;
        this.now = opts.now ?? (() => performance.now());
        this.echoWindowMs = opts.echoWindowMs ?? 1500;
        this.seekToleranceMs = opts.seekToleranceMs ?? 1000;
        this.seekTimeoutMs = opts.seekTimeoutMs ?? 5000;
        this.timeupdateIntervalMs = opts.timeupdateIntervalMs ?? 250;
        this.holdUserUnpause = opts.holdUserUnpause ?? (() => true);
        this.holdUserActions = opts.holdUserActions ?? (() => false);
        this.onHeldAction = opts.onHeldAction ?? (() => {});
    }

    async init(): Promise<void> {
        const ipc = this.ipc;
        this.unsubscribers.push(
            await ipc.observe('time-pos', v => this.onTimePos(v)),
            await ipc.observe('pause', v => this.onPause(v)),
            await ipc.observe('paused-for-cache', v => this.onPausedForCache(v)),
            await ipc.observe('seeking', v => { this.seeking = v === true; }),
            await ipc.observe('eof-reached', v => this.onEof(v)),
            await ipc.observe('duration', v => { this.durationMs = typeof v === 'number' ? v * 1000 : null; }),
            await ipc.observe('speed', v => { if (typeof v === 'number') this.speed = v; }),
            ipc.on('seek', () => this.onSeekStart()),
            ipc.on('playback-restart', () => { void this.onPlaybackRestart(); }),
            ipc.on('end-file', e => { if (e.reason === 'error') this.emit('error'); })
        );
    }

    dispose(): void {
        for (const u of this.unsubscribers.splice(0)) u();
        this.listeners.clear();
        this.userListeners.clear();
    }

    // ---------- SyncPlayer ----------

    getPositionMs(): number {
        if (this.paused || this.pausedForCache || this.seeking || this.loading || this.eof) return this.timePosMs;
        const pos = this.timePosMs + (this.now() - this.timePosAt) * this.speed;
        return this.durationMs !== null ? Math.min(pos, this.durationMs) : pos;
    }

    getDurationMs(): number | null { return this.durationMs; }
    isPlaying(): boolean { return !this.paused && !this.eof && !this.loading; }
    isBuffering(): boolean { return this.pausedForCache || this.seeking || this.loading; }

    async play(): Promise<void> {
        if (!this.paused) return;
        this.expectPause = { value: false, until: this.now() + this.echoWindowMs };
        await this.ipc.setProperty('pause', false);
    }

    async pause(): Promise<void> {
        if (this.paused) return;
        this.expectPause = { value: true, until: this.now() + this.echoWindowMs };
        await this.ipc.setProperty('pause', true);
    }

    async seek(positionMs: number): Promise<void> {
        const target = Math.max(0, positionMs);
        this.expectSeek = { value: target, until: this.now() + this.echoWindowMs };
        const landed = new Promise<void>(resolve => {
            const timer = setTimeout(resolve, this.seekTimeoutMs);
            this.seekWaiters.push(() => { clearTimeout(timer); resolve(); });
        });
        this.timePosMs = target;
        this.timePosAt = this.now();
        await this.ipc.command('seek', target / 1000, 'absolute+exact');
        await landed;
    }

    setPlaybackRate(rate: number): void {
        if (!Number.isFinite(rate) || rate <= 0 || Math.abs(rate - this.speed) < 1e-4) return;
        // Re-anchor so the elapsed time so far is counted at the old speed.
        this.timePosMs = this.getPositionMs();
        this.timePosAt = this.now();
        this.speed = rate;
        this.ipc.setProperty('speed', rate).catch(() => undefined);
    }

    on(event: PlayerEvent, cb: () => void): () => void {
        let set = this.listeners.get(event);
        if (!set) this.listeners.set(event, set = new Set());
        set.add(cb);
        return () => { set.delete(cb); };
    }

    // ---------- host API ----------

    onUserAction(cb: (a: UserAction) => void): () => void {
        this.userListeners.add(cb);
        return () => { this.userListeners.delete(cb); };
    }

    /** While loading, every change is programmatic (loadfile, initial seek, pause=yes). */
    beginLoad(): void {
        this.loading = true;
        this.eof = false;
        this.expectPause = null;
        this.expectSeek = null;
    }

    async endLoad(): Promise<void> {
        try {
            const [pos, paused, duration] = await Promise.all([
                this.ipc.getProperty<number>('time-pos').catch(() => null),
                this.ipc.getProperty<boolean>('pause').catch(() => null),
                this.ipc.getProperty<number>('duration').catch(() => null)
            ]);
            if (typeof pos === 'number') { this.timePosMs = pos * 1000; this.timePosAt = this.now(); }
            if (typeof paused === 'boolean') this.paused = paused;
            if (typeof duration === 'number') this.durationMs = duration * 1000;
        } finally {
            this.loading = false;
        }
    }

    get isLoading(): boolean { return this.loading; }

    // ---------- mpv events ----------

    private emit(event: PlayerEvent): void {
        for (const cb of [...this.listeners.get(event) ?? []]) {
            try { cb(); } catch { /* listener errors must not break IPC dispatch */ }
        }
    }

    private user(action: UserAction): void {
        if (this.holdUserActions()) {
            this.onHeldAction(action);
            return;
        }
        for (const cb of [...this.userListeners]) cb(action);
    }

    private consume<T>(exp: Expectation<T> | null, matches: (v: T) => boolean): boolean {
        return exp !== null && this.now() <= exp.until && matches(exp.value);
    }

    private onTimePos(v: unknown): void {
        if (typeof v !== 'number') return;
        this.timePosMs = v * 1000;
        this.timePosAt = this.now();
        if (this.timePosAt - this.lastTimeupdate >= this.timeupdateIntervalMs) {
            this.lastTimeupdate = this.timePosAt;
            this.emit('timeupdate');
        }
    }

    private onPause(v: unknown): void {
        if (typeof v !== 'boolean' || v === this.paused) return;
        this.paused = v;
        // Re-anchor extrapolation so a resume does not jump.
        this.timePosAt = this.now();
        const expected = this.consume(this.expectPause, e => e === v);
        const programmatic = this.loading || expected;
        if (expected) this.expectPause = null;
        this.emit(v ? 'pause' : 'playing');
        if (programmatic) return;
        if (v) {
            // keep-open=yes pauses at the end of the file; that is not a user pause.
            if (!this.eof) this.user({ type: 'pause' });
        } else {
            if (this.holdUserUnpause()) {
                // Stay paused until the group starts playback at a common instant.
                this.expectPause = { value: true, until: this.now() + this.echoWindowMs };
                this.ipc.setProperty('pause', true).catch(() => undefined);
            }
            this.user({ type: 'unpause' });
        }
    }

    private onPausedForCache(v: unknown): void {
        const b = v === true;
        if (b === this.pausedForCache) return;
        this.pausedForCache = b;
        if (b) this.emit('waiting');
        else if (!this.paused) this.emit('playing');
    }

    private onEof(v: unknown): void {
        const b = v === true;
        if (b === this.eof) return;
        this.eof = b;
        if (b) this.emit('ended');
    }

    private onSeekStart(): void {
        this.seekInProgressProgrammatic = this.loading || this.consume(this.expectSeek, () => true);
        this.emit('waiting');
    }

    private async onPlaybackRestart(): Promise<void> {
        let pos: number | null = null;
        try {
            const p = await this.ipc.getProperty<number>('time-pos');
            if (typeof p === 'number') pos = p * 1000;
        } catch { /* no file */ }
        if (pos !== null) { this.timePosMs = pos; this.timePosAt = this.now(); }
        const exp = this.expectSeek;
        const programmatic = this.loading
            || (this.seekInProgressProgrammatic && exp !== null && (pos === null || Math.abs(pos - exp.value) <= this.seekToleranceMs));
        this.seekInProgressProgrammatic = false;
        if (programmatic) {
            this.expectSeek = null;
            for (const w of this.seekWaiters.splice(0)) w();
        }
        this.emit('seeked');
        // Like <video>: playback resuming after a seek-induced 'waiting' is reported as 'playing'.
        if (!this.paused && !this.pausedForCache && !this.loading) this.emit('playing');
        if (!programmatic && !this.loading && pos !== null) this.user({ type: 'seek', positionMs: pos });
    }
}
