export type AudioStage =
  | 'tone'
  | 'dynamics'
  | 'space'
  | 'protection';

export type AudioNodeKind =
  | 'gain'
  | 'biquad'
  | 'compressor'
  | 'convolver'
  | 'analyser'
  | 'worklet';

export type AudioParameterValue =
  | number
  | boolean
  | string
  | number[];

export type AudioParameterDescriptor =
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: 'number';
      readonly default: number;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
      readonly unit?: string;
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: 'boolean';
      readonly default: boolean;
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: 'enum';
      readonly default: string;
      readonly options: readonly {
        readonly value: string;
        readonly label: string;
      }[];
    }
  | {
      readonly key: string;
      readonly label: string;
      readonly kind: 'numberArray';
      readonly default: readonly number[];
      readonly min?: number;
      readonly max?: number;
    };

export interface WorkletParameterDescriptor {
  readonly name: string;
  readonly defaultValue: number;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly automationRate: 'k-rate' | 'a-rate';
}

export interface WorkletSpec {
  readonly moduleUrl: string;
  readonly processorName: string;
  readonly options?: import('./common.ts').JsonValue;
  readonly parameterDescriptors?: Readonly<
    Record<string, WorkletParameterDescriptor>
  >;
  readonly numberOfInputs: 1;
  readonly numberOfOutputs: 1;
  readonly outputChannelCount?: readonly number[];
}

interface AudioNodeSpecBase {
  readonly id: string;
  readonly parameters: Readonly<Record<string, AudioParameterValue>>;
}

export type AudioNodeSpec = AudioNodeSpecBase &
  (
    | {
        readonly kind: Exclude<AudioNodeKind, 'worklet'>;
        readonly worklet?: never;
      }
    | {
        readonly kind: 'worklet';
        readonly worklet: WorkletSpec;
      }
  );

interface AudioEffectSpecBase {
  readonly id: string;
  readonly label: string;
  readonly stage: AudioStage;
  readonly order: number;
  readonly parameterSchema: readonly AudioParameterDescriptor[];
  readonly initialParameters?: Readonly<
    Record<string, AudioParameterValue>
  >;
}

export type AudioEffectSpec = AudioEffectSpecBase &
  (
    | {
        readonly kind: 'eq' | 'compressor' | 'reverb' | 'limiter';
        readonly nodes?: never;
        readonly worklet?: never;
      }
    | {
        readonly kind: 'node-chain';
        readonly nodes: readonly AudioNodeSpec[];
        readonly worklet?: never;
      }
    | {
        readonly kind: 'worklet';
        readonly worklet: WorkletSpec;
        readonly nodes?: never;
      }
  );

export interface AudioEffectHandle {
  readonly id: string;
  readonly ownerActivationId: string;
  getParameters(): Promise<Readonly<Record<string, AudioParameterValue>>>;
  setParameters(
    patch: Readonly<Record<string, AudioParameterValue>>,
  ): Promise<void>;
  setEnabled(input: { readonly enabled: boolean }): Promise<void>;
  setBypassed(input: { readonly bypassed: boolean }): Promise<void>;
  dispose(): Promise<void>;
}

export interface AudioNodeHandle {
  readonly id: string;
  readonly effectId: string;
  getParameters(): Promise<Readonly<Record<string, AudioParameterValue>>>;
  setParameters(
    patch: Readonly<Record<string, AudioParameterValue>>,
  ): Promise<void>;
  dispose(): Promise<void>;
}

export type AudioContextStatus =
  | 'suspended'
  | 'running'
  | 'interrupted'
  | 'closed';

export interface AudioGraphEntry {
  readonly effectId: string;
  readonly ownerPluginId: string;
  readonly localId: string;
  readonly kind: AudioEffectSpec['kind'];
  readonly stage: AudioStage;
  readonly order: number;
  readonly enabled: boolean;
  readonly bypassed: boolean;
  readonly status: 'active' | 'disabled' | 'failed';
  readonly latencyMs?: number;
}

export interface AudioGraphSnapshot {
  readonly revision: number;
  readonly effects: readonly AudioGraphEntry[];
}

export interface AudioStatus {
  readonly contextState: AudioContextStatus;
  readonly sampleRate: number;
  readonly baseLatency?: number;
  readonly outputLatency?: number;
}

export type AudioAnalysisKind = 'spectrum' | 'waveform' | 'rms';

export type AudioAnalysisSpec = {
  readonly id: string;
  readonly label: string;
  readonly kind: AudioAnalysisKind;
  readonly fftSize: 512 | 1024 | 2048 | 4096;
  readonly smoothing?: number;
} & (
  | { readonly tap: 'output' }
  | { readonly tap: 'effect'; readonly effectId: string }
);

interface AudioAnalysisFrameBase {
  readonly sequence: number;
  readonly capturedAt: number;
  readonly sampleRate: number;
  readonly channels: number;
}

export type AudioAnalysisFrame =
  | (AudioAnalysisFrameBase & {
      readonly kind: 'spectrum';
      readonly bins: Float32Array;
      readonly minDb: number;
      readonly maxDb: number;
    })
  | (AudioAnalysisFrameBase & {
      readonly kind: 'waveform';
      readonly samples: Float32Array;
    })
  | (AudioAnalysisFrameBase & {
      readonly kind: 'rms';
      readonly value: number;
    });

export interface AudioAnalysisChannel {
  readonly id: string;
  readonly spec: AudioAnalysisSpec;
  dispose(): Promise<void>;
}

export interface AudioCapabilities {
  readonly effects: boolean;
  readonly nodes: boolean;
  readonly worklet: boolean;
  readonly analysis: boolean;
  readonly ownOrder: boolean;
}

export interface AudioApi {
  readonly version: 1;

  getCapabilities(): Promise<AudioCapabilities>;
  getStatus(): Promise<AudioStatus>;
  getGraph(): Promise<AudioGraphSnapshot>;

  readonly effects: {
    register(spec: AudioEffectSpec): Promise<AudioEffectHandle>;
  };

  readonly nodes: {
    register(input: {
      readonly effectId: string;
      readonly spec: AudioNodeSpec;
    }): Promise<AudioNodeHandle>;
  };

  setEffectOrder(input: {
    readonly effectId: string;
    readonly stage?: AudioStage;
    readonly order?: number;
  }): Promise<AudioGraphSnapshot>;

  readonly analysis: {
    register(spec: AudioAnalysisSpec): Promise<AudioAnalysisChannel>;
    subscribe(input: {
      readonly channelId: string;
      readonly listener: (frame: AudioAnalysisFrame) => void;
    }): import('./common.ts').Subscription<AudioAnalysisFrame>;
  };
}
