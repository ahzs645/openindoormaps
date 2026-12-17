const normalize = (s) => s
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
export function createIndoorDirectory(places, options = {}) {
    const records = new Map();
    const labels = new Map();
    const labelKey = (number, floor) => JSON.stringify([floor, number]);
    const index = places.map((place) => {
        if (!place.key ||
            records.has(place.key) ||
            !place.floor ||
            place.local.length !== 2 ||
            !place.local.every(Number.isFinite))
            throw new Error('Invalid or duplicate indoor place');
        records.set(place.key, place);
        const label = options.label?.(place) ?? place.name;
        const id = labelKey(label, place.floor);
        labels.set(id, labels.has(id) ? null : place);
        return {
            place,
            name: normalize(place.name),
            text: normalize([label, place.name, place.description, place.building].join(' ')),
        };
    });
    for (const target of options.targets ?? []) {
        const place = records.get(target.key);
        const id = labelKey(target.number, target.floor);
        if (!place || place.floor !== target.floor || (options.label?.(place) ?? place.name) !== target.number)
            throw new Error('Mismatched indoor selection');
        labels.set(id, place);
    }
    return {
        count: records.size,
        get: (key) => records.get(key),
        pick: (number, floor) => labels.get(labelKey(number, floor)) ?? undefined,
        search(query, limit = 8) {
            const q = normalize(query);
            if (!q || !Number.isInteger(limit) || limit <= 0)
                return [];
            const ranked = options.rank?.(query, limit);
            if (ranked)
                return [...new Set(ranked)]
                    .flatMap((key) => {
                    const p = records.get(key);
                    return p ? [p] : [];
                })
                    .slice(0, limit);
            const words = q.split(/\s+/);
            return index
                .filter((row) => words.every((word) => row.text.includes(word)))
                .sort((a, b) => Number(b.name === q) - Number(a.name === q))
                .slice(0, limit)
                .map((row) => row.place);
        },
    };
}
