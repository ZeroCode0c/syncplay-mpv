import net from 'node:net';
import type { Duplex } from 'node:stream';

export interface MpvEvent {
    event: string;
    [key: string]: unknown;
}

export class MpvError extends Error {
    readonly command: unknown[];
    readonly mpvError: string;
    constructor(command: unknown[], mpvError: string) {
        super(`mpv command ${JSON.stringify(command[0])} failed: ${mpvError}`);
        this.name = 'MpvError';
        this.command = command;
        this.mpvError = mpvError;
    }
}

interface Pending {
    resolve(v: unknown): void;
    reject(e: Error): void;
    command: unknown[];
    timer: NodeJS.Timeout;
}

/**
 * JSON IPC client for mpv (--input-ipc-server): one JSON object per line, request ids,
 * events and observe_property dispatch.
 */
export class MpvIpcClient {
    private nextRequestId = 1;
    private nextObserveId = 1;
    private buffer = '';
    private readonly pending = new Map<number, Pending>();
    private readonly observers = new Map<number, (value: unknown) => void>();
    private readonly eventListeners = new Map<string, Set<(e: MpvEvent) => void>>();
    private readonly closeListeners = new Set<() => void>();
    private closed = false;

    private readonly socket: Duplex;
    private readonly requestTimeoutMs: number;

    constructor(socket: Duplex, requestTimeoutMs = 10_000) {
        this.socket = socket;
        this.requestTimeoutMs = requestTimeoutMs;
        socket.setEncoding?.('utf8');
        socket.on('data', (chunk: string | Buffer) => this.onData(chunk.toString()));
        socket.on('close', () => this.handleClose());
        socket.on('end', () => this.handleClose());
        socket.on('error', () => this.handleClose());
    }

    /** Connects to a unix socket, retrying until `timeoutMs` (mpv creates it shortly after start). */
    static async connect(socketPath: string, opts: { timeoutMs?: number; requestTimeoutMs?: number; isAlive?: () => boolean } = {}): Promise<MpvIpcClient> {
        const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
        let lastErr: unknown;
        while (Date.now() < deadline) {
            if (opts.isAlive && !opts.isAlive()) break;
            try {
                const sock = await new Promise<net.Socket>((resolve, reject) => {
                    const s = net.createConnection(socketPath);
                    s.once('connect', () => { s.removeAllListeners('error'); resolve(s); });
                    s.once('error', reject);
                });
                return new MpvIpcClient(sock, opts.requestTimeoutMs);
            } catch (err) {
                lastErr = err;
                await new Promise(r => setTimeout(r, 50));
            }
        }
        throw new Error(`could not connect to mpv IPC socket ${socketPath}: ${(lastErr as Error | undefined)?.message ?? 'mpv exited'}`);
    }

    get isClosed(): boolean { return this.closed; }

    command(...command: unknown[]): Promise<unknown> {
        if (this.closed) return Promise.reject(new Error('mpv IPC connection is closed'));
        const id = this.nextRequestId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`mpv command ${JSON.stringify(command[0])} timed out`));
            }, this.requestTimeoutMs);
            this.pending.set(id, { resolve, reject, command, timer });
            this.socket.write(JSON.stringify({ command, request_id: id }) + '\n');
        });
    }

    getProperty<T = unknown>(name: string): Promise<T> {
        return this.command('get_property', name) as Promise<T>;
    }

    setProperty(name: string, value: unknown): Promise<unknown> {
        return this.command('set_property', name, value);
    }

    /** observe_property; the callback receives every value (mpv also sends the initial one). */
    async observe(name: string, cb: (value: unknown) => void): Promise<() => void> {
        const id = this.nextObserveId++;
        this.observers.set(id, cb);
        try {
            await this.command('observe_property', id, name);
        } catch (err) {
            this.observers.delete(id);
            throw err;
        }
        return () => {
            this.observers.delete(id);
            if (!this.closed) this.command('unobserve_property', id).catch(() => undefined);
        };
    }

    on(event: string, cb: (e: MpvEvent) => void): () => void {
        let set = this.eventListeners.get(event);
        if (!set) this.eventListeners.set(event, set = new Set());
        set.add(cb);
        return () => { set.delete(cb); };
    }

    /** Resolves with the next `event` for which `filter` holds; rejects on timeout or close. */
    waitFor(event: string, timeoutMs: number, filter: (e: MpvEvent) => boolean = () => true): Promise<MpvEvent> {
        return new Promise((resolve, reject) => {
            const done = (fn: () => void) => { clearTimeout(timer); off(); offClose(); fn(); };
            const off = this.on(event, e => { if (filter(e)) done(() => resolve(e)); });
            const offClose = this.onClose(() => done(() => reject(new Error('mpv IPC connection closed'))));
            const timer = setTimeout(() => done(() => reject(new Error(`timed out waiting for mpv event ${event}`))), timeoutMs);
        });
    }

    onClose(cb: () => void): () => void {
        this.closeListeners.add(cb);
        return () => { this.closeListeners.delete(cb); };
    }

    close(): void {
        this.socket.end();
        this.socket.destroy();
        this.handleClose();
    }

    private onData(chunk: string): void {
        this.buffer += chunk;
        let nl: number;
        while ((nl = this.buffer.indexOf('\n')) >= 0) {
            const line = this.buffer.slice(0, nl).trim();
            this.buffer = this.buffer.slice(nl + 1);
            if (line) this.onLine(line);
        }
    }

    private onLine(line: string): void {
        let msg: Record<string, unknown>;
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }
        if (typeof msg.request_id === 'number' && 'error' in msg && !('event' in msg)) {
            const p = this.pending.get(msg.request_id);
            if (!p) return;
            this.pending.delete(msg.request_id);
            clearTimeout(p.timer);
            if (msg.error === 'success') p.resolve(msg.data);
            else p.reject(new MpvError(p.command, String(msg.error)));
            return;
        }
        if (typeof msg.event === 'string') {
            if (msg.event === 'property-change' && typeof msg.id === 'number') {
                this.observers.get(msg.id)?.(msg.data);
            }
            for (const cb of [...this.eventListeners.get(msg.event) ?? []]) cb(msg as MpvEvent);
        }
    }

    private handleClose(): void {
        if (this.closed) return;
        this.closed = true;
        for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error('mpv IPC connection closed'));
        }
        this.pending.clear();
        for (const cb of [...this.closeListeners]) cb();
    }
}
