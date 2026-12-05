window.AcmeLedger = window.AcmeLedger || {};

window.AcmeLedger.renderJournalTable = function renderJournalTable(entries, selectedEntryId) {
  const { formatCents } = window.AcmeLedger;

  function entryTotalCents(entry) {
    return entry.lines
      .filter((line) => line.direction === 'debit')
      .reduce((sum, line) => sum + line.amountCents, 0);
  }

  const rows = entries
    .map((entry) => {
      const selected = entry.id === selectedEntryId ? ' selected' : '';
      const total = formatCents(entryTotalCents(entry));
      return `
        <tr class="selectable${selected}" data-entry-id="${entry.id}">
          <td>
            <span class="entry-ref">${entry.reference}</span>
            <span class="entry-id">${entry.id}</span>
          </td>
          <td><span class="entry-desc">${entry.description}</span></td>
          <td class="num">${total}</td>
          <td><span class="entry-time">${entry.postedAt}</span></td>
          <td><span class="pill pill-emerald">${entry.status}</span></td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Journal Entries</h2>
          <span class="panel-subtitle">Append-only posted ledger entries (${entries.length} records)</span>
        </div>
        <span class="pill pill-neutral">Immutable</span>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Reference</th>
            <th>Description</th>
            <th class="num">Amount</th>
            <th>Posted</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
};
