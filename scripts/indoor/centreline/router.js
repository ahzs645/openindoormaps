// Directed evidence was checked in both directions before compacting each link.
// Only vertex IDs determine continuity. Display coordinates never join two runs.
function hallwayRouter(data) {
  const prior = oneGraph(
    {
      ...data,
      ...data.previous,
      places: data.places.map((p) => {
        let a = p.slice();
        a[5] = p[4];
        return a;
      }),
    },
    false,
  );
  const next = oneGraph(data, true);
  return {
    route: (i, j, modern = true) => (modern ? next : prior).route(i, j),
    search: (i, modern = true, target = -1) =>
      (modern ? next : prior).search(i, true, target),
  };
}
function oneGraph(data, revised) {
  const { coords, links, places } = data;
  const adj = coords.map(() => []);
  links.forEach(([a, b], i) => {
    adj[a].push([b, i]);
    adj[b].push([a, i]);
  });
  function search(source, modern = true, target = -1) {
    const dist = new Float64Array(adj.length).fill(Infinity);
    const via = new Int32Array(adj.length).fill(-1);
    if (source < 0) return { dist, via };
    const heap = [[0, source]];
    dist[source] = 0;
    while (heap.length) {
      const [d, i] = heap[0],
        last = heap.pop();
      if (i === target) break;
      if (heap.length) {
        let j = 0;
        while (2 * j + 1 < heap.length) {
          let k = 2 * j + 1;
          if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++;
          if (heap[k][0] >= last[0]) break;
          heap[j] = heap[k];
          j = k;
        }
        heap[j] = last;
      }
      if (d !== dist[i]) continue;
      for (const [v, id] of adj[i]) {
        const l = links[id];

        const score = d + l[4];
        if (score >= dist[v]) continue;
        dist[v] = score;
        via[v] = id;
        let k = heap.length;
        while (k > 0) {
          const j = (k - 1) >> 1;
          if (heap[j][0] <= score) break;
          heap[k] = heap[j];
          k = j;
        }
        heap[k] = [score, v];
      }
    }
    return { dist, via };
  }
  function route(source, destination, modern = true) {
    const start = places[source][modern ? 5 : 4],
      end = places[destination][modern ? 5 : 4];
    if (start < 0 || end < 0 || source === destination) return null;
    const { dist, via } = search(start, modern, end);
    if (!Number.isFinite(dist[end])) return null;
    const edges = [];
    for (let v = end; v !== start; ) {
      const id = via[v],
        l = links[id],
        u = l[0] === v ? l[1] : l[0];
      if (edges.length >= coords.length)
        throw Error("Invalid predecessor chain");
      edges.push({ id, u, v });
      v = u;
    }
    edges.reverse();
    const legs = [];
    const legAt = (id) => ({
      floor: coords[id][2],
      start: id,
      end: id,
      walk: 0,
      doors: 0,
      parts: [],
    });
    let leg = legAt(start);
    legs.push(leg);
    for (const { id, u, v } of edges) {
      const link = links[id];
      if (coords[u][2] !== coords[v][2]) {
        leg.transfer = {
          name: link[6] || "Change level",
          from: u,
          to: v,
          distance: link[4],
          level: coords[v][2],
        };
        leg = legAt(v);
        legs.push(leg);
        continue;
      }
      if (link[2] === "door") leg.doors++;
      const mid = link[0] === u ? link[5] : link[5].slice().reverse();
      leg.parts.push({
        id,
        points: [coords[u], ...mid, coords[v]],
        added: revised && link[3] > 0,
      });
      leg.walk += link[4];
      leg.end = v;
    }
    return {
      distance: dist[end],
      start,
      end,
      edges,
      legs,
      added: revised ? edges.filter((e) => links[e.id][3]).length : 0,
    };
  }
  return { route, search };
}
