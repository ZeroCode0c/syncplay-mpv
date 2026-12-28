import readline from 'node:readline';

/** Reads one line; prompt goes to stderr so stdout stays clean for machine output. */
export async function promptLine(question: string, input: NodeJS.ReadableStream = process.stdin): Promise<string | null> {
    const rl = readline.createInterface({ input, output: process.stderr, terminal: false });
    process.stderr.write(question);
    try {
        for await (const line of rl) return line;
        return null;
    } finally {
        rl.close();
    }
}

/** Reads a password without echo on a TTY; falls back to a plain line read (pipes). */
export async function promptHidden(question: string): Promise<string | null> {
    const stdin = process.stdin;
    if (!stdin.isTTY) return promptLine(question);
    process.stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    return new Promise(resolve => {
        let value = '';
        const finish = (v: string | null) => {
            stdin.setRawMode(false);
            stdin.pause();
            stdin.off('data', onData);
            process.stderr.write('\n');
            resolve(v);
        };
        const onData = (chunk: string) => {
            for (const ch of chunk) {
                if (ch === '\r' || ch === '\n') return finish(value);
                if (ch === '\u0003') { finish(null); process.kill(process.pid, 'SIGINT'); return; }
                if (ch === '\u0004') return finish(value.length ? value : null);
                if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
                else if (ch >= ' ') value += ch;
            }
        };
        stdin.on('data', onData);
    });
}
