/**
 * Structured errors raised by the Deadlock movement extraction pipeline.
 *
 * Every error carries:
 *  - `code`:    a stable machine-readable code the UI can branch on
 *  - `message`: short human-readable summary (safe to display)
 *  - `details`: technical context for the collapsible diagnostics panel
 *  - `logs`:    captured engine log lines leading up to the failure
 *
 * @public
 */
const DemoErrorCode = {
    EMPTY_FILE: 'EMPTY_FILE',
    FILE_TOO_LARGE: 'FILE_TOO_LARGE',
    WRONG_EXTENSION: 'WRONG_EXTENSION',
    INVALID_HEADER: 'INVALID_HEADER',
    NOT_DEADLOCK_DEMO: 'NOT_DEADLOCK_DEMO',
    CORRUPTED_DEMO: 'CORRUPTED_DEMO',
    NO_PLAYER_PAWNS: 'NO_PLAYER_PAWNS',
    NO_POSITIONS: 'NO_POSITIONS',
    ENGINE_FAILURE: 'ENGINE_FAILURE'
};

class DemoParseError extends Error {
    /**
     * @constructor
     * @param {string} code one of {@link DemoErrorCode}
     * @param {string} message short human-readable description
     * @param {string|Array<string>} [details] technical details for diagnostics
     * @param {Array<string>} [logs] captured engine logs
     */
    constructor(code, message, details = [], logs = []) {
        super(message);

        this.name = 'DemoParseError';
        this.code = code;
        this.details = Array.isArray(details) ? details : [ String(details) ];
        this.logs = logs;
    }

    /**
     * @public
     * @returns {{ code: string, message: string, details: Array<string>, logs: Array<string> }}
     */
    toJSON() {
        return {
            code: this.code,
            message: this.message,
            details: this.details,
            logs: this.logs
        };
    }
}

export { DemoErrorCode, DemoParseError };
