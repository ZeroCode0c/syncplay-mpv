import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chooseFile } from '../src/choose-file.ts';
import { setLang } from '../src/i18n.ts';
import { NO_DIALOG } from '../src/pick-file.ts';

setLang('en');

/**
 * The terminal path: there is no desktop dialog. Without pinning that down the tests would open
 * a real file dialog on whoever ran them.
 */
function deps(answers: string[], here: string[] = []) {
    const asked: string[] = [];
    const written: string[] = [];
    return {
        asked, written,
        d: {
            suggest: async () => here[0] ?? null,
            ask: async (q: string) => { asked.push(q); return answers.shift() ?? null; },
            exists: (p: string) => here.includes(p),
            write: (s: string) => written.push(s),
            pick: async () => NO_DIALOG as typeof NO_DIALOG
        }
    };
}

/** The desktop path: a dialog that answers with whatever it is told to. */
function dialogDeps(
    answer: string | null | typeof NO_DIALOG,
    here: string[] = [],
    // What the server says about the item, apart from what merely exists on this machine.
    suggestion: string | null = here[0] ?? null
) {
    const opened: Array<{ title: string; suggestion: string | null }> = [];
    const asked: string[] = [];
    const written: string[] = [];
    return {
        opened, asked, written,
        d: {
            suggest: async () => suggestion,
            ask: async (q: string) => { asked.push(q); return null; },
            exists: (p: string) => here.includes(p),
            write: (s: string) => written.push(s),
            pick: async (title: string, suggestion: string | null) => {
                opened.push({ title, suggestion });
                return answer;
            }
        }
    };
}

test('a file given on the command line is never questioned', async () => {
    const { d, asked } = deps([]);
    assert.equal(await chooseFile({ file: '/given.mkv', itemId: 'i', interactive: true }, d), '/given.mkv');
    assert.equal(asked.length, 0);
});

test('the dialog asks even with no terminal to type into', async () => {
    // The handover may well run without a terminal at all; a dialog does not need one.
    const { d, opened } = dialogDeps('/mine/ep1.mkv', [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: false }, d), '/mine/ep1.mkv');
    assert.equal(opened.length, 1);
});

test('with nobody at the keyboard it falls to the server stream', async () => {
    const { d, asked } = deps([]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: false }, d), null);
    assert.equal(asked.length, 0);
});

test('an empty answer takes the path the server suggested', async () => {
    const { d, written } = deps([ '' ], [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), '/library/ep1.mkv');
    assert.match(written.join(''), /\/library\/ep1\.mkv/);
});

test('anybody may answer with a copy of their own', async () => {
    const { d } = deps([ '/mine/ep1.mkv' ], [ '/library/ep1.mkv', '/mine/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), '/mine/ep1.mkv');
});

test('a path that is not there is said so and asked again', async () => {
    const { d, asked, written } = deps([ '/nope.mkv', '/mine/ep1.mkv' ], [ '/mine/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), '/mine/ep1.mkv');
    assert.equal(asked.length, 2);
    assert.match(written.join(''), /nothing at \/nope\.mkv/);
});

test('"-" means watch the server stream instead', async () => {
    const { d } = deps([ '-' ], [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), null);
});

test('after three wrong answers it joins anyway, streaming', async () => {
    const { d, asked } = deps([ '/a', '/b', '/c' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), null);
    assert.equal(asked.length, 3);
});

test('without an item there is nothing to suggest, and it still asks', async () => {
    const { d, asked } = deps([ '/mine/ep1.mkv' ], [ '/mine/ep1.mkv' ]);
    assert.equal(await chooseFile({ interactive: true }, d), '/mine/ep1.mkv');
    assert.match(asked[0]!, /File to play/);
});

test('the desktop dialog does the asking, opening on the path the server suggested', async () => {
    const { d, opened, asked } = dialogDeps('/mine/ep1.mkv', [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), '/mine/ep1.mkv');
    assert.equal(opened.length, 1);
    assert.equal(opened[0]!.suggestion, '/library/ep1.mkv');
    assert.match(opened[0]!.title, /Which copy/);
    // Nothing is typed when there is a dialog.
    assert.equal(asked.length, 0);
});

test('cancelling the dialog means the server streams it', async () => {
    const { d, written, asked } = dialogDeps(null, [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), null);
    assert.match(written.join(''), /server streams it/);
    // Cancelling is an answer, not a reason to start typing paths.
    assert.equal(asked.length, 0);
});

test('with no dialog anywhere it falls back to asking on the terminal', async () => {
    const { d, asked } = dialogDeps(NO_DIALOG, [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ itemId: 'i', interactive: true }, d), '/library/ep1.mkv');
    assert.equal(asked.length, 1);
});

test('a file given on the command line opens no dialog at all', async () => {
    const { d, opened } = dialogDeps('/unexpected.mkv', [ '/library/ep1.mkv' ]);
    assert.equal(await chooseFile({ file: '/given.mkv', itemId: 'i', interactive: true }, d), '/given.mkv');
    assert.equal(opened.length, 0);
});

test('the dialog opens on the server\'s own copy when there is one', async () => {
    const { d, opened } = dialogDeps('/mine/ep1.mkv', [ '/library/ep1.mkv', '/media' ]);
    await chooseFile({ itemId: 'i', mediaDir: '/media', interactive: true }, d);
    // The very file, not its folder: accepting is then one click.
    assert.equal(opened[0]!.suggestion, '/library/ep1.mkv');
});

test('with no copy on the server it opens in your own folder', async () => {
    const { d, opened } = dialogDeps('/mine/ep1.mkv', [ '/media' ], null);
    await chooseFile({ itemId: 'i', mediaDir: '/media', interactive: true }, d);
    // The trailing slash is what opens the folder instead of selecting it.
    assert.equal(opened[0]!.suggestion, '/media/');
});

test('a folder that is not there is not offered either', async () => {
    const { d, opened } = dialogDeps('/mine/ep1.mkv', [], null);
    await chooseFile({ itemId: 'i', mediaDir: '/gone', interactive: true }, d);
    assert.equal(opened[0]!.suggestion, null);
});

test('with nothing to go on the dialog opens wherever it likes', async () => {
    const { d, opened } = dialogDeps('/mine/ep1.mkv', [], null);
    await chooseFile({ itemId: 'i', interactive: true }, d);
    assert.equal(opened[0]!.suggestion, null);
});
