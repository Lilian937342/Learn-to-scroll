/**
 * Quadsort Deck SDK — Metadata Schema & Validation
 *
 * Matches Quadsort's exact `metadata.json` contract enforced during `.zip` import.
 * Pure JS/TS with zero Node.js built-ins so it can be imported safely anywhere.
 */
export interface DeckMetadata {
    id?: string;
    name: string;
    description: string;
    version: string;
    baseState: Record<string, unknown>;
}
export type DeckMetadataParseResult = {
    valid: true;
    metadata: DeckMetadata;
} | {
    valid: false;
    errors: string[];
};
/**
 * Validates and normalizes a deck's `metadata.json` payload.
 * Mirrors Quadsort's runtime importer rules 1-to-1:
 * - `name`: non-empty string
 * - `description`: string (may be empty)
 * - `version`: non-empty string or finite number (normalized to string)
 * - `baseState` (or `base_state` / `state`): plain JSON object
 * - `id` (optional): non-empty string slug
 */
export declare function parseDeckMetadataJson(rawText: string): DeckMetadataParseResult;
//# sourceMappingURL=metadata.d.ts.map