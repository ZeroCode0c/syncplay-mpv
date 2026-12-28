import os from 'node:os';
import { JellyfinApi, HttpError, normalizeServerUrl, type DeviceInfo } from './api.ts';
import { parseCli, UsageError, type ParsedArgs } from './args.ts';
import { configPath, ensureDeviceId, loadConfig, newDeviceId, updateConfig, type Config } from './config.ts';
import { available, languageName, matchLang, resolveLang, setLang, t } from './i18n.ts';
import { promptHidden, promptLine } from './prompt.ts';
import { runSession, type SharedCore } from './run.ts';
import { CLIENT_NAME, VERSION } from './version.ts';
import type { LocalFileInfo } from './media/source.ts';
import type { IdentifyCandidate } from '@syncplay/shared/contracts';
import type { InviteRedeemResult } from '@syncplay/shared/contracts';

export interface CliDeps {
    core: SharedCore;
    parseInviteUrl(url: string): { baseUrl: string; token: string };
    redeemInvite(baseUrl: string, token: string, displayName: string, device: DeviceInfo): Promise<InviteRedeemResult>;
    env?: NodeJS.ProcessEnv;
    stdout?: (s: string) => void;
    stderr?: (s: string) => void;
    isTTY?: boolean;
}

function device(deviceId: string, guest: boolean): DeviceInfo {
    // Guests do not send the hostname to someone else's server.
    return { client: CLIENT_NAME, deviceName: guest ? CLIENT_NAME : `${CLIENT_NAME} on ${os.hostname()}`, deviceId, version: VERSION };
}

function requireLogin(cfg: Config): { server: string; token: string } {
    if (!cfg.server || !cfg.token) throw new UsageError('error.not_logged_in');
    return { server: cfg.server, token: cfg.token };
}

async function firstRunLanguage(env: NodeJS.ProcessEnv, err: (s: string) => void): Promise<void> {
    const suggested = resolveLang({ ...env, SYNCPLAY_MPV_LANG: '' }).code;
    setLang(suggested);
    const codes = available();
    err(`${t('lang.welcome')}\n`);
    codes.forEach((c, i) => err(`  ${i + 1}) ${languageName(c)} (${c})${c === suggested ? '  ←' : ''}\n`));
    for (let attempt = 0; attempt < 3; attempt++) {
        const answer = await promptLine(t('lang.choose', { max: codes.length, default: languageName(suggested) }));
        if (answer === null) return;
        const a = answer.trim();
        const pick = a === '' ? suggested
            : /^\d+$/.test(a) ? codes[Number(a) - 1]
                : matchLang(a) || codes.find(c => languageName(c).toLowerCase() === a.toLowerCase());
        if (pick) {
            setLang(pick);
            await updateConfig({ lang: pick }, env);
            err(`${t('lang.saved', { name: languageName(pick), path: configPath(env) })}\n`);
            return;
        }
    }
}

export async function main(argv: string[], deps: CliDeps): Promise<number> {
    const env = deps.env ?? process.env;
    const out = deps.stdout ?? (s => process.stdout.write(s));
    const err = deps.stderr ?? (s => process.stderr.write(s));
    const cfg = await loadConfig(env).catch(() => ({} as Config));
    const lang = resolveLang(env, cfg.lang);
    setLang(lang.code);

    let args: ParsedArgs;
    try {
        args = parseCli(argv);
    } catch (e) {
        if (e instanceof UsageError) {
            err(`${t(e.key, e.vars)}\n${t('error.see_help')}\n`);
            return 2;
        }
        throw e;
    }

    const interactive = deps.isTTY ?? (process.stdin.isTTY === true && process.stderr.isTTY === true);
    if (interactive && !args.global.noLangPrompt && lang.origin !== 'env' && !cfg.lang
        && !['lang', 'help', 'version'].includes(args.cmd)) {
        await firstRunLanguage(env, err);
    }

    try {
        return await dispatch(args, deps, env, out, err);
    } catch (e) {
        if (e instanceof UsageError) {
            err(`${t(e.key, e.vars)}\n`);
            return 2;
        }
        if (e instanceof HttpError) {
            err(`${t(e.status === 401 ? 'error.unauthorized' : 'error.http', { status: e.status, path: e.path })}\n`);
            if (args.global.verbose && e.body) err(`${e.body}\n`);
            return 1;
        }
        err(`${t('error.generic', { message: (e as Error).message })}\n`);
        if (args.global.verbose) err(`${(e as Error).stack ?? ''}\n`);
        return 1;
    }
}

async function dispatch(args: ParsedArgs, deps: CliDeps, env: NodeJS.ProcessEnv, out: (s: string) => void, err: (s: string) => void): Promise<number> {
    const g = args.global;
    switch (args.cmd) {
        case 'help':
            out(`${t('help.usage', { version: VERSION })}\n`);
            return 0;
        case 'version':
            out(`${CLIENT_NAME} ${VERSION}\n`);
            return 0;

        case 'lang': {
            if (args.reset) {
                await updateConfig({ lang: undefined }, env);
                err(`${t('lang.reset')}\n`);
                if (env.SYNCPLAY_MPV_LANG) err(`${t('lang.env_overrides')}\n`);
                return 0;
            }
            if (args.code) {
                const code = matchLang(args.code);
                if (!code) throw new UsageError('error.unknown_lang', { code: args.code, available: available().join(', ') });
                await updateConfig({ lang: code }, env);
                setLang(code);
                err(`${t('lang.saved', { name: languageName(code), path: configPath(env) })}\n`);
                if (env.SYNCPLAY_MPV_LANG) err(`${t('lang.env_overrides')}\n`);
                return 0;
            }
            const cfg = await loadConfig(env);
            const r = resolveLang(env, cfg.lang);
            out(`${t('lang.current', { name: languageName(r.code), code: r.code, origin: t(`lang.origin.${r.origin}`) })}\n`);
            return 0;
        }

        case 'login': {
            const server = normalizeServerUrl(args.server);
            const password = env.SYNCPLAY_MPV_PASSWORD ?? await promptHidden(t('login.password', { user: args.user }));
            if (password === null) throw new UsageError('error.no_password');
            const deviceId = await ensureDeviceId(env);
            const api = new JellyfinApi(server, device(deviceId, false));
            const res = await api.authenticateByName(args.user, password);
            await updateConfig({ server, token: res.AccessToken, userId: res.User.Id, userName: res.User.Name, deviceId }, env);
            err(`${t('login.ok', { user: res.User.Name, server, path: configPath(env) })}\n`);
            return 0;
        }

        case 'logout': {
            const cfg = await loadConfig(env);
            if (cfg.server && cfg.token && cfg.deviceId) {
                await new JellyfinApi(cfg.server, device(cfg.deviceId, false), cfg.token).logout().catch(() => undefined);
            }
            await updateConfig({ token: undefined, userId: undefined, userName: undefined, lastGroupId: undefined }, env);
            err(`${t('logout.ok')}\n`);
            return 0;
        }

        case 'list': {
            const cfg = await loadConfig(env);
            const { server, token } = requireLogin(cfg);
            const api = new JellyfinApi(server, device(await ensureDeviceId(env), false), token);
            const groups = await api.listGroups();
            if (groups.length === 0) {
                err(`${t('list.empty')}\n`);
                return 0;
            }
            out(`${['GroupId', 'Mode', 'State', 'Name', 'Participants'].join('\t')}\n`);
            for (const gi of groups) {
                out(`${[gi.GroupId, gi.Mode ?? 'Classic', gi.State, gi.GroupName, gi.Participants.join(', ')].join('\t')}\n`);
            }
            return 0;
        }

        case 'invite': {
            const cfg = await loadConfig(env);
            const { server, token } = requireLogin(cfg);
            const groupId = args.groupId ?? cfg.lastGroupId;
            if (!groupId) throw new UsageError('error.invite_no_group');
            const api = new JellyfinApi(server, device(await ensureDeviceId(env), false), token);
            const invite = await api.createInvite(groupId, args.expiresMinutes, args.maxUses);
            err(`${t('invite.created', { expires: invite.ExpiresAt, uses: invite.MaxUses })}\n`);
            out(`${api.inviteLink(invite)}\n`);
            return 0;
        }

        case 'create':
        case 'join-group': {
            const cfg = await loadConfig(env);
            const { server, token } = requireLogin(cfg);
            const deviceId = await ensureDeviceId(env);
            return runSession(deps.core, {
                baseUrl: server, token, userName: cfg.userName, device: device(deviceId, false), file: args.file, guest: false,
                mpvArgs: g.mpvArgs, mpvBin: g.mpvBin ?? env.SYNCPLAY_MPV_BIN, verbose: g.verbose,
                enter: async (api, local) => {
                    if (args.cmd === 'create') {
                        await api.newHybridGroup(args.name);
                        if (args.itemId) await api.setNewQueue([args.itemId]);
                        else if (local) await queueLocalFile(api, local, err);
                    } else {
                        await api.joinGroup(args.groupId);
                    }
                },
                onGroupJoined: async (groupId, api) => {
                    await updateConfig({ lastGroupId: groupId }, env);
                    if (args.cmd === 'create' && args.invite) {
                        const invite = await api.createInvite(groupId);
                        err(`${t('invite.created', { expires: invite.ExpiresAt, uses: invite.MaxUses })}\n`);
                        out(`${api.inviteLink(invite)}\n`);
                    }
                }
            });
        }

        case 'join-invite': {
            const { baseUrl, token: inviteToken } = deps.parseInviteUrl(args.inviteUrl);
            let name = args.name?.trim();
            if (!name && (deps.isTTY ?? process.stdin.isTTY)) name = (await promptLine(t('join.name_prompt')))?.trim();
            if (!name) name = t('join.default_name');
            // Ephemeral identity: a fresh device id, nothing is written to the config.
            const dev = device(newDeviceId(), true);
            const redeemed = await deps.redeemInvite(baseUrl, inviteToken, name, dev);
            err(`${t('join.redeemed', { name: redeemed.UserName, expires: redeemed.ExpiresAt })}\n`);
            return runSession(deps.core, {
                baseUrl, token: redeemed.AccessToken, userName: redeemed.UserName, device: dev, file: args.file, guest: true,
                mpvArgs: g.mpvArgs, mpvBin: g.mpvBin ?? env.SYNCPLAY_MPV_BIN, verbose: g.verbose,
                enter: api => api.joinGroup(redeemed.GroupId)
            });
        }
    }
}

/** "Show S01E02 - Title", "Movie (2010)" or the bare name. */
export function candidateLabel(c: IdentifyCandidate): string {
    const pad = (n?: number | null) => (n === undefined || n === null ? '??' : String(n).padStart(2, '0'));
    if (c.SeriesName) return `${c.SeriesName} S${pad(c.ParentIndexNumber)}E${pad(c.IndexNumber)} - ${c.Name}`;
    return c.ProductionYear ? `${c.Name} (${c.ProductionYear})` : c.Name;
}

/** A hash match, or the only name match; with several name matches the user picks one with --item. */
export function pickAutoCandidate(candidates: IdentifyCandidate[]): IdentifyCandidate | null {
    return candidates.find(c => c.Match === 'Hash') ?? (candidates.length === 1 ? candidates[0] : null);
}

/** `create` with a file and no --item: find the file in the library and queue it. */
export async function queueLocalFile(api: Pick<JellyfinApi, 'identify' | 'setNewQueue'>, local: LocalFileInfo, err: (s: string) => void): Promise<void> {
    const candidates = (await api.identify({
        QuickHash: local.quickHash,
        FileSizeBytes: local.sizeBytes,
        FileName: local.fileName,
        DurationTicks: local.durationMs ? Math.round(local.durationMs * 10000) : null
    })) ?? [];
    const auto = pickAutoCandidate(candidates);
    if (auto) {
        await api.setNewQueue([auto.ItemId]);
        err(`${t(auto.Match === 'Hash' ? 'create.queued_hash' : 'create.queued_name', { item: candidateLabel(auto) })}\n`);
    } else if (candidates.length > 0) {
        err(`${t('create.choose')}\n`);
        for (const c of candidates) err(`  --item ${c.ItemId}  ${candidateLabel(c)}\n`);
    } else {
        err(`${t('create.not_found')}\n`);
    }
}
