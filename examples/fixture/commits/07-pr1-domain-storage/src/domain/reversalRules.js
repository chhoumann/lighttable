import crypto from 'node:crypto';
import { LedgerError, validateBalancedLines } from './ledger.js';

export const REVERSAL_REASON_CODES = Object.freeze([
  'duplicate_posting',
  'wrong_account',
  'customer_refund',
  'settlement_failed',
  'manual_adjustment',
]);

export const WEBHOOK_STATUSES = Object.freeze([
  'pending',
  'delivered',
  'deferred',
  'skipped',
]);

export function validateIdempotencyKey(raw) {
  if (typeof raw !== 'string') {
    throw new LedgerError('INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key header is required');
  }
  const key = raw.trim();
  if (key.length < 8 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new LedgerError(
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key must be 8 to 128 URL-safe characters'
    );
  }
  return key;
}

export function validateReversalInput(input) {
  if (!input || typeof input !== 'object') {
    throw new LedgerError('INVALID_REVERSAL', 'Reversal payload must be an object');
  }
  if (!REVERSAL_REASON_CODES.includes(input.reasonCode)) {
    throw new LedgerError(
      'INVALID_REASON_CODE',
      `Unsupported reversal reasonCode: ${input.reasonCode}`
    );
  }
  const note = typeof input.reasonNote === 'string' ? input.reasonNote.trim() : '';
  if (note.length > 500) {
    throw new LedgerError('INVALID_REASON_NOTE', 'reasonNote must not exceed 500 characters');
  }
  return { reasonCode: input.reasonCode, reasonNote: note };
}

export function computeRequestFingerprint({ clientId, entryId, reasonCode, reasonNote }) {
  const canonical = JSON.stringify({ clientId, entryId, reasonCode, reasonNote });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function buildCompensatingLines(originalLines, originalRef) {
  const flipped = originalLines.map((line) => ({
    accountId: line.accountId,
    direction: line.direction === 'debit' ? 'credit' : 'debit',
    amountCents: line.amountCents,
    memo: line.memo ? `Reversal of ${originalRef}: ${line.memo}` : `Reversal of ${originalRef}`,
  }));
  return validateBalancedLines(flipped);
}
