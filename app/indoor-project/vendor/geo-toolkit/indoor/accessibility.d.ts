export type IndoorProfile = 'walk' | 'nosteps' | 'strict';
export type IndoorPoint2 = readonly [number, number];
export interface IndoorConnector {
    id: string;
    nativeId?: string;
    uncertain?: boolean;
    gradePercent?: number;
    gapMm?: number;
    widthMetres?: number;
}
export interface IndoorLink {
    from: number;
    to: number;
    metres: number;
    kind: 'walk' | 'door' | 'opening' | 'stairs' | 'local-steps' | 'ramp' | 'elevator' | 'sill' | 'escalator';
    /** Permission, staff and authoring-only links must never be marked public. */
    access: 'public' | 'closed';
    measuredOnly?: boolean;
    via?: readonly IndoorPoint2[];
    thresholdMm?: number;
    connector?: IndoorConnector;
    /** Both endpoint door IDs and any site-specific closure tags. */
    tags?: readonly string[];
    sourceIndex?: number;
}
export interface IndoorPolicy {
    strictExclusions: readonly string[];
    maxGradePercent: number;
    maxGapMm: number;
    minWidthMetres: number;
}
export interface IndoorPreferences {
    mode: IndoorProfile;
    closed?: readonly string[];
    avoidSills?: boolean;
    measured?: boolean;
}
export declare function indoorLinkFilter(policy: IndoorPolicy, preferences: IndoorPreferences, allowUncertain: boolean): (edge: IndoorLink) => boolean;
