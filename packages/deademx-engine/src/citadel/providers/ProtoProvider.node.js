import { readFileSync } from 'node:fs';

import ProtoProvider from './ProtoProvider.js';

const protoJson = JSON.parse(readFileSync(new URL('../proto/proto.json', import.meta.url), 'utf-8'));

/**
 * Node.js {@link ProtoProvider} singleton, pre-loaded with the compiled
 * Deadlock (Citadel) protobuf descriptor bundle.
 */
class ProtoProviderNode extends ProtoProvider {
    static instance = new ProtoProviderNode();

    constructor() {
        super(protoJson);
    }
}

export default ProtoProviderNode.instance;
