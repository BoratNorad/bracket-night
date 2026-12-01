import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SetView } from '../shared/model.js';
import { diffSets, feedFor } from '../server/hub/diff.js';
import { buildTimelines, DemoSource, type DemoFixture } from '../server/demo/DemoSource.js';
import { mapSetState } from '../server/startgg/normalize.js';
import { parseTournamentSlug } from '../shared/model.js';

const fx: DemoFixture = JSON.parse(fs.readFileSync('server/fixtures/demo.json', 'utf8'));

describe('diff + feed', () => {
  const sets = fx.data.sets;
  const upsetSet = Object.values(sets).find((s) => s.upset)!;

  it('emits changed sets only, and removals only on full sync', () => {
    const prev = structuredClone(sets);
    const next = Object.values(structuredClone(sets)).filter((s) => s.id !== upsetSet.id);
    next[0] = { ...next[0], streamName: 'newstream' };
    const d = diffSets(prev, next, true);
    expect(d.changed.map((s) => s.id)).toEqual([next[0].id]);
    expect(d.removed).toEqual([upsetSet.id]);
    expect(diffSets(prev, next, false).removed).toEqual([]);
  });

  it('produces completion + upset feed items on transition', () => {
    const before: SetView = { ...upsetSet, state: 'IN_PROGRESS', winnerId: null };
    const items = feedFor(before, upsetSet, fx.data.entrants, 1);
    expect(items.map((i) => i.kind)).toEqual(['set.completed', 'upset']);
    expect(items[1].text).toMatch(/UPSET!/);
  });

  it('announces stream assignment once', () => {
    const s = Object.values(sets)[0];
    const prev: SetView = { ...s, state: 'CALLED', streamName: null };
    const next: SetView = { ...s, state: 'CALLED', streamName: 'hexjo2' };
    expect(feedFor(prev, next, fx.data.entrants, 1).map((i) => i.kind)).toEqual(['stream.assigned']);
    expect(feedFor(next, next, fx.data.entrants, 2)).toEqual([]);
  });
});

describe('demo replay', () => {
  it("builds timelines where every set starts after its prereqs and the entrants' previous sets end", () => {
    const tl = buildTimelines(fx.data.sets);
    for (const s of Object.values(fx.data.sets)) {
      const t = tl.get(s.id)!;
      expect(t.called).toBeLessThanOrEqual(t.start);
      expect(t.start).toBeLessThan(t.end);
      for (const sl of s.slots) {
        const p = sl.prereqType === 'set' && sl.prereqId ? tl.get(sl.prereqId) : undefined;
        if (p) expect(t.start).toBeGreaterThanOrEqual(p.end);
      }
    }
  });

  it('starts with nothing complete and no set-fed entrants revealed', async () => {
    const d = new DemoSource(fx, 1);
    const st = await d.load();
    expect(Object.values(st.sets).every((s) => s.state === 'NOT_STARTED')).toBe(true);
    for (const s of Object.values(st.sets)) for (const sl of s.slots) if (sl.prereqType === 'set') expect(sl.entrantId).toBeNull();
  });
});

describe('normalization helpers', () => {
  it('maps start.gg activity states', () => {
    expect(mapSetState(1).state).toBe('NOT_STARTED');
    expect(mapSetState(2).state).toBe('IN_PROGRESS');
    expect(mapSetState(3).state).toBe('COMPLETED');
    expect(mapSetState(6).state).toBe('CALLED');
    expect(mapSetState(7)).toEqual({ state: 'NOT_STARTED', queued: true });
    expect(mapSetState(null).state).toBe('NOT_STARTED');
  });

  it('parses tournament URLs and slugs', () => {
    expect(parseTournamentSlug('https://www.start.gg/tournament/sconefest-10/event/melee-singles')).toBe('tournament/sconefest-10');
    expect(parseTournamentSlug('tournament/foo-bar')).toBe('tournament/foo-bar');
    expect(parseTournamentSlug('foo-bar')).toBe('tournament/foo-bar');
    expect(parseTournamentSlug('../../etc')).toBeNull();
    expect(parseTournamentSlug('')).toBeNull();
  });
});
