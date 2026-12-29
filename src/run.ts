import type {
    HybridSessionOptions, HybridSyncSessionApi, Logger, MemberSourceStatus, Transport
} from '@syncplay/shared/contracts';
import { JellyfinApi, type DeviceInfo } from './api.ts';
import { cachedOnBattery } from './battery.ts';
import { t } from './i18n.ts';
import { decodePcm8k, probeDurationMs } from './media/ffmpeg.ts';
import { createAlignmentCapture, createSourceResolver, inspectLocalFile, type ComputeSpfp1, type LocalFileInfo, type Spqh1 } from './media/source.ts';
import { MpvMediaLoader } from './mpv/MpvMediaLoader.ts';
import { MpvSyncPlayer, type UserAction } from './mpv/MpvSyncPlayer.ts';
import { spawnMpv, type MpvProcess } from './mpv/spawn.ts';
import { attachOsd, statusText } from './osd.ts';
import { TICKS_PER_MS } from './version.ts';

export interface TransportFactoryOptions {
    baseUrl: string; accessToken: string; deviceId: string; deviceName: string; client: string; version: string;
    /** Own user name; lets the transport find its session id from HybridState when GET Sessions is forbidden (guests). */
    userName?: string;
}

/** A Transport that may need explicit connect/close (FetchTransport). */
export type HostTransport = Transport & { connect?(): Promise<void>; close?(): void | Promise<void> };

/** Runtime pieces of the shared core (bundled from jellyfin-web; fakes in tests). */
export interface SharedCore {
    createTransport(o: TransportFactoryOptions): HostTransport;
    createSession(o: HybridSessionOptions): HybridSyncSessionApi;
    spqh1: Spqh1;
    computeSpfp1: ComputeSpfp1;
}

export interface RunOptions {
    baseUrl: string;
    token: string;
    userName?: string;
    device: DeviceInfo;
    file?: string;
    guest: boolean;
    mpvArgs: string[];
    mpvBin?: string;
    verbose: boolean;
    /** Creates or joins the group once the session is listening. */
    /** Joins or creates the group; `local` is the inspected file, when there is one. */
    enter(api: JellyfinApi, local: LocalFileInfo | null): Promise<void>;
    /** Called once with the group id after GroupJoined. */
    onGroupJoined?(groupId: string, api: JellyfinApi): void | Promise<void>;
}

export function makeLogger(verbose: boolean): Logger {
    const out = (level: string) => (...a: unknown[]) => {
        process.stderr.write(`[${new Date().toISOString()}] ${level} ${a.map(x => (x instanceof Error ? x.stack ?? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
    };
    const noop = () => {};
    return { debug: verbose ? out('debug') : noop, info: verbose ? out('info') : noop, warn: out('warn'), error: out('error') };
}

/** content = local * Scale + Offset (spec §5); identity until the server tells otherwise. */
export function localToContentMs(localMs: number, s: MemberSourceStatus | null): number {
    if (!s) return localMs;
    return localMs * s.Scale + s.OffsetTicks / TICKS_PER_MS;
}

/** Key bindings registered in mpv; they send script-message syncplay-* back to us. */
export const KEY_BINDINGS: Array<[string, string]> = [
    ['Alt+RIGHT', 'script-message syncplay-offset 100'],
    ['Alt+LEFT', 'script-message syncplay-offset -100'],
    ['Alt+UP', 'script-message syncplay-offset 1000'],
    ['Alt+DOWN', 'script-message syncplay-offset -1000'],
    ['Alt+0', 'script-message syncplay-offset-reset'],
    ['Alt+s', 'script-message syncplay-status']
];

export async function runSession(core: SharedCore, opts: RunOptions): Promise<number> {
    const log = makeLogger(opts.verbose);
    const api = new JellyfinApi(opts.baseUrl, opts.device, opts.token);
    let mpv: MpvProcess | null = null;
    let transport: HostTransport | null = null;
    let session: HybridSyncSessionApi | null = null;
    const offs: Array<() => void> = [];

    const notify = (text: string, durationMs = 3000) => {
        process.stderr.write(`${text}\n`);
        mpv?.ipc.command('show-text', text, durationMs).catch(() => undefined);
    };

    let cleaning: Promise<void> | null = null;
    const cleanup = () => cleaning ??= (async () => {
        offs.splice(0).forEach(o => o());
        await session?.stop().catch(e => log.debug('session stop', e));
        await api.leaveGroup().catch(e => log.debug('leave', e));
        if (opts.guest) await api.logout().catch(e => log.debug('logout', e));
        await Promise.resolve(transport?.close?.()).catch(e => log.debug('transport close', e));
        await mpv?.quit().catch(() => undefined);
    })();

    try {
        if (opts.file) process.stderr.write(`${t('run.hashing', { file: opts.file })}\n`);
        const local = opts.file
            ? inspectLocalFile(opts.file, { spqh1: core.spqh1, probeDurationMs: f => probeDurationMs(f) })
            : null;
        // Fail early on unreadable files, before mpv and the group are involved.
        if (local) await local;

        mpv = await spawnMpv({ bin: opts.mpvBin, args: opts.mpvArgs, verbose: opts.verbose });
        const ipc = mpv.ipc;
        let groupState: HybridSyncSessionApi['state'] = null;
        const player = new MpvSyncPlayer(ipc, { holdUserUnpause: () => groupState?.State !== 'Playing' });
        await player.init();
        const loader = new MpvMediaLoader(ipc, player, {
            localFile: opts.file,
            streamUrl: itemId => `${opts.baseUrl}/Videos/${encodeURIComponent(itemId)}/stream?static=true&ApiKey=${encodeURIComponent(opts.token)}`,
            onLoaded: (_req, path) => log.info('loaded', path === opts.file ? 'local file' : 'server stream'),
            onNoFirstFrame: () => {
                log.warn('mpv loaded the file but showed no frame');
                process.stderr.write(`${t('run.no_first_frame')}\n`);
            }
        });

        transport = core.createTransport({
            baseUrl: opts.baseUrl, accessToken: opts.token, deviceId: opts.device.deviceId,
            deviceName: opts.device.deviceName, client: opts.device.client, version: opts.device.version,
            userName: opts.userName
        });
        await transport.connect?.();

        session = core.createSession({
            transport, player, mediaLoader: loader, clientKind: 'Mpv',
            resolveSource: createSourceResolver(local ? () => local : null),
            captureAlignment: opts.file
                ? createAlignmentCapture(opts.file, { computeSpfp1: core.computeSpfp1, decodePcm8k: (f, s, n) => decodePcm8k(f, s, n) })
                : undefined,
            logger: log,
            onBattery: cachedOnBattery()
        });
        const s = session;
        const selfId = () => transport?.getSessionId() ?? null;

        let ownSource: MemberSourceStatus | null = null;
        let lastDiff: number | null = null;
        let manualOffsetMs = 0;
        let joinedNotified = false;
        offs.push(
            attachOsd(s, { notify, selfSessionId: selfId }),
            s.on('state', st => { groupState = st; }),
            s.on('source', src => { ownSource = src; }),
            s.on('diff', d => { lastDiff = d; }),
            s.on('groupUpdate', u => {
                if (u.Type === 'GroupJoined' && !joinedNotified) {
                    joinedNotified = true;
                    Promise.resolve(opts.onGroupJoined?.(u.GroupId, api)).catch(e => log.warn('onGroupJoined', e));
                }
                if (u.Type === 'GroupDoesNotExist' || u.Type === 'GroupLeft' || u.Type === 'NotInGroup') {
                    log.info('group update', u.Type);
                }
            }),
            player.onUserAction((a: UserAction) => {
                // mpv arranca sin pausa, así que suelta un «unpause» antes de que el grupo
                // conteste; mandarlo entonces es un 403 garantizado y asusta sin motivo.
                if (!joinedNotified && !groupState) {
                    notify(t('osd.joining_still'));
                    log.debug('user action before joining', a);
                    return;
                }
                const req = a.type === 'pause' ? s.requestPause()
                    : a.type === 'unpause' ? s.requestUnpause()
                        : s.requestSeek(localToContentMs(a.positionMs, ownSource));
                log.debug('user action', a);
                req.catch(e => notify(t('osd.request_failed', { message: (e as Error).message })));
            }),
            ipc.on('client-message', e => {
                const args = Array.isArray(e.args) ? e.args.map(String) : [];
                if (args[0] === 'syncplay-offset' || args[0] === 'syncplay-offset-reset') {
                    manualOffsetMs = args[0] === 'syncplay-offset-reset' ? 0 : manualOffsetMs + Number(args[1] ?? 0);
                    s.setManualOffsetMs(manualOffsetMs)
                        .then(() => notify(t('osd.manual_offset', { offset: manualOffsetMs })))
                        .catch(err => notify(t('osd.request_failed', { message: (err as Error).message })));
                } else if (args[0] === 'syncplay-status') {
                    notify(statusText(s.state ?? groupState, selfId(), lastDiff), 6000);
                }
            })
        );
        for (const [key, cmd] of KEY_BINDINGS) await ipc.command('keybind', key, cmd).catch(e => log.debug('keybind', e));

        await s.start();
        await api.reportCapabilities().catch(e => log.debug('capabilities', e));
        notify(t('run.waiting'), 5000);
        await opts.enter(api, local ? await local : null);

        const stop = new Promise<void>(resolve => {
            const onSignal = () => resolve();
            process.once('SIGINT', onSignal);
            process.once('SIGTERM', onSignal);
            offs.push(() => { process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal); });
            mpv!.exited.then(() => resolve());
            ipc.onClose(() => resolve());
        });
        await stop;
        process.stderr.write(`${t('run.leaving')}\n`);
        await cleanup();
        return 0;
    } catch (err) {
        await cleanup();
        throw err;
    }
}
