/** Default numbers from the Simulation Engine Spec, section 4. */
import type { NodeConfig, NodeKind } from '../../shared/graph.js';

type Scaling = { step?: number; startup?: number } | false;

function config(
  instances: number, min: number, max: number, capacity: number, latency: number, queue: number, timeoutSeconds: number,
  scaling: Scaling = false, kindConfig?: Record<string, number>,
): NodeConfig {
  return {
    instances, minInstances: min, maxInstances: max, capacityPerInstance: capacity, baseLatencyMs: latency,
    queueLimit: queue, timeoutMs: timeoutSeconds * 1000,
    autoscaling: {
      enabled: !!scaling, scaleUpAt: 0.7, scaleDownAt: 0.3, sustainSeconds: 10,
      startupSeconds: (scaling && scaling.startup) || 15, cooldownSeconds: 20, step: (scaling && scaling.step) || 1,
    },
    ...(kindConfig ? { kindConfig } : {}),
  };
}

type Row = [name: string, category: string, config: NodeConfig];

// Where the spec gives no min/max (CDN, storage, rate limiter and so on), min = max = the start count.
const rows: Record<NodeKind, Row> = {
  users: ['Users', 'traffic', config(1, 1, 1, 0, 0, 0, 0)],
  cdn: ['CDN', 'edge', config(1, 1, 1, 20_000, 5, 2000, 1, false, { hitRate: 0.9 })],
  gateway: ['API Gateway', 'edge', config(2, 2, 10, 2000, 5, 500, 2, { step: 2 })],
  loadBalancer: ['Load Balancer', 'edge', config(2, 2, 4, 10_000, 1, 1000, 2)],
  webServer: ['Web Server', 'compute', config(2, 2, 20, 500, 40, 200, 3, { step: 2 })],
  appService: ['App Service', 'compute', config(2, 2, 20, 300, 60, 150, 5, {})],
  worker: ['Worker', 'compute', config(2, 1, 20, 100, 200, 1000, 30, { startup: 5 })],
  serverless: ['Serverless Function', 'compute', config(1, 0, 100, 50, 120, 50, 10, { startup: 2 })],
  sqlDb: ['SQL Database', 'data', config(1, 1, 3, 400, 15, 300, 5, false, { connectionPool: 100 })],
  nosqlDb: ['NoSQL Database', 'data', config(2, 2, 12, 1500, 8, 400, 3, {})],
  cache: ['Cache', 'data', config(1, 1, 6, 8000, 1, 500, 0.5, false, { hitRate: 0.8, warmupSeconds: 20 })],
  search: ['Search Index', 'data', config(2, 2, 8, 600, 30, 200, 3, {})],
  objectStore: ['Object Storage', 'data', config(1, 1, 1, 5000, 25, 1000, 5)],
  queue: ['Queue', 'messaging', config(1, 1, 1, 5000, 2, 100_000, 120)],
  stream: ['Event Stream', 'messaging', config(1, 1, 6, 10_000, 3, 200_000, 300)],
  notifier: ['Notification Service', 'messaging', config(2, 1, 10, 800, 50, 2000, 20, {})],
  rateLimiter: ['Rate Limiter', 'protection', config(2, 2, 2, 8000, 1, 0, 1, false, { limitPerSecond: 6000 })],
  circuitBreaker: ['Circuit Breaker', 'protection', config(1, 1, 1, 10_000, 1, 0, 1, false, { tripAt: 0.5, openSeconds: 10 })],
  paymentGateway: ['Payment Gateway', 'external', config(1, 1, 1, 150, 400, 100, 8, false, { flakiness: 0.01 })],
  mapsService: ['Maps Service', 'external', config(1, 1, 1, 300, 120, 100, 5, false, { flakiness: 0.01 })],
};

export const NODE_TYPES = (Object.entries(rows) as [NodeKind, Row][]).map(([id, [name, category, defaultConfig]], sortOrder) => ({
  id, name, category, iconKey: id, defaultConfig, sortOrder,
}));

export const defaultConfigOf = (kind: NodeKind): NodeConfig => structuredClone(rows[kind][2]);
