/**
 * VidTube Server Entry Point
 * Bootstraps Database, Express Application, and Server Listeners
 */
const app = require('./app');
const { config, validateProductionConfig } = require('./config/env');
const { connectDB, closeDB } = require('./config/db');
const { logger } = require('./utils/logger');
const { initSocket } = require('./services/socket.service');
const {
  startSubscriptionScheduler,
  stopSubscriptionScheduler
} = require('./services/scheduler.service');
const {
  startMeetingCleanupScheduler,
  stopMeetingCleanupScheduler
} = require('./services/meeting.service');

let server;

const startServer = async () => {
  try {
    const configErrors = validateProductionConfig();
    if (configErrors.length > 0) {
      configErrors.forEach((errMsg) => logger.error(`Production configuration error: ${errMsg}`));
      process.exit(1);
    }

    // Attempt database connection
    const dbConnected = await connectDB();
    if (config.isProduction && !dbConnected) {
      logger.error('Refusing to start production API server without an active MongoDB connection.');
      process.exit(1);
    }

    // Start HTTP Server
    server = app.listen(config.port, '0.0.0.0', () => {
      console.log('\n==================================================');
      console.log('   VIDTUBE API SERVER — PHASE 10 PRODUCTION READY');
      console.log('==================================================');
      logger.info(`Server running in [${config.nodeEnv}] mode on port: ${config.port}`);
      logger.info(`Health check available at: http://localhost:${config.port}/api/health`);
      logger.info(`Client origin allowed: ${config.clientUrl}`);
      console.log('==================================================\n');
    });

    // Initialize Socket.IO real-time notification engine
    initSocket(server);

    // Initialize idempotent subscription expiry, renewal reminder & email retry workers
    startSubscriptionScheduler();
    startMeetingCleanupScheduler();
  } catch (error) {
    logger.error('Failed to start VidTube server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
const handleGracefulShutdown = (signal) => {
  logger.info(`${signal} signal received. Shutting down VidTube gracefully...`);
  stopSubscriptionScheduler();
  stopMeetingCleanupScheduler();

  if (server) {
    server.close(async () => {
      logger.info('HTTP server closed.');
      await closeDB();
      logger.info('VidTube process terminated cleanly.');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
};

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Promise Rejection at:', promise);
  logger.error('Reason:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception thrown:', error);
  process.exit(1);
});

startServer();

