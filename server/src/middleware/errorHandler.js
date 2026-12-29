/**
 * Centralized Error Handling Middleware
 * VidTube Platform
 */
const { ApiError } = require('../utils/apiError');
const { config } = require('../config/env');
const { logger } = require('../utils/logger');

const errorHandler = (err, req, res, next) => {
  const isExplicitApiError = err instanceof ApiError;
  let error = err;

  // Convert generic Error to ApiError if necessary
  if (!isExplicitApiError) {
    const isCastError = error.name === 'CastError';
    const isValidationError = error.name === 'ValidationError';
    const statusCode =
      error.statusCode || (isCastError || isValidationError ? 400 : 500);
    const rawMessage = isCastError
      ? 'Invalid resource identifier.'
      : error.message || 'Internal Server Error';
    const message =
      config.isProduction && statusCode >= 500 ? 'Internal Server Error' : rawMessage;
    error = new ApiError(statusCode, message, error.errors || [], err.stack);
  }

  // Log error in development or 500s
  if (config.nodeEnv === 'development' || error.statusCode >= 500) {
    logger.error(`[${req.method}] ${req.originalUrl} - ${error.statusCode} ${err?.message || error.message}`);
  }

  const response = {
    success: false,
    statusCode: error.statusCode,
    message: error.message,
    errors: error.errors || [],
    ...(error.code ? { code: error.code } : {}),
    ...(error.meta ? { meta: error.meta, data: error.meta } : {})
  };

  // Include stack trace only in development
  if (config.nodeEnv === 'development') {
    response.stack = error.stack;
  }

  return res.status(error.statusCode).json(response);
};

module.exports = { errorHandler };

