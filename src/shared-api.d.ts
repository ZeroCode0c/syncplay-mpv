/*
 * Fallback type declarations for the shared Hybrid SyncPlay core (spec §5 and §7).
 *
 * TypeScript resolves '@syncplay/shared/*' through tsconfig "paths" first; these ambient
 * declarations are used only while a module does not exist yet in the jellyfin-web checkout.
 * When the real file exists it wins, so the typecheck validates this client against it.
 * Nothing here is runtime code: the implementation is always bundled from jellyfin-web.
 */

declare module '@syncplay/shared/HybridSyncSession' {
    import type { HybridSessionOptions, HybridSyncSessionApi } from '@syncplay/shared/contracts';
    export const HybridSyncSession: new (options: HybridSessionOptions) => HybridSyncSessionApi;
}

declare module '@syncplay/shared/transport/FetchTransport' {
    import type { Transport } from '@syncplay/shared/contracts';
    export interface FetchTransportOptions {
        baseUrl: string; accessToken: string; deviceId: string; deviceName: string; client: string; version: string;
        userName?: string;
    }
    export const FetchTransport: new (options: FetchTransportOptions) => Transport & { connect(): Promise<void>; close(): void };
}

declare module '@syncplay/shared/transport/invite' {
    import type { InviteRedeemResult } from '@syncplay/shared/contracts';
    export function redeemInvite(
        baseUrl: string, token: string, displayName: string,
        device: { deviceId: string; deviceName: string; client: string; version: string }
    ): Promise<InviteRedeemResult>;
    export function parseInviteUrl(url: string): { baseUrl: string; token: string };
}

declare module '@syncplay/shared/hash/spqh1' {
    export function spqh1(read: (offset: number, length: number) => Promise<Uint8Array>, size: number): Promise<string>;
}

declare module '@syncplay/shared/alignment/spfp1' {
    export function computeSpfp1(pcm8k: Float32Array): Float32Array;
}
