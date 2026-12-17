export function indoorLinkFilter(policy, preferences, allowUncertain) {
    const { mode, closed = [], measured = false, avoidSills = false } = preferences;
    const { maxGradePercent, maxGapMm, minWidthMetres } = policy;
    if (!['walk', 'nosteps', 'strict'].includes(mode) ||
        typeof measured !== 'boolean' ||
        typeof avoidSills !== 'boolean' ||
        !Array.isArray(closed) ||
        !closed.every((c) => typeof c === 'string') ||
        ![maxGradePercent, maxGapMm, minWidthMetres].every((x) => Number.isFinite(x) && x >= 0))
        throw new RangeError('Invalid indoor walking preferences');
    const blocked = new Set(closed);
    const strict = mode === 'strict';
    const excluded = new Set(policy.strictExclusions);
    return (edge) => {
        if (edge.access !== 'public' || (edge.measuredOnly && (!measured || mode !== 'walk')))
            return false;
        if (edge.tags?.some((id) => blocked.has(id) || (strict && excluded.has(id))))
            return false;
        if ((avoidSills || strict) && ((edge.thresholdMm ?? 0) > 0 || edge.kind === 'sill'))
            return false;
        if (mode !== 'walk' && ['stairs', 'escalator', 'local-steps', 'sill'].includes(edge.kind))
            return false;
        const h = edge.connector;
        if (h &&
            (blocked.has(edge.kind) ||
                blocked.has(h.id) ||
                (h.nativeId != null && blocked.has(h.nativeId)) ||
                (h.uncertain && (strict || !allowUncertain))))
            return false;
        if (strict && edge.kind === 'ramp') {
            if (!h || h.gradePercent == null || h.widthMetres == null || h.gapMm == null)
                return false;
            return ([h.gradePercent, h.widthMetres, h.gapMm].every((x) => Number.isFinite(x) && x >= 0) &&
                h.gradePercent <= maxGradePercent &&
                h.widthMetres >= minWidthMetres &&
                h.gapMm <= maxGapMm);
        }
        return true;
    };
}
