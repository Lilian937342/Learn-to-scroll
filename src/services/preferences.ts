import { Preferences } from '@capacitor/preferences';

const PREFERENCES_GROUP = 'QuadsortPreferences';

let configured = false;

async function ensureConfigured(): Promise<void> {
  if (configured) return;
  configured = true;
  try {
    await Preferences.configure({ group: PREFERENCES_GROUP });
  } catch {
    // Fallback gracefully to the default Capacitor Preferences store if configure is unsupported.
  }
}

export async function getPreference<T>(key: string): Promise<T | null> {
  await ensureConfigured();
  const { value } = await Preferences.get({ key });
  if (value === null || value === undefined) return null;

  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

export async function setPreference<T>(key: string, value: T): Promise<void> {
  await ensureConfigured();
  await Preferences.set({
    key,
    value: JSON.stringify(value),
  });
}

export async function removePreference(key: string): Promise<void> {
  await ensureConfigured();
  await Preferences.remove({ key });
}

export async function listPreferenceKeys(): Promise<string[]> {
  await ensureConfigured();
  const { keys } = await Preferences.keys();
  return keys;
}
