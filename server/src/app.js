/**
 * VidTube Express Application Configuration
 * Full-Stack Video Sharing & Streaming Platform
 */
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const { config } = require('./config/env');
const apiRoutes = require('./routes/api.routes');
const { requestLogger } = require('./middleware/requestLogger');
const { notFound } = require('./middleware/notFound');
const { errorHandler } = require('./middleware/errorHandler');
const { ApiError } = require('./utils/apiError');

const app = express();

// Trust configured reverse proxy hops cleanly for accurate client req.ip
app.set('trust proxy', config.security.trustProxy);

// Security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);

// Response compression for high-performance payload delivery
app.use(
  compression({
    threshold: 1024, // Only compress responses above 1KB
    level: 6,
    filter: (req, res) => {
      if (req.originalUrl && req.originalUrl.startsWith('/api/downloads/stream')) {
        return false;
      }
      return compression.filter(req, res);
    }
  })
);

// CORS configuration with credentials support for HttpOnly cookies
const devAllowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174'
];

const allowedOrigins = Array.from(
  new Set([
    ...(config.allowedOrigins || []),
    ...(config.isProduction ? [] : devAllowedOrigins)
  ])
);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser / server-to-server requests (curl, Render health checks, webhooks)
      if (!origin) {
        return callback(null, true);
      }

      const normalized = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }

      if (!config.isProduction) {
        return callback(null, true);
      }

      return callback(new ApiError(403, `CORS policy: Origin ${origin} is not allowed.`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Idempotency-Key',
      'X-Device-Id',
      'X-Device-Name',
      'Range'
    ],
    exposedHeaders: [
      'Content-Range',
      'Accept-Ranges',
      'Content-Length',
      'Content-Disposition',
      'X-Download-Session'
    ]
  })
);

// Cookie parsing
app.use(cookieParser());

// Request parsing (retain rawBody for Razorpay webhook HMAC verification)
app.use(
  express.json({
    limit: '16mb',
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith('/api/webhooks')) {
        req.rawBody = buf.toString('utf8');
      }
    }
  })
);
app.use(express.urlencoded({ extended: true, limit: '16mb' }));

// Logging
if (config.nodeEnv === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(requestLogger);
}

// Root landing endpoint
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    platform: 'VidTube API',
    tagline: 'Professional Full-Stack Video Sharing & Adaptive Streaming Platform',
    version: '1.0.0',
    phase: 'Phase 10 — Production Ready & Optimized',
    status: 'operational',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      users: '/api/users',
      videos: '/api/videos',
      shorts: '/api/shorts',
      channels: '/api/channels',
      playlists: '/api/playlists',
      history: '/api/history',
      recommendations: '/api/recommendations',
      studio: '/api/studio',
      admin: '/api/admin',
      apiBase: '/api'
    }
  });
});

// API Routes
app.use('/api', apiRoutes);

// 404 Handler
app.use(notFound);

// Centralized Error Handler
app.use(errorHandler);

module.exports = app;
