/**
 * Quadsort Deck SDK — Interactive Dev Workbench UI (`dev-ui.ts`)
 *
 * Self-contained 3-tab developer workbench served at `/` by `quadsort-deck dev`:
 *  1. Cards        — Live iframe host for `models/**` fed either directly from the
 *                    deck's real `algorithm.ts` Web Worker + SQLite DB OR from
 *                    editable per-model Test Data JSON, with 3D flip, drag-out
 *                    physics, side-by-side inspection, and live review execution.
 *  2. Dashboard    — Live iframe host for `settings/` backed by real SQLite or Mock SQL.
 *  3. Host & Theme — Live shared stylesheet editor (presets, 12 tokens, radius, CSS)
 *                    and configurable host/bridge parameters (volume, haptics, SQL
 *                    backend, queue limit, latency, deck state, SQL mock rules, viewport).
 * Plus a docked real-time Bridge Event Console (Cards, Dashboard, Worker, Errors).
 */
export declare function renderWorkbenchHtml(): string;
//# sourceMappingURL=dev-ui.d.ts.map