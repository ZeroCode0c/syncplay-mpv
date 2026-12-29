import { parseArgs } from 'node:util';

import { isHandoffUrl, parseHandoffUrl, type Handoff } from './handoff.ts';

export interface GlobalOptions {
    verbose: boolean;
    noLangPrompt: boolean;
    /** Extra arguments for mpv: every --mpv-args value (shell-split) plus everything after "--". */
    mpvArgs: string[];
    mpvBin?: string;
}

export type Command =
    | { cmd: 'help'; topic?: string }
    | { cmd: 'version' }
    | { cmd: 'join-invite'; inviteUrl: string; name?: string; file?: string; itemId?: string; handover?: boolean }
    | { cmd: 'join-group'; groupId: string; file?: string; itemId?: string; server?: string }
    | { cmd: 'login'; server: string; user: string }
    | { cmd: 'logout' }
    | { cmd: 'create'; name: string; itemId?: string; file?: string; invite: boolean }
    | { cmd: 'list' }
    | { cmd: 'invite'; groupId?: string; expiresMinutes?: number; maxUses?: number }
    | { cmd: 'lang'; code?: string; reset: boolean };

export type ParsedArgs = Command & { global: GlobalOptions };

/** A command line error; `key`/`vars` are an i18n message. */
export class UsageError extends Error {
    readonly key: string;
    readonly vars: Record<string, unknown>;
    constructor(key: string, vars: Record<string, unknown> = {}) {
        super(key);
        this.name = 'UsageError';
        this.key = key;
        this.vars = vars;
    }
}

/** Minimal shell-like word splitting: whitespace separated, '…' and "…" quotes, backslash escapes. */
export function splitShellWords(input: string): string[] {
    const out: string[] = [];
    let cur = '';
    let inWord = false;
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < input.length; i++) {
        const c = input[i]!;
        if (quote) {
            if (c === quote) quote = null;
            else if (c === '\\' && quote === '"' && i + 1 < input.length) cur += input[++i];
            else cur += c;
        } else if (c === '"' || c === "'") {
            quote = c; inWord = true;
        } else if (c === '\\' && i + 1 < input.length) {
            cur += input[++i]; inWord = true;
        } else if (/\s/.test(c)) {
            if (inWord) { out.push(cur); cur = ''; inWord = false; }
        } else {
            cur += c; inWord = true;
        }
    }
    if (quote) throw new UsageError('error.unterminated_quote');
    if (inWord) out.push(cur);
    return out;
}

const options = {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'V' },
    verbose: { type: 'boolean', short: 'v' },
    'no-lang-prompt': { type: 'boolean' },
    'mpv-args': { type: 'string', multiple: true },
    mpv: { type: 'string' },
    name: { type: 'string' },
    group: { type: 'string' },
    server: { type: 'string' },
    user: { type: 'string' },
    hybrid: { type: 'string' },
    item: { type: 'string' },
    invite: { type: 'boolean' },
    'expires-minutes': { type: 'string' },
    'max-uses': { type: 'string' },
    reset: { type: 'boolean' }
} as const;

const COMMANDS = ['join', 'login', 'logout', 'create', 'list', 'invite', 'lang', 'help', 'version'];

function positiveInt(flag: string, value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) throw new UsageError('error.bad_number', { flag });
    return n;
}

export function parseCli(argv: string[]): ParsedArgs {
    const sep = argv.indexOf('--');
    const raw = sep >= 0 ? argv.slice(0, sep) : argv;
    // "--mpv-args --fs" would be rejected by parseArgs as ambiguous; its value always starts with a dash.
    const own: string[] = [];
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '--mpv-args' && i + 1 < raw.length) own.push(`--mpv-args=${raw[++i]}`);
        else own.push(raw[i]!);
    }
    const passthrough = sep >= 0 ? argv.slice(sep + 1) : [];

    let parsed;
    try {
        parsed = parseArgs({ args: own, options, allowPositionals: true, strict: true });
    } catch (err) {
        throw new UsageError('error.bad_args', { detail: (err as Error).message });
    }
    const { values: v, positionals } = parsed;
    const global: GlobalOptions = {
        verbose: v.verbose ?? false,
        noLangPrompt: v['no-lang-prompt'] ?? false,
        mpvArgs: [...(v['mpv-args'] ?? []).flatMap(splitShellWords), ...passthrough],
        mpvBin: v.mpv
    };

    const [name, ...rest] = positionals;
    if (v.version) return { cmd: 'version', global };
    // The desktop hands over a bare URL and nothing else, so it has to stand on its own.
    if (name && isHandoffUrl(name)) {
        tooManyFrom(rest, 1);
        return { ...commandFromHandoff(parseHandoffUrl(name), rest[0]), global };
    }
    if (!name || v.help || name === 'help') {
        return { cmd: 'help', topic: name === 'help' ? rest[0] : name, global };
    }
    if (!COMMANDS.includes(name)) throw new UsageError('error.unknown_command', { command: name });

    const tooMany = (max: number) => {
        if (rest.length > max) throw new UsageError('error.extra_args', { args: rest.slice(max).join(' ') });
    };

    switch (name) {
        case 'version':
            return { cmd: 'version', global };
        case 'join': {
            if (v.group !== undefined) {
                if (!v.group) throw new UsageError('error.missing_value', { flag: '--group' });
                tooMany(1);
                return { cmd: 'join-group', groupId: v.group, file: rest[0], global };
            }
            const [inviteUrl, file] = rest;
            if (!inviteUrl) throw new UsageError('error.join_missing_invite');
            tooMany(2);
            return { cmd: 'join-invite', inviteUrl, file, name: v.name, global };
        }
        case 'login': {
            if (!v.server) throw new UsageError('error.missing_value', { flag: '--server' });
            if (!v.user) throw new UsageError('error.missing_value', { flag: '--user' });
            tooMany(0);
            return { cmd: 'login', server: v.server, user: v.user, global };
        }
        case 'logout':
            tooMany(0);
            return { cmd: 'logout', global };
        case 'create': {
            const groupName = v.hybrid?.trim();
            if (!groupName) throw new UsageError('error.create_missing_hybrid');
            tooMany(1);
            return { cmd: 'create', name: groupName, itemId: v.item, file: rest[0], invite: v.invite ?? false, global };
        }
        case 'list':
            tooMany(0);
            return { cmd: 'list', global };
        case 'invite':
            tooMany(0);
            return {
                cmd: 'invite', groupId: v.group, global,
                expiresMinutes: positiveInt('--expires-minutes', v['expires-minutes']),
                maxUses: positiveInt('--max-uses', v['max-uses'])
            };
        case 'lang':
            tooMany(1);
            if (v.reset && rest[0]) throw new UsageError('error.extra_args', { args: rest[0] });
            return { cmd: 'lang', code: rest[0], reset: v.reset ?? false, global };
        default:
            return { cmd: 'help', global };
    }
}

function tooManyFrom(rest: string[], max: number): void {
    if (rest.length > max) throw new UsageError('error.extra_args', { args: rest.slice(max).join(' ') });
}

/** A handover becomes the join command it describes; the file, if any, still wins over the prompt. */
function commandFromHandoff(handoff: Handoff, file?: string): Command {
    if (handoff.inviteUrl) {
        return { cmd: 'join-invite', inviteUrl: handoff.inviteUrl, name: handoff.name, file, itemId: handoff.itemId, handover: handoff.handover };
    }
    return { cmd: 'join-group', groupId: handoff.groupId!, file, itemId: handoff.itemId, server: handoff.server };
}
