/**
 * Company-shaped presets. These are simplified teaching models, NOT the real
 * architecture of any company. Capacities are deliberately small so that a
 * 10,000 user rush shows scaling and failure. Tune them once the engine exists.
 */
import type { Graph, NodeConfig, NodeKind } from '../../shared/graph.js';
import { defaultConfigOf } from './nodeTypes.js';
import { PRESET_SCENARIOS, type SeedScenario } from './scenarios.js';

type NodeSpec = [id: string, kind: NodeKind, label: string, column: number, row: number, extra?: Partial<NodeConfig> & { zone?: string }];
type EdgeSpec = [source: string, target: string, weight?: number];

function graph(nodes: NodeSpec[], edges: EdgeSpec[]): Graph {
  return {
    schemaVersion: 1,
    nodes: nodes.map(([id, kind, label, column, row, extra = {}]) => {
      const { zone, ...overrides } = extra;
      return {
        id, kind, label, position: { x: column * 216, y: row * 200 },
        ...(zone ? { zone } : {}),
        config: { ...defaultConfigOf(kind), ...overrides },
      };
    }),
    edges: edges.map(([source, target, weight]) => ({
      id: `${source}-${target}`, source, target, ...(weight === undefined ? {} : { weight }),
    })),
  };
}

export interface SeedPreset {
  slug: string;
  title: string;
  description: string;
  learnNotes: string[];
  graph: Graph;
  scenarios: SeedScenario[];
}

/** The entry path every preset shares: users, CDN for static files, gateway, load balancer. */
const edge: NodeSpec[] = [
  ['users', 'users', 'Users', 0, 2],
  ['cdn', 'cdn', 'CDN', 1, 0],
  ['assets', 'objectStore', 'Images', 2, 0],
  ['gateway', 'gateway', 'API Gateway', 1, 2],
  ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
];
const edgeLinks: EdgeSpec[] = [['users', 'cdn', 0.3], ['users', 'gateway', 0.7], ['cdn', 'assets'], ['gateway', 'lb']];

const slow = (capacityPerInstance: number, zone?: string) => ({ capacityPerInstance, ...(zone ? { zone } : {}) });

const food = (names: { order: string; catalog: string; partner: string }) =>
  graph(
    [
      ...edge,
      ['restaurants', 'appService', names.catalog, 3, 1, slow(150, 'zone-a')],
      ['search-service', 'appService', 'Search Service', 3, 2, slow(150)],
      ['orders', 'appService', names.order, 3, 3, slow(100, 'zone-a')],
      ['menu-cache', 'cache', 'Menu Cache', 4, 1],
      ['restaurant-db', 'nosqlDb', 'Restaurant DB', 5, 1],
      ['search', 'search', 'Search Index', 4, 2, slow(150)],
      ['order-db', 'sqlDb', 'Order DB', 4, 3],
      ['payments', 'paymentGateway', 'Payment Gateway', 4, 4],
      ['order-queue', 'queue', 'Order Queue', 4, 5],
      ['dispatch', 'worker', names.partner, 5, 5],
      ['maps', 'mapsService', 'Maps', 6, 5],
    ],
    [
      ...edgeLinks,
      ['lb', 'restaurants', 0.4], ['lb', 'search-service', 0.3], ['lb', 'orders', 0.3],
      ['restaurants', 'menu-cache'], ['menu-cache', 'restaurant-db'], ['search-service', 'search'],
      ['orders', 'order-db', 0.5], ['orders', 'payments', 0.2], ['orders', 'order-queue', 0.3],
      ['order-queue', 'dispatch'], ['dispatch', 'maps'],
    ],
  );

const rides = (names: { ride: string; matching: string }) =>
  graph(
    [
      ...edge,
      ['locations', 'appService', 'Location Service', 3, 1, slow(150, 'zone-a')],
      ['rides', 'appService', names.ride, 3, 2, slow(100)],
      ['pricing', 'appService', 'Pricing Service', 3, 3, slow(100, 'zone-a')],
      ['location-stream', 'stream', 'Location Stream', 4, 0],
      ['location-cache', 'cache', 'Driver Positions', 4, 1],
      ['location-db', 'nosqlDb', 'Location DB', 5, 1],
      ['matching', 'worker', names.matching, 5, 2],
      ['ride-queue', 'queue', 'Ride Requests', 4, 2],
      ['ride-db', 'sqlDb', 'Ride DB', 4, 3],
      ['payments', 'paymentGateway', 'Payment Gateway', 4, 4],
      ['maps', 'mapsService', 'Maps', 6, 2],
    ],
    [
      ...edgeLinks,
      ['lb', 'locations', 0.5], ['lb', 'rides', 0.3], ['lb', 'pricing', 0.2],
      ['locations', 'location-stream', 0.4], ['locations', 'location-cache', 0.6], ['location-cache', 'location-db'],
      ['rides', 'ride-queue', 0.4], ['rides', 'ride-db', 0.4], ['rides', 'payments', 0.2],
      ['ride-queue', 'matching'], ['matching', 'maps'], ['pricing', 'maps'],
    ],
  );

const payments = graph(
  [
    ['users', 'users', 'Users', 0, 1],
    ['gateway', 'gateway', 'API Gateway', 1, 1],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 1],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 1],
    ['payment-service', 'appService', 'Payment Service', 4, 1, slow(200)],
    ['breaker', 'circuitBreaker', 'Circuit Breaker', 5, 0],
    ['bank', 'paymentGateway', 'Bank Gateway', 6, 0, { capacityPerInstance: 400 }],
    ['ledger', 'sqlDb', 'Ledger DB', 5, 1],
    ['events', 'queue', 'Receipt Queue', 5, 2],
    ['notify', 'notifier', 'Notifications', 6, 2],
  ],
  [
    ['users', 'gateway'], ['gateway', 'limiter'], ['limiter', 'lb'], ['lb', 'payment-service'],
    ['payment-service', 'breaker', 0.3], ['breaker', 'bank'], ['payment-service', 'ledger', 0.4],
    ['payment-service', 'events', 0.3], ['events', 'notify'],
  ],
);

const streaming = graph(
  [
    ['users', 'users', 'Viewers', 0, 2],
    ['cdn', 'cdn', 'Video CDN', 1, 0],
    ['videos', 'objectStore', 'Video Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['catalog', 'appService', 'Catalog Service', 3, 1, slow(100)],
    ['playback', 'appService', 'Playback Service', 3, 3, slow(120, 'zone-a')],
    ['catalog-cache', 'cache', 'Catalog Cache', 4, 1],
    ['catalog-db', 'nosqlDb', 'Catalog DB', 5, 1],
    ['history', 'stream', 'Watch Events', 4, 3],
    ['recommender', 'worker', 'Recommender', 5, 3],
    ['profiles', 'nosqlDb', 'Profile DB', 6, 3],
  ],
  [
    ['users', 'cdn', 0.7], ['users', 'gateway', 0.3], ['cdn', 'videos'], ['gateway', 'lb'],
    ['lb', 'catalog', 0.5], ['lb', 'playback', 0.5], ['catalog', 'catalog-cache'], ['catalog-cache', 'catalog-db'],
    ['playback', 'history'], ['history', 'recommender'], ['recommender', 'profiles'],
  ],
);

const chat = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['cdn', 'cdn', 'Media CDN', 1, 0],
    ['media', 'objectStore', 'Media Storage', 2, 0],
    ['gateway', 'gateway', 'Connection Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['chat-service', 'appService', 'Chat Service', 3, 1, slow(400, 'zone-a')],
    ['groups', 'appService', 'Group Service', 3, 2, slow(150)],
    ['media-service', 'appService', 'Media Service', 3, 3, slow(100)],
    ['presence', 'cache', 'Presence Cache', 4, 0],
    ['messages', 'nosqlDb', 'Mailbox DB', 4, 1],
    ['fanout', 'queue', 'Delivery Queue', 4, 2],
    ['delivery', 'worker', 'Delivery Workers', 5, 2],
    ['push', 'notifier', 'Push Service', 6, 2],
  ],
  [
    ['users', 'cdn', 0.2], ['users', 'gateway', 0.8], ['cdn', 'media'], ['gateway', 'lb'],
    ['lb', 'chat-service', 0.6], ['lb', 'groups', 0.25], ['lb', 'media-service', 0.15],
    ['chat-service', 'presence', 0.2], ['chat-service', 'messages', 0.5], ['chat-service', 'fanout', 0.3],
    ['groups', 'fanout'], ['media-service', 'media'], ['fanout', 'delivery'], ['delivery', 'push'],
  ],
);

const ecommerce = graph(
  [
    ['users', 'users', 'Shoppers', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['images', 'objectStore', 'Product Images', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['catalog', 'appService', 'Catalog Service', 3, 1, slow(300)],
    ['search-service', 'appService', 'Search Service', 3, 2, slow(150)],
    ['cart', 'appService', 'Cart Service', 3, 3, slow(150, 'zone-a')],
    ['checkout', 'appService', 'Checkout Service', 3, 4, slow(100, 'zone-a')],
    ['catalog-cache', 'cache', 'Product Cache', 4, 1],
    ['catalog-db', 'nosqlDb', 'Catalog DB', 5, 1],
    ['search', 'search', 'Search Index', 4, 2, slow(150)],
    ['cart-store', 'cache', 'Cart Store', 4, 3],
    ['inventory', 'sqlDb', 'Inventory DB', 4, 4],
    ['payments', 'paymentGateway', 'Payment Gateway', 5, 4],
    ['order-queue', 'queue', 'Order Queue', 4, 5],
    ['fulfilment', 'worker', 'Fulfilment Workers', 5, 5],
    ['notify', 'notifier', 'Email and SMS', 6, 5],
  ],
  [
    ['users', 'cdn', 0.3], ['users', 'gateway', 0.7], ['cdn', 'images'], ['gateway', 'lb'],
    ['lb', 'catalog', 0.4], ['lb', 'search-service', 0.3], ['lb', 'cart', 0.2], ['lb', 'checkout', 0.1],
    ['catalog', 'catalog-cache'], ['catalog-cache', 'catalog-db'], ['search-service', 'search'], ['cart', 'cart-store'],
    ['checkout', 'inventory', 0.5], ['checkout', 'payments', 0.2], ['checkout', 'order-queue', 0.3],
    ['order-queue', 'fulfilment'], ['fulfilment', 'notify'],
  ],
);

const feed = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['media', 'objectStore', 'Media Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['timeline', 'appService', 'Timeline Service', 3, 1, slow(450)],
    ['posts', 'appService', 'Post Service', 3, 3, slow(120, 'zone-a')],
    ['timeline-cache', 'cache', 'Timeline Cache', 4, 1],
    ['timeline-db', 'nosqlDb', 'Timeline DB', 5, 1],
    ['post-db', 'nosqlDb', 'Post DB', 4, 2],
    ['fanout-queue', 'queue', 'Fan-out Queue', 4, 3],
    ['fanout', 'worker', 'Fan-out Workers', 5, 3],
    ['push', 'notifier', 'Push Notifications', 5, 4],
  ],
  [
    ['users', 'cdn', 0.3], ['users', 'gateway', 0.7], ['cdn', 'media'], ['gateway', 'lb'],
    ['lb', 'timeline', 0.7], ['lb', 'posts', 0.3], ['timeline', 'timeline-cache'], ['timeline-cache', 'timeline-db'],
    ['posts', 'post-db', 0.4], ['posts', 'fanout-queue', 0.6], ['fanout-queue', 'fanout'], ['fanout', 'timeline-cache', 0.7], ['fanout', 'push', 0.3],
  ],
);

const photos = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['cdn', 'cdn', 'Photo CDN', 1, 0],
    ['photos', 'objectStore', 'Photo Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['feed', 'appService', 'Feed Service', 3, 1, slow(250)],
    ['upload', 'appService', 'Upload Service', 3, 3, slow(80, 'zone-a')],
    ['profile', 'appService', 'Profile Service', 3, 2, slow(200)],
    ['feed-cache', 'cache', 'Feed Cache', 4, 1],
    ['feed-db', 'nosqlDb', 'Feed DB', 5, 1],
    ['profile-db', 'sqlDb', 'Profile DB', 4, 2],
    ['resize-queue', 'queue', 'Processing Queue', 4, 3],
    ['resize', 'worker', 'Image Processing', 5, 3, { capacityPerInstance: 60 }],
    ['notify', 'notifier', 'Notifications', 5, 4],
  ],
  [
    ['users', 'cdn', 0.6], ['users', 'gateway', 0.4], ['cdn', 'photos'], ['gateway', 'lb'],
    ['lb', 'feed', 0.5], ['lb', 'profile', 0.2], ['lb', 'upload', 0.3],
    ['feed', 'feed-cache'], ['feed-cache', 'feed-db'], ['profile', 'profile-db'],
    ['upload', 'photos', 0.3], ['upload', 'resize-queue', 0.7], ['resize-queue', 'resize'], ['resize', 'notify'],
  ],
);

const stays = graph(
  [
    ['users', 'users', 'Guests', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['listing-photos', 'objectStore', 'Listing Photos', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['search-service', 'appService', 'Search Service', 3, 1, slow(150)],
    ['listings', 'appService', 'Listing Service', 3, 2, slow(200)],
    ['booking', 'appService', 'Booking Service', 3, 3, slow(100, 'zone-a')],
    ['search', 'search', 'Search Index', 4, 1, slow(150)],
    ['listing-cache', 'cache', 'Listing Cache', 4, 2],
    ['listing-db', 'nosqlDb', 'Listing DB', 5, 2],
    ['availability', 'sqlDb', 'Availability DB', 4, 3],
    ['payments', 'paymentGateway', 'Payment Gateway', 4, 4],
    ['messages', 'queue', 'Message Queue', 5, 4],
    ['notify', 'notifier', 'Host Notifications', 6, 4],
  ],
  [
    ['users', 'cdn', 0.4], ['users', 'gateway', 0.6], ['cdn', 'listing-photos'], ['gateway', 'lb'],
    ['lb', 'search-service', 0.5], ['lb', 'listings', 0.35], ['lb', 'booking', 0.15],
    ['search-service', 'search'], ['listings', 'listing-cache'], ['listing-cache', 'listing-db'],
    ['booking', 'availability', 0.6], ['booking', 'payments', 0.2], ['booking', 'messages', 0.2], ['messages', 'notify'],
  ],
);

const tickets = graph(
  [
    ['users', 'users', 'Fans', 0, 2],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['shows', 'appService', 'Show Service', 4, 1, slow(400)],
    ['seats', 'appService', 'Seat Service', 4, 2, slow(220, 'zone-a')],
    ['show-cache', 'cache', 'Show Cache', 5, 1],
    ['show-db', 'nosqlDb', 'Show DB', 6, 1],
    ['seat-locks', 'cache', 'Seat Locks', 5, 2],
    ['booking-db', 'sqlDb', 'Booking DB', 5, 3],
    ['payments', 'paymentGateway', 'Payment Gateway', 5, 4],
    ['ticket-queue', 'queue', 'Ticket Queue', 6, 3],
    ['issuer', 'worker', 'Ticket Issuer', 7, 3],
    ['notify', 'notifier', 'SMS and Email', 7, 4],
  ],
  [
    ['users', 'gateway'], ['gateway', 'limiter'], ['limiter', 'lb'], ['lb', 'shows', 0.6], ['lb', 'seats', 0.4],
    ['shows', 'show-cache'], ['show-cache', 'show-db'], ['seats', 'seat-locks', 0.5], ['seats', 'booking-db', 0.3], ['seats', 'payments', 0.2],
    ['booking-db', 'ticket-queue'], ['ticket-queue', 'issuer'], ['issuer', 'notify'],
  ],
);

const movies = graph(
  [
    ['users', 'users', 'Viewers', 0, 2],
    ['cdn', 'cdn', 'Video CDN', 1, 0],
    ['videos', 'objectStore', 'Video Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['browse', 'appService', 'Browse Service', 3, 1, slow(150, 'zone-a')],
    ['playback', 'appService', 'Playback Service', 3, 2, slow(150)],
    ['recommendations', 'appService', 'Recommendation Service', 3, 3, slow(100)],
    ['browse-cache', 'cache', 'Title Cache', 4, 1],
    ['title-db', 'nosqlDb', 'Title DB', 5, 1],
    ['watching', 'stream', 'Watch Events', 4, 2],
    ['trainer', 'worker', 'Taste Builder', 5, 2],
    ['rec-cache', 'cache', 'Picks Cache', 4, 3],
    ['rec-db', 'nosqlDb', 'Picks DB', 5, 3],
  ],
  [
    ['users', 'cdn', 0.7], ['users', 'gateway', 0.3], ['cdn', 'videos'], ['gateway', 'lb'],
    ['lb', 'browse', 0.45], ['lb', 'playback', 0.25], ['lb', 'recommendations', 0.3],
    ['browse', 'browse-cache'], ['browse-cache', 'title-db'], ['playback', 'watching'], ['watching', 'trainer'],
    ['recommendations', 'rec-cache'], ['rec-cache', 'rec-db'],
  ],
);

const music = graph(
  [
    ['users', 'users', 'Listeners', 0, 2],
    ['cdn', 'cdn', 'Audio CDN', 1, 0],
    ['songs', 'objectStore', 'Song Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['search-service', 'appService', 'Search Service', 3, 1, slow(150)],
    ['playlists', 'appService', 'Playlist Service', 3, 2, slow(120, 'zone-a')],
    ['player', 'appService', 'Player Service', 3, 3, slow(150)],
    ['search', 'search', 'Song Index', 4, 1, slow(200)],
    ['playlist-cache', 'cache', 'Playlist Cache', 4, 2],
    ['playlist-db', 'sqlDb', 'Playlist DB', 5, 2],
    ['plays', 'stream', 'Play Events', 4, 3],
    ['charts', 'worker', 'Charts Builder', 5, 3],
    ['chart-db', 'nosqlDb', 'Charts DB', 6, 3],
  ],
  [
    ['users', 'cdn', 0.6], ['users', 'gateway', 0.4], ['cdn', 'songs'], ['gateway', 'lb'],
    ['lb', 'search-service', 0.3], ['lb', 'playlists', 0.4], ['lb', 'player', 0.3],
    ['search-service', 'search'], ['playlists', 'playlist-cache'], ['playlist-cache', 'playlist-db'],
    ['player', 'plays'], ['plays', 'charts'], ['charts', 'chart-db'],
  ],
);

const files = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['cdn', 'cdn', 'Download CDN', 1, 0],
    ['blocks', 'objectStore', 'File Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['uploads', 'appService', 'Upload Service', 3, 1, slow(100)],
    ['metadata', 'appService', 'Metadata Service', 3, 2, slow(200, 'zone-a')],
    ['sync', 'appService', 'Sync Service', 3, 3, slow(150)],
    ['meta-cache', 'cache', 'Metadata Cache', 4, 2],
    ['meta-db', 'sqlDb', 'Metadata DB', 5, 2],
    ['jobs', 'queue', 'File Jobs', 4, 1],
    ['indexer', 'worker', 'Indexer', 5, 1],
    ['search', 'search', 'File Search', 6, 1],
    ['notify', 'notifier', 'Change Alerts', 4, 3],
  ],
  [
    ['users', 'cdn', 0.3], ['users', 'gateway', 0.7], ['cdn', 'blocks'], ['gateway', 'lb'],
    ['lb', 'uploads', 0.25], ['lb', 'metadata', 0.45], ['lb', 'sync', 0.3],
    ['uploads', 'blocks'], ['uploads', 'jobs'], ['jobs', 'indexer'], ['indexer', 'search'],
    ['metadata', 'meta-cache'], ['meta-cache', 'meta-db'], ['sync', 'notify'],
  ],
);

const community = graph(
  [
    ['users', 'users', 'Members', 0, 2],
    ['cdn', 'cdn', 'Media CDN', 1, 0],
    ['media', 'objectStore', 'Media Storage', 2, 0],
    ['gateway', 'gateway', 'Connection Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['chat-service', 'appService', 'Message Service', 3, 1, slow(700, 'zone-a')],
    ['servers', 'appService', 'Server Service', 3, 3, slow(150)],
    ['messages', 'nosqlDb', 'Message DB', 4, 1],
    ['fanout', 'queue', 'Fan-out Queue', 4, 2],
    ['delivery', 'worker', 'Delivery Workers', 5, 2],
    ['push', 'notifier', 'Push Service', 6, 2],
    ['member-cache', 'cache', 'Member Cache', 4, 3],
    ['member-db', 'sqlDb', 'Member DB', 5, 3],
  ],
  [
    ['users', 'cdn', 0.2], ['users', 'gateway', 0.8], ['cdn', 'media'], ['gateway', 'lb'],
    ['lb', 'chat-service', 0.7], ['lb', 'servers', 0.3],
    ['chat-service', 'messages', 0.5], ['chat-service', 'fanout', 0.5], ['fanout', 'delivery'], ['delivery', 'push'],
    ['servers', 'member-cache'], ['member-cache', 'member-db'],
  ],
);

const upi = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['transfers', 'appService', 'Transfer Service', 4, 1, slow(500, 'zone-a')],
    ['history', 'appService', 'History Service', 4, 3, slow(500)],
    ['breaker', 'circuitBreaker', 'Bank Breaker', 5, 0],
    ['bank', 'paymentGateway', 'Bank Network', 6, 0, { capacityPerInstance: 400 }],
    ['ledger', 'sqlDb', 'Ledger', 5, 1, { capacityPerInstance: 800 }],
    ['events', 'stream', 'Payment Events', 5, 2],
    ['rewards', 'worker', 'Rewards', 6, 2],
    ['receipts', 'notifier', 'SMS Alerts', 7, 2],
    ['history-cache', 'cache', 'History Cache', 5, 3],
    ['history-db', 'nosqlDb', 'History DB', 6, 3],
  ],
  [
    ['users', 'gateway'], ['gateway', 'limiter'], ['limiter', 'lb'],
    ['lb', 'transfers', 0.5], ['lb', 'history', 0.5],
    ['transfers', 'breaker', 0.4], ['breaker', 'bank'], ['transfers', 'ledger', 0.4], ['transfers', 'events', 0.2],
    ['events', 'rewards'], ['rewards', 'receipts'], ['history', 'history-cache'], ['history-cache', 'history-db'],
  ],
);

const meetings = graph(
  [
    ['users', 'users', 'Attendees', 0, 2],
    ['cdn', 'cdn', 'Recording CDN', 1, 0],
    ['recordings', 'objectStore', 'Recordings', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['meetings', 'appService', 'Meeting Service', 3, 1, slow(150)],
    ['signalling', 'appService', 'Signalling Service', 3, 2, slow(400, 'zone-a')],
    ['media-relay', 'appService', 'Media Relay', 3, 3, slow(400, 'zone-a')],
    ['meeting-db', 'sqlDb', 'Meeting DB', 4, 1],
    ['presence', 'cache', 'Presence Cache', 4, 2],
    ['record-queue', 'queue', 'Recording Queue', 4, 3],
    ['transcoder', 'worker', 'Transcoder', 5, 3],
    ['invites', 'notifier', 'Invite Sender', 5, 1],
  ],
  [
    ['users', 'cdn', 0.1], ['users', 'gateway', 0.9], ['cdn', 'recordings'], ['gateway', 'lb'],
    ['lb', 'meetings', 0.2], ['lb', 'signalling', 0.4], ['lb', 'media-relay', 0.4],
    ['meetings', 'meeting-db'], ['meetings', 'invites', 0.3], ['signalling', 'presence'],
    ['media-relay', 'record-queue', 0.2], ['record-queue', 'transcoder'], ['transcoder', 'recordings'],
  ],
);

const assistant = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['assets', 'objectStore', 'App Files', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['chats', 'appService', 'Chat Service', 4, 1, slow(300)],
    ['router', 'appService', 'Model Router', 4, 3, slow(500)],
    ['session-cache', 'cache', 'Chat Cache', 5, 1],
    ['history', 'nosqlDb', 'Conversation DB', 6, 1],
    ['models', 'appService', 'GPU Model Servers', 5, 3, slow(350, 'zone-a')],
    ['safety-queue', 'queue', 'Safety Queue', 5, 2],
    ['safety', 'worker', 'Safety Checks', 6, 2],
  ],
  [
    ['users', 'cdn', 0.1], ['users', 'gateway', 0.9], ['cdn', 'assets'], ['gateway', 'limiter'], ['limiter', 'lb'],
    ['lb', 'chats', 0.4], ['lb', 'router', 0.6], ['chats', 'session-cache'], ['session-cache', 'history'],
    ['router', 'models'], ['chats', 'safety-queue', 0.3], ['safety-queue', 'safety'],
  ],
);

const agent = graph(
  [
    ['users', 'users', 'Users', 0, 2],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['conversations', 'appService', 'Conversation Service', 4, 1, slow(300)],
    ['inference', 'appService', 'Inference Servers', 4, 2, slow(300, 'zone-a')],
    ['tools', 'appService', 'Tool Service', 4, 3, slow(200)],
    ['prompt-cache', 'cache', 'Prompt Cache', 5, 1],
    ['conversation-db', 'sqlDb', 'Conversation DB', 6, 1],
    ['usage', 'stream', 'Usage Events', 5, 2],
    ['meter', 'worker', 'Usage Meter', 6, 2],
    ['files', 'objectStore', 'Uploaded Files', 5, 0],
    ['tool-queue', 'queue', 'Tool Queue', 5, 3],
    ['sandbox', 'worker', 'Code Sandbox', 6, 3],
    ['web-index', 'search', 'Web Search', 5, 4, slow(300)],
  ],
  [
    ['users', 'gateway'], ['gateway', 'limiter'], ['limiter', 'lb'],
    ['lb', 'conversations', 0.3], ['lb', 'inference', 0.5], ['lb', 'tools', 0.2],
    ['conversations', 'prompt-cache'], ['prompt-cache', 'conversation-db'], ['conversations', 'files', 0.1],
    ['inference', 'usage', 0.3], ['usage', 'meter'],
    ['tools', 'tool-queue', 0.5], ['tool-queue', 'sandbox'], ['tools', 'web-index', 0.5],
  ],
);

const multiplayer = graph(
  [
    ['users', 'users', 'Designers', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['assets', 'objectStore', 'Editor Files', 2, 0],
    ['gateway', 'gateway', 'Connection Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['documents', 'appService', 'File Service', 3, 1, slow(200)],
    ['live', 'appService', 'Multiplayer Servers', 3, 2, slow(300, 'zone-a')],
    ['comments', 'appService', 'Comment Service', 3, 3, slow(200)],
    ['file-db', 'sqlDb', 'File DB', 4, 1],
    ['live-state', 'cache', 'Live Document State', 4, 2],
    ['edit-log', 'stream', 'Edit Log', 4, 4],
    ['snapshots', 'worker', 'Snapshot Writer', 5, 4],
    ['design-store', 'objectStore', 'Design Snapshots', 6, 4],
    ['alerts', 'notifier', 'Mention Alerts', 4, 3],
  ],
  [
    ['users', 'cdn', 0.2], ['users', 'gateway', 0.8], ['cdn', 'assets'], ['gateway', 'lb'],
    ['lb', 'documents', 0.2], ['lb', 'live', 0.7], ['lb', 'comments', 0.1],
    ['documents', 'file-db'], ['live', 'live-state'], ['live', 'edit-log', 0.3], ['edit-log', 'snapshots'],
    ['snapshots', 'design-store'], ['comments', 'alerts'],
  ],
);

const bigSale = graph(
  [
    ['users', 'users', 'Shoppers', 0, 2],
    ['cdn', 'cdn', 'CDN', 1, 0],
    ['assets', 'objectStore', 'Product Images', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Sale Queue Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['catalog', 'appService', 'Catalog Service', 4, 1, slow(250)],
    ['search-service', 'appService', 'Search Service', 4, 2, slow(250)],
    ['cart', 'appService', 'Cart Service', 4, 3, slow(200, 'zone-a')],
    ['orders', 'appService', 'Order Service', 4, 4, slow(200, 'zone-a')],
    ['product-cache', 'cache', 'Product Cache', 5, 1],
    ['product-db', 'nosqlDb', 'Product DB', 6, 1],
    ['search', 'search', 'Search Index', 5, 2, slow(250)],
    ['cart-store', 'cache', 'Cart Store', 5, 3],
    ['inventory', 'sqlDb', 'Inventory DB', 5, 4, slow(800)],
    ['payments', 'paymentGateway', 'Payment Gateway', 5, 5, slow(400)],
    ['order-queue', 'queue', 'Order Queue', 5, 6],
    ['warehouse', 'worker', 'Warehouse Jobs', 6, 6],
  ],
  [
    ['users', 'cdn', 0.3], ['users', 'gateway', 0.7], ['cdn', 'assets'], ['gateway', 'limiter'], ['limiter', 'lb'],
    ['lb', 'catalog', 0.4], ['lb', 'search-service', 0.3], ['lb', 'cart', 0.15], ['lb', 'orders', 0.15],
    ['catalog', 'product-cache'], ['product-cache', 'product-db'], ['search-service', 'search'], ['cart', 'cart-store'],
    ['orders', 'inventory', 0.5], ['orders', 'payments', 0.25], ['orders', 'order-queue', 0.25], ['order-queue', 'warehouse'],
  ],
);

const navigation = graph(
  [
    ['users', 'users', 'Drivers', 0, 2],
    ['cdn', 'cdn', 'Map Tile CDN', 1, 0],
    ['tiles', 'objectStore', 'Map Tiles', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['places', 'appService', 'Places Service', 3, 1, slow(250)],
    ['routing', 'appService', 'Routing Service', 3, 2, slow(150, 'zone-a')],
    ['ingest', 'appService', 'Location Ingest', 3, 3, slow(300)],
    ['places-index', 'search', 'Places Index', 4, 1, slow(300)],
    ['route-cache', 'cache', 'Route Cache', 4, 2],
    ['road-graph', 'nosqlDb', 'Road Graph', 5, 2],
    ['pings', 'stream', 'GPS Pings', 4, 3],
    ['traffic-builder', 'worker', 'Traffic Builder', 5, 3],
  ],
  [
    ['users', 'cdn', 0.4], ['users', 'gateway', 0.6], ['cdn', 'tiles'], ['gateway', 'lb'],
    ['lb', 'places', 0.25], ['lb', 'routing', 0.35], ['lb', 'ingest', 0.4],
    ['places', 'places-index'], ['routing', 'route-cache'], ['route-cache', 'road-graph'],
    ['ingest', 'pings'], ['pings', 'traffic-builder'], ['traffic-builder', 'road-graph'],
  ],
);

const codeHost = graph(
  [
    ['users', 'users', 'Developers', 0, 2],
    ['cdn', 'cdn', 'Release CDN', 1, 0],
    ['releases', 'objectStore', 'Release Files', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['limiter', 'rateLimiter', 'Rate Limiter', 2, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 3, 2],
    ['web', 'appService', 'Web App', 4, 1, slow(250)],
    ['git', 'appService', 'Git Service', 4, 3, slow(250, 'zone-a')],
    ['page-cache', 'cache', 'Page Cache', 5, 1],
    ['metadata-db', 'sqlDb', 'Metadata DB', 6, 1],
    ['code-search', 'search', 'Code Search', 5, 0, slow(300)],
    ['repos', 'objectStore', 'Repositories', 5, 2],
    ['job-queue', 'queue', 'Job Queue', 5, 3],
    ['runners', 'worker', 'CI Runners', 6, 3],
    ['webhooks', 'notifier', 'Checks and Webhooks', 7, 3],
  ],
  [
    ['users', 'cdn', 0.1], ['users', 'gateway', 0.9], ['cdn', 'releases'], ['gateway', 'limiter'], ['limiter', 'lb'],
    ['lb', 'web', 0.6], ['lb', 'git', 0.4], ['web', 'page-cache'], ['page-cache', 'metadata-db'],
    ['web', 'code-search', 0.15], ['git', 'repos'], ['git', 'job-queue', 0.2], ['job-queue', 'runners'], ['runners', 'webhooks'],
  ],
);

const shortVideo = graph(
  [
    ['users', 'users', 'Viewers', 0, 2],
    ['cdn', 'cdn', 'Video CDN', 1, 0],
    ['videos', 'objectStore', 'Video Storage', 2, 0],
    ['gateway', 'gateway', 'API Gateway', 1, 2],
    ['lb', 'loadBalancer', 'Load Balancer', 2, 2],
    ['feed-service', 'appService', 'Feed Service', 3, 1, slow(250, 'zone-a')],
    ['activity', 'appService', 'Activity Service', 3, 2, slow(300)],
    ['uploads', 'appService', 'Upload Service', 3, 3, slow(150)],
    ['feed-cache', 'cache', 'Ready Feeds', 4, 1],
    ['video-db', 'nosqlDb', 'Video DB', 5, 1],
    ['signals', 'stream', 'Watch Signals', 4, 2],
    ['recommender', 'worker', 'Recommender', 5, 2],
    ['upload-queue', 'queue', 'Upload Queue', 4, 3],
    ['transcoder', 'worker', 'Transcoder', 5, 3],
  ],
  [
    ['users', 'cdn', 0.6], ['users', 'gateway', 0.4], ['cdn', 'videos'], ['gateway', 'lb'],
    ['lb', 'feed-service', 0.6], ['lb', 'activity', 0.3], ['lb', 'uploads', 0.1],
    ['feed-service', 'feed-cache'], ['feed-cache', 'video-db'], ['activity', 'signals'], ['signals', 'recommender'],
    ['recommender', 'feed-cache'], ['uploads', 'upload-queue'], ['upload-queue', 'transcoder'], ['transcoder', 'videos'],
  ],
);

const SHOP_NOTES = [
  'Browsing is read-heavy and cacheable. Checkout is write-heavy and is not.',
  'The cart and checkout share a zone here, so one zone failure takes both.',
  'Orders go through a queue, so a slow warehouse never blocks the buy button.',
];
const FEED_NOTES = [
  'Reading a timeline is cheap because it is precomputed. The cost moves to the moment someone posts.',
  'Fan-out turns one post into millions of writes. A celebrity post is the stress test.',
  'The timeline cache holds what every reader sees, so wiping it sends the load to the database.',
];
const PHOTO_NOTES = [
  'Photos are served from a CDN and never touch your services.',
  'Uploads are accepted fast and processed later through a queue.',
  'Image processing is slow, so it scales on its own workers, not on the request path.',
];
const STAY_NOTES = [
  'Search is read-heavy and tolerant of slightly old data. Booking is not.',
  'Availability must be exact, so the booking database is the real limit.',
  'Payments are external and cannot be scaled. Plan for slowness.',
];
const TICKET_NOTES = [
  'A ticket drop is a spike nobody can scale to in time, so the rate limiter protects everything behind it.',
  'Seat locks live in a cache so a hold is quick. The booking database records the final sale.',
  'Issuing tickets goes through a queue, so a slow SMS provider never blocks a sale.',
];

const FOOD_NOTES = [
  'Menus are read far more than they change, so a cache absorbs most of that load.',
  'Orders are writes. A cache does not help writes; the database is the limit.',
  'Delivery assignment goes through a queue, so a slow maps service does not block ordering.',
  'The payment gateway belongs to someone else and cannot be scaled. Plan for it to fail.',
];
const RIDE_NOTES = [
  'Driver locations change every few seconds, which makes this a write-heavy system.',
  'Matching runs behind a queue, so riders can request even when matching is busy.',
  'Maps is an external service with a fixed limit that both matching and pricing share.',
];

const preset = (slug: string, title: string, description: string, learnNotes: string[], g: Graph): SeedPreset => ({
  slug, title, description, learnNotes, graph: g, scenarios: PRESET_SCENARIOS[slug]!,
});

export const PRESETS: SeedPreset[] = [
  preset('swiggy', 'Swiggy style food delivery', 'Browse restaurants, search, order and pay.', FOOD_NOTES,
    food({ order: 'Order Service', catalog: 'Restaurant Service', partner: 'Delivery Assignment' })),
  preset('zomato', 'Zomato style food discovery', 'Discovery-heavy browsing with ordering.', FOOD_NOTES,
    food({ order: 'Order Service', catalog: 'Discovery Service', partner: 'Rider Assignment' })),
  preset('uber', 'Uber style ride hailing', 'Live driver locations, matching and fares.', RIDE_NOTES,
    rides({ ride: 'Trip Service', matching: 'Matching Workers' })),
  preset('ola', 'Ola style ride hailing', 'Booking, driver matching and fares.', RIDE_NOTES,
    rides({ ride: 'Booking Service', matching: 'Cab Matching' })),
  preset('payments', 'Razorpay style payments', 'Accept a payment, record it once, send a receipt.', [
    'The rate limiter rejects excess traffic before it reaches anything fragile.',
    'The circuit breaker stops calling a failing bank, so your own service stays healthy.',
    'Every payment is written to the ledger, so the database decides how far this scales.',
  ], payments),
  preset('streaming', 'YouTube style video streaming', 'Watch video and browse the catalog.', [
    'Video bytes come from a CDN and never touch your services.',
    'Watch history is recorded through a stream so playback never waits for it.',
  ], streaming),
  preset('chat', 'WhatsApp style chat', 'Persistent connections, stored messages and delivery to every device.', [
    'People stay connected through a gateway, so a message can be pushed to them the moment it arrives.',
    'A message is stored in the recipient’s mailbox first, then delivered. If they are offline it waits there.',
    'A group message becomes one delivery per member, so a big group is a burst of work behind the queue.',
    'Photos and voice notes go to object storage and the CDN. Only a small link travels with the message.',
  ], chat),
  preset('amazon', 'Amazon style e-commerce', 'Browse, fill a cart, check out and ship.', SHOP_NOTES, ecommerce),
  preset('x', 'X style social feed', 'Post, follow and read a live timeline.', FEED_NOTES, feed),
  preset('instagram', 'Instagram style photo sharing', 'Upload photos, process them and serve the feed.', PHOTO_NOTES, photos),
  preset('airbnb', 'Airbnb style stay booking', 'Search stays, check availability and book.', STAY_NOTES, stays),
  preset('bookmyshow', 'BookMyShow style ticketing', 'Hold seats, pay and get tickets during a rush.', TICKET_NOTES, tickets),
  preset('netflix', 'Netflix style movie streaming', 'Browse titles, get recommendations and press play.', [
    'The films themselves come from a CDN, so your services only handle choosing and tracking.',
    'Recommendations are built ahead of time from watch events and read from a cache.',
    'If recommendations fail, people should still be able to play something.',
  ], movies),
  preset('spotify', 'Spotify style music streaming', 'Search songs, open playlists and keep listening.', [
    'Songs are served from a CDN close to the listener.',
    'Search has its own index, so a playlist database problem does not stop people finding music.',
    'Every play goes into a stream, and charts are counted later.',
  ], music),
  preset('dropbox', 'Dropbox style file sync', 'Upload files, keep devices in step and search them.', [
    'File contents go to object storage. The database only holds names, versions and who can see them.',
    'Indexing happens after the upload through a queue, so uploading never waits for search.',
    'Every device asks what changed, which makes metadata the busiest part.',
  ], files),
  preset('discord', 'Discord style community chat', 'Servers, channels and messages delivered to everyone online.', [
    'People stay connected through a gateway so messages can be pushed to them.',
    'One message in a large server becomes thousands of deliveries behind the queue.',
    'Member lists are read constantly, so a cache protects the database.',
  ], community),
  preset('googlepay', 'Google Pay style UPI payments', 'Send money through a bank network and check your history.', [
    'The bank network belongs to someone else. A circuit breaker stops you piling up requests when it fails.',
    'Money is recorded once in the ledger, so that database decides how far this scales.',
    'Rewards and messages happen afterwards, through a stream, so a payment never waits for them.',
  ], upi),
  preset('zoom', 'Zoom style video meetings', 'Join a meeting, stay connected and record it.', [
    'Joining is a burst: whole companies start meetings on the hour.',
    'A lost zone drops every call relayed there, so calls need somewhere else to go.',
    'Recordings are processed later by workers, away from the live call.',
  ], meetings),
  preset('chatgpt', 'ChatGPT style AI assistant', 'Send prompts, get answers and keep your chat history.', [
    'Model servers run on costly GPUs, so they are the first thing to run out.',
    'A rate limiter turns people away early, which is kinder than making everyone wait.',
    'Safety checks and history are kept off the slow path where they can be.',
  ], assistant),
  preset('claude', 'Claude style AI agent', 'Chat, attach files and let the model use tools.', [
    'A prompt cache saves reading the same long conversation again and again.',
    'Tools such as running code take far longer than a normal request, so they wait in a queue.',
    'Usage is counted afterwards through a stream, so billing never slows an answer.',
  ], agent),
  preset('figma', 'Figma style design collaboration', 'Edit one design together and see each other live.', [
    'Everyone in a file talks to the same live servers, so those carry most of the traffic.',
    'Changes are kept in memory first and written to a log, then saved as snapshots.',
    'Opening a file and editing it are separate paths, so one can fail without the other.',
  ], multiplayer),
  preset('flipkart', 'Flipkart style big sale', 'Browse, search, add to cart and order during a sale.', [
    'A sale is a spike that arrives in seconds. The limiter makes people wait instead of crashing the shop.',
    'Stock must be exact, so the inventory database decides how many orders you can take.',
    'Browsing and carts live in caches so they stay fast when ordering is busy.',
  ], bigSale),
  preset('googlemaps', 'Google Maps style navigation', 'Load map tiles, find places and get a route.', [
    'Map tiles hardly change, so a CDN serves them.',
    'Working out a route is expensive, so popular routes are cached.',
    'Phones send their position all the time, and that stream is turned into traffic conditions later.',
  ], navigation),
  preset('github', 'GitHub style code hosting', 'Push code, browse repositories and run checks.', [
    'Code is stored as objects. The database holds issues, pull requests and who may see them.',
    'A push starts checks that run for minutes, so they queue for a pool of runners.',
    'A busy queue delays checks but should never block a push.',
  ], codeHost),
  preset('tiktok', 'TikTok style short video', 'Scroll an endless feed, react and upload clips.', [
    'The next videos are chosen ahead of time and kept ready, so scrolling never waits.',
    'Every watch and like is a signal that changes what you see next.',
    'Uploads are processed by workers before anyone can watch them.',
  ], shortVideo),
];
