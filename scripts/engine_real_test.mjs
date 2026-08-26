import { readFileSync } from 'node:fs';
import { parseDeadlockMovement, DemoParseError } from '@deademx/engine';

const path = process.argv[2] || '/tmp/deadlock_test.dem';
const t0 = Date.now();
const buffer = readFileSync(path);
console.log(`loaded ${(buffer.length/1024/1024).toFixed(1)} MiB in ${Date.now()-t0} ms; parsing…`);

try {
    const result = await parseDeadlockMovement(buffer);
    const { meta, players, records, warnings, logs } = result;
    console.log('=== META ===');
    console.log(JSON.stringify({ ...meta, worldBounds: meta.worldBounds }, null, 1));
    console.log('=== PLAYERS ===');
    for (const p of players) console.log(JSON.stringify(p));
    console.log('=== WARNINGS ===', JSON.stringify(warnings));
    console.log('=== SAMPLE RECORDS ===');
    console.log(JSON.stringify(records.slice(0, 5)));
    console.log(JSON.stringify(records.slice(-3)));
    console.log(`records=${records.length} logsTail:`);
    for (const l of logs.slice(-12)) console.log(' ', l);
} catch (e) {
    if (e instanceof DemoParseError) {
        console.log(`STRUCTURED ERROR code=${e.code}\nmsg=${e.message}`);
        console.log('DETAILS:'); for (const d of e.details) console.log('  -', d);
        console.log('LOGS (tail):'); for (const l of e.logs.slice(-30)) console.log('  ', l);
    } else {
        console.log('UNEXPECTED ERROR:', e);
    }
    process.exitCode = 1;
}
