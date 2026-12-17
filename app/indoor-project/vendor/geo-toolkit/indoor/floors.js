/** Do not draw a line through a floor between a departure and a later return. */
export function floorJourney(path, floor, { floorOf, project }) {
    if (path.nodes.length !== path.edges.length + 1)
        throw new Error('Invalid indoor route shape');
    const floors = path.nodes.map((n) => floorOf(n.levelId));
    const segments = path.edges.flatMap((edge, i) => floors[i] === floor && floors[i + 1] === floor ? [edge.pointsFeet.map((p) => project(p, floor))] : []);
    const stops = path.nodes.flatMap((node, i) => {
        if (floors[i] !== floor)
            return [];
        const prev = floors[i - 1], next = floors[i + 1];
        const label = !prev ? 'A' : !next ? 'B' : next !== floor ? 'To ' + next : prev !== floor ? 'From ' + prev : '';
        return label ? [{ label, point: project(node.pointFeet, floor) }] : [];
    });
    return { segments, stops };
}
export function indoorOverview(path, { floorOf, project }) {
    if (path.nodes.length !== path.edges.length + 1)
        throw new Error('Invalid indoor route shape');
    const floor = floorOf(path.nodes[0].levelId);
    const points = path.edges.length
        ? path.edges.flatMap((e, i) => e.pointsFeet.slice(i ? 1 : 0))
        : [path.nodes[0].pointFeet];
    return points.map((p) => {
        const [x, , z] = project(p, floor);
        return [x, z];
    });
}
