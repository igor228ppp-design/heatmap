import { DemoErrorCode, DemoParseError } from './errors.js';

/**
 * Source 2 replay container layout (little-endian):
 *
 *   [0..7]   magic: "PBDEMS2\0"
 *   [8..15]  two u32 words (demo protocol / build metadata, not interpreted)
 *   [16..]   varint-framed demo commands: { varint type, varint tick, varint size, payload }
 *
 * The first framed command of a well-formed replay is DEM_FileHeader (id = 1)
 * whose payload is a protobuf-encoded CDemoFileHeader message.
 */

const SOURCE2_MAGIC = [ 0x50, 0x42, 0x44, 0x45, 0x4d, 0x53, 0x32, 0x00 ]; // "PBDEMS2\0"
const SOURCE1_MAGIC = 'HL2DEMO';

const REPLAY_PREFIX_BYTES = 16;

const DEM_FLAG_COMPRESSED = 64;
const DEM_FILE_HEADER_ID = 1;

const DEMO_COMMAND_NAME_BY_ID = {
    0: 'DEM_Stop',
    1: 'DEM_FileHeader',
    2: 'DEM_FileInfo',
    3: 'DEM_SyncTick',
    4: 'DEM_SendTables',
    5: 'DEM_ClassInfo',
    6: 'DEM_StringTables',
    7: 'DEM_Packet',
    8: 'DEM_SignonPacket',
    13: 'DEM_FullPacket'
};

const MAX_REASONABLE_FRAME_BYTES = 512 * 1024 * 1024;

/**
 * Reads a protobuf-style varint from `buffer` starting at `offset`.
 *
 * @public
 * @param {Uint8Array} buffer
 * @param {number} offset
 * @returns {{ value: number, size: number }|null} null when truncated/overflow
 */
function readVarInt32(buffer, offset) {
    let result = 0;
    let shift = 0;

    for (let i = 0; i < 5; i++) {
        const position = offset + i;

        if (position >= buffer.length) {
            return null;
        }

        const byte = buffer[position];

        result |= (byte & 0x7f) << shift;

        if ((byte & 0x80) === 0) {
            return { value: result >>> 0, size: i + 1 };
        }

        shift += 7;
    }

    return null;
}

/**
 * Validates the Source 2 replay magic and prefix. Throws a structured
 * {@link DemoParseError} for empty, truncated or foreign formats.
 *
 * @public
 * @param {Uint8Array} buffer
 * @param {Array<string>} logs log sink (prefixed lines are appended)
 * @returns {{ prefixWordA: number, prefixWordB: number }}
 */
function validateSource2Header(buffer, logs = []) {
    if (buffer.length === 0) {
        throw new DemoParseError(
            DemoErrorCode.EMPTY_FILE,
            'The file is empty — nothing to parse.',
            [ 'Received 0 bytes. A .dem replay must start with the 8-byte Source 2 magic "PBDEMS2\\0".' ],
            logs
        );
    }

    if (buffer.length < REPLAY_PREFIX_BYTES) {
        const ascii = readAsciiPreview(buffer, 16);

        throw new DemoParseError(
            DemoErrorCode.INVALID_HEADER,
            'The file is too small to be a valid Source 2 demo.',
            [
                `Received ${buffer.length} byte(s); a Source 2 replay prefix alone requires ${REPLAY_PREFIX_BYTES} bytes.`,
                'Expected magic: "PBDEMS2\\0".',
                ascii !== null ? `File starts with ASCII: "${ascii}".` : 'File does not look like a text file either (binary data).'
            ],
            logs
        );
    }

    for (let i = 0; i < SOURCE2_MAGIC.length; i++) {
        if (buffer[i] !== SOURCE2_MAGIC[i]) {
            const ascii = readAsciiPreview(buffer, 16);
            const details = [
                `Byte ${i} mismatch: expected 0x${SOURCE2_MAGIC[i].toString(16)}, got 0x${buffer[i].toString(16).padStart(2, '0')}.`,
                'Expected the Source 2 magic "PBDEMS2\\0" at offset 0.'
            ];

            if (ascii !== null) {
                details.push(`File starts with ASCII: "${ascii}".`);
            }

            if (ascii !== null && ascii.startsWith(SOURCE1_MAGIC)) {
                throw new DemoParseError(
                    DemoErrorCode.INVALID_HEADER,
                    'This is a Source 1 (HL2DEMO) demo — Deadlock uses Source 2, which is a different format.',
                    details,
                    logs
                );
            }

            throw new DemoParseError(
                DemoErrorCode.INVALID_HEADER,
                'Invalid Source 2 demo header — the file does not start with the PBDEMS2 magic.',
                details,
                logs
            );
        }
    }

    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

    const prefixWordA = view.getUint32(8, true);
    const prefixWordB = view.getUint32(12, true);

    logs.push(`[header] Source 2 magic OK ("PBDEMS2\\0"), prefix words: 0x${prefixWordA.toString(16).padStart(8, '0')} 0x${prefixWordB.toString(16).padStart(8, '0')}`);

    return { prefixWordA, prefixWordB };
}

/**
 * Reads the very first demo command frame after the 16-byte prefix and
 * decodes its payload as CDemoFileHeader using a minimal protobuf wire
 * reader. This runs *before* the streaming pipeline so corrupt or truncated
 * files are rejected immediately instead of failing deep inside the parse.
 *
 * @public
 * @param {Uint8Array} buffer
 * @param {Array<string>} logs
 * @returns {DemoFileHeaderInfo}
 */
function readDemoFileHeader(buffer, logs = []) {
    let offset = REPLAY_PREFIX_BYTES;

    const type = readVarInt32(buffer, offset);

    if (type === null) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'The demo is truncated or corrupted: the first packet could not be read.',
            [ `Could not read a varint command at offset ${offset} (file size: ${buffer.length} bytes).` ],
            logs
        );
    }

    offset += type.size;

    const tick = readVarInt32(buffer, offset);

    if (tick !== null) {
        offset += tick.size;
    }

    const frame = readVarInt32(buffer, offset);

    if (tick === null || frame === null) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'The demo is truncated or corrupted: the first packet header is incomplete.',
            [ `Command id: ${type.value & ~DEM_FLAG_COMPRESSED}; could not read tick/size varints at offset ${offset}.` ],
            logs
        );
    }

    offset += frame.size;

    const commandId = type.value & ~DEM_FLAG_COMPRESSED;
    const commandName = DEMO_COMMAND_NAME_BY_ID[commandId] || `id ${commandId}`;

    if (commandId !== DEM_FILE_HEADER_ID) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'Unexpected first demo packet — a valid map replay begins with DEM_FileHeader.',
            [
                `First framed command: ${commandName} (raw type ${type.value}, tick ${tick.value}, payload ${frame.value} bytes) at offset ${REPLAY_PREFIX_BYTES}.`,
                'Deadlock/CS2/Dota 2 replay files always open with DEM_FileHeader — this file is likely corrupted, truncated, or not a fullreplay .dem.'
            ],
            logs
        );
    }

    if (frame.value > MAX_REASONABLE_FRAME_BYTES) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'The demo declares an impossibly large first packet — file is corrupted.',
            [ `DEM_FileHeader payload size: ${frame.value} bytes (cap: ${MAX_REASONABLE_FRAME_BYTES}).` ],
            logs
        );
    }

    if (offset + frame.value > buffer.length) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'The demo is truncated: the first packet extends past the end of the file.',
            [ `DEM_FileHeader payload: ${frame.value} bytes at offset ${offset}, but the file is only ${buffer.length} bytes.` ],
            logs
        );
    }

    const payload = buffer.subarray(offset, offset + frame.value);

    const header = decodeProtoStrings(payload, {
        demoFileStamp: 1,
        serverName: 3,
        clientName: 4,
        mapName: 5,
        gameDirectory: 6,
        demoVersionName: 11,
        demoVersionGuid: 12,
        game: 14
    }, {
        patchVersion: 2,
        fullpacketsVersion: 7,
        buildNum: 13
    });

    logs.push(
        `[header] DEM_FileHeader decoded: game="${header.game ?? ''}" directory="${header.gameDirectory ?? ''}" map="${header.mapName ?? ''}" server="${header.serverName ?? ''}" stamp="${header.demoFileStamp ?? ''}" build=${header.buildNum ?? 'n/a'}`
    );

    return header;
}

/**
 * Classifies a decoded CDemoFileHeader for Deadlock support.
 *
 * @public
 * @param {DemoFileHeaderInfo} header
 * @returns {{ verdict: 'deadlock'|'foreign'|'unknown', reason: string }}
 */
function classifyDemoGame(header) {
    const haystack = [ header.game, header.gameDirectory, header.mapName ]
        .filter(v => typeof v === 'string')
        .join(' ')
        .toLowerCase();

    if (/(citadel|deadlock)/.test(haystack)) {
        return { verdict: 'deadlock', reason: `header advertises "${haystack.trim()}"` };
    }

    if (header.mapName && /^dl_/i.test(header.mapName)) {
        return { verdict: 'deadlock', reason: `map "${header.mapName}" uses the Deadlock dl_ prefix` };
    }

    const namedGame = (header.game || '').toLowerCase();
    const namedDirectory = (header.gameDirectory || '').toLowerCase();
    const namedMap = (header.mapName || '').toLowerCase();

    if (namedGame.length > 0 || namedDirectory.length > 0 || namedMap.length > 0) {
        if (/(dota)/.test(namedGame) || namedMap.startsWith('dota')) {
            return { verdict: 'foreign', reason: `this is a Dota 2 replay (game="${header.game}", map="${header.mapName}")` };
        }

        if (/(cs2|csgo|counter-strike)/.test(`${namedGame} ${namedDirectory}`) || /^(de_|cs_|ar_|gd_|dz_|aim_|awp_|surf_|bhop_|kz_)/.test(namedMap)) {
            return { verdict: 'foreign', reason: `this is a Counter-Strike replay (game="${header.game}", directory="${header.gameDirectory}", map="${header.mapName}")` };
        }
    }

    return {
        verdict: 'unknown',
        reason: `game="${header.game ?? ''}", directory="${header.gameDirectory ?? ''}", map="${header.mapName ?? ''}"`
    };
}

/**
 * Minimal protobuf wire scanner: extracts string (wire type 2) and varint
 * (wire type 0) fields by field number. Unknown/wire-mismatch fields are
 * skipped. Throws nothing — garbage in means partial/empty fields out, the
 * caller decides whether that's fatal.
 *
 * @protected
 * @param {Uint8Array} payload
 * @param {Object<string, number>} stringFields name → field number
 * @param {Object<string, number>} varintFields name → field number
 * @returns {DemoFileHeaderInfo}
 */
function decodeProtoStrings(payload, stringFields, varintFields) {
    const result = { };

    const stringWanted = new Map(Object.entries(stringFields).map(([ name, number ]) => [ number, name ]));
    const varintWanted = new Map(Object.entries(varintFields).map(([ name, number ]) => [ number, name ]));

    let offset = 0;

    while (offset < payload.length) {
        const key = readVarInt32(payload, offset);

        if (key === null || key.value === 0) {
            break;
        }

        offset += key.size;

        const fieldNumber = key.value >>> 3;
        const wireType = key.value & 0x07;

        if (wireType === 0) {
            const value = readVarInt32(payload, offset);

            if (value === null) {
                break;
            }

            if (varintWanted.has(fieldNumber)) {
                result[varintWanted.get(fieldNumber)] = value.value;
            }

            offset += value.size;
        } else if (wireType === 2) {
            const length = readVarInt32(payload, offset);

            if (length === null) {
                break;
            }

            offset += length.size;

            if (offset + length.value > payload.length) {
                break;
            }

            if (stringWanted.has(fieldNumber)) {
                result[stringWanted.get(fieldNumber)] = new TextDecoder('utf-8', { fatal: false }).decode(
                    payload.subarray(offset, offset + length.value)
                );
            }

            offset += length.value;
        } else if (wireType === 1) {
            offset += 8;
        } else if (wireType === 5) {
            offset += 4;
        } else {
            break;
        }
    }

    return result;
}

/**
 * @protected
 * @param {Uint8Array} buffer
 * @param {number} count
 * @returns {string|null}
 */
function readAsciiPreview(buffer, count) {
    const slice = buffer.subarray(0, Math.min(count, buffer.length));

    let allPrintable = slice.length > 0;

    for (let i = 0; i < slice.length; i++) {
        const byte = slice[i];

        const printable = (byte >= 0x20 && byte <= 0x7e) || byte === 0x00;

        if (!printable) {
            allPrintable = false;
            break;
        }
    }

    if (!allPrintable) {
        return null;
    }

    return String.fromCharCode(...slice).replace(/\0/g, '�');
}

/**
 * @typedef {Object} DemoFileHeaderInfo
 * @property {string=} demoFileStamp
 * @property {string=} serverName
 * @property {string=} clientName
 * @property {string=} mapName
 * @property {string=} gameDirectory
 * @property {string=} demoVersionName
 * @property {string=} demoVersionGuid
 * @property {string=} game
 * @property {number=} patchVersion
 * @property {number=} fullpacketsVersion
 * @property {number=} buildNum
 */

export { REPLAY_PREFIX_BYTES, validateSource2Header, readDemoFileHeader, classifyDemoGame, readVarInt32 };
