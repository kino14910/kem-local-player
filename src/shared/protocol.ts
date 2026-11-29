export type PluginSettingValue = string | number | boolean;

/**
 * The fields a client contribution receives from KEM's RuntimeSnapshot.
 * The Host stamps every snapshot with a bootId and a monotonic revision.
 * A plugin reads its effective settings from its own entry under `plugins`.
 */
export interface RuntimeSnapshot {
  bootId: string;
  revision: number;
  plugins: {
    id: string;
    settings?: Record<string, PluginSettingValue>;
  }[];
}
