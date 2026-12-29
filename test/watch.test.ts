import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchLocalFile } from '../src/commands.ts';

const local = { path: '/x/Show S01E02.mkv', fileName: 'Show S01E02.mkv', sizeBytes: 100, quickHash: 'abc', durationMs: 1000 };

test('watchLocalFile sends the file without its path and never replaces what the group watches', async () => {
    const sent: unknown[] = [];
    await watchLocalFile({ watchLocalFile: async req => { sent.push(req); } }, local);
    assert.deepEqual(sent, [{ QuickHash: 'abc', FileSizeBytes: 100, FileName: 'Show S01E02.mkv', DurationTicks: 10000000 }]);
});
