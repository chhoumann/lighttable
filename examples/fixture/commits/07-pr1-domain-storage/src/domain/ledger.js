export const ACCOUNT_TYPES = Object.freeze([
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
]);

export const ACCOUNT_STATUSES = Object.freeze(['active', 'frozen', 'closed']);
export const LINE_DIRECTIONS = Object.freeze(['debit', 'credit']);
export const ENTRY_LIFECYCLE_STATES = Object.freeze(['posted', 'reversed', 'reversal']);

const DEBIT_NORMAL_TYPES = new Set(['asset', 'expense']);

export class LedgerError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
    this.details = details;
  }
}

export function validateCurrency(currency) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw new LedgerError('INVALID_CURRENCY', 'Currency must be a 3-letter uppercase ISO code');
  }
  return currency;
}

export function validateAccountInput(input) {
  if (!input || typeof input !== 'object') {
    throw new LedgerError('INVALID_ACCOUNT', 'Account payload must be an object');
  }
  if (typeof input.code !== 'string' || !/^[0-9]{4}$/.test(input.code)) {
    throw new LedgerError('INVALID_ACCOUNT_CODE', 'Account code must be a 4-digit numeric string');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.length > 80) {
    throw new LedgerError('INVALID_ACCOUNT_NAME', 'Account name must be 2 to 80 characters');
  }
  if (!ACCOUNT_TYPES.includes(input.accountType)) {
    throw new LedgerError('INVALID_ACCOUNT_TYPE', `Unsupported account type: ${input.accountType}`);
  }
  validateCurrency(input.currency);
  const status = input.status ?? 'active';
  if (!ACCOUNT_STATUSES.includes(status)) {
    throw new LedgerError('INVALID_ACCOUNT_STATUS', `Unsupported account status: ${status}`);
  }
  return {
    code: input.code,
    name: input.name.trim(),
    accountType: input.accountType,
    currency: input.currency,
    status,
  };
}

export function validateBalancedLines(lines) {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new LedgerError('INSUFFICIENT_LINES', 'A journal entry requires at least two lines');
  }

  let debitTotal = 0;
  let creditTotal = 0;
  const normalized = lines.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new LedgerError('INVALID_LINE', `Line ${index + 1} must be an object`);
    }
    if (typeof line.accountId !== 'string' || line.accountId.trim().length === 0) {
      throw new LedgerError('INVALID_LINE', `Line ${index + 1} is missing accountId`);
    }
    if (!LINE_DIRECTIONS.includes(line.direction)) {
      throw new LedgerError('INVALID_LINE', `Line ${index + 1} has invalid direction: ${line.direction}`);
    }
    if (!Number.isInteger(line.amountCents) || line.amountCents <= 0) {
      throw new LedgerError('INVALID_AMOUNT', `Line ${index + 1} amountCents must be a positive integer`);
    }
    if (line.direction === 'debit') {
      debitTotal += line.amountCents;
    } else {
      creditTotal += line.amountCents;
    }
    return {
      lineNo: index + 1,
      accountId: line.accountId,
      direction: line.direction,
      amountCents: line.amountCents,
      memo: typeof line.memo === 'string' ? line.memo.trim().slice(0, 200) : '',
    };
  });

  if (debitTotal !== creditTotal) {
    throw new LedgerError(
      'UNBALANCED_ENTRY',
      `Entry debits (${debitTotal}) do not equal credits (${creditTotal})`,
      { debitTotal, creditTotal }
    );
  }

  return { lines: normalized, totalCents: debitTotal };
}

export function computeAccountBalanceCents(account, lines) {
  let debits = 0;
  let credits = 0;
  for (const line of lines) {
    if (line.accountId !== account.id) continue;
    if (line.direction === 'debit') debits += line.amountCents;
    else credits += line.amountCents;
  }
  return DEBIT_NORMAL_TYPES.has(account.accountType) ? debits - credits : credits - debits;
}

export function computeTrialBalance(accounts, allLines) {
  let totalDebits = 0;
  let totalCredits = 0;
  const byAccount = accounts.map((account) => {
    let debits = 0;
    let credits = 0;
    for (const line of allLines) {
      if (line.accountId !== account.id) continue;
      if (line.direction === 'debit') debits += line.amountCents;
      else credits += line.amountCents;
    }
    totalDebits += debits;
    totalCredits += credits;
    const balanceCents = DEBIT_NORMAL_TYPES.has(account.accountType)
      ? debits - credits
      : credits - debits;
    return {
      accountId: account.id,
      code: account.code,
      name: account.name,
      accountType: account.accountType,
      currency: account.currency,
      status: account.status,
      debitsCents: debits,
      creditsCents: credits,
      balanceCents,
    };
  });

  return {
    balanced: totalDebits === totalCredits,
    totalDebitsCents: totalDebits,
    totalCreditsCents: totalCredits,
    differenceCents: totalDebits - totalCredits,
    accounts: byAccount,
  };
}
