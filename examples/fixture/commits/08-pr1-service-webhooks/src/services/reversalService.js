import { AUDIT_ACTIONS } from '../audit/auditLog.js';
import { LedgerError } from '../domain/ledger.js';
import {
  buildCompensatingLines,
  computeRequestFingerprint,
  validateIdempotencyKey,
  validateReversalInput,
} from '../domain/reversalRules.js';

export function createReversalService({ store, auditLog, webhookDispatcher }) {
  function requireWriteClient(clientId, resourceId) {
    const client = clientId ? store.findClientById(String(clientId)) : null;
    if (!client || client.status !== 'active') {
      throw new LedgerError('UNKNOWN_CLIENT', 'Valid X-Client-Id header is required');
    }
    if (client.role === 'readonly') {
      auditLog.record({
        actorClientId: client.id,
        action: AUDIT_ACTIONS.ENTRY_REVERSAL_DENIED,
        resourceType: 'journal_entry',
        resourceId,
        metadata: { role: client.role },
      });
      throw new LedgerError('FORBIDDEN', 'Readonly clients cannot reverse journal entries');
    }
    return client;
  }

  async function reverseEntry({ clientId, entryId, idempotencyKey, reasonCode, reasonNote }) {
    const client = requireWriteClient(clientId, entryId);
    const key = validateIdempotencyKey(idempotencyKey);
    const validated = validateReversalInput({ reasonCode, reasonNote });
    const fingerprint = computeRequestFingerprint({
      clientId: client.id,
      entryId,
      reasonCode: validated.reasonCode,
      reasonNote: validated.reasonNote,
    });

    let txResult;
    try {
      txResult = store.transaction(() => {
        const existing = store.findReversalByClientKey(client.id, key);
        if (existing) {
          if (existing.requestFingerprint === fingerprint) {
            return {
              replayed: true,
              reversal: existing,
              reversalEntry: store.findEntryById(existing.reversalEntryId),
            };
          }
          throw new LedgerError(
            'IDEMPOTENCY_CONFLICT',
            'Idempotency-Key was previously used with different reversal parameters',
            { existingReversalId: existing.id, existingEntryId: existing.originalEntryId }
          );
        }

        const original = store.findEntryById(entryId);
        if (!original) throw new LedgerError('ENTRY_NOT_FOUND', `Journal entry ${entryId} was not found`);
        if (original.lifecycleState === 'reversed') {
          throw new LedgerError('ALREADY_REVERSED', `Entry ${entryId} has already been reversed`, {
            reversedByEntryId: original.reversedByEntryId,
          });
        }
        if (original.lifecycleState === 'reversal') {
          throw new LedgerError('CANNOT_REVERSE_REVERSAL', `Entry ${entryId} is itself a reversal`);
        }

        for (const line of original.lines) {
          const account = store.findAccountById(line.accountId);
          if (!account) throw new LedgerError('ACCOUNT_NOT_FOUND', `Account ${line.accountId} does not exist`);
          if (account.status === 'closed') {
            throw new LedgerError('ACCOUNT_CLOSED', `Account ${account.code} is closed and cannot receive reversals`);
          }
          if (account.status === 'frozen') {
            throw new LedgerError('ACCOUNT_FROZEN', `Account ${account.code} is frozen; unfreeze before reversing ${entryId}`);
          }
        }

        const compensating = buildCompensatingLines(original.lines, original.reference);
        const posted = store.postJournalEntry({
          reference: `REV-${original.reference}`,
          description: `Reversal of ${original.reference} (${validated.reasonCode})`,
          currency: original.currency,
          lifecycleState: 'reversal',
          createdByClientId: client.id,
          lines: compensating.lines,
          skipOutbox: true,
        });

        store.markEntryReversed(original.id, posted.entry.id);
        const reversal = store.createReversalRecord({
          originalEntryId: original.id,
          reversalEntryId: posted.entry.id,
          idempotencyKey: key,
          reasonCode: validated.reasonCode,
          reasonNote: validated.reasonNote,
          requestedByClientId: client.id,
          requestFingerprint: fingerprint,
          webhookStatus: client.webhookUrl ? 'pending' : 'skipped',
        });

        const outboxEvent = store.enqueueOutboxEvent({
          eventType: 'journal.entry.reversed',
          aggregateType: 'journal_reversal',
          aggregateId: reversal.id,
          payload: {
            reversalId: reversal.id,
            originalEntryId: original.id,
            reversalEntryId: posted.entry.id,
            reasonCode: reversal.reasonCode,
            amountCents: compensating.totalCents,
            currency: original.currency,
          },
          createdAt: reversal.createdAt,
        });

        return {
          replayed: false,
          reversal,
          reversalEntry: { ...posted.entry, lines: posted.lines },
          outboxEvent,
        };
      });
    } catch (err) {
      if (err instanceof LedgerError && err.code === 'ALREADY_REVERSED') {
        auditLog.record({
          actorClientId: client.id,
          action: AUDIT_ACTIONS.ENTRY_REVERSAL_CONFLICT,
          resourceType: 'journal_entry',
          resourceId: entryId,
          metadata: { reasonCode: validated.reasonCode, idempotencyKey: key },
        });
      }
      throw err;
    }

    if (txResult.replayed) {
      return {
        replayed: true,
        reversal: txResult.reversal,
        reversalEntry: txResult.reversalEntry,
        webhookDelivery: { status: txResult.reversal.webhookStatus, replayed: true },
      };
    }

    auditLog.record({
      actorClientId: client.id,
      action: AUDIT_ACTIONS.ENTRY_REVERSED,
      resourceType: 'journal_reversal',
      resourceId: txResult.reversal.id,
      metadata: {
        originalEntryId: entryId,
        reversalEntryId: txResult.reversalEntry.id,
        reasonCode: txResult.reversal.reasonCode,
        idempotencyKey: key,
      },
    });

    if (!client.webhookUrl) {
      return { ...txResult, outboxEventId: txResult.outboxEvent.id, webhookDelivery: { status: 'skipped' } };
    }

    const delivery = await webhookDispatcher.deliverReversalWebhook({
      url: client.webhookUrl,
      reversal: txResult.reversal,
      reversalEntry: txResult.reversalEntry,
    });
    const updatedReversal = store.updateReversalWebhookStatus(txResult.reversal.id, delivery.status);

    if (delivery.status === 'deferred') {
      auditLog.record({
        actorClientId: client.id,
        action: AUDIT_ACTIONS.WEBHOOK_DEFERRED,
        resourceType: 'journal_reversal',
        resourceId: updatedReversal.id,
        metadata: { deliveryId: delivery.deliveryId, error: delivery.error },
      });
    }

    return {
      replayed: false,
      reversal: updatedReversal,
      reversalEntry: txResult.reversalEntry,
      outboxEventId: txResult.outboxEvent.id,
      webhookDelivery: delivery,
    };
  }

  async function retryWebhook({ clientId, reversalId }) {
    const actor = requireWriteClient(clientId, reversalId);
    const reversal = store.findReversalById(reversalId);
    if (!reversal) throw new LedgerError('REVERSAL_NOT_FOUND', `Reversal ${reversalId} was not found`);
    const owner = store.findClientById(reversal.requestedByClientId);
    if (!owner?.webhookUrl) {
      throw new LedgerError('WEBHOOK_NOT_CONFIGURED', `Client ${reversal.requestedByClientId} has no webhook URL`);
    }
    const reversalEntry = store.findEntryById(reversal.reversalEntryId);
    const delivery = await webhookDispatcher.deliverReversalWebhook({
      url: owner.webhookUrl,
      reversal,
      reversalEntry,
    });
    const updated = store.updateReversalWebhookStatus(reversal.id, delivery.status);
    auditLog.record({
      actorClientId: actor.id,
      action: AUDIT_ACTIONS.WEBHOOK_RETRIED,
      resourceType: 'journal_reversal',
      resourceId: reversal.id,
      metadata: { status: delivery.status, deliveryId: delivery.deliveryId },
    });
    return { reversal: updated, webhookDelivery: delivery };
  }

  return { reverseEntry, retryWebhook };
}
