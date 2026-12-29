import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Persistent settings, stored as JSON with mode 600. Guest sessions are never stored. */
export interface Config {
    server?: string;
    token?: string;
    userId?: string;
    userName?: string;
    deviceId?: string;
    lang?: string;
    lastGroupId?: string;
    /**
     * Where your own copies live, as a starting point for the file dialog when the server has no
     * copy of what the group is watching. Overridden by SYNCPLAY_MPV_MEDIA_DIR.
     */
    mediaDir?: string;
}

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
    const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
        ? env.XDG_CONFIG_HOME
        : path.join(env.HOME ?? os.homedir(), '.config');
    return path.join(base, 'syncplay-mpv');
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
    return path.join(configDir(env), 'config.json');
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<Config> {
    try {
        const parsed: unknown = JSON.parse(await readFile(configPath(env), 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Config : {};
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
        throw err;
    }
}

/** Atomic write: temp file (mode 600) in the same directory, then rename. */
export async function saveConfig(cfg: Config, env: NodeJS.ProcessEnv = process.env): Promise<void> {
    const dir = configDir(env);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = configPath(env);
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, file);
}

export async function updateConfig(patch: Partial<Config>, env: NodeJS.ProcessEnv = process.env): Promise<Config> {
    const cfg = { ...await loadConfig(env), ...patch };
    for (const k of Object.keys(cfg) as (keyof Config)[]) {
        if (cfg[k] === undefined) delete cfg[k];
    }
    await saveConfig(cfg, env);
    return cfg;
}

export function newDeviceId(): string {
    return randomBytes(16).toString('hex');
}

/** Returns the stable device id, generating and saving one on first use. */
export async function ensureDeviceId(env: NodeJS.ProcessEnv = process.env): Promise<string> {
    const cfg = await loadConfig(env);
    if (cfg.deviceId) return cfg.deviceId;
    const deviceId = newDeviceId();
    await updateConfig({ deviceId }, env);
    return deviceId;
}
