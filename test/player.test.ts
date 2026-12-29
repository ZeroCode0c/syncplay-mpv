import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MpvSyncPlayer, type UserAction } from '../src/mpv/MpvSyncPlayer.ts';
import { FakeClock, FakeMpv, tick } from './helpers.ts';

async function setup(opts: { hold?: () => boolean; holdActions?: () => boolean } = {}) {
    const mpv = new FakeMpv();
    const clock = new FakeClock();
    const held: UserAction[] = [];
    const player = new MpvSyncPlayer(mpv, {
        now: clock.now, echoWindowMs: 1500, holdUserUnpause: opts.hold, seekTimeoutMs: 200,
        holdUserActions: opts.holdActions, onHeldAction: a => held.push(a)
    });
    await player.init();
    await tick();
    const actions: UserAction[] = [];
    const events: string[] = [];
    player.onUserAction(a => actions.push(a));
    for (const e of ['playing', 'pause', 'seeked', 'waiting', 'ended'] as const) player.on(e, () => events.push(e));
    return { mpv, clock, player, actions, held, events };
}

test('programmatic play/pause are not reported as user actions', async () => {
    const { player, actions, events } = await setup();
    await player.play();
    await tick();
    await player.pause();
    await tick();
    assert.deepEqual(actions, []);
    assert.deepEqual(events, ['playing', 'pause']);
});

test('user pause in mpv is forwarded', async () => {
    const { mpv, player, actions } = await setup();
    await player.play();
    await tick();
    mpv.userTogglePause();
    await tick();
    assert.deepEqual(actions, [{ type: 'pause' }]);
    assert.equal(player.isPlaying(), false);
});

test('user unpause is forwarded and held paused until the group starts', async () => {
    const { mpv, actions } = await setup();
    mpv.userTogglePause(); // paused -> playing by the user
    await tick(6);
    assert.deepEqual(actions, [{ type: 'unpause' }]);
    assert.equal(mpv.props.pause, true, 'reverted to paused');
    assert.equal(actions.length, 1, 'the revert itself is not a user action');
});

test('user unpause is not reverted when the group is already playing', async () => {
    const { mpv, actions } = await setup({ hold: () => false });
    mpv.userTogglePause();
    await tick(6);
    assert.deepEqual(actions, [{ type: 'unpause' }]);
    assert.equal(mpv.props.pause, false);
});

test('an expectation only absorbs the expected value', async () => {
    const { mpv, player, actions } = await setup();
    await player.play(); // expects pause=false
    await tick();
    mpv.userTogglePause(); // pause=true within the window: not the expected value
    await tick();
    assert.deepEqual(actions, [{ type: 'pause' }]);
});

test('an expired expectation does not swallow a later user action', async () => {
    const { mpv, clock, player, actions } = await setup();
    // Programmatic pause while already paused is a no-op and sets no expectation.
    await player.pause();
    await player.play();
    await tick();
    clock.advance(5000);
    mpv.userTogglePause();
    await tick();
    assert.deepEqual(actions, [{ type: 'pause' }]);
});

test('programmatic seek resolves on playback-restart and is not forwarded', async () => {
    const { mpv, player, actions, events } = await setup();
    await player.seek(4200);
    await tick();
    assert.deepEqual(actions, []);
    assert.ok(events.includes('seeked'));
    assert.deepEqual(mpv.commands.find(c => c[0] === 'seek'), ['seek', 4.2, 'absolute+exact']);
    assert.equal(player.getPositionMs(), 4200);
});

test('user seek in mpv is forwarded with the landing position', async () => {
    const { mpv, actions } = await setup();
    mpv.userSeek(7.5);
    await tick(6);
    assert.deepEqual(actions, [{ type: 'seek', positionMs: 7500 }]);
});

test('a user seek during a programmatic seek window is still detected by position', async () => {
    const { mpv, player, actions } = await setup();
    const p = player.seek(2000);
    await tick(6);
    await p;
    // second seek, user, still inside the echo window but far from the expected target
    mpv.userSeek(9);
    await tick(6);
    assert.deepEqual(actions, [{ type: 'seek', positionMs: 9000 }]);
});

test('changes during load are programmatic', async () => {
    const { mpv, player, actions } = await setup();
    player.beginLoad();
    mpv.set('pause', false);
    mpv.userSeek(3);
    await tick(6);
    await player.endLoad();
    assert.deepEqual(actions, []);
    assert.equal(player.isBuffering(), false);
});

test('pause at end of file (keep-open) is not a user pause', async () => {
    const { mpv, player, actions, events } = await setup();
    await player.play();
    await tick();
    mpv.set('eof-reached', true);
    await tick();
    mpv.set('pause', true);
    await tick();
    assert.deepEqual(actions, []);
    assert.ok(events.includes('ended'));
});

test('position extrapolates while playing and honours speed', async () => {
    const { mpv, clock, player } = await setup();
    await player.play();
    await tick();
    mpv.set('time-pos', 2);
    await tick();
    clock.advance(500);
    assert.equal(player.getPositionMs(), 2500);
    player.setPlaybackRate(1.1);
    assert.deepEqual(mpv.commands.at(-1), ['set_property', 'speed', 1.1]);
    clock.advance(100);
    assert.ok(Math.abs(player.getPositionMs() - 2610) < 1e-6);
});

test('setPlaybackRate ignores invalid and unchanged values', async () => {
    const { mpv, player } = await setup();
    const n = mpv.commands.length;
    player.setPlaybackRate(1);
    player.setPlaybackRate(0);
    player.setPlaybackRate(Number.NaN);
    assert.equal(mpv.commands.length, n);
});

test('paused-for-cache maps to waiting/buffering', async () => {
    const { mpv, player, events } = await setup();
    await player.play();
    await tick();
    mpv.set('paused-for-cache', true);
    await tick();
    assert.equal(player.isBuffering(), true);
    mpv.set('paused-for-cache', false);
    await tick();
    assert.deepEqual(events.slice(-2), ['waiting', 'playing']);
});

test('a seek while playing ends with playing after seeked (clears buffering reports)', async () => {
    const { player, events } = await setup();
    await player.play();
    await tick();
    events.length = 0;
    await player.seek(3000);
    await tick();
    assert.deepEqual(events, ['waiting', 'seeked', 'playing']);
});

/*
 * Lo que le pasó a alguien al entrar: mpv arranca sin pausa, soltó su «unpause» mientras la
 * unión seguía en camino y el servidor contestó «403 Forbidden for /SyncPlay/Unpause», que es
 * exactamente lo que debe contestar a quien aún no está en ningún grupo.
 */
test('nothing is asked of a group that has not answered yet', async () => {
    let inGroup = false;
    const { mpv, actions, held } = await setup({ holdActions: () => !inGroup });

    mpv.set('pause', false); // mpv arrancando, nadie ha tocado nada
    await tick();
    assert.deepEqual(actions, [], 'no sale ninguna petición');
    assert.deepEqual(held, [ { type: 'unpause' } ], 'pero se sabe que alguien quiso algo');

    // El retenido dejó mpv en pausa (eso es lo que hace holdUserUnpause), así que la tecla
    // siguiente vuelve a ser un «unpause»: lo que importa es que ahora sí sale.
    inGroup = true;
    mpv.userTogglePause();
    await tick();
    assert.deepEqual(actions, [ { type: 'unpause' } ], 'ya dentro, las teclas vuelven a contar');
});

test('while the group is still being joined mpv is left paused', async () => {
    const { mpv, player } = await setup({ hold: () => true, holdActions: () => true });
    mpv.set('pause', false);
    await tick(6);
    assert.equal(player.isPlaying(), false, 'no se queda corriendo por su cuenta');
    assert.equal(mpv.props.pause, true);
});
