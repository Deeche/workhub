export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface ErrorDetailField {
  field: string;
  message: string;
}

export type ErrorDetails = Record<string, unknown>;

export function errorResponse(code: ErrorCode, message: string, details: ErrorDetails = {}) {
  return {
    error: {
      code,
      message,
      details,
    },
  } as const;
}
