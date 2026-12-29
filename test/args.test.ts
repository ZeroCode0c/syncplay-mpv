import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCli, splitShellWords, UsageError } from '../src/args.ts';

const usage = (argv: string[], key: string) =>
    assert.throws(() => parseCli(argv), (e: unknown) => e instanceof UsageError && e.key === key);

test('join with an invite link, name and file', () => {
    const a = parseCli(['join', 'https://media.example/web/#/syncplay/join?invite=abc', '--name', 'Ana', 'movie.mkv']);
    assert.equal(a.cmd, 'join-invite');
    if (a.cmd !== 'join-invite') return;
    assert.equal(a.inviteUrl, 'https://media.example/web/#/syncplay/join?invite=abc');
    assert.equal(a.name, 'Ana');
    assert.equal(a.file, 'movie.mkv');
});

test('a guest may bring a file or be asked for one', () => {
    const a = parseCli(['join', 'https://media.example/web/#/syncplay/join?invite=abc']);
    // No file on the command line is no longer an error: it is asked for at startup, with the
    // path the server keeps the item at offered as a suggestion.
    assert.deepEqual([a.cmd, a.cmd === 'join-invite' && a.file], ['join-invite', undefined]);
    usage(['join'], 'error.join_missing_invite');
});

test('join --group with and without file', () => {
    const a = parseCli(['join', '--group', 'g1']);
    assert.deepEqual([a.cmd, a.cmd === 'join-group' && a.file], ['join-group', undefined]);
    const b = parseCli(['join', '--group', 'g1', 'f.mkv']);
    assert.equal(b.cmd === 'join-group' && b.file, 'f.mkv');
    usage(['join', '--group', 'g1', 'a', 'b'], 'error.extra_args');
});

test('login requires --server and --user', () => {
    const a = parseCli(['login', '--server', 'http://media.example:8096', '--user', 'me']);
    assert.deepEqual(a.cmd === 'login' && [a.server, a.user], ['http://media.example:8096', 'me']);
    usage(['login', '--user', 'me'], 'error.missing_value');
    usage(['login', '--server', 'x'], 'error.missing_value');
});

test('create --hybrid NAME [--item] [file] [--invite]', () => {
    const a = parseCli(['create', '--hybrid', 'Movie night', '--item', 'abc123', '--invite', 'f.mkv']);
    assert.ok(a.cmd === 'create');
    if (a.cmd !== 'create') return;
    assert.deepEqual([a.name, a.itemId, a.file, a.invite], ['Movie night', 'abc123', 'f.mkv', true]);
    const b = parseCli(['create', '--hybrid', 'x']);
    assert.ok(b.cmd === 'create' && b.file === undefined && !b.invite);
    usage(['create'], 'error.create_missing_hybrid');
    usage(['create', '--hybrid', '  '], 'error.create_missing_hybrid');
});

test('invite options are validated', () => {
    const a = parseCli(['invite', '--group', 'g', '--expires-minutes', '60', '--max-uses', '3']);
    assert.ok(a.cmd === 'invite');
    if (a.cmd !== 'invite') return;
    assert.deepEqual([a.groupId, a.expiresMinutes, a.maxUses], ['g', 60, 3]);
    usage(['invite', '--max-uses', '0'], 'error.bad_number');
    usage(['invite', '--max-uses', '1.5'], 'error.bad_number');
});

test('lang, list, help, version', () => {
    assert.deepEqual((({ cmd, code, reset }) => [cmd, code, reset])(parseCli(['lang', 'es']) as { cmd: string; code?: string; reset: boolean }), ['lang', 'es', false]);
    assert.equal((parseCli(['lang', '--reset']) as { reset: boolean }).reset, true);
    usage(['lang', 'es', '--reset'], 'error.extra_args');
    assert.equal(parseCli(['list']).cmd, 'list');
    assert.equal(parseCli([]).cmd, 'help');
    assert.equal(parseCli(['--help']).cmd, 'help');
    assert.equal(parseCli(['join', '--help']).cmd, 'help');
    assert.equal(parseCli(['-V']).cmd, 'version');
    usage(['frobnicate'], 'error.unknown_command');
    usage(['list', '--bogus'], 'error.bad_args');
});

test('mpv passthrough: --mpv-args (repeatable, shell split) and everything after --', () => {
    const a = parseCli(['join', '--group', 'g', '--mpv-args', '--fs --sub-file="my subs.srt"', '--mpv-args=--volume=50', '-v', '--', '--no-audio', '--name']);
    assert.deepEqual(a.global.mpvArgs, ['--fs', '--sub-file=my subs.srt', '--volume=50', '--no-audio', '--name']);
    assert.equal(a.global.verbose, true);
});

test('splitShellWords', () => {
    assert.deepEqual(splitShellWords(`a 'b c' "d \\" e" f\\ g ''`), ['a', 'b c', 'd " e', 'f g', '']);
    assert.deepEqual(splitShellWords('   '), []);
    assert.throws(() => splitShellWords('"open'), UsageError);
});
