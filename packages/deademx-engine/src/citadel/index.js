import {
    Parser as EngineParser,
    SchemaRegistry
} from '#root/index.js';

import Bootstrap from '#citadel/bootstrap/Bootstrap.js';
import ProtoProvider from '#citadel/providers/ProtoProvider.node.js';

/**
 * Creates a {@link SchemaRegistry} populated with engine-level Source 2
 * schemas plus the Deadlock (Citadel) protobuf types, field rules, user
 * messages, game events and string table types.
 *
 * @public
 * @returns {SchemaRegistry}
 */
function createDeadlockRegistry() {
    const registry = new SchemaRegistry(ProtoProvider);

    Bootstrap.run(registry);

    return registry;
}

/**
 * A Source 2 demo parser pre-configured with the Deadlock (Citadel) schema
 * registry. Everything else behaves exactly like the base engine parser.
 *
 * @public
 */
class DeadlockParser extends EngineParser {
    /**
     * @constructor
     * @param {import('#root/index.js').ParserConfiguration=} configuration
     * @param {import('#root/index.js').Logger=} logger
     */
    constructor(configuration, logger) {
        super(createDeadlockRegistry(), configuration, logger);
    }
}

export { createDeadlockRegistry, DeadlockParser, ProtoProvider };
