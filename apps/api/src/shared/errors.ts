export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
    /** Merged into JSON error responses (e.g. domain validation details). */
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function badRequest(message: string, code = 'BAD_REQUEST') {
  return new AppError(400, message, code);
}

export function unauthorized(message = 'Unauthorized', code = 'UNAUTHORIZED') {
  return new AppError(401, message, code);
}

export function forbidden(message = 'Forbidden', code = 'FORBIDDEN') {
  return new AppError(403, message, code);
}

export function notFound(message = 'Not found', code = 'NOT_FOUND') {
  return new AppError(404, message, code);
}

export function conflict(message: string, code = 'CONFLICT', details?: Record<string, unknown>) {
  return new AppError(409, message, code, details);
}

export function tooManyRequests(message = 'Too many requests. Please try again later.', code = 'TOO_MANY_REQUESTS') {
  return new AppError(429, message, code);
}

export function serviceUnavailable(
  message = 'Service temporarily unavailable',
  code = 'SERVICE_UNAVAILABLE',
  details?: Record<string, unknown>,
) {
  return new AppError(503, message, code, details);
}
