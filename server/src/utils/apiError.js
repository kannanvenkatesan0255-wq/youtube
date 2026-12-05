/**
 * Standard API Error Class
 * VidTube Platform
 */
class ApiError extends Error {
  constructor(statusCode, message = 'Something went wrong', errors = [], codeOrStack = '', meta = null) {
    super(message);
    this.statusCode = statusCode;
    this.data = meta;
    this.message = message;
    this.success = false;
    this.errors = errors;
    this.code = null;
    this.meta = meta;

    if (codeOrStack && typeof codeOrStack === 'string' && !codeOrStack.includes('\n')) {
      this.code = codeOrStack;
      Error.captureStackTrace(this, this.constructor);
    } else if (codeOrStack) {
      this.stack = codeOrStack;
    } else {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  static badRequest(message = 'Bad Request', errors = []) {
    return new ApiError(400, message, errors);
  }

  static unauthorized(message = 'Unauthorized access') {
    return new ApiError(401, message);
  }

  static forbidden(message = 'Forbidden access') {
    return new ApiError(403, message);
  }

  static notFound(message = 'Resource not found') {
    return new ApiError(404, message);
  }

  static conflict(message = 'Resource conflict') {
    return new ApiError(409, message);
  }

  static internal(message = 'Internal server error', errors = []) {
    return new ApiError(500, message, errors);
  }
}

module.exports = { ApiError };

