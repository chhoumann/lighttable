import { sendJson } from './json.js';

const ERROR_STATUS_BY_CODE = {
  INVALID_JSON: 400,
  INVALID_ACCOUNT: 400,
  INVALID_ACCOUNT_CODE: 400,
  INVALID_ACCOUNT_NAME: 400,
  INVALID_ACCOUNT_TYPE: 400,
  INVALID_ACCOUNT_STATUS: 400,
  INVALID_CURRENCY: 400,
  INSUFFICIENT_LINES: 400,
  INVALID_LINE: 400,
  INVALID_AMOUNT: 400,
  INVALID_REFERENCE: 400,
  INVALID_DESCRIPTION: 400,
  UNBALANCED_ENTRY: 422,
  CURRENCY_MISMATCH: 422,
  ACCOUNT_INACTIVE: 422,
  UNKNOWN_CLIENT: 401,
  FORBIDDEN: 403,
  ACCOUNT_NOT_FOUND: 404,
  ENTRY_NOT_FOUND: 404,
  DUPLICATE_ACCOUNT_CODE: 409,
  DUPLICATE_ACCOUNT_ID: 409,
  DUPLICATE_REFERENCE: 409,
  PAYLOAD_TOO_LARGE: 413,
};

export function parseLimit(raw, fallback = 50) {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, 200);
}

export function sendNotFound(res, resource, id) {
  sendJson(res, 404, {
    error: {
      code: `${resource.toUpperCase()}_NOT_FOUND`,
      message: `${resource} ${id} was not found`,
    },
  });
}

export function sendDomainError(res, err) {
  const statusCode = ERROR_STATUS_BY_CODE[err.code] ?? 400;
  sendJson(res, statusCode, {
    error: {
      code: err.code ?? 'INTERNAL_ERROR',
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    },
  });
}
