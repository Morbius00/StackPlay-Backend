import { count, isNotNull } from 'drizzle-orm';
import { asLists } from '../shared/onboarding.js';
import type { Database } from './client.js';
import { statsReport } from '../modules/visits/routes.js';
import { users } from './schema.js';

/** Who is using Stackplay, and why. Totals only: no names or addresses. */
export async function insightsReport(db: Database['db']): Promise<string> {
  const [totals] = await db
    .select({ all: count(), answered: count(users.onboarding), asked: count(users.onboardedAt) })
    .from(users);
  const seen = await statsReport(db);
  const lines = [`${seen.visitors} visitors, ${seen.signedInVisitors} of them signed in`, `${totals!.all} accounts: ${totals!.answered} answered, ${totals!.asked - totals!.answered} skipped, ${totals!.all - totals!.asked} not asked yet`];
  const rows = await db.select({ answers: users.onboarding }).from(users).where(isNotNull(users.onboarding));
  for (const question of ['role', 'purpose', 'experience', 'interest'] as const) {
    const tally = new Map<string, number>();
    for (const row of rows) {
      for (const answer of [asLists(row.answers)![question]].flat()) tally.set(answer, (tally.get(answer) ?? 0) + 1);
    }
    const several = question === 'purpose' || question === 'interest';
    lines.push('', several ? `${question} (people may pick several)` : question);
    for (const [answer, n] of [...tally].sort((a, b) => b[1] - a[1])) lines.push(`  ${answer.padEnd(14)}${n}`);
  }
  return lines.join('\n');
}
