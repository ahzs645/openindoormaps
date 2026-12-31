// The exporter writes nearby faces consecutively. Keep their exact order
// (including coincident finishes) and bound short runs in the decoder worker.
export const indicesPerBlock = 128 * 3;
export function blockBounds(positions, indices) {
    const bounds = new Float32Array(6 * Math.ceil(indices.length / indicesPerBlock));
    for (let start = 0, i = 0; start < indices.length; start += indicesPerBlock, i += 6) {
        const end = Math.min(indices.length, start + indicesPerBlock);
        let x0 = Infinity, y0 = Infinity, z0 = Infinity;
        let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let j = start; j < end; j++) {
            const k = indices[j] * 3;
            const x = positions[k], y = positions[k + 1], z = positions[k + 2];
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            z0 = Math.min(z0, z);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
            z1 = Math.max(z1, z);
        }
        bounds.set([x0, y0, z0, x1, y1, z1], i);
    }
    return bounds;
}
