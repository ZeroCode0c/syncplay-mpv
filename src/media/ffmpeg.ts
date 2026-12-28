import { spawn } from 'node:child_process';

function run(bin: string, args: string[], maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks: Buffer[] = [];
        let size = 0;
        let stderr = '';
        child.stdout.on('data', (c: Buffer) => {
            size += c.length;
            if (size > maxBytes) { child.kill(); reject(new Error(`${bin}: output too large`)); return; }
            chunks.push(c);
        });
        child.stderr.on('data', (c: Buffer) => { stderr = (stderr + c.toString()).slice(-2000); });
        child.once('error', reject);
        child.once('close', code => {
            if (code === 0) resolve(Buffer.concat(chunks));
            else reject(new Error(`${bin} exited with ${code}: ${stderr.trim()}`));
        });
    });
}

/** Container duration in ms via ffprobe, or null when ffprobe is missing or cannot tell. */
export async function probeDurationMs(file: string, bin = process.env.SYNCPLAY_MPV_FFPROBE ?? 'ffprobe'): Promise<number | null> {
    try {
        const out = await run(bin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file]);
        const s = Number.parseFloat(out.toString().trim());
        return Number.isFinite(s) && s > 0 ? Math.round(s * 1000) : null;
    } catch {
        return null;
    }
}

/** Decodes [startMs, startMs + seconds) of ffmpeg's default audio stream (no -map, like the server) to mono float32 PCM at 8000 Hz. */
export async function decodePcm8k(file: string, startMs: number, seconds: number, bin = process.env.SYNCPLAY_MPV_FFMPEG ?? 'ffmpeg'): Promise<Float32Array> {
    const buf = await run(bin, [
        '-nostdin', '-v', 'error',
        '-ss', (Math.max(0, startMs) / 1000).toFixed(3), '-t', String(seconds),
        '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'
    ]);
    // Copy into an aligned buffer; Buffer slices may start at any byte offset.
    const n = Math.floor(buf.length / 4);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = buf.readFloatLE(i * 4);
    return out;
}
