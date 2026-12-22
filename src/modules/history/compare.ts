import type { RunSummary } from '../../shared/run.js';

const rank = { healthy: 0, degraded: 1, failed: 2 } as const;
const round = (n: number) => Math.round(n * 10) / 10;

export function compareSummaries(a: RunSummary, b: RunSummary) {
  const nodes = new Set([...Object.keys(a.peakUtilisation), ...Object.keys(b.peakUtilisation)]);
  const change = Math.sign(rank[a.verdict] - rank[b.verdict]) || Math.sign(round(a.droppedPercent - b.droppedPercent));
  const parts = [
    a.droppedPercent === b.droppedPercent
      ? `Dropped requests stayed at ${round(a.droppedPercent)}%.`
      : `Dropped requests ${b.droppedPercent < a.droppedPercent ? 'fell' : 'rose'} from ${round(a.droppedPercent)}% to ${round(b.droppedPercent)}%.`,
    `p95 latency went from ${Math.round(a.p95LatencyMs)} ms to ${Math.round(b.p95LatencyMs)} ms.`,
  ];
  return {
    result: change > 0 ? 'improved' : change < 0 ? 'worse' : 'similar',
    note: parts.join(' '),
    delta: {
      droppedPercent: round(b.droppedPercent - a.droppedPercent),
      p95LatencyMs: Math.round(b.p95LatencyMs - a.p95LatencyMs),
      peakUtilisation: Object.fromEntries(
        [...nodes].map((id) => [id, { a: a.peakUtilisation[id] ?? null, b: b.peakUtilisation[id] ?? null }]),
      ),
    },
  };
}
