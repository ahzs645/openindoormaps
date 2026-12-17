/** A schematic in page points. Sheet coordinates are never navigation vertices. */
export type GuidePoint = readonly [number, number];
export interface GuideEntry {
    id: string;
    kind: 'building' | 'place' | 'theatre';
    code: string;
    lines: readonly string[];
    point: GuidePoint;
    row: GuidePoint;
    dark?: boolean;
}
type SymbolKind = 'lift' | 'entry' | 'payment' | 'food';
type PathRole = 'road' | 'leader' | 'inset' | 'block' | 'room' | 'link' | 'arrow' | 'direction';
export interface IndoorGuide {
    width: number;
    height: number;
    title: readonly string[];
    heading: GuidePoint;
    eyebrow: string;
    credit: string;
    numberSize: number;
    entries: readonly GuideEntry[];
    paths: readonly {
        role: PathRole;
        d: string;
        id?: string;
    }[];
    captions: readonly {
        text: string;
        point: GuidePoint;
        angle?: number;
        size: number;
        tone: 'ink' | 'white' | 'gold' | 'road';
    }[];
    symbols: readonly {
        kind: SymbolKind;
        point: GuidePoint;
        size: number;
    }[];
    legend: readonly {
        kind: SymbolKind;
        point: GuidePoint;
        text: string;
    }[];
}
export interface GuideOptions {
    /** Omitting these options produces a standalone, printable vector sheet. */
    interactive?: boolean;
    selected?: string;
    /** Crop to the diagram and omit the printed lists. */
    frame?: readonly [number, number, number, number];
    /** Turn the diagram counterclockwise in a portrait frame, keeping its keys upright. */
    portrait?: boolean;
}
/** Draw a directory or site plan. Only static geometry, plain text and known paint roles are accepted. */
export declare function renderIndoorGuide(sheet: IndoorGuide, options?: GuideOptions): string;
export {};
