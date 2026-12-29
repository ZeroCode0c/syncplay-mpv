import { existsSync } from 'node:fs';
import os from 'node:os';
import { JellyfinApi, HttpError, normalizeServerUrl, type DeviceInfo } from './api.ts';
import { parseCli, UsageError, type ParsedArgs } from './args.ts';
import { chooseFile } from './choose-file.ts';
import { configPath, ensureDeviceId, loadConfig, newDeviceId, updateConfig, type Config } from './config.ts';
import { available, languageName, matchLang, resolveLang, setLang, t } from './i18n.ts';
import { promptHidden, promptLine } from './prompt.ts';
import { runSession, type SharedCore } from './run.ts';
import { CLIENT_NAME, VERSION } from './version.ts';
import type { LocalFileInfo } from './media/source.ts';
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

/**
 * A link handed over from a room names the server it came from, so the two ways this can go wrong
 * — no login at all, or a login on some other server — can be said with the exact command that
 * fixes them instead of a generic "log in first".
 */
function requireLoginFor(cfg: Config, wanted: string | undefined): void {
    if (!wanted) return;
    const server = normalizeServerUrl(wanted);
    if (!cfg.server || !cfg.token) throw new UsageError('error.handoff_not_logged_in', { server });
    if (normalizeServerUrl(cfg.server) !== server) {
        throw new UsageError('error.handoff_other_server', { server, current: cfg.server });
    }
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
            if (args.cmd === 'join-group') requireLoginFor(cfg, args.server);
            const { server, token } = requireLogin(cfg);
            const deviceId = await ensureDeviceId(env);
            const file = args.cmd === 'join-group'
                ? await askForFile(args.file, args.itemId, server, token, device(deviceId, false), cfg.userId,
                    interactiveHere(deps), err, mediaDirOf(cfg, env))
                : args.file;
            return runSession(deps.core, {
                baseUrl: server, token, userName: cfg.userName, device: device(deviceId, false), file, guest: false,
                mpvArgs: g.mpvArgs, mpvBin: g.mpvBin ?? env.SYNCPLAY_MPV_BIN, verbose: g.verbose,
                enter: async (api, local) => {
                    if (args.cmd === 'create') {
                        await api.newHybridGroup(args.name);
                        if (args.itemId) await api.setNewQueue([args.itemId]);
                        else if (local) await watchLocalFile(api, local);
                    } else {
                        await api.joinGroup(args.groupId);
                        if (local) await watchLocalFile(api, local);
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
            // A handover is this same user on another device: the server names the session from
            // the account the room handed over from, so there is nothing to ask.
            if (!name && !args.handover && (deps.isTTY ?? process.stdin.isTTY)) {
                name = (await promptLine(t('join.name_prompt')))?.trim();
            }
            if (!name) name = t('join.default_name');
            // Ephemeral identity: a fresh device id, nothing is written to the config.
            const dev = device(newDeviceId(), true);
            const redeemed = await deps.redeemInvite(baseUrl, inviteToken, name, dev);
            err(redeemed.IsHandover
                ? `${t('join.handed_over', { name: redeemed.UserName })}\n`
                : `${t('join.redeemed', { name: redeemed.UserName, expires: redeemed.ExpiresAt })}\n`);
            const guestFile = await askForFile(
                args.file, args.itemId, baseUrl, redeemed.AccessToken, dev, redeemed.UserId,
                interactiveHere(deps), err, mediaDirOf(await loadConfig(env), env));
            return runSession(deps.core, {
                baseUrl, token: redeemed.AccessToken, userName: redeemed.UserName, device: dev, file: guestFile, guest: true,
                mpvArgs: g.mpvArgs, mpvBin: g.mpvBin ?? env.SYNCPLAY_MPV_BIN, verbose: g.verbose,
                enter: async (api, local) => {
                    await api.joinGroup(redeemed.GroupId);
                    if (local) await watchLocalFile(api, local);
                }
            });
        }
    }
}

/** Where this person keeps their own copies; the environment wins over the saved config. */
function mediaDirOf(cfg: Config, env: NodeJS.ProcessEnv): string | undefined {
    return env.SYNCPLAY_MPV_MEDIA_DIR?.trim() || cfg.mediaDir;
}

/** Is there somebody at the keyboard to answer? */
function interactiveHere(deps: CliDeps): boolean {
    return deps.isTTY ?? (process.stdin.isTTY === true && process.stderr.isTTY === true);
}

/**
 * The file to play: what was given on the command line, else asked for here, suggesting the path
 * the server keeps the item at. Returns undefined to let the server stream it.
 */
async function askForFile(
    given: string | undefined, itemId: string | undefined, baseUrl: string, token: string,
    dev: DeviceInfo, userId: string | undefined, interactive: boolean, err: (s: string) => void,
    mediaDir?: string
): Promise<string | undefined> {
    const chosen = await chooseFile({ file: given, itemId, interactive, mediaDir }, {
        suggest: async id => {
            const item = await new JellyfinApi(baseUrl, dev, token).getItem(id, userId);
            const path = item.Path ?? item.MediaSources?.[0]?.Path;
            return path && existsSync(path) ? path : null;
        },
        ask: question => promptLine(question),
        exists: existsSync,
        write: err
    });
    return chosen ?? undefined;
}

/** The first file somebody brings is what the group watches; the server ignores it when there already is something. */
export async function watchLocalFile(api: Pick<JellyfinApi, 'watchLocalFile'>, local: LocalFileInfo): Promise<void> {
    await api.watchLocalFile({
        QuickHash: local.quickHash,
        FileSizeBytes: local.sizeBytes,
        FileName: local.fileName,
        DurationTicks: local.durationMs ? Math.round(local.durationMs * 10000) : null
    });
}
