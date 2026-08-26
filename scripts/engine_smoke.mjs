import { parseDeadlockMovement, DemoParseError, DemoErrorCode, validateSource2Header, DeadlockParser } from '@deademx/engine';

console.log('import OK; DemoErrorCode keys:', Object.keys(DemoErrorCode).join(','));
console.log('DeadlockParser is fn:', typeof DeadlockParser);

async function expectError(name, buffer) {
    try {
        await parseDeadlockMovement(buffer);
        console.log(`FAIL ${name}: no error thrown`);
    } catch (e) {
        console.log(`${e instanceof DemoParseError ? 'OK' : 'BAD-TYPE'} ${name}: code=${e.code} msg="${e.message}" details=${e.details?.length ?? 0} logs=${e.logs?.length ?? 0}`);
    }
}

await expectError('empty', Buffer.alloc(0));
await expectError('tiny', Buffer.from('abc'));
await expectError('garbage-64', Buffer.alloc(64, 7));
await expectError('source1', Buffer.concat([Buffer.from('HL2DEMO\0'), Buffer.alloc(64)]));
await expectError('magic-only', Buffer.concat([Buffer.from('PBDEMS2\0'), Buffer.alloc(8)]));

// crafted valid header + corrupt first frame
const hdr = Buffer.concat([Buffer.from('PBDEMS2\0'), Buffer.alloc(8), Buffer.from([0xff, 0xff, 0xff, 0xff, 0x7f])]);
await expectError('corrupt-frame', hdr);
