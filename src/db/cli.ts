import 'dotenv/config';
import { loadEnv } from '../config/env.js';
import { runCleanup } from '../jobs/cleanup.js';
import { openDatabase } from './client.js';
import { seed } from './seed.js';

const command = process.argv[2];
if (!['migrate', 'seed', 'cleanup'].includes(command ?? '')) {
  console.error('Usage: cli.ts migrate | seed | cleanup');
  process.exit(1);
}
// The embedded database allows one process at a time: stop `npm run dev` first.
const database = await openDatabase(loadEnv().DATABASE_URL);
await database.migrate();
if (command === 'seed') await seed(database.db);
if (command === 'cleanup') console.log(await runCleanup(database.db));
await database.close();
console.log(`${command} done`);
