window.AcmeLedger = window.AcmeLedger || {};

(function registerReversalMachine() {
  const STATES = Object.freeze(['idle', 'validating', 'submitting', 'succeeded', 'failed', 'conflict', 'deferred']);

  const TRANSITIONS = Object.freeze({
    idle: { SUBMIT: 'validating' },
    validating: { VALID: 'submitting', INVALID: 'validating', EDIT: 'idle' },
    submitting: { COMMIT_OK: 'succeeded', WEBHOOK_DEFERRED: 'deferred', CONFLICT: 'conflict', REJECTED: 'failed' },
    failed: { EDIT: 'idle' },
    conflict: { RESET_KEY: 'idle' },
    deferred: { RETRY_OK: 'succeeded', RETRY_DEFERRED: 'deferred' },
    succeeded: {},
  });

  function transition(current, event) {
    return (TRANSITIONS[current] && TRANSITIONS[current][event]) || current;
  }

  const RESULT_BASE = {
    reversalId: 'rev_1006',
    reversalEntryId: 'je_1007',
    reversalRef: 'REV-INV-2026-0891',
    outboxEventId: 'evt_1008',
    auditLogId: 'aud_1009',
    deliveryId: 'dlv_9a4c21e0f18b',
  };

  function createPreset(stateName) {
    const state = STATES.includes(stateName) ? stateName : 'idle';
    const base = {
      state,
      entryId: 'je_1004',
      reasonCode: 'duplicate_posting',
      reasonNote: 'Duplicate capture from batch #891 confirmed by treasury ops',
      idempotencyKey: 'idem-rev-je1004-01',
      validationErrors: [],
      errorCode: null,
      errorMessage: null,
      conflictDetail: null,
      result: null,
    };

    const overrides = {
      validating: {
        reasonNote: '',
        idempotencyKey: 'rev-1',
        validationErrors: [
          'Idempotency-Key must be at least 8 URL-safe characters.',
          'Provide a concise reason note for the audit trail.',
        ],
      },
      succeeded: {
        result: { ...RESULT_BASE, webhookStatus: 'delivered', webhookHttpStatus: 200 },
      },
      failed: {
        entryId: 'je_1005',
        reasonCode: 'settlement_failed',
        reasonNote: 'Clear interim hold after settlement timeout',
        idempotencyKey: 'idem-rev-je1005-01',
        errorCode: 'ACCOUNT_FROZEN',
        errorMessage: 'Account 1050 (Settlement Clearing) is frozen; unfreeze before reversing entry je_1005.',
      },
      conflict: {
        reasonCode: 'wrong_account',
        reasonNote: 'Re-allocating to merchant payables',
        errorCode: 'IDEMPOTENCY_CONFLICT',
        errorMessage: 'Idempotency-Key idem-rev-je1004-01 is already bound to a different reversal payload.',
        conflictDetail: {
          existingReversalId: 'rev_1006',
          storedReason: 'duplicate_posting',
          submittedReason: 'wrong_account',
        },
      },
      deferred: {
        result: {
          ...RESULT_BASE,
          webhookStatus: 'deferred',
          webhookHttpStatus: 504,
          webhookError: 'Endpoint https://hooks.acme.example/treasury/ledger returned HTTP 504',
        },
      },
    };

    return { ...base, ...(overrides[state] || {}) };
  }

  window.AcmeLedger.ReversalMachine = { STATES, TRANSITIONS, transition, createPreset };
})();
