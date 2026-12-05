import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeAccountBalanceCents,
  computeTrialBalance,
  validateAccountInput,
  validateBalancedLines,
} from '../../src/core/bookkeeping.js';
import { LedgerError } from '../../src/core/errors.js';

describe('core/bookkeeping', () => {
  it('accepts balanced debit and credit lines', () => {
    const result = validateBalancedLines([
      { accountId: 'acct_1', direction: 'debit', amountCents: 15000, memo: 'Cash in' },
      { accountId: 'acct_2', direction: 'credit', amountCents: 10000, memo: 'Sales' },
      { accountId: 'acct_3', direction: 'credit', amountCents: 5000, memo: 'Tax' },
    ]);
    assert.equal(result.totalCents, 15000);
    assert.equal(result.lines.length, 3);
    assert.equal(result.lines[2].lineNo, 3);
  });

  it('rejects unbalanced journal lines', () => {
    assert.throws(
      () =>
        validateBalancedLines([
          { accountId: 'acct_1', direction: 'debit', amountCents: 10000 },
          { accountId: 'acct_2', direction: 'credit', amountCents: 9900 },
        ]),
      (err) => err instanceof LedgerError && err.code === 'UNBALANCED_ENTRY'
    );
  });

  it('rejects non-positive line amounts', () => {
    assert.throws(
      () =>
        validateBalancedLines([
          { accountId: 'acct_1', direction: 'debit', amountCents: 0 },
          { accountId: 'acct_2', direction: 'credit', amountCents: 0 },
        ]),
      (err) => err instanceof LedgerError && err.code === 'INVALID_AMOUNT'
    );
  });

  it('validates account payload rules', () => {
    const valid = validateAccountInput({
      code: '1010',
      name: 'Operating Cash',
      accountType: 'asset',
      currency: 'USD',
    });
    assert.equal(valid.status, 'active');

    assert.throws(
      () =>
        validateAccountInput({
          code: '10',
          name: 'Bad',
          accountType: 'asset',
          currency: 'USD',
        }),
      (err) => err instanceof LedgerError && err.code === 'INVALID_ACCOUNT_CODE'
    );
  });

  it('computes normal balances and trial balance across account types', () => {
    const accounts = [
      { id: 'a1', code: '1010', name: 'Cash', accountType: 'asset', currency: 'USD', status: 'active' },
      { id: 'a2', code: '4010', name: 'Revenue', accountType: 'revenue', currency: 'USD', status: 'active' },
    ];
    const lines = [
      { accountId: 'a1', direction: 'debit', amountCents: 25000 },
      { accountId: 'a2', direction: 'credit', amountCents: 25000 },
    ];
    assert.equal(computeAccountBalanceCents(accounts[0], lines), 25000);
    assert.equal(computeAccountBalanceCents(accounts[1], lines), 25000);

    const trial = computeTrialBalance(accounts, lines);
    assert.equal(trial.balanced, true);
    assert.equal(trial.totalDebitsCents, 25000);
    assert.equal(trial.totalCreditsCents, 25000);
  });
});
