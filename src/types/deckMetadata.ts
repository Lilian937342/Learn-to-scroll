export interface DeckMetadata {
  id?: string;
  name: string;
  description: string;
  version: string;
  baseState: Record<string, unknown>;
}

export type DeckMetadataParseResult =
  | { valid: true; metadata: DeckMetadata }
  | { valid: false; errors: string[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates and normalizes a deck's `metadata.json` payload.
 * Expected fields:
 * - `name`: non-empty string
 * - `description`: string
 * - `version`: non-empty string or number (normalized to string)
 * - `baseState` (or `state` / `base_state`): JSON object used as initial DB `stateJson`
 * - `id` (optional): string slug override
 */
export function parseDeckMetadataJson(rawText: string): DeckMetadataParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return {
      valid: false,
      errors: [`Invalid "metadata.json": ${detail}`],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      valid: false,
      errors: ['"metadata.json" must contain a JSON object.'],
    };
  }

  const errors: string[] = [];

  const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
  if (!name) {
    errors.push('"metadata.json" must include a non-empty string "name".');
  }

  if (typeof parsed.description !== 'string') {
    errors.push('"metadata.json" must include a string "description".');
  }
  const description = typeof parsed.description === 'string' ? parsed.description.trim() : '';

  let version = '';
  if (typeof parsed.version === 'string' && parsed.version.trim()) {
    version = parsed.version.trim();
  } else if (typeof parsed.version === 'number' && Number.isFinite(parsed.version)) {
    version = String(parsed.version);
  } else {
    errors.push('"metadata.json" must include a non-empty "version" (e.g. "1.0.0").');
  }

  const stateCandidate =
    'baseState' in parsed
      ? parsed.baseState
      : 'base_state' in parsed
        ? parsed.base_state
        : 'state' in parsed
          ? parsed.state
          : undefined;

  if (!isPlainObject(stateCandidate)) {
    errors.push(
      '"metadata.json" must include a JSON object "baseState" (or "state") for the initial database state.',
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const id =
    typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : undefined;

  return {
    valid: true,
    metadata: {
      id,
      name,
      description,
      version,
      baseState: stateCandidate as Record<string, unknown>,
    },
  };
}
