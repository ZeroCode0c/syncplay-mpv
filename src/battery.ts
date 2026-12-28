import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = '/sys/class/power_supply';

/** true when a battery is discharging, false when there is a battery that is not, null if unknown (no sysfs, desktop). */
export function readOnBattery(root = ROOT): boolean | null {
    let entries: string[];
    try {
        entries = readdirSync(root);
    } catch {
        return null;
    }
    let sawBattery = false;
    for (const name of entries) {
        try {
            const dir = path.join(root, name);
            const type = readFileSync(path.join(dir, 'type'), 'utf8').trim();
            if (type === 'Mains' && readFileSync(path.join(dir, 'online'), 'utf8').trim() === '1') return false;
            if (type !== 'Battery') continue;
            sawBattery = true;
            if (readFileSync(path.join(dir, 'status'), 'utf8').trim() === 'Discharging') return true;
        } catch { /* unreadable entry */ }
    }
    return sawBattery ? false : null;
}

/** Cached variant for the metrics loop (reads sysfs at most every `ttlMs`). */
export function cachedOnBattery(ttlMs = 30_000, read = readOnBattery): () => boolean | null {
    let at = -Infinity;
    let value: boolean | null = null;
    return () => {
        const now = Date.now();
        if (now - at > ttlMs) { value = read(); at = now; }
        return value;
    };
}
