import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const window = {};
vm.runInNewContext(readFileSync('web/reversalMachine.js', 'utf8'), { window });
const { STATES, transition } = window.AcmeLedger.ReversalMachine;
console.log(`panel states: ${STATES.join(', ')}`);
for (const event of ['COMMIT_OK', 'WEBHOOK_DEFERRED', 'CONFLICT', 'REJECTED']) console.log(`submitting + ${event} -> ${transition('submitting', event)}`);
