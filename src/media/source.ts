import type { ContentDescriptor, SourceDeclaration } from '@syncplay/shared/contracts';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { TICKS_PER_MS } from '../version.ts';

export type Spqh1 = (read: (offset: number, length: number) => Promise<Uint8Array>, size: number) => Promise<string>;
export type ComputeSpfp1 = (pcm8k: Float32Array) => Float32Array;

export interface LocalFileInfo {
    path: string;
    fileName: string;
    sizeBytes: number;
    quickHash: string;
    durationMs: number | null;
}

/** SPQH1 over positional fs reads (only the first and last 64 KiB are read). */
export async function hashLocalFile(file: string, spqh1: Spqh1): Promise<{ size: number; hash: string }> {
    const fh = await open(file, 'r');
    try {
        const { size } = await fh.stat();
        const read = async (offset: number, length: number): Promise<Uint8Array> => {
            const buf = new Uint8Array(length);
            let done = 0;
            while (done < length) {
                const { bytesRead } = await fh.read(buf, done, length - done, offset + done);
                if (bytesRead === 0) break;
                done += bytesRead;
            }
            return done === length ? buf : buf.subarray(0, done);
        };
        return { size, hash: await spqh1(read, size) };
    } finally {
        await fh.close();
    }
}

export async function inspectLocalFile(file: string, deps: { spqh1: Spqh1; probeDurationMs(file: string): Promise<number | null> }): Promise<LocalFileInfo> {
    const st = await stat(file);
    if (!st.isFile()) throw new Error(`not a regular file: ${file}`);
    const [{ size, hash }, durationMs] = await Promise.all([hashLocalFile(file, deps.spqh1), deps.probeDurationMs(file)]);
    return { path: file, fileName: path.basename(file), sizeBytes: size, quickHash: hash, durationMs };
}

/**
 * resolveSource for HybridSessionOptions: a Local declaration when the user gave a file
 * (inspected once and cached), otherwise Stream (logged-in users only).
 */
export function createSourceResolver(local: (() => Promise<LocalFileInfo>) | null): (content: ContentDescriptor) => Promise<SourceDeclaration> {
    let cached: Promise<LocalFileInfo> | null = null;
    return async content => {
        if (!local) return { PlaylistItemId: content.PlaylistItemId, Kind: 'Stream' };
        cached ??= local();
        let info: LocalFileInfo;
        try {
            info = await cached;
        } catch (err) {
            cached = null;
            throw err;
        }
        return {
            PlaylistItemId: content.PlaylistItemId,
            Kind: 'Local',
            QuickHash: info.quickHash,
            FileSizeBytes: info.sizeBytes,
            DurationTicks: info.durationMs === null ? null : Math.round(info.durationMs * TICKS_PER_MS),
            FileName: info.fileName
        };
    };
}

/** SPFP1 frame rate (8000 Hz / 200 samples). */
export const SPFP1_FRAMES_PER_SECOND = 40;
/** Extra audio decoded past the window: some decoders (AAC) return a few samples short. */
export const ALIGNMENT_DECODE_PADDING_S = 0.5;

/**
 * captureAlignment for HybridSessionOptions: ffmpeg window decode -> SPFP1 features.
 * Decodes `seconds + 0.5` starting exactly at localStartMs (feature frame 0 = localStartMs)
 * and truncates to `seconds * 40` features.
 */
export function createAlignmentCapture(
    file: string,
    deps: { computeSpfp1: ComputeSpfp1; decodePcm8k(file: string, startMs: number, seconds: number): Promise<Float32Array> }
): (localStartMs: number, seconds: number) => Promise<number[] | null> {
    return async (localStartMs, seconds) => {
        const pcm = await deps.decodePcm8k(file, localStartMs, seconds + ALIGNMENT_DECODE_PADDING_S);
        if (pcm.length < 8000) return null; // less than a second of audio: nothing to align
        const features = deps.computeSpfp1(pcm);
        return Array.from(features.subarray(0, Math.round(seconds * SPFP1_FRAMES_PER_SECOND)));
    };
}
