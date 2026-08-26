import { readFileSync, writeFileSync } from 'node:fs';
import { parseDeadlockMovement } from '@deademx/engine';
const r = await parseDeadlockMovement(new Uint8Array(readFileSync(process.argv[2])));
writeFileSync('/tmp/records.json', JSON.stringify({ meta: r.meta, players: r.players, records: r.records }));
console.log('dumped', r.records.length, 'records');
