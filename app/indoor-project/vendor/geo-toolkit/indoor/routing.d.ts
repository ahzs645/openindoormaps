import { type IndoorLink, type IndoorPolicy, type IndoorPreferences, type IndoorPoint2 } from './accessibility.js';
export interface IndoorStop {
    key: string;
    /** These are alternate arrivals, never links through the room. */
    entries: readonly {
        vertex: number;
        door?: string;
    }[];
}
export interface IndoorNetwork {
    vertices: readonly IndoorPoint2[];
    links: readonly IndoorLink[];
    stops: readonly IndoorStop[];
    /** Optional reference point used to report isolated floor sections. */
    reference?: number;
}
export interface IndoorWalk {
    vertices: number[];
    links: number[];
    metres: number;
    /** This route is disconnected from the optional site reference under the selected filters. */
    local: boolean;
    /** The path itself crosses an unconfirmed connector. */
    usesUncertainConnector: boolean;
    /** The path is confirmed but reaching its section from the site reference needs an unconfirmed connector. */
    referenceViaUncertainConnector: boolean;
}
/** A reusable, bidirectional public network. No graph edges are inferred from geometry. */
export declare function createIndoorRouter(network: IndoorNetwork, policy: IndoorPolicy): (from: string, to: string, preferences: IndoorPreferences) => IndoorWalk | null;
