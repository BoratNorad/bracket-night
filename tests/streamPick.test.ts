import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SetView, Snapshot } from '../shared/model.js';
import { pickStreamSet } from '../shared/streamPick.js';

const fx = JSON.parse(fs.readFileSync('server/fixtures/demo.json', 'utf8'));

function snapWith(mut: (sets: Record<string, SetView>) => void, streamQueue: Snapshot['streamQueue'] = []): Snapshot {
  const sets: Record<string, SetView> = structuredClone(fx.data.sets);
  for (const s of Object.values(sets)) {
    s.state = 'NOT_STARTED';
    s.streamName = null;
    s.completedAt = null;
  }
  mut(sets);
  return { ...fx.data, key: 'x', source: 'live', feed: [], fetchedAt: 0, now: 0, clockRate: 1, sets, streamQueue } as Snapshot;
}
const ids = Object.keys(fx.data.sets);

describe('pickStreamSet', () => {
  it('prefers the in-progress set on a stream that is on this dashboard', () => {
    const snap = snapWith((s) => {
      Object.assign(s[ids[0]], { state: 'IN_PROGRESS', streamName: 'otherstream' });
      Object.assign(s[ids[1]], { state: 'CALLED', streamName: 'hexjo2' });
      Object.assign(s[ids[2]], { state: 'IN_PROGRESS', streamName: 'hexjo2' });
    });
    expect(pickStreamSet(snap, ['hexjo2'], null)).toMatchObject({ kind: 'now', stream: 'hexjo2', set: { id: ids[2] } });
  });

  it('falls back to any on-stream set when none match the dashboard streams', () => {
    const snap = snapWith((s) => Object.assign(s[ids[0]], { state: 'IN_PROGRESS', streamName: 'otherstream' }));
    expect(pickStreamSet(snap, ['hexjo2'], null)?.set.id).toBe(ids[0]);
  });

  it('then the next unfinished set in the stream queue', () => {
    const snap = snapWith(
      (s) => Object.assign(s[ids[3]], { state: 'COMPLETED' }),
      [{ stream: 'hexjo2', setIds: [ids[3], ids[4]] }],
    );
    expect(pickStreamSet(snap, ['hexjo2'], null)).toMatchObject({ kind: 'next', set: { id: ids[4] } });
  });

  it('then the last completed on-stream set, else null', () => {
    const snap = snapWith((s) => {
      Object.assign(s[ids[5]], { state: 'COMPLETED', streamName: 'hexjo2', completedAt: 10 });
      Object.assign(s[ids[6]], { state: 'COMPLETED', streamName: 'hexjo2', completedAt: 20 });
    });
    expect(pickStreamSet(snap, [], null)).toMatchObject({ kind: 'last', set: { id: ids[6] } });
    expect(pickStreamSet(snapWith(() => {}), [], null)).toBeNull();
  });

  it('a chosen stream overrides auto and never falls back to other streams', () => {
    const snap = snapWith((s) => Object.assign(s[ids[0]], { state: 'IN_PROGRESS', streamName: 'otherstream' }));
    expect(pickStreamSet(snap, [], 'hexjo2')).toBeNull();
    expect(pickStreamSet(snap, [], 'otherstream')?.set.id).toBe(ids[0]);
  });
});
