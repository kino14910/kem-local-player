import type { RuntimeSnapshot } from '../shared/protocol.ts';

export const fadeSettingKey = 'local-player.fade';

export function readFadeEnabled(snapshot: RuntimeSnapshot | null): boolean {
  const value = snapshot?.plugins
    .find((plugin) => plugin.id === 'local-player')
    ?.settings?.[fadeSettingKey];
  return typeof value === 'boolean' ? value : true;
}
