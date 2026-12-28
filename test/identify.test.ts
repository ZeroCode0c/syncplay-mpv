import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateLabel, pickAutoCandidate, queueLocalFile } from '../src/commands.ts';
import { setLang } from '../src/i18n.ts';

const local = { path: '/x/Show S01E02.mkv', fileName: 'Show S01E02.mkv', sizeBytes: 100, quickHash: 'abc', durationMs: 1000 };

test('pickAutoCandidate prefers a hash match and accepts a single name match', () => {
    assert.equal(pickAutoCandidate([{ ItemId: 'a', Name: 'A', Match: 'Name' }, { ItemId: 'b', Name: 'B', Match: 'Hash' }])?.ItemId, 'b');
    assert.equal(pickAutoCandidate([{ ItemId: 'a', Name: 'A', Match: 'Name' }])?.ItemId, 'a');
    assert.equal(pickAutoCandidate([{ ItemId: 'a', Name: 'A', Match: 'Name' }, { ItemId: 'b', Name: 'B', Match: 'Name' }]), null);
});

test('queueLocalFile sends the file and queues the match', async () => {
    setLang('en');
    const sent: unknown[] = []; const queued: string[][] = []; const lines: string[] = [];
    await queueLocalFile({
        identify: async req => { sent.push(req); return [{ ItemId: 'ep', Name: 'Two', SeriesName: 'Show', ParentIndexNumber: 1, IndexNumber: 2, Match: 'Name' }]; },
        setNewQueue: async ids => { queued.push(ids); }
    }, local, s => lines.push(s));
    assert.deepEqual(sent, [{ QuickHash: 'abc', FileSizeBytes: 100, FileName: 'Show S01E02.mkv', DurationTicks: 10000000 }]);
    assert.deepEqual(queued, [['ep']]);
    assert.match(lines.join(''), /Show S01E02 - Two/);
});

test('queueLocalFile queues nothing when several items fit, and lists them', async () => {
    setLang('en');
    const queued: string[][] = []; const lines: string[] = [];
    await queueLocalFile({
        identify: async () => [{ ItemId: 'a', Name: 'A', Match: 'Name' }, { ItemId: 'b', Name: 'B', Match: 'Name' }],
        setNewQueue: async ids => { queued.push(ids); }
    }, local, s => lines.push(s));
    assert.deepEqual(queued, []);
    assert.match(lines.join(''), /--item a/);
    assert.equal(candidateLabel({ ItemId: 'm', Name: 'Movie', ProductionYear: 2010, Match: 'Name' }), 'Movie (2010)');
});
