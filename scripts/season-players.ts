// Everyone who played in a series of weeklies (e.g. one SconeFest season), with attendance and placements.
// Usage:
//   npm run season -- "SconeFest Fall 2026"              → writes season-players.csv
//   npm run season -- "SconeFest Fall 2026" out.csv
// Finds every Melee tournament whose name contains the given text (case-insensitive), takes each one's
// singles event(s), and merges entrants by start.gg player ID. Needs STARTGG_TOKEN in .env.
import 'dotenv/config';
import fs from 'node:fs';

export const SEASON_TOURNAMENTS_QUERY = /* GraphQL */ `
  query SeasonTournaments($name: String!, $page: Int!) {
    tournaments(query: { page: $page, perPage: 25, sortBy: "startAt asc", filter: { name: $name, videogameIds: [1] } }) {
      pageInfo { totalPages }
      nodes {
        id
        name
        slug
        startAt
        events(filter: { videogameId: [1] }) { id name numEntrants teamRosterSize { maxPlayers } }
      }
    }
  }
`;

export const SEASON_ENTRANTS_QUERY = /* GraphQL */ `
  query SeasonEntrants($eventId: ID!, $page: Int!) {
    event(id: $eventId) {
      entrants(query: { page: $page, perPage: 100 }) {
        pageInfo { totalPages }
        nodes {
          standing { placement }
          participants { gamerTag prefix player { id gamerTag prefix } user { slug } }
        }
      }
    }
  }
`;

interface Row {
  playerId: string;
  tag: string;
  prefix: string;
  profile: string;
  weeks: string[];
  placements: number[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const token = process.env.STARTGG_TOKEN;
  if (!token) throw new Error('STARTGG_TOKEN is not set in .env');
  for (let attempt = 0; ; attempt++) {
    await sleep(900); // stays under start.gg's 80 requests/minute
    const res = await fetch('https://api.start.gg/gql/alpha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
    });
    const j = (await res.json().catch(() => ({}))) as { data?: T; errors?: unknown; message?: string };
    if (res.status === 429 && attempt < 4) {
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (!res.ok || !j.data) throw new Error(`start.gg ${res.status}: ${j.message ?? JSON.stringify(j.errors ?? j)}`);
    return j.data;
  }
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  const name = process.argv[2];
  const out = process.argv[3] ?? 'season-players.csv';
  if (!name) {
    console.error('Usage: npm run season -- "SconeFest Fall 2026" [out.csv]');
    process.exitCode = 1;
    return;
  }

  // 1. Tournaments. start.gg's name filter is fuzzy, so keep only names that really contain the text.
  type T = { id: string; name: string; slug: string; startAt: number; events: { id: string; name: string; numEntrants: number | null; teamRosterSize: { maxPlayers: number } | null }[] };
  const tournaments: T[] = [];
  for (let page = 1; ; page++) {
    const d = await gql<{ tournaments: { pageInfo: { totalPages: number }; nodes: T[] } }>(SEASON_TOURNAMENTS_QUERY, { name, page });
    tournaments.push(...d.tournaments.nodes.filter((t) => t.name.toLowerCase().includes(name.toLowerCase())));
    if (page >= d.tournaments.pageInfo.totalPages) break;
  }
  tournaments.sort((a, b) => a.startAt - b.startAt);
  if (!tournaments.length) {
    console.error(`No Melee tournaments found with "${name}" in the name.`);
    process.exitCode = 1;
    return;
  }

  // 2. Entrants of each singles event (skip doubles/teams), merged by player ID.
  const players = new Map<string, Row>();
  for (const t of tournaments) {
    const week = `${new Date(t.startAt * 1000).toISOString().slice(0, 10)} ${t.name}`;
    const singles = t.events.filter((e) => !(e.teamRosterSize && e.teamRosterSize.maxPlayers > 1) && !/doubles|teams|2v2|crew/i.test(e.name));
    for (const ev of singles) {
      let count = 0;
      for (let page = 1; ; page++) {
        type E = { standing: { placement: number } | null; participants: { gamerTag: string; prefix: string | null; player: { id: string; gamerTag: string; prefix: string | null } | null; user: { slug: string } | null }[] };
        const d = await gql<{ event: { entrants: { pageInfo: { totalPages: number }; nodes: E[] } } }>(SEASON_ENTRANTS_QUERY, { eventId: ev.id, page });
        for (const n of d.event.entrants.nodes) {
          for (const p of n.participants) {
            const id = p.player?.id ?? `tag:${p.gamerTag.toLowerCase()}`;
            const row = players.get(id) ?? { playerId: p.player?.id ?? '', tag: '', prefix: '', profile: '', weeks: [], placements: [] };
            // Latest tag/prefix wins (people change them mid-season).
            row.tag = p.player?.gamerTag ?? p.gamerTag;
            row.prefix = p.player?.prefix ?? p.prefix ?? '';
            if (p.user?.slug) row.profile = `https://www.start.gg/${p.user.slug}`;
            row.weeks.push(week);
            if (n.standing?.placement) row.placements.push(n.standing.placement);
            players.set(id, row);
            count++;
          }
        }
        if (page >= d.event.entrants.pageInfo.totalPages) break;
      }
      console.error(`  ${week} · ${ev.name}: ${count} players`);
    }
  }

  // 3. CSV, most-attended first.
  const rows = [...players.values()].sort((a, b) => b.weeks.length - a.weeks.length || a.tag.localeCompare(b.tag));
  const header = ['tag', 'prefix', 'events_attended', 'best_placement', 'avg_placement', 'start_gg_player_id', 'profile', 'events'];
  const lines = rows.map((r) =>
    [
      r.tag,
      r.prefix,
      r.weeks.length,
      r.placements.length ? Math.min(...r.placements) : '',
      r.placements.length ? (r.placements.reduce((s, x) => s + x, 0) / r.placements.length).toFixed(1) : '',
      r.playerId,
      r.profile,
      r.weeks.join(' | '),
    ]
      .map(csvCell)
      .join(','),
  );
  fs.writeFileSync(out, [header.join(','), ...lines].join('\n') + '\n');
  console.error(`\n${tournaments.length} tournaments, ${rows.length} unique players → ${out}`);
}

if (process.argv[1]?.includes('season-players')) main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1; // not process.exit(): that can trip a libuv assertion on Windows after fetch
});
