// Records a completed start.gg tournament as the demo fixture.
// Usage: npm run record -- <tournament url or slug> [out=server/fixtures/demo.json]
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parseTournamentSlug } from '../shared/model.js';
import { StartggClient } from '../server/startgg/client.js';
import { LiveSource } from '../server/hub/sources.js';
import { CHARACTERS_QUERY } from '../server/startgg/queries.js';
import { RawCharacters } from '../server/startgg/raw.js';

const input = process.argv[2];
const out = process.argv[3] ?? 'server/fixtures/demo.json';
const slug = input && parseTournamentSlug(input);
if (!slug) {
  console.error('Usage: npm run record -- <tournament url or slug>');
  process.exit(1);
}
const client = new StartggClient(process.env.STARTGG_TOKEN ?? '');
const data = await new LiveSource(client, slug).load();
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ recordedAt: Date.now(), data }, null, 1));
console.log(`Saved ${Object.keys(data.sets).length} sets, ${Object.keys(data.entrants).length} entrants → ${out}`);

const chars = await client.query(CHARACTERS_QUERY, {}, RawCharacters);
const list = (chars.videogame?.characters ?? []).map((c) => ({
  id: c.id,
  name: c.name,
  image: c.images?.find((i) => i.type === 'stockIcon')?.url ?? c.images?.[0]?.url ?? null,
}));
fs.writeFileSync('server/fixtures/characters.json', JSON.stringify(list, null, 1));
console.log(`Saved ${list.length} characters → server/fixtures/characters.json`);
