/**
 * The handover from a web room to this client.
 *
 * A page cannot hand a player a file — it does not know where anybody keeps their copy, and has
 * no business knowing. What it can do is open this client with what the *server* knows: which
 * group to join and which item is being watched. This client then asks the server where it keeps
 * that item and offers that path as a suggestion, which whoever is sitting here may accept or
 * replace with any other copy (see choose-file.ts).
 *
 * The web side writes these links (jellyfin-web, syncPlay/shared/handoff.ts) and this side reads
 * them. Neither imports the other: this client loads shared code only through core.ts, by design.
 * What keeps the two in step is a literal link, spelled out identically in the tests on both
 * sides — if one side ever changes the shape, the other side's test says so.
 */
import { UsageError } from './args.ts';

/** Registered with the desktop as `x-scheme-handler/syncplay-mpv`. */
export const URL_SCHEME = 'syncplay-mpv';

export interface Handoff {
    /** The server the room is on, so a missing or mismatched login can be named exactly. */
    server?: string;
    /** An invite link, for an ephemeral guest. */
    inviteUrl?: string;
    /** A group on a server this client is already logged in to. */
    groupId?: string;
    /** The item the group is watching, so the server can be asked where it keeps it. */
    itemId?: string;
    /** Display name for a guest. */
    name?: string;
    /**
     * The invite is a handover to another device of the same user, so there is nothing to ask
     * about the name: the server authenticates as the account the room handed over from.
     */
    handover?: boolean;
}

export function isHandoffUrl(value: string): boolean {
    return value.toLowerCase().startsWith(`${URL_SCHEME}:`);
}

/**
 * Reads `syncplay-mpv://join?invite=…` or `syncplay-mpv://join?group=…`, both with an optional
 * `item=`. A malformed link is a usage error: this is what a browser just handed over, and saying
 * so plainly beats guessing at what was meant.
 */
export function parseHandoffUrl(value: string): Handoff {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new UsageError('error.handoff_bad_url', { url: value });
    }
    const action = `${url.host}${url.pathname}`.replace(/\/+$/, '') || 'join';
    if (action !== 'join') throw new UsageError('error.handoff_unknown_action', { action });

    const q = url.searchParams;
    const handoff: Handoff = {
        server: q.get('server') ?? undefined,
        inviteUrl: q.get('invite') ?? undefined,
        groupId: q.get('group') ?? undefined,
        itemId: q.get('item') ?? undefined,
        name: q.get('name') ?? undefined,
        handover: q.get('handover') === '1' || undefined
    };
    if (!handoff.inviteUrl && !handoff.groupId) throw new UsageError('error.handoff_no_target');
    return handoff;
}
