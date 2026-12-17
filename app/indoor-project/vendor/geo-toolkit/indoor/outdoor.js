/** Shortest walk in metres. The host explicitly classifies access and owns
 * coordinates, point snapping, instructions and any local restrictions. */
export function createOutdoorRouter(edges, access) {
    const ids = new Set();
    const nodes = new Set();
    const paths = edges.map((edge) => {
        const { id, from, to, lengthMetres } = edge;
        if (![id, from, to].every((s) => typeof s === 'string' && s.trim()) ||
            from === to ||
            ids.has(id) ||
            !Number.isFinite(lengthMetres) ||
            lengthMetres <= 0)
            throw new Error('Invalid outdoor edge');
        ids.add(id);
        nodes.add(from);
        nodes.add(to);
        return { edge, id, from, to, lengthMetres };
    });
    function valid({ node, split }) {
        if (!split)
            return nodes.has(node);
        return (!!node.trim() &&
            !nodes.has(node) &&
            ids.has(split.edge.id) &&
            split.t > 0 &&
            split.t < 1 &&
            Number.isFinite(split.t));
    }
    return function route(start, end, options = {}) {
        if (!valid(start) || !valid(end))
            return null;
        if (start.node === end.node && (start.split?.edge.id !== end.split?.edge.id || start.split?.t !== end.split?.t))
            return null;
        const graph = new Map();
        function add(from, link) {
            const links = graph.get(from);
            if (links)
                links.push(link);
            else
                graph.set(from, [link]);
        }
        for (const { edge, id, from, to, lengthMetres } of paths) {
            const permission = access(edge);
            const provisional = permission === 'provisional';
            if (options.closed?.has(id) || (permission !== 'public' && !(provisional && options.includeProvisional === true)))
                continue;
            const cuts = [start, end]
                .filter((s) => s.split?.edge.id === id)
                .map((s) => ({ node: s.node, t: s.split.t }))
                .sort((a, b) => a.t - b.t);
            let previous = from;
            let low = 0;
            for (const { node, t } of [...cuts, { node: to, t: 1 }]) {
                if (previous === node)
                    continue;
                if (!options.allowSegment || options.allowSegment(edge, low, t)) {
                    const metres = (t - low) * lengthMetres;
                    add(previous, { edge, to: node, metres, provisional });
                    add(node, { edge, to: previous, metres, provisional });
                }
                previous = node;
                low = t;
            }
        }
        if (!graph.has(start.node) || !graph.has(end.node))
            return null;
        // Stable Dijkstra ties follow discovery order, including parallel paths.
        const costs = new Map([[start.node, 0]]);
        const parents = new Map();
        const pending = new Set([start.node]);
        while (pending.size) {
            let current = '', best = Infinity;
            for (const node of pending) {
                const cost = costs.get(node);
                if (cost < best) {
                    current = node;
                    best = cost;
                }
            }
            if (current === end.node)
                break;
            pending.delete(current);
            for (const link of graph.get(current)) {
                const next = best + link.metres;
                if (next >= (costs.get(link.to) ?? Infinity))
                    continue;
                parents.set(link.to, { from: current, link });
                costs.set(link.to, next);
                pending.add(link.to);
            }
        }
        const metres = costs.get(end.node);
        if (metres === undefined)
            return null;
        const links = [];
        for (let n = end.node; n !== start.node;) {
            const { from, link } = parents.get(n);
            links.push(link);
            n = from;
        }
        return { metres, links: links.reverse() };
    };
}
