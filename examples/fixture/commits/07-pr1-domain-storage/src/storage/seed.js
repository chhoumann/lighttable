import { AUDIT_ACTIONS } from '../audit/auditLog.js';

export function seedLedgerStore(store) {
  store.insertClient({
    id: 'cli_treasury_01',
    name: 'Treasury Settlement Engine',
    role: 'operator',
    status: 'active',
    webhookUrl: 'https://hooks.acme.example/treasury/ledger',
    createdAt: '2026-09-01T08:00:00.000Z',
  });
  store.insertClient({
    id: 'cli_admin_01',
    name: 'Controller Console',
    role: 'admin',
    status: 'active',
    webhookUrl: null,
    createdAt: '2026-09-01T08:05:00.000Z',
  });
  store.insertClient({
    id: 'cli_auditor_01',
    name: 'Compliance Readout',
    role: 'readonly',
    status: 'active',
    webhookUrl: null,
    createdAt: '2026-09-01T08:10:00.000Z',
  });

  const accounts = [
    { id: 'acct_1010', code: '1010', name: 'Operating Cash', accountType: 'asset', currency: 'USD', status: 'active' },
    { id: 'acct_1020', code: '1020', name: 'Customer Receivables', accountType: 'asset', currency: 'USD', status: 'active' },
    { id: 'acct_1050', code: '1050', name: 'Settlement Clearing', accountType: 'asset', currency: 'USD', status: 'active' },
    { id: 'acct_1090', code: '1090', name: 'Legacy Escrow', accountType: 'asset', currency: 'USD', status: 'closed' },
    { id: 'acct_2010', code: '2010', name: 'Merchant Payables', accountType: 'liability', currency: 'USD', status: 'active' },
    { id: 'acct_3010', code: '3010', name: 'Owner Capital', accountType: 'equity', currency: 'USD', status: 'active' },
    { id: 'acct_4010', code: '4010', name: 'Platform Fee Revenue', accountType: 'revenue', currency: 'USD', status: 'active' },
    { id: 'acct_5010', code: '5010', name: 'Processor Network Fees', accountType: 'expense', currency: 'USD', status: 'active' },
  ];

  for (const acct of accounts) {
    store.createAccount({ ...acct, createdAt: '2026-09-01T08:15:00.000Z' });
  }

  const entries = [
    {
      id: 'je_1001',
      reference: 'CAP-2026-0001',
      description: 'Initial operating reserve funding',
      currency: 'USD',
      postedAt: '2026-10-01T09:00:00.000Z',
      createdByClientId: 'cli_admin_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 100000000, memo: 'Treasury wire' },
        { accountId: 'acct_3010', direction: 'credit', amountCents: 100000000, memo: 'Initial capital' },
      ],
    },
    {
      id: 'je_1002',
      reference: 'SET-2026-0412',
      description: 'Merchant settlement batch with network fee split',
      currency: 'USD',
      postedAt: '2026-10-03T14:30:00.000Z',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 4820000, memo: 'Net bank settlement' },
        { accountId: 'acct_5010', direction: 'debit', amountCents: 180000, memo: 'Card network fee' },
        { accountId: 'acct_2010', direction: 'credit', amountCents: 4650000, memo: 'Merchant payout due' },
        { accountId: 'acct_4010', direction: 'credit', amountCents: 350000, memo: 'Acme platform margin' },
      ],
    },
    {
      id: 'je_1003',
      reference: 'INV-2026-0884',
      description: 'Enterprise annual subscription invoice',
      currency: 'USD',
      postedAt: '2026-10-04T11:15:00.000Z',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1020', direction: 'debit', amountCents: 2400000, memo: 'Billed net-30' },
        { accountId: 'acct_4010', direction: 'credit', amountCents: 2400000, memo: 'Annual plan revenue' },
      ],
    },
    {
      id: 'je_1004',
      reference: 'INV-2026-0891',
      description: 'Duplicate customer settlement capture',
      currency: 'USD',
      postedAt: '2026-10-05T16:40:00.000Z',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 1425000, memo: 'Batch #891 receipt' },
        { accountId: 'acct_1020', direction: 'credit', amountCents: 1425000, memo: 'Clears AR-891' },
      ],
    },
    {
      id: 'je_1005',
      reference: 'CLR-2026-0118',
      description: 'Interim clearing transfer pending review',
      currency: 'USD',
      postedAt: '2026-10-06T09:20:00.000Z',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1050', direction: 'debit', amountCents: 615000, memo: 'Hold in clearing' },
        { accountId: 'acct_1010', direction: 'credit', amountCents: 615000, memo: 'Cash transfer out' },
      ],
    },
  ];

  for (const item of entries) {
    const res = store.postJournalEntry(item);
    store.appendAuditLog({
      actorClientId: item.createdByClientId,
      action: AUDIT_ACTIONS.ENTRY_POSTED,
      resourceType: 'journal_entry',
      resourceId: res.entry.id,
      metadata: { reference: res.entry.reference, lineCount: res.lines.length },
      createdAt: item.postedAt,
    });
  }

  store.setAccountStatus('acct_1050', 'frozen');
  return store;
}
