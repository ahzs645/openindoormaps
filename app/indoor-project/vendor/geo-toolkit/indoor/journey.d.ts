/** An explicit gate connects an indoor stop to an outdoor stop. These
 * functions never infer an entrance by snapping to the nearest path. */
export interface IndoorApproach<S, L> {
    stop: S;
    metres: number;
    entrance?: string;
    leg?: L;
}
export interface JourneyPart<W> {
    walk: W;
    metres: number;
    /** Lower numbers take precedence over shorter distances. */
    priority: number;
}
export declare function selectIndoorJourney<S, L, W>(starts: readonly IndoorApproach<S, L>[], ends: readonly IndoorApproach<S, L>[], connect: (a: S, b: S, hasEntrance: boolean) => JourneyPart<W> | null): {
    start: IndoorApproach<S, L>;
    end: IndoorApproach<S, L>;
    walk: W;
    metres: number;
    priority: number;
} | undefined;
