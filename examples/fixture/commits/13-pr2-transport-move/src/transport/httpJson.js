import { LedgerError, httpStatusForError } from '../core/errors.js';

const MAX_BODY_BYTES = 128 * 1024;

export async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new LedgerError('PAYLOAD_TOO_LARGE', 'Request body exceeds 128 KiB limit');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new LedgerError('INVALID_JSON', 'Request body is not valid JSON');
  }
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

export function parseLimit(raw, fallback = 50) {
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 200) : fallback;
}

export function sendNotFound(res, resource, id) {
  sendJson(res, 404, { error: { code: `${resource.toUpperCase()}_NOT_FOUND`, message: `${resource} ${id} was not found` } });
}

export function sendDomainError(res, err) {
  sendJson(res, httpStatusForError(err.code), {
    error: { code: err.code ?? 'INTERNAL_ERROR', message: err.message, ...(err.details ? { details: err.details } : {}) },
  });
}
