window.AcmeLedger = window.AcmeLedger || {};

window.AcmeLedger.formatCents = function formatCents(cents) {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const dollars = (abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${negative ? '-' : ''}$${dollars}`;
};

window.AcmeLedger.SAMPLE_DATA = {
  accounts: [
    { id: 'acct_1010', code: '1010', name: 'Operating Cash', accountType: 'asset', currency: 'USD', status: 'active' },
    { id: 'acct_1020', code: '1020', name: 'Customer Receivables', accountType: 'asset', currency: 'USD', status: 'active' },
    { id: 'acct_1050', code: '1050', name: 'Settlement Clearing', accountType: 'asset', currency: 'USD', status: 'frozen' },
    { id: 'acct_1090', code: '1090', name: 'Legacy Escrow', accountType: 'asset', currency: 'USD', status: 'closed' },
    { id: 'acct_2010', code: '2010', name: 'Merchant Payables', accountType: 'liability', currency: 'USD', status: 'active' },
    { id: 'acct_3010', code: '3010', name: 'Owner Capital', accountType: 'equity', currency: 'USD', status: 'active' },
    { id: 'acct_4010', code: '4010', name: 'Platform Fee Revenue', accountType: 'revenue', currency: 'USD', status: 'active' },
    { id: 'acct_5010', code: '5010', name: 'Processor Network Fees', accountType: 'expense', currency: 'USD', status: 'active' },
  ],
  entries: [
    {
      id: 'je_1005',
      reference: 'CLR-2026-0118',
      description: 'Interim clearing transfer pending review',
      currency: 'USD',
      lifecycleState: 'posted',
      reversedByEntryId: null,
      postedAt: '2026-10-06 09:20 UTC',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1050', direction: 'debit', amountCents: 615000, memo: 'Hold in clearing' },
        { accountId: 'acct_1010', direction: 'credit', amountCents: 615000, memo: 'Cash transfer out' },
      ],
    },
    {
      id: 'je_1004',
      reference: 'INV-2026-0891',
      description: 'Duplicate customer settlement capture',
      currency: 'USD',
      lifecycleState: 'posted',
      reversedByEntryId: null,
      postedAt: '2026-10-05 16:40 UTC',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 1425000, memo: 'Batch #891 receipt' },
        { accountId: 'acct_1020', direction: 'credit', amountCents: 1425000, memo: 'Clears AR-891' },
      ],
    },
    {
      id: 'je_1003',
      reference: 'INV-2026-0884',
      description: 'Enterprise annual subscription invoice',
      currency: 'USD',
      lifecycleState: 'posted',
      reversedByEntryId: null,
      postedAt: '2026-10-04 11:15 UTC',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1020', direction: 'debit', amountCents: 2400000, memo: 'Billed net-30' },
        { accountId: 'acct_4010', direction: 'credit', amountCents: 2400000, memo: 'Annual plan revenue' },
      ],
    },
    {
      id: 'je_1002',
      reference: 'SET-2026-0412',
      description: 'Merchant settlement batch with network fee split',
      currency: 'USD',
      lifecycleState: 'posted',
      reversedByEntryId: null,
      postedAt: '2026-10-03 14:30 UTC',
      createdByClientId: 'cli_treasury_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 4820000, memo: 'Net bank settlement' },
        { accountId: 'acct_5010', direction: 'debit', amountCents: 180000, memo: 'Card network fee' },
        { accountId: 'acct_2010', direction: 'credit', amountCents: 4650000, memo: 'Merchant payout due' },
        { accountId: 'acct_4010', direction: 'credit', amountCents: 350000, memo: 'Acme platform margin' },
      ],
    },
    {
      id: 'je_1001',
      reference: 'CAP-2026-0001',
      description: 'Initial operating reserve funding',
      currency: 'USD',
      lifecycleState: 'posted',
      reversedByEntryId: null,
      postedAt: '2026-10-01 09:00 UTC',
      createdByClientId: 'cli_admin_01',
      lines: [
        { accountId: 'acct_1010', direction: 'debit', amountCents: 100000000, memo: 'Treasury wire' },
        { accountId: 'acct_3010', direction: 'credit', amountCents: 100000000, memo: 'Initial capital' },
      ],
    },
  ],
  outbox: [
    { id: 'evt_1005', eventType: 'journal.entry.posted', aggregateId: 'je_1005', status: 'pending' },
    { id: 'evt_1004', eventType: 'journal.entry.posted', aggregateId: 'je_1004', status: 'published' },
    { id: 'evt_1003', eventType: 'journal.entry.posted', aggregateId: 'je_1003', status: 'published' },
    { id: 'evt_1002', eventType: 'journal.entry.posted', aggregateId: 'je_1002', status: 'published' },
    { id: 'evt_1001', eventType: 'journal.entry.posted', aggregateId: 'je_1001', status: 'published' },
  ],
  auditLogs: [
    { id: 'aud_1005', actorClientId: 'cli_treasury_01', action: 'entry.posted', resourceId: 'je_1005', createdAt: '2026-10-06 09:20 UTC' },
    { id: 'aud_1004', actorClientId: 'cli_treasury_01', action: 'entry.posted', resourceId: 'je_1004', createdAt: '2026-10-05 16:40 UTC' },
    { id: 'aud_1003', actorClientId: 'cli_treasury_01', action: 'entry.posted', resourceId: 'je_1003', createdAt: '2026-10-04 11:15 UTC' },
    { id: 'aud_1002', actorClientId: 'cli_treasury_01', action: 'entry.posted', resourceId: 'je_1002', createdAt: '2026-10-03 14:30 UTC' },
  ],
};
