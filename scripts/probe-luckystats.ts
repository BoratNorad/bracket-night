// Manually test LuckyStats from this machine. Spends one request of quota.
// Usage: npm run probe:luckystats -- [startggUserId,startggUserId] [source]
// Default ids are two players from the demo bracket (hotdaniel, Petotae).
import 'dotenv/config';
import { probeLuckyStats } from '../server/services/luckystats.js';

const key = process.env.LUCKYSTATS_API_KEY;
if (!key) {
  console.error('LUCKYSTATS_API_KEY is not set in .env');
  process.exit(1);
}
const ids = (process.argv[2] ?? '1906561,985473').split(',');
const r = await probeLuckyStats(key, ids, process.argv[3] ?? 'startgg');
console.log(`\n${r.verdict}\n`);
console.log(`HTTP ${r.status} in ${r.ms} ms  ${r.url}`);
console.log('Quota headers:', r.quota);
console.log('Body:', JSON.stringify(r.body, null, 2).slice(0, 3000));
process.exit(r.ok ? 0 : 1);
