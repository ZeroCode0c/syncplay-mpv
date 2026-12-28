import type { MpvEvent } from '../src/mpv/ipc.ts';

/** In-memory mpv: properties, observe_property, events; the "user" can poke it directly. */
export class FakeMpv {
    props: Record<string, unknown> = {
        'time-pos': 0, pause: true, 'paused-for-cache': false, seeking: false, 'eof-reached': false, duration: 10, speed: 1
    };
    commands: unknown[][] = [];
    private observers = new Map<string, Array<(v: unknown) => void>>();
    private events = new Map<string, Set<(e: MpvEvent) => void>>();

    async command(...cmd: unknown[]): Promise<unknown> {
        this.commands.push(cmd);
        if (cmd[0] === 'seek') {
            this.doSeek(Number(cmd[1]));
        }
        return null;
    }
    async getProperty<T>(name: string): Promise<T> { return this.props[name] as T; }
    async setProperty(name: string, value: unknown): Promise<unknown> {
        this.commands.push(['set_property', name, value]);
        this.set(name, value);
        return null;
    }
    async observe(name: string, cb: (v: unknown) => void): Promise<() => void> {
        const list = this.observers.get(name) ?? [];
        list.push(cb);
        this.observers.set(name, list);
        const v = this.props[name];
        setImmediate(() => cb(v));
        return () => {};
    }
    on(event: string, cb: (e: MpvEvent) => void): () => void {
        let s = this.events.get(event);
        if (!s) this.events.set(event, s = new Set());
        s.add(cb);
        return () => { s.delete(cb); };
    }

    /** Property change as mpv would report it (asynchronously, only when the value changes). */
    set(name: string, value: unknown): void {
        if (this.props[name] === value) return;
        this.props[name] = value;
        setImmediate(() => this.observers.get(name)?.forEach(cb => cb(value)));
    }
    emit(event: string, extra: Record<string, unknown> = {}): void {
        setImmediate(() => this.events.get(event)?.forEach(cb => cb({ event, ...extra })));
    }
    /** seek → 'seek' event, time-pos change, 'playback-restart'. */
    doSeek(seconds: number): void {
        this.emit('seek');
        setImmediate(() => {
            this.set('time-pos', seconds);
            this.emit('playback-restart');
        });
    }
    // what a person does with the keyboard in mpv
    userTogglePause(): void { this.set('pause', !this.props.pause); }
    userSeek(seconds: number): void { this.doSeek(seconds); }
}

export const tick = (n = 3) => new Promise<void>(async resolve => {
    for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r));
    resolve();
});

export class FakeClock {
    t = 1000;
    now = () => this.t;
    advance(ms: number) { this.t += ms; }
}
