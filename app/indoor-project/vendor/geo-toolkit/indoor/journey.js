export function selectIndoorJourney(starts, ends, connect) {
    let best;
    for (const start of starts)
        for (const end of ends) {
            if (start.entrance != null && start.entrance === end.entrance)
                continue;
            const path = connect(start.stop, end.stop, start.entrance != null || end.entrance != null);
            if (!path)
                continue;
            const metres = start.metres + end.metres + path.metres;
            if (![start.metres, end.metres, path.metres, metres, path.priority].every((n) => Number.isFinite(n) && n >= 0))
                throw new RangeError('Invalid journey cost');
            if (!best || path.priority < best.priority || (path.priority === best.priority && metres < best.metres))
                best = { start, end, walk: path.walk, metres, priority: path.priority };
        }
    return best;
}
