import { randomUUID } from 'node:crypto';
export class NodeIdGenerator {
    newStrokeId() {
        return randomUUID();
    }
    newPeerId() {
        return randomUUID();
    }
}
//# sourceMappingURL=ids.js.map