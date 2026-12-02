import type { ClientSnapshot as RuntimeSnapshot } from '@kem/client-api';
import { SHORTCUT_SIGNAL_KEY } from '../../shared/shortcut-signal.ts';

export const fadeSettingKey = 'local-player.fade';
export const autoPlayOnImportSettingKey = 'local-player.autoPlayOnImport';
export const shortcutSignalSettingKey = SHORTCUT_SIGNAL_KEY;

/**
 * KEM owns the settings store: the Host persists declared configuration and
 * stamps the effective values onto every RuntimeSnapshot. A missing, mistyped
 * or unreadable entry must never throw, so each key falls back explicitly.
 */
function readBooleanSetting(
  snapshot: RuntimeSnapshot | null,
  key: string,
  fallback: boolean,
): boolean {
  try {
    const value = snapshot?.plugins?.find((plugin) => plugin.id === 'local-player')
      ?.settings?.[key];
    return typeof value === 'boolean' ? value : fallback;
  } catch {
    return fallback;
  }
}

export function readFadeEnabled(snapshot: RuntimeSnapshot | null): boolean {
  return readBooleanSetting(snapshot, fadeSettingKey, true);
}

export function readAutoPlayOnImport(snapshot: RuntimeSnapshot | null): boolean {
  return readBooleanSetting(snapshot, autoPlayOnImportSettingKey, false);
}

/** Internal host-to-renderer shortcut command; never a user-facing switch. */
export function readShortcutSignal(snapshot: RuntimeSnapshot | null): string | undefined {
  try {
    const value = snapshot?.plugins?.find((plugin) => plugin.id === 'local-player')
      ?.settings?.[shortcutSignalSettingKey];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}
