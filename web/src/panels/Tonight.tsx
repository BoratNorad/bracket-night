// Tonight's games across every league: live now, plus today's evening slate (TNF, NBA, NHL…).
import { useMemo } from 'react';
import { isTonight } from '../../../shared/tonight';
import { usePoll } from '../lib/hooks';
import { Empty, Panel } from '../components/ui';
import { GameRow, type Scoreboard } from './Scores';

export function TonightScoresPanel() {
  const { data, error } = usePoll<{ boards: Scoreboard[] }>('/api/scores/tonight', 30_000);
  const boards = useMemo(() => {
    if (!data) return [];
    const now = new Date();
    return data.boards
      .map((b) => ({ ...b, games: b.games.filter((g) => isTonight(g, now)) }))
      .filter((b) => b.games.length > 0)
      .sort((a, b) => Number(b.games.some((g) => g.state === 'in')) - Number(a.games.some((g) => g.state === 'in')));
  }, [data]);
  const live = boards.reduce((n, b) => n + b.games.filter((g) => g.state === 'in').length, 0);
  return (
    <Panel
      name="Tonight's scores"
      accent="amber"
      title={
        <span className="flex items-center gap-2">
          Tonight's games
          {live > 0 && (
            <span className="flex items-center gap-1 normal-case tracking-normal text-red">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-red" />
              {live} live
            </span>
          )}
        </span>
      }
    >
      {!data ? (
        <Empty>{error ? 'Scores unavailable right now.' : 'Loading…'}</Empty>
      ) : boards.length === 0 ? (
        <Empty>No games tonight.</Empty>
      ) : (
        boards.map((b) => (
          <div key={b.league}>
            <div className="panel-title sticky top-0 z-10 border-b border-line bg-ink-900/95 px-3 py-0.5 text-[0.6rem] text-amber">{b.label}</div>
            <div className="divide-y divide-line/60">
              {b.games.map((g) => (
                <GameRow key={g.id} g={g} />
              ))}
            </div>
          </div>
        ))
      )}
    </Panel>
  );
}
