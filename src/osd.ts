import type { GroupUpdate, HybridGroupState, HybridSyncSessionApi, MemberSourceStatus, SourceMatchStatus } from '@syncplay/shared/contracts';
import { t } from './i18n.ts';

export type SessionEvents = Pick<HybridSyncSessionApi, 'on'>;

export interface OsdSink {
    /** Show a human message (mpv show-text and the terminal). */
    notify(text: string, durationMs?: number): void;
    selfSessionId(): string | null;
}

export function sourceStatusText(s: MemberSourceStatus): string {
    const offsetMs = Math.round(s.OffsetTicks / 10_000);
    const texts: Record<SourceMatchStatus, string> = {
        Pending: t('osd.source.pending'),
        ExactMatch: t('osd.source.exact'),
        NeedsAlignment: t('osd.source.needs_alignment', { offset: offsetMs }),
        Aligned: t('osd.source.aligned', { offset: offsetMs, scale: s.Scale.toFixed(4), confidence: ((s.Confidence ?? 0) * 100).toFixed(0) }),
        Incompatible: t('osd.source.incompatible')
    };
    return texts[s.Status] ?? s.Status;
}

export function groupUpdateText(u: GroupUpdate): string | null {
    const name = typeof u.Data === 'string' ? u.Data : '';
    switch (u.Type) {
        case 'UserJoined': return t('osd.member_joined', { name });
        case 'UserLeft': return t('osd.member_left', { name });
        case 'GroupJoined': return t('osd.group_joined');
        case 'GroupLeft': return t('osd.group_left');
        case 'NotInGroup': return t('osd.not_in_group');
        case 'GroupDoesNotExist': return t('osd.group_missing');
        case 'LibraryAccessDenied': return t('osd.library_denied');
        default: return null;
    }
}

/** Multi-line group status for the status key binding. */
export function statusText(state: HybridGroupState | null, selfId: string | null, lastDiffMs: number | null): string {
    if (!state) return t('osd.status_none');
    const lines = [t('osd.status_header', { state: state.State, leader: state.Leader?.UserName ?? '-' })];
    for (const m of state.Members) {
        lines.push(t('osd.status_member', {
            marker: m.IsLeader ? '*' : ' ',
            name: m.UserName + (m.SessionId === selfId ? ` ${t('osd.you')}` : '') + (m.IsGuest ? ` ${t('osd.guest')}` : ''),
            status: m.Source ? m.Source.Status : '-',
            score: Math.round(m.Score),
            buffering: m.IsBuffering ? ` ${t('osd.buffering')}` : ''
        }));
    }
    if (lastDiffMs !== null) lines.push(t('osd.status_diff', { diff: Math.round(lastDiffMs) }));
    return lines.join('\n');
}

/** Turns session events into on-screen messages. Returns an unsubscribe function. */
export function attachOsd(session: SessionEvents, sink: OsdSink): () => void {
    let lastLeaderKey = '';
    let lastSourceKey = '';
    const offs = [
        session.on('leader', l => {
            const key = `${l.SessionId}:${l.Epoch}`;
            if (key === lastLeaderKey) return;
            lastLeaderKey = key;
            // No leader yet (nobody eligible): nothing useful to show.
            if (!l.SessionId) return;
            sink.notify(l.SessionId === sink.selfSessionId()
                ? t('osd.leader_self', { reason: l.Reason })
                : t('osd.leader', { name: l.UserName, reason: l.Reason }));
        }),
        session.on('syncAction', a => {
            if (a !== 'None') sink.notify(t('osd.sync_action', { action: a }), 1500);
        }),
        session.on('source', s => {
            const key = `${s.PlaylistItemId}:${s.Status}:${s.OffsetTicks}:${s.Scale}`;
            if (key === lastSourceKey) return;
            lastSourceKey = key;
            sink.notify(sourceStatusText(s), 4000);
        }),
        session.on('groupUpdate', u => {
            const text = groupUpdateText(u);
            if (text) sink.notify(text);
        }),
        session.on('error', e => sink.notify(t('osd.error', { message: e.message }), 4000))
    ];
    return () => offs.forEach(o => o());
}
