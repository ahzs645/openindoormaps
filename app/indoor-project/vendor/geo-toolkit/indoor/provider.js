import { createIndoorRouter } from './routing.js';
function sameRevision(expected, actual) {
    if (!expected.id?.trim() ||
        !expected.revision?.trim() ||
        expected.id !== actual.id ||
        expected.revision !== actual.revision)
        throw new Error('Indoor venue or revision mismatch');
}
function unique(ids) {
    return ids.length > 0 && new Set(ids).size === ids.length && ids.every((s) => typeof s === 'string' && s.trim());
}
export function createIndoorDrawingProvider(expected, manifest, source) {
    sameRevision(expected, manifest);
    const { outline, buildings, floors } = manifest;
    if (manifest.schemaVersion !== 1 ||
        manifest.axes !== 'Y-up' ||
        manifest.units !== 'metres' ||
        !unique(floors.map((f) => f.id)) ||
        !unique(buildings.map((b) => b.id)) ||
        ![outline, ...floors.map((f) => f.sha256)].every((s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)))
        throw new Error('Invalid indoor manifest');
    const hashes = new Map(floors.map((f) => [f.id, f.sha256]));
    for (const building of buildings) {
        if (!unique(building.floors) ||
            !building.floors.includes(building.initial) ||
            building.floors.some((f) => !hashes.has(f)))
            throw new Error('Invalid building floors');
    }
    const byId = new Map(buildings.map((b) => [b.id, { initial: b.initial, floors: new Set(b.floors) }]));
    return {
        buildingFloor(id, current) {
            const b = byId.get(id);
            return b && !b.floors.has(current) ? b.initial : current;
        },
        async loadDrawing(floor, signal) {
            signal.throwIfAborted();
            const hash = floor === null ? outline : hashes.get(floor);
            if (!hash)
                throw new Error('Unknown drawing floor');
            const drawing = await source.read(floor, hash, signal);
            signal.throwIfAborted();
            return drawing;
        },
    };
}
export function createIndoorNetworkRouter(expected, source, policy) {
    sameRevision(expected, source);
    return createIndoorRouter(source.read(), policy);
}
/** A single response per worker. Cancellation never reuses stale work. */
export function runIndoorWorker(create, input, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const worker = create();
        const dispose = () => {
            signal.removeEventListener('abort', abort);
            worker.onmessage = worker.onmessageerror = worker.onerror = null;
            worker.terminate();
        };
        const abort = () => {
            dispose();
            reject(signal.reason);
        };
        if (signal.aborted) {
            abort();
            return;
        }
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }) => {
            dispose();
            resolve(data);
        };
        worker.onerror = worker.onmessageerror = () => {
            dispose();
            reject(new Error('Indoor worker failed'));
        };
        try {
            worker.postMessage(input);
        }
        catch (error) {
            dispose();
            reject(error);
        }
    });
}
