import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MpvIpcClient } from './ipc.ts';

export interface MpvProcess {
    child: ChildProcess;
    ipc: MpvIpcClient;
    socketPath: string;
    /** Resolves when mpv exits (code or signal). */
    exited: Promise<number | null>;
    quit(): Promise<void>;
}

export function socketPathFor(env: NodeJS.ProcessEnv = process.env): string {
    const dir = env.XDG_RUNTIME_DIR && path.isAbsolute(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : os.tmpdir();
    return path.join(dir, `syncplay-mpv-${process.pid}-${randomBytes(4).toString('hex')}.sock`);
}

/**
 * The IPC socket the user asked mpv for (`--input-ipc-server=PATH` or `--input-ipc-server PATH`,
 * the last one wins as in mpv). The client then talks to mpv on that socket instead of its own:
 * otherwise the user's option would replace ours and the client could not reach mpv.
 */
export function userIpcSocket(userArgs: string[]): string | null {
    let found: string | null = null;
    for (let i = 0; i < userArgs.length; i++) {
        const a = userArgs[i];
        if (a.startsWith('--input-ipc-server=')) found = a.slice('--input-ipc-server='.length) || null;
        else if (a === '--input-ipc-server' && i + 1 < userArgs.length) found = userArgs[++i] || null;
    }
    return found;
}

/** Base arguments; user arguments come last so they can override (e.g. --force-window=no). */
export function mpvArgs(socketPath: string, userArgs: string[], title = 'syncplay-mpv'): string[] {
    return [
        '--idle=yes',
        `--input-ipc-server=${socketPath}`,
        '--keep-open=yes',
        '--af=scaletempo2',
        '--force-window=yes',
        '--hr-seek=yes',
        `--title=${title}`,
        ...userArgs
    ];
}

export async function spawnMpv(opts: { bin?: string; args: string[]; verbose?: boolean; socketPath?: string }): Promise<MpvProcess> {
    const socketPath = opts.socketPath ?? userIpcSocket(opts.args) ?? socketPathFor();
    const child = spawn(opts.bin ?? 'mpv', mpvArgs(socketPath, opts.args), {
        stdio: ['ignore', opts.verbose ? 'inherit' : 'ignore', 'inherit']
    });
    let alive = true;
    const exited = new Promise<number | null>(resolve => {
        child.once('exit', code => { alive = false; resolve(code); });
        child.once('error', () => { alive = false; resolve(null); });
    });
    exited.then(() => rm(socketPath, { force: true })).catch(() => undefined);
    let ipc: MpvIpcClient;
    try {
        ipc = await MpvIpcClient.connect(socketPath, { timeoutMs: 15_000, isAlive: () => alive });
    } catch (err) {
        child.kill();
        throw err;
    }
    return {
        child, ipc, socketPath, exited,
        async quit() {
            if (!alive) return;
            await ipc.command('quit').catch(() => undefined);
            const t = setTimeout(() => child.kill('SIGTERM'), 3000);
            await exited;
            clearTimeout(t);
        }
    };
}
