/** A bidirectional path. Only shared vertex IDs are junctions. */
export interface OutdoorEdge {
    id: string;
    from: string;
    to: string;
    lengthMetres: number;
}
export type OutdoorAccess = 'public' | 'provisional' | 'closed';
export interface OutdoorStop {
    node: string;
    /** An interior point, measured as a fraction from the edge's first vertex.
     * Use a fresh node ID, distinct from all graph vertices. */
    split?: {
        edge: Pick<OutdoorEdge, 'id'>;
        t: number;
    };
}
export interface OutdoorOptions<E> {
    includeProvisional?: boolean;
    closed?: ReadonlySet<string>;
    /** Parameters always follow the source edge, independent of walking direction. */
    allowSegment?: (edge: E, low: number, high: number) => boolean;
}
export interface OutdoorLink<E> {
    edge: E;
    to: string;
    metres: number;
    provisional: boolean;
}
/** Shortest walk in metres. The host explicitly classifies access and owns
 * coordinates, point snapping, instructions and any local restrictions. */
export declare function createOutdoorRouter<E extends OutdoorEdge>(edges: readonly E[], access: (edge: E) => OutdoorAccess): (start: OutdoorStop, end: OutdoorStop, options?: OutdoorOptions<E>) => {
    metres: number;
    links: OutdoorLink<E>[];
} | null;
