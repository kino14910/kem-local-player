interface SettingDescriptorBase<T> {
  id: string;
  label: string;
  description?: string;
  default: T;
  secret?: boolean;
}

export type SettingDescriptor =
  | (SettingDescriptorBase<boolean> & { kind: 'boolean' })
  | (SettingDescriptorBase<number> & {
      kind: 'number';
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
    })
  | (SettingDescriptorBase<string> & {
      kind: 'string';
      maxLength?: number;
      placeholder?: string;
    })
  | (SettingDescriptorBase<string> & {
      kind: 'select';
      options: readonly {
        value: string;
        label: string;
      }[];
    })
  | (SettingDescriptorBase<string> & { kind: 'color' });

export interface SettingsApi {
  readonly schemaVersion: number;
  get(): Promise<Readonly<Record<string, import('./common.ts').JsonValue>>>;
  set(
    patch: Readonly<Record<string, import('./common.ts').JsonValue>>,
  ): Promise<void>;
  subscribe(
    listener: (
      value: Readonly<Record<string, import('./common.ts').JsonValue>>,
    ) => void,
  ): import('./common.ts').Subscription<
    Readonly<Record<string, import('./common.ts').JsonValue>>
  >;
}
