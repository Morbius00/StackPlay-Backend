/** One-click scenarios. `question` asks the learner to predict before running. */
import type { ScenarioConfig } from '../../shared/scenario.js';

export interface SeedScenario {
  key: string;
  title: string;
  story: string;
  question: string;
  config: ScenarioConfig;
}

type Kind = ScenarioConfig['traffic']['kind'];
type Failure = ScenarioConfig['failures'][number];

function scenario(
  key: string, title: string, story: string, question: string,
  kind: Kind, peakUsers: number, durationSeconds: number,
  extra: { failures?: Failure[]; readRatio?: number; points?: ScenarioConfig['traffic']['points'] } = {},
): SeedScenario {
  return {
    key, title, story, question,
    config: {
      traffic: {
        kind, peakUsers, durationSeconds, requestsPerUserPerSec: 0.2, readRatio: extra.readRatio ?? 0.8,
        ...(extra.points ? { points: extra.points } : {}),
      },
      failures: extra.failures ?? [],
      seed: 1,
    },
  };
}

const FIRST = 'What do you think breaks first?';

const food = [
  scenario('dinner-rush', 'Dinner rush', 'It is 8 pm and 10,000 people open the app within 30 seconds.', FIRST, 'spike', 10_000, 120),
  scenario('rain', 'Rain surge', 'Heavy rain: nobody wants to step out, and orders keep climbing.',
    'Can autoscaling keep up with a slow, steady climb?', 'ramp', 8000, 120, { readRatio: 0.6 }),
  scenario('payment-down', 'Payment service down', 'The payment gateway stops responding in the middle of dinner.',
    'Does the rest of ordering survive?', 'steady', 5000, 90,
    { failures: [{ atSecond: 20, type: 'kill', nodeId: 'payments', durationSeconds: 30 }] }),
  scenario('db-slow', 'Database slowdown', 'The order database suddenly takes five times longer.',
    'Which service fills up first?', 'steady', 5000, 90,
    { failures: [{ atSecond: 20, type: 'slow', nodeId: 'order-db', factor: 5, durationSeconds: 30 }] }),
  scenario('cache-wipe', 'Cache wipe', 'The menu cache restarts and comes back empty.',
    'What happens to the database behind it?', 'steady', 8000, 90,
    { failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'menu-cache' }] }),
  scenario('zone-fail', 'Zone failure', 'One data centre zone goes dark.',
    'What did you have only in that zone?', 'steady', 6000, 90, { failures: [{ atSecond: 20, type: 'zoneFail', zone: 'zone-a' }] }),
  scenario('retry-storm', 'Retry storm', 'Turn on retries at the gateway first. Then payments slow down and clients try again.',
    'Do retries help or make it worse?', 'steady', 6000, 90,
    { failures: [{ atSecond: 20, type: 'slow', nodeId: 'payments', factor: 4, durationSeconds: 40 }] }),
  scenario('slow-burn', 'Slow burn', 'Traffic creeps up for five minutes.', 'At what point does it stop coping?', 'ramp', 15_000, 300),
];

const rides = [
  scenario('peak-hour', 'Office peak hour', '10,000 riders open the app as offices close.', FIRST, 'spike', 10_000, 120, { readRatio: 0.5 }),
  scenario('rain', 'Rain surge', 'Rain starts and everyone books a ride.', 'Which part runs out of room first?', 'ramp', 8000, 120, { readRatio: 0.5 }),
  scenario('maps-slow', 'Maps slowdown', 'The maps provider becomes four times slower.',
    'Which of your services suffer?', 'steady', 5000, 90,
    { failures: [{ atSecond: 20, type: 'slow', nodeId: 'maps', factor: 4, durationSeconds: 40 }] }),
  scenario('db-down', 'Ride database down', 'The ride database stops for half a minute.',
    'What can riders still do?', 'steady', 5000, 90,
    { failures: [{ atSecond: 20, type: 'kill', nodeId: 'ride-db', durationSeconds: 30 }] }),
  scenario('cache-wipe', 'Driver cache wipe', 'Cached driver positions are lost.',
    'What happens to the location database?', 'steady', 8000, 90,
    { failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'location-cache' }] }),
  scenario('zone-fail', 'Zone failure', 'One data centre zone goes dark.',
    'What did you have only in that zone?', 'steady', 6000, 90, { failures: [{ atSecond: 20, type: 'zoneFail', zone: 'zone-a' }] }),
];

export const PRESET_SCENARIOS: Record<string, SeedScenario[]> = {
  swiggy: food,
  zomato: food,
  uber: rides,
  ola: rides,
  payments: [
    scenario('sale', 'Sale day', 'A big sale sends payments through the roof.', FIRST, 'spike', 12_000, 120, { readRatio: 0.3 }),
    scenario('bank-down', 'Bank gateway down', 'The bank stops answering.', 'What does the circuit breaker do?', 'steady', 5000, 90,
      { readRatio: 0.3, failures: [{ atSecond: 20, type: 'kill', nodeId: 'bank', durationSeconds: 30 }] }),
    scenario('ledger-slow', 'Ledger slowdown', 'The ledger database slows down.', 'Where do requests pile up?', 'steady', 5000, 90,
      { readRatio: 0.3, failures: [{ atSecond: 20, type: 'slow', nodeId: 'ledger', factor: 3, durationSeconds: 40 }] }),
  ],
  streaming: [
    scenario('match-night', 'Big match night', 'A cricket final starts and everyone tunes in.', FIRST, 'spike', 30_000, 120, { readRatio: 0.95 }),
    scenario('cache-wipe', 'Catalog cache wipe', 'The catalog cache comes back empty.', 'Can the database cope while it warms up?', 'steady', 15_000, 90,
      { readRatio: 0.95, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'catalog-cache' }] }),
  ],
  chat: [
    scenario('midnight', 'New year midnight', 'Everyone sends a message at once.', FIRST, 'spike', 20_000, 120, { readRatio: 0.4 }),
    scenario('group-burst', 'Huge group message', 'One message in a group with thousands of members, and every member needs it.', 'Which part of delivery runs out first?', 'spike', 12_000, 120, { readRatio: 0.3 }),
    scenario('presence-wipe', 'Presence cache wipe', 'Everyone’s online status is lost at once.', 'What happens to the mailbox database?', 'steady', 8000, 90,
      { readRatio: 0.5, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'presence' }] }),
    scenario('media-surge', 'Photos and voice notes', 'A festival starts and everyone sends photos.', 'Does media slow down plain text messages?', 'spike', 10_000, 120, { readRatio: 0.3 }),
    scenario('push-down', 'Push service down', 'Notifications stop for a while.', 'Are messages lost?', 'steady', 6000, 90,
      { readRatio: 0.4, failures: [{ atSecond: 20, type: 'kill', nodeId: 'push', durationSeconds: 30 }] }),
  ],
  amazon: [
    scenario('big-sale', 'Big sale launch', 'A sale goes live and 20,000 shoppers arrive at once.', FIRST, 'spike', 20_000, 120, { readRatio: 0.7 }),
    scenario('inventory-slow', 'Inventory slowdown', 'The inventory database takes five times longer.', 'Does checkout or browsing suffer first?', 'steady', 6000, 90,
      { readRatio: 0.5, failures: [{ atSecond: 20, type: 'slow', nodeId: 'inventory', factor: 5, durationSeconds: 30 }] }),
    scenario('payment-down', 'Payments down', 'The payment gateway stops answering at peak.', 'Can people still fill their carts?', 'steady', 6000, 90,
      { readRatio: 0.5, failures: [{ atSecond: 20, type: 'kill', nodeId: 'payments', durationSeconds: 30 }] }),
    scenario('cache-wipe', 'Product cache wipe', 'The product cache comes back empty.', 'What happens to the catalog database?', 'steady', 10_000, 90,
      { readRatio: 0.9, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'catalog-cache' }] }),
    scenario('zone-fail', 'Zone failure', 'One data centre zone goes dark.', 'What did you only have in that zone?', 'steady', 6000, 90,
      { failures: [{ atSecond: 20, type: 'zoneFail', zone: 'zone-a' }] }),
  ],
  x: [
    scenario('breaking-news', 'Breaking news', 'Something big happens and everyone refreshes their timeline.', FIRST, 'spike', 25_000, 120, { readRatio: 0.92 }),
    scenario('celebrity-post', 'Celebrity post', 'An account with millions of followers posts, and every follower’s timeline needs it.', 'Which part of the fan-out runs out first?', 'spike', 12_000, 120, { readRatio: 0.3 }),
    scenario('timeline-wipe', 'Timeline cache wipe', 'The timeline cache restarts empty.', 'Can the database serve every reader directly?', 'steady', 12_000, 90,
      { readRatio: 0.9, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'timeline-cache' }] }),
    scenario('fanout-down', 'Fan-out workers down', 'The workers that deliver posts to timelines stop.', 'Are posts lost, or just late?', 'steady', 6000, 90,
      { readRatio: 0.5, failures: [{ atSecond: 20, type: 'kill', nodeId: 'fanout', durationSeconds: 30 }] }),
    scenario('zone-fail', 'Zone failure', 'One data centre zone goes dark.', 'What did you only have in that zone?', 'steady', 6000, 90,
      { failures: [{ atSecond: 20, type: 'zoneFail', zone: 'zone-a' }] }),
  ],
  instagram: [
    scenario('viral-post', 'Viral photo', 'A photo takes off and millions open the feed.', FIRST, 'spike', 20_000, 120, { readRatio: 0.95 }),
    scenario('upload-surge', 'Upload surge', 'A festival starts and everyone uploads at once.', 'Do uploads fail, or just wait?', 'spike', 8000, 120, { readRatio: 0.2 }),
    scenario('processing-down', 'Image processing down', 'The workers that resize photos stop.', 'Can people still post?', 'steady', 5000, 90,
      { readRatio: 0.4, failures: [{ atSecond: 20, type: 'kill', nodeId: 'resize', durationSeconds: 30 }] }),
    scenario('cache-wipe', 'Feed cache wipe', 'The feed cache comes back empty.', 'What happens to the feed database?', 'steady', 10_000, 90,
      { readRatio: 0.9, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'feed-cache' }] }),
    scenario('profile-slow', 'Profile database slowdown', 'The profile database becomes four times slower.', 'How far does the slowness spread?', 'steady', 5000, 90,
      { failures: [{ atSecond: 20, type: 'slow', nodeId: 'profile-db', factor: 4, durationSeconds: 40 }] }),
  ],
  airbnb: [
    scenario('holiday-season', 'Holiday season', 'Everyone books their summer trip in the same week.', 'Can autoscaling keep up with a steady climb?', 'ramp', 12_000, 150, { readRatio: 0.85 }),
    scenario('availability-slow', 'Availability slowdown', 'The availability database takes five times longer.', 'Does search or booking suffer first?', 'steady', 5000, 90,
      { readRatio: 0.6, failures: [{ atSecond: 20, type: 'slow', nodeId: 'availability', factor: 5, durationSeconds: 30 }] }),
    scenario('payment-down', 'Payments down', 'The payment gateway stops answering.', 'What can guests still do?', 'steady', 5000, 90,
      { readRatio: 0.6, failures: [{ atSecond: 20, type: 'kill', nodeId: 'payments', durationSeconds: 30 }] }),
    scenario('search-down', 'Search index down', 'The search index stops for half a minute.', 'Can guests still reach a listing?', 'steady', 6000, 90,
      { readRatio: 0.8, failures: [{ atSecond: 20, type: 'kill', nodeId: 'search', durationSeconds: 30 }] }),
    scenario('zone-fail', 'Zone failure', 'One data centre zone goes dark.', 'What did you only have in that zone?', 'steady', 6000, 90,
      { failures: [{ atSecond: 20, type: 'zoneFail', zone: 'zone-a' }] }),
  ],
  bookmyshow: [
    scenario('ticket-drop', 'Blockbuster ticket drop', 'Tickets for a huge film go on sale and 30,000 fans arrive in seconds.', FIRST, 'spike', 30_000, 120, { readRatio: 0.4 }),
    scenario('payment-down', 'Payments down', 'The payment gateway stops answering while seats are held.', 'What happens to the held seats?', 'steady', 8000, 90,
      { readRatio: 0.4, failures: [{ atSecond: 20, type: 'kill', nodeId: 'payments', durationSeconds: 30 }] }),
    scenario('locks-wipe', 'Seat locks lost', 'The seat lock cache restarts empty.', 'Can two people buy the same seat?', 'steady', 8000, 90,
      { readRatio: 0.4, failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'seat-locks' }] }),
    scenario('booking-slow', 'Booking database slowdown', 'The booking database becomes four times slower.', 'Where do requests pile up?', 'steady', 8000, 90,
      { readRatio: 0.4, failures: [{ atSecond: 20, type: 'slow', nodeId: 'booking-db', factor: 4, durationSeconds: 40 }] }),
  ],
};

/** Available on any design, including your own. "kind:x" means the first node of that kind. */
export const GLOBAL_SCENARIOS: SeedScenario[] = [
  scenario('steady', 'Steady traffic', 'A normal day.', 'Is anything already close to its limit?', 'steady', 2000, 60),
  scenario('ramp', 'Gradual growth', 'Traffic rises from nothing to 10,000 users.', FIRST, 'ramp', 10_000, 120),
  scenario('flash-sale', 'Flash sale', '10,000 users arrive almost at once.', FIRST, 'spike', 10_000, 90),
  scenario('wave', 'Daily wave', 'Traffic rises and falls.', 'Does autoscaling follow it both ways?', 'wave', 8000, 180),
  scenario('node-failure', 'A service dies', 'One service stops without warning.', 'Is there anything left to take over?', 'steady', 4000, 90,
    { failures: [{ atSecond: 20, type: 'kill', nodeId: 'kind:appService', durationSeconds: 30 }] }),
  scenario('slow-db', 'Slow database', 'Queries start taking five times longer.', 'How far does the slowness spread?', 'steady', 4000, 90,
    { failures: [{ atSecond: 20, type: 'slow', nodeId: 'kind:sqlDb', factor: 5, durationSeconds: 30 }] }),
  scenario('cold-cache', 'Cache wipe', 'The cache comes back empty.', 'Can the database take the full load?', 'steady', 6000, 90,
    { failures: [{ atSecond: 20, type: 'cacheWipe', nodeId: 'kind:cache' }] }),
];
