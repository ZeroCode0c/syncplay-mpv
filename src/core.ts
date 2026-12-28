/*
 * The only module that loads the shared Hybrid SyncPlay core at runtime.
 * '@syncplay/shared' is an esbuild alias for jellyfin-web/src/plugins/syncPlay/shared
 * (override with SYNCPLAY_SHARED_DIR at build time). Everything else in this client
 * receives these pieces through SharedCore so it can be tested with fakes.
 */
import { computeSpfp1 } from '@syncplay/shared/alignment/spfp1';
import { spqh1 } from '@syncplay/shared/hash/spqh1';
import { HybridSyncSession } from '@syncplay/shared/HybridSyncSession';
import { FetchTransport } from '@syncplay/shared/transport/FetchTransport';
import { parseInviteUrl, redeemInvite } from '@syncplay/shared/transport/invite';
import type { HostTransport, SharedCore } from './run.ts';

export const sharedCore: SharedCore = {
    createTransport: o => new FetchTransport(o) as HostTransport,
    createSession: o => new HybridSyncSession(o),
    spqh1,
    computeSpfp1
};

export { parseInviteUrl, redeemInvite };
