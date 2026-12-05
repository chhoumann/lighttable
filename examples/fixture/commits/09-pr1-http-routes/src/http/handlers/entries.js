import { AUDIT_ACTIONS } from '../../audit/auditLog.js';
import { LedgerError } from '../../domain/ledger.js';
import { readJsonBody, sendJson } from '../json.js';
import { parseLimit, sendNotFound } from '../responseHelpers.js';

export function createEntryHandlers({ store, auditLog }) {
  function list(_req, res, { searchParams }) {
    const limit = parseLimit(searchParams.get('limit'), 50);
    const lifecycleState = searchParams.get('lifecycleState') || undefined;
    const entries = store.listEntries({ limit, lifecycleState });
    sendJson(res, 200, { entries });
  }

  function getById(_req, res, { params }) {
    const entry = store.findEntryById(params.id);
    if (!entry) {
      sendNotFound(res, 'entry', params.id);
      return;
    }
    sendJson(res, 200, { entry });
  }

  async function create(req, res) {
    const clientId = req.headers['x-client-id'];
    const client = clientId ? store.findClientById(String(clientId)) : null;
    if (!client || client.status !== 'active') {
      throw new LedgerError('UNKNOWN_CLIENT', 'Valid X-Client-Id header is required');
    }
    if (client.role === 'readonly') {
      throw new LedgerError('FORBIDDEN', 'Readonly clients cannot post journal entries');
    }

    const body = await readJsonBody(req);
    const result = store.postJournalEntry({
      reference: body.reference,
      description: body.description,
      currency: body.currency,
      lines: body.lines,
      createdByClientId: client.id,
    });

    auditLog.record({
      actorClientId: client.id,
      action: AUDIT_ACTIONS.ENTRY_POSTED,
      resourceType: 'journal_entry',
      resourceId: result.entry.id,
      metadata: { reference: result.entry.reference, lineCount: result.lines.length },
    });

    sendJson(res, 201, {
      entry: { ...result.entry, lines: result.lines },
      outboxEventId: result.outboxEvent.id,
    });
  }

  return { list, getById, create };
}
