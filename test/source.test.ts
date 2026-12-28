import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createAlignmentCapture, createSourceResolver, hashLocalFile, inspectLocalFile, type Spqh1 } from '../src/media/source.ts';
import { localToContentMs } from '../src/run.ts';
import type { ContentDescriptor } from '@syncplay/shared/contracts';

let dir: string;
let file: string;
before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'spmpv-src-'));
    file = path.join(dir, 'clip.mkv');
    const buf = Buffer.alloc(200_000);
    for (let i = 0; i < buf.length; i++) buf[i] = i % 251;
    await writeFile(file, buf);
});
after(async () => { await rm(dir, { recursive: true, force: true }); });

/** Reference SPQH1 (spec §4) used as the fake shared implementation. */
const refSpqh1: Spqh1 = async (read, size) => {
    const MASK = (1n << 64n) - 1n;
    let h = BigInt(size);
    const n = Math.min(65536, size);
    for (const off of [0, size - n]) {
        const bytes = await read(off, n);
        const padded = new Uint8Array(Math.ceil(bytes.length / 8) * 8);
        padded.set(bytes);
        const dv = new DataView(padded.buffer);
        for (let i = 0; i < padded.length; i += 8) h = (h + dv.getBigUint64(i, true)) & MASK;
    }
    return h.toString(16).padStart(16, '0');
};

test('fs reads feed spqh1 the head and tail of the file (spec vector)', async () => {
    const reads: Array<[number, number]> = [];
    const r = await hashLocalFile(file, async (read, size) => {
        return refSpqh1(async (o, l) => { reads.push([o, l]); return read(o, l); }, size);
    });
    assert.equal(r.size, 200_000);
    assert.equal(r.hash, 'e19d5212c9812cd6');
    assert.deepEqual(reads, [[0, 65536], [200_000 - 65536, 65536]]);
});

test('resolveSource declares Local with hash, size, duration in ticks and name; caches the inspection', async () => {
    let inspections = 0;
    const resolve = createSourceResolver(() => {
        inspections++;
        return inspectLocalFile(file, { spqh1: refSpqh1, probeDurationMs: async () => 12_345 });
    });
    const content = { PlaylistItemId: 'p1' } as ContentDescriptor;
    const d = await resolve(content);
    await resolve({ PlaylistItemId: 'p2' } as ContentDescriptor);
    assert.deepEqual(d, {
        PlaylistItemId: 'p1', Kind: 'Local', QuickHash: 'e19d5212c9812cd6',
        FileSizeBytes: 200_000, DurationTicks: 123_450_000, FileName: 'clip.mkv'
    });
    assert.equal(inspections, 1);
});

test('without a file the declaration is Stream', async () => {
    const d = await createSourceResolver(null)({ PlaylistItemId: 'p1' } as ContentDescriptor);
    assert.deepEqual(d, { PlaylistItemId: 'p1', Kind: 'Stream' });
});

test('missing files fail and are retried on the next call', async () => {
    let calls = 0;
    const resolve = createSourceResolver(() => { calls++; return inspectLocalFile(path.join(dir, 'nope.mkv'), { spqh1: refSpqh1, probeDurationMs: async () => null }); });
    await assert.rejects(resolve({ PlaylistItemId: 'p' } as ContentDescriptor));
    await assert.rejects(resolve({ PlaylistItemId: 'p' } as ContentDescriptor));
    assert.equal(calls, 2);
});

test('alignment capture decodes the window and returns SPFP1 features', async () => {
    const seen: unknown[] = [];
    const capture = createAlignmentCapture(file, {
        decodePcm8k: async (f, s, n) => { seen.push([path.basename(f), s, n]); return new Float32Array(8000 * n); },
        computeSpfp1: pcm => new Float32Array(pcm.length / 200).fill(0.5)
    });
    const features = await capture(10_000, 30);
    // decodes half a second more and truncates to exactly seconds * 40 features
    assert.deepEqual(seen, [['clip.mkv', 10_000, 30.5]]);
    assert.equal(features?.length, 1200);
    const shortDecode = createAlignmentCapture(file, {
        decodePcm8k: async () => new Float32Array(8000 * 30 - 37), // AAC-style: a few samples short
        computeSpfp1: pcm => new Float32Array(Math.floor(pcm.length / 200))
    });
    assert.equal((await shortDecode(0, 30))?.length, 1199, 'never padded with invented frames');
    const short = createAlignmentCapture(file, { decodePcm8k: async () => new Float32Array(100), computeSpfp1: () => new Float32Array() });
    assert.equal(await short(0, 30), null);
});

test('local -> content mapping', () => {
    assert.equal(localToContentMs(1000, null), 1000);
    const s = { SessionId: 's', PlaylistItemId: 'p', Kind: 'Local' as const, Status: 'Aligned' as const, OffsetTicks: 25_000_000, Scale: 25 / 23.976 };
    assert.ok(Math.abs(localToContentMs(10_000, s) - (10_000 * 25 / 23.976 + 2500)) < 1e-9);
});
