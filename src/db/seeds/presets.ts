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
        id, kind, label, position: { x: column * 200, y: row * 168 },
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
  preset('payments', 'Payments system', 'Accept a payment, record it once, send a receipt.', [
    'The rate limiter rejects excess traffic before it reaches anything fragile.',
    'The circuit breaker stops calling a failing bank, so your own service stays healthy.',
    'Every payment is written to the ledger, so the database decides how far this scales.',
  ], payments),
  preset('streaming', 'Video streaming', 'Watch video and browse the catalog.', [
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
];
