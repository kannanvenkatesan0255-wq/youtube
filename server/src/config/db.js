/**
 * MongoDB Atlas / Mongoose Connection Utility
 * VidTube Platform Architecture
 */
const mongoose = require('mongoose');
const { config, getSafeMongoTarget } = require('./env');
const { logger } = require('../utils/logger');

let isConnected = false;
let connectionError = null;

/**
 * Connect to MongoDB Atlas / Local MongoDB
 */
const connectDB = async () => {
  if (!config.mongodbUri || config.mongodbUri === 'your_mongodb_connection_string') {
    logger.warn('MONGODB_URI is not configured. Database operations cannot connect.');
    isConnected = false;
    connectionError = 'MONGODB_URI not configured';
    return false;
  }

  const safeTarget = getSafeMongoTarget(config.mongodbUri);
  logger.info(`Connecting to MongoDB target: ${safeTarget}`);

  try {
    const connectionOptions = {
      autoIndex: config.nodeEnv !== 'production',
      maxPoolSize: config.isProduction ? 20 : 10,
      minPoolSize: config.isProduction ? 2 : 0,
      serverSelectionTimeoutMS: config.isProduction ? 10000 : 5000,
      socketTimeoutMS: 45000,
    };

    const conn = await mongoose.connect(config.mongodbUri, connectionOptions);

    isConnected = true;
    connectionError = null;
    logger.success(`MongoDB Connected: ${conn.connection.host} / Database: ${conn.connection.name}`);
    ensureCriticalIndexes().catch((idxErr) => {
      logger.warn(`Non-fatal index maintenance warning: ${idxErr.message}`);
    });
    return true;
  } catch (error) {
    isConnected = false;
    connectionError = error.message;
    logger.error(`MongoDB connection failed (${error.name || 'Error'}${error.code ? ` / ${error.code}` : ''}): ${error.message}`);
    if (config.isProduction) {
      logger.error('Troubleshooting MongoDB Atlas on Render: verify MONGODB_URI username/password/cluster, ensure Atlas Network Access allows 0.0.0.0/0 (Render uses dynamic outbound IPs), and confirm the URI has no surrounding quotes.');
    } else {
      logger.warn('VidTube server running in decoupled mode. Provide a valid MONGODB_URI in server/.env to enable live persistence.');
    }
    return false;
  }
};

// Monitor connection events
mongoose.connection.on('connected', () => {
  isConnected = true;
  connectionError = null;
  logger.info('Mongoose connection established.');
});

mongoose.connection.on('error', (err) => {
  isConnected = false;
  connectionError = err.message;
  logger.error('Mongoose connection error:', err.message);
});

mongoose.connection.on('disconnected', () => {
  isConnected = false;
  logger.warn('Mongoose connection disconnected.');
});

/**
 * Get current database status
 */
const getDatabaseStatus = () => {
  const readyStates = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  const stateCode = mongoose.connection.readyState;

  return {
    isConnected: stateCode === 1,
    status: readyStates[stateCode] || 'unknown',
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null,
    error: connectionError
  };
};

/**
 * Safely upgrade legacy sparse unique indexes to partial indexes and ensure schema indexes
 * in production (where Mongoose autoIndex is false) without dropping custom Atlas indexes.
 */
const ensureCriticalIndexes = async () => {
  if (mongoose.connection.readyState !== 1) return;

  const partialUpgradeTargets = ['likes', 'watchhistories'];
  for (const colName of partialUpgradeTargets) {
    try {
      const col = mongoose.connection.db.collection(colName);
      const existing = await col.indexes().catch(() => []);
      for (const idx of existing) {
        if (
          idx.name !== '_id_' &&
          !idx.partialFilterExpression &&
          /^user_1_(video|short|comment|contentId)_1/.test(idx.name)
        ) {
          await col.dropIndex(idx.name).catch(() => {});
          logger.info(`Replaced legacy index ${colName}.${idx.name} with partialFilterExpression.`);
        }
      }
    } catch {
      // Collection may not exist yet on fresh DB
    }
  }

  // Upgrade non-TTL expiresAt_1 index on usersessions to TTL index (expireAfterSeconds: 0)
  try {
    const sessCol = mongoose.connection.db.collection('usersessions');
    const sessIdx = await sessCol.indexes().catch(() => []);
    for (const idx of sessIdx) {
      if (idx.name === 'expiresAt_1' && idx.expireAfterSeconds === undefined) {
        await sessCol.dropIndex('expiresAt_1').catch(() => {});
        logger.info('Replaced legacy usersessions.expiresAt_1 index with TTL index.');
      }
    }
  } catch {
    // Collection may not exist yet
  }

  // Create missing unique/TTL/text indexes for all registered models (safe when autoIndex=false)
  const models = Object.values(mongoose.models);
  await Promise.all(
    models.map((m) =>
      m.createIndexes().catch((err) => {
        logger.debug(`Index ensure note for ${m.modelName}: ${err.message}`);
      })
    )
  );
};

/**
 * Close database connection gracefully
 */
const closeDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
    logger.info('MongoDB connection closed gracefully.');
  }
};

module.exports = {
  connectDB,
  closeDB,
  getDatabaseStatus,
  ensureCriticalIndexes
};

