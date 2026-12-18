import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * API error with a stable machine-readable `code` (for the frontend) and a
 * Persian `message` that can be shown to the user as-is.
 */
export class ApiError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, extra?: Record<string, unknown>) {
    super({ statusCode: status, code, message, ...extra }, status);
  }
}
