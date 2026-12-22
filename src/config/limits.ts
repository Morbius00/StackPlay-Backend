/** Every limit and retention rule in one place, so nothing is hard-coded elsewhere. */
export const LIMITS = {
  graph: { maxNodes: 100, maxEdges: 400, maxBytes: 256 * 1024 },
  body: { default: '600kb', import: '2mb', coach: '64kb' },
  folders: { maxPerUser: 200, maxDepth: 5 },
  architectures: { maxPerUser: 300 },
  scenarios: { maxPerArchitecture: 30 },
  versions: { keep: 50, autosaveQuietMs: 5 * 60_000 },
  runs: { keep: 100, maxPinned: 50 },
  coach: { maxThreadsPerArchitecture: 30, historyMessages: 6, timeoutMs: 12_000, cacheSeconds: 7 * 86_400 },
  importBatch: 20,
  trashDays: 30,
  accountDeletionGraceDays: 7,
  sessionDays: 30,
  /** [max requests, window in seconds] */
  rate: {
    global: [300, 60],
    write: [90, 60],
    authIp: [20, 60],
    authEmail: [10, 15 * 60],
    coachIp: [30, 60],
    share: [60, 60],
  },
} as const;
