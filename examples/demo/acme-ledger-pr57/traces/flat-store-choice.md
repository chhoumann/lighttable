Stand-in design notes for the acme/ledger demo, written for lighttable's demo. No real session is behind them.

- Q: Should callers move to `store.journals.find(...)` while we split?
- A: Not in this change. Keeping one flat store object means every caller stays untouched, so the same-bytes runs test the split through the interface callers really use.
- Follow-up: group by repository once the reversals work has landed.
