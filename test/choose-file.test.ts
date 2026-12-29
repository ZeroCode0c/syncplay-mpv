import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chooseFile } from '../src/choose-file.ts';
import { setLang } from '../src/i18n.ts';

setLang('en');

function deps(answers: string[], here: string[] = []) {
    const asked: string[] = [];
    const written: string[] = [];
    return {
        asked, written,
        d: {
            suggest: async () => here[0] ?? null,
            ask: async (q: string) => { asked.push(q); return answers.shift() ?? null; },
            exists: (p: string) => here.includes(p),
            write: (s: string) => written.push(s)
        }
    };
}

test('a file given on the command line is never questioned', async () => {
    const { d, asked } = deps([]);
    assert.equal(await chooseFile({ file: '/given.mkv', itemId: 'i', interactive: true }, d), '/given.mkv');
    assert.equal(asked.length, 0);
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
