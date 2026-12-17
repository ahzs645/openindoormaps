export interface IndoorPlace<Floor extends string = string> {
    key: string;
    name: string;
    floor: Floor;
    description: string;
    building?: string;
    /** X/Z in the local scene's coordinate frame. */
    local: [number, number];
}
export interface IndoorDirectory<P extends IndoorPlace = IndoorPlace> {
    count: number;
    get(key: string): P | undefined;
    pick(number: string, floor: P['floor']): P | undefined;
    search(query: string, limit?: number): P[];
}
export interface DirectoryOptions<P extends IndoorPlace> {
    label?: (place: P) => string;
    /** Source-approved destination when several records share a drawing label. */
    targets?: readonly {
        floor: string;
        number: string;
        key: string;
    }[];
    /** Optional native ranked search. Only registered keys can appear. */
    rank?: (query: string, limit: number) => readonly string[];
}
export declare function createIndoorDirectory<P extends IndoorPlace>(places: readonly P[], options?: DirectoryOptions<P>): IndoorDirectory<P>;
