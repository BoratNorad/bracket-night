// Validates every start.gg query document against the live schema via introspection.
// Usage: npm run validate:queries   (needs STARTGG_TOKEN in .env)
// Caches the introspection result in .cache/startgg-schema.json (delete to refresh).
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { buildClientSchema, getIntrospectionQuery, parse, validate, type IntrospectionQuery } from 'graphql';
import { ALL_QUERIES } from '../server/startgg/queries.js';

const cacheFile = path.resolve('.cache/startgg-schema.json');

async function loadSchema(): Promise<IntrospectionQuery> {
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  const token = process.env.STARTGG_TOKEN;
  if (!token) throw new Error('STARTGG_TOKEN is not set');
  const res = await fetch('https://api.start.gg/gql/alpha', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: getIntrospectionQuery({ descriptions: false }) }),
  });
  const json = (await res.json()) as { data?: IntrospectionQuery; errors?: unknown };
  if (!json.data) throw new Error('Introspection failed: ' + JSON.stringify(json.errors));
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(json.data));
  return json.data;
}

const schema = buildClientSchema(await loadSchema());
let failed = 0;
for (const [name, doc] of Object.entries(ALL_QUERIES)) {
  const errors = validate(schema, parse(doc));
  if (errors.length) {
    failed++;
    console.error(`✗ ${name}`);
    for (const e of errors) console.error('   ', e.message);
  } else {
    console.log(`✓ ${name}`);
  }
}
process.exit(failed ? 1 : 0);
