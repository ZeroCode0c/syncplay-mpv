import type { GroupInfoDto, LocalFileRequest, InviteInfo } from '@syncplay/shared/contracts';

export interface DeviceInfo {
    client: string;
    deviceName: string;
    deviceId: string;
    version: string;
}

export class HttpError extends Error {
    readonly status: number;
    readonly path: string;
    readonly body: string;
    constructor(status: number, path: string, body: string) {
        super(`HTTP ${status} for ${path}${body ? `: ${body.slice(0, 200)}` : ''}`);
        this.name = 'HttpError';
        this.status = status;
        this.path = path;
        this.body = body;
    }
}

function quote(v: string): string {
    // Header values are comma separated key="value" pairs; keep them parseable.
    return encodeURIComponent(v);
}

export function authHeader(device: DeviceInfo, token?: string): string {
    const parts = [
        `Client="${quote(device.client)}"`,
        `Device="${quote(device.deviceName)}"`,
        `DeviceId="${quote(device.deviceId)}"`,
        `Version="${quote(device.version)}"`
    ];
    if (token) parts.push(`Token="${quote(token)}"`);
    return `MediaBrowser ${parts.join(', ')}`;
}

/** "host:8096" -> "http://host:8096"; trailing slashes and a trailing "/web" are removed. */
export function normalizeServerUrl(input: string): string {
    let s = input.trim();
    if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
    const u = new URL(s);
    let p = u.pathname.replace(/\/+$/, '');
    if (p.toLowerCase().endsWith('/web')) p = p.slice(0, -4);
    return `${u.protocol}//${u.host}${p}`;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
    ok: boolean; status: number; text(): Promise<string>;
}>;

/** Small Jellyfin REST client for the commands that run outside a SyncPlay session. */
export class JellyfinApi {
    readonly baseUrl: string;
    readonly device: DeviceInfo;
    readonly token?: string;
    private readonly fetchImpl: FetchLike;

    constructor(baseUrl: string, device: DeviceInfo, token?: string, fetchImpl: FetchLike = (url, init) => fetch(url, init)) {
        this.baseUrl = baseUrl;
        this.device = device;
        this.token = token;
        this.fetchImpl = fetchImpl;
    }

    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
        const headers: Record<string, string> = {
            Authorization: authHeader(this.device, this.token),
            Accept: 'application/json'
        };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const res = await this.fetchImpl(`${this.baseUrl}/${path}`, {
            method, headers, body: body === undefined ? undefined : JSON.stringify(body)
        });
        const text = await res.text();
        if (!res.ok) throw new HttpError(res.status, path, text);
        return (text ? JSON.parse(text) : undefined) as T;
    }

    get<T>(path: string): Promise<T> { return this.request<T>('GET', path); }
    post<T>(path: string, body?: unknown): Promise<T> { return this.request<T>('POST', path, body ?? {}); }

    authenticateByName(username: string, password: string) {
        return this.post<{ AccessToken: string; User: { Id: string; Name: string } }>(
            'Users/AuthenticateByName', { Username: username, Pw: password });
    }

    listGroups(): Promise<GroupInfoDto[]> { return this.get<GroupInfoDto[]>('SyncPlay/List'); }

    newHybridGroup(name: string): Promise<void> {
        return this.post('SyncPlay/New', { GroupName: name, Mode: 'Hybrid' });
    }

    /** The file this member is going to watch: the group watches it when it has nothing else. */
    watchLocalFile(request: LocalFileRequest): Promise<void> {
        return this.post('SyncPlay/Hybrid/LocalFile', request);
    }

    setNewQueue(itemIds: string[], startPositionTicks = 0): Promise<void> {
        return this.post('SyncPlay/SetNewQueue', { PlayingQueue: itemIds, PlayingItemPosition: 0, StartPositionTicks: startPositionTicks });
    }

    joinGroup(groupId: string): Promise<void> { return this.post('SyncPlay/Join', { GroupId: groupId }); }
    leaveGroup(): Promise<void> { return this.post('SyncPlay/Leave'); }
    logout(): Promise<void> { return this.post('Sessions/Logout'); }

    createInvite(groupId: string, expiresInMinutes?: number, maxUses?: number): Promise<InviteInfo> {
        const body: Record<string, unknown> = { GroupId: groupId };
        if (expiresInMinutes !== undefined) body.ExpiresInMinutes = expiresInMinutes;
        if (maxUses !== undefined) body.MaxUses = maxUses;
        return this.post<InviteInfo>('SyncPlay/Invites', body);
    }

    reportCapabilities(): Promise<void> {
        return this.post('Sessions/Capabilities/Full', {
            PlayableMediaTypes: ['Video', 'Audio'], SupportedCommands: [], SupportsMediaControl: false
        });
    }

    /** Absolute join link from InviteInfo.JoinPath ("web/#/syncplay/join?invite=…"). */
    /** The item as the server knows it; `Path` is the copy the server itself plays. */
    getItem(itemId: string, userId?: string): Promise<{ Name?: string; Path?: string; MediaSources?: Array<{ Path?: string }> }> {
        const q = userId ? `?userId=${encodeURIComponent(userId)}` : '';
        return this.get(`Items/${encodeURIComponent(itemId)}${q}`);
    }

    inviteLink(invite: InviteInfo): string {
        return `${this.baseUrl}/${invite.JoinPath.replace(/^\/+/, '')}`;
    }
}
