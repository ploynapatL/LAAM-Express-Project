
const express = require('express');
const cors = require('cors');
const path = require('node:path');
const { createPostgresRepository } = require('./repositories/postgres-repositories');
const { createAccounts } = require('./repositories/accounts');
const { createAccountRouter, RIDER_ROLES } = require('./routes/accounts');
const { createParcelHandler } = require('./routes/parcels');
const { createRiderRouter } = require('./routes/riders');

const client = path.resolve(__dirname, '../client');
// Default rate limit settings
// Week 13 Refactoring: Replace Magic Numbers with Named Constants
const DEFAULT_RATE_LIMIT = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 10_000;

// Week 13 Refactoring: Extract Function
// Format a parcel object for the public API response.
function formatTrackingResponse(parcel) {
  // Include only public tracking history fields.
  const history = (
    Array.isArray(parcel.history) ? parcel.history : []
  )
    .map(event => ({
      status: event.status,
      location: event.location ?? null,
      timestamp: event.timestamp ?? null
    }))
    .sort(
      (a, b) =>
        (Date.parse(b.timestamp) || 0) -
        (Date.parse(a.timestamp) || 0)
    );

  const latest = history[0];

  return {
    trackingNumber: parcel.trackingNumber,
    currentStatus: latest?.status ?? parcel.currentStatus,
    latestLocation: latest?.location ?? parcel.latestLocation ?? null,
    updatedAt: latest?.timestamp ?? parcel.updatedAt ?? null,
    serviceType: parcel.serviceType ?? null,
    origin: parcel.origin ?? null,
    destination: parcel.destination ?? null,
    history
  };
}

// PostgreSQL by default; tests can explicitly inject a repository.
function createApp({
  repository = createPostgresRepository(),
  accounts = createAccounts(),
  riderTokens = {},
  rateLimit = DEFAULT_RATE_LIMIT,
  windowMs = RATE_LIMIT_WINDOW_MS,
  allowedOrigins = [
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
  ]
} = {}) {
  const app = express();

  // Configure trusted proxy hops for cloud deployment
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

if (Number.isInteger(proxyHops) && proxyHops > 0) {
  app.set('trust proxy', proxyHops);
}

  app.disable('x-powered-by');
  app.use(cors({ origin: allowedOrigins }));
  app.use(express.json({ limit: '16kb' }));

  const { router, sessionAccount, checkWrite } = createAccountRouter(accounts);
  app.use('/api', router);
  app.post('/api/parcels', checkWrite, createParcelHandler(repository, sessionAccount));
  app.use('/api', createRiderRouter({ repository, riderTokens, sessionAccount, checkWrite }));

  app.get('/api/health', (_req, res) => res.json({
    status: 'ok',
    service: 'laam-tracking',
    dataSource: repository.dataSource || 'custom'
  }));

  const items = [];

  app.get('/api/items', (_req, res) => res.json(items));

  app.post('/api/items', (req, res) => {
    const name = typeof req.body?.name === 'string'
      ? req.body.name.trim()
      : '';

    if (!name)
      return res.status(400).json({ error: 'name is required' });

    const item = { id: items.length + 1, name };
    items.push(item);
    res.status(201).json(item);
  });

  // Tracking API rate limiting
  const requests = new Map();

  app.use('/api/tracking', (req, res, next) => {
    res.set('Cache-Control', 'no-store');

    const now = Date.now();

    for (const [ip, bucket] of requests)
      if (bucket.resetAt <= now) requests.delete(ip);

    const ip = req.ip;

    const bucket = requests.get(ip) || {
      count: 0,
      resetAt: now + windowMs
    };

    if (
      bucket.count >= rateLimit ||
      (!requests.has(ip) && requests.size >= MAX_TRACKED_IPS)
    ) {
      res.set(
        'Retry-After',
        String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)))
      );

      return res.status(429).json({
        error: 'Too many requests. Please try again later.'
      });
    }

    bucket.count++;
    requests.set(ip, bucket);
    next();
  });

  // Parcel tracking endpoint
  app.get('/api/tracking/:trackingNo', async (req, res, next) => {
    const trackingNumber = req.params.trackingNo.trim().toUpperCase();

    if (!/^[A-Z0-9-]{4,64}$/.test(trackingNumber))
      return res.status(400).json({
        error: 'Tracking number must contain 4–64 letters, numbers or hyphens.'
      });

    try {
      const parcel = await repository.findByTrackingNumber(trackingNumber);

      if (!parcel)
        return res.status(404).json({
          error: 'Tracking number not found'
        });

      // Allowlist public fields; never send an entire DB row.
      res.json(formatTrackingResponse(parcel));

    } catch (error) {
      next(error);
    }
  });

  app.get(['/login', '/register'], (_req, res) => res.sendFile(path.join(client, 'account.html')));
  app.get('/features/sprint1/sprint1.html', (req, res) => {
    const query = req.url.indexOf('?');
    res.redirect(query === -1 ? '/' : '/' + req.url.slice(query));
  });
  app.get(['/rider', '/features/sprint2/US02/rider_schedule.html'], async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const account = await sessionAccount(req);
      if (!account) return res.redirect('/login');
      if (!RIDER_ROLES.includes(account.role)) return res.redirect('/');
      res.sendFile(path.join(client, 'features/sprint2/US02/rider_schedule.html'));
    } catch (error) { next(error); }
  });
  app.use(express.static(client));
  app.use((_req, res) => res.status(404).json({
    error: 'Endpoint not found'
  }));

  // Centralized error handling
  app.use((error, _req, res, _next) => {
    if (
      error instanceof URIError ||
      error.type === 'entity.parse.failed'
    )
      return res.status(400).json({
        error: 'Invalid request'
      });

    if (error.type === 'entity.too.large')
      return res.status(413).json({
        error: 'Request body too large'
      });

    console.error('API request failed:', error.message);

    res.status(500).json({
      error: 'Service is temporarily unavailable'
    });
  });

  return app;
}

module.exports = { createApp };
