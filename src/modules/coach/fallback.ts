/** Answers built from the browser's rule-based hints when AI is unavailable. */
import type { Analysis, CoachContext } from './types.js';

const order = { high: 0, medium: 1, low: 2 };

export function rulesAnalysis(context: CoachContext): Analysis {
  const { summary } = context;
  const names = new Map(context.nodes.map((n) => [n.id, n.label || n.kind]));
  const where = summary.bottleneckNodeId ? ` The bottleneck was ${names.get(summary.bottleneckNodeId) ?? summary.bottleneckNodeId}.` : '';
  const insights = [...context.hints]
    .sort((a, b) => order[a.severity] - order[b.severity])
    .slice(0, 3)
    .map((h) => ({ title: h.message.slice(0, 160), explanation: h.message, nodeId: h.nodeId ?? null, suggestions: [] as string[] }));
  for (const nodeId of summary.singlePointsOfFailure.slice(0, 3 - insights.length)) {
    const name = names.get(nodeId) ?? nodeId;
    insights.push({ title: `${name} is a single point of failure`, explanation: 'Every request depends on one instance of it.', nodeId, suggestions: [] });
  }
  return {
    headline: `Run ${summary.verdict}: ${Math.round(summary.droppedPercent * 10) / 10}% of requests were dropped.${where}`,
    insights,
  };
}

export function rulesReply(context: CoachContext): string {
  const { headline, insights } = rulesAnalysis(context);
  return [
    'The AI coach is unavailable right now, so here is what the rules found.',
    headline,
    ...insights.map((i) => `- ${i.title}`),
  ].join('\n');
}
