/**
 * VidTube Server Entry Point
 * Bootstraps Database, Express Application, and Server Listeners
 */
const app = require('./app');
const { config, validateProductionConfig, getSafeStartupDiagnostics } = require('./config/env');
const { connectDB, closeDB, getDatabaseStatus } = require('./config/db');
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

const exitAfterFlush = (code = 1) => {
  setTimeout(() => {
    process.exit(code);
  }, 50);
};

const startServer = async () => {
  try {
    const diag = getSafeStartupDiagnostics();
    logger.info(
      `Booting VidTube API [env=${diag.nodeEnv}, port=${diag.port}, mongoTarget=${diag.mongoTarget}, hasMongoUri=${diag.hasMongoUri}, hasJwtSecret=${diag.hasJwtSecret}, hasJwtRefreshSecret=${diag.hasJwtRefreshSecret}, hasClientUrl=${diag.hasClientUrl}, hasCloudinary=${diag.hasCloudinary}, hasSmtp=${diag.hasSmtp}]`
    );

    const { errors, warnings } = validateProductionConfig();
    warnings.forEach((warnMsg) => logger.warn(`Production configuration warning: ${warnMsg}`));
    if (errors.length > 0) {
      errors.forEach((errMsg) => logger.error(`Production configuration blocker: ${errMsg}`));
      exitAfterFlush(1);
      return;
    }

    // Attempt database connection
    const dbConnected = await connectDB();
    if (config.isProduction && !dbConnected) {
      const dbStatus = getDatabaseStatus();
      logger.error(
        `Refusing to start production API server without an active MongoDB connection (reason: ${dbStatus.error || 'unknown'}).`
      );
      exitAfterFlush(1);
      return;
    }

    // Start HTTP Server
    server = app.listen(config.port, '0.0.0.0', () => {
      console.log('\n==================================================');
      console.log('   VIDTUBE API SERVER — PHASE 10 PRODUCTION READY');
      console.log('==================================================');
      logger.info(`Server running in [${config.nodeEnv}] mode on port: ${config.port}`);
      logger.info(`Health check available at: http://localhost:${config.port}/api/health`);
      logger.info(
        `CORS allowed origins configured: ${config.allowedOrigins.length > 0 ? config.allowedOrigins.join(', ') : '(none set yet)'}`
      );
      console.log('==================================================\n');
    });

    server.on('error', (listenError) => {
      logger.error(`HTTP server listen error (${listenError.code || 'ERR'}): ${listenError.message}`);
      exitAfterFlush(1);
    });

    // Initialize Socket.IO real-time notification engine
    initSocket(server);

    // Initialize idempotent subscription expiry, renewal reminder & email retry workers
    startSubscriptionScheduler();
    startMeetingCleanupScheduler();
  } catch (error) {
    logger.error('Failed to start VidTube server:', error?.stack || error?.message || error);
    exitAfterFlush(1);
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

