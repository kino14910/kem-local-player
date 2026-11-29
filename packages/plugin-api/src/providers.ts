import type { JsonValue, Subscription } from './common.ts';
import type {
  ArtworkRef,
  PlayerTrack,
} from './player.ts';

export interface TrackSourceHandle {
  readonly id: string;
  readonly kind: 'audio' | 'lyrics-sidecar';
}

export interface TrackSourceReader {
  size(): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
}

export interface LibrarySourceApi {
  open(handle: TrackSourceHandle): Promise<TrackSourceReader>;
}

export interface LyricWord {
  readonly at: number;
  readonly end: number;
  readonly text: string;
}

export interface LyricLine {
  readonly at: number;
  readonly end?: number;
  readonly text: string;
  readonly words?: readonly LyricWord[];
}

export interface LyricsDocument {
  readonly version: 1;
  readonly lines: readonly LyricLine[];
  readonly offsetSeconds: number;
  readonly language?: string;
  readonly sourceId?: string;
}

export interface LyricsProvider {
  readonly id: string;
  readonly priority: number;
  get(input: {
    readonly track: PlayerTrack;
    readonly source?: TrackSourceHandle;
  }): Promise<LyricsDocument | null>;
}

export interface LyricsService {
  register(provider: LyricsProvider): () => void;
  getForTrack(input: {
    readonly trackId: string;
  }): Promise<LyricsDocument | null>;
}

export interface TrackMetadataPatch {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly duration?: number;
  readonly trackNumber?: number;
  readonly discNumber?: number;
  readonly year?: number;
  readonly artwork?: ArtworkRef;
}

export interface MetadataProvider {
  readonly id: string;
  readonly priority: number;
  resolve(input: {
    readonly track: PlayerTrack;
    readonly source: TrackSourceHandle;
  }): Promise<TrackMetadataPatch | null>;
}

export interface MetadataService {
  register(provider: MetadataProvider): () => void;
  get(input: {
    readonly trackId: string;
  }): Promise<TrackMetadataPatch>;
}

export interface DesktopLyricsModel {
  readonly sessionId: string;
  readonly track: PlayerTrack | null;
  readonly state: import('./player.ts').PlaybackState;
  readonly position: number;
  readonly duration: number;
  readonly document: LyricsDocument | null;
  readonly activeLineIndex: number;
}

export interface DesktopLyricsApi {
  open(input: { readonly id: string }): Promise<string>;
  render(scope: string, model: DesktopLyricsModel): Promise<void>;
  close(scope: string): Promise<void>;
}

export interface PluginManifestExtensions {
  requires?: readonly {
    id: string;
    version: string;
    optional?: boolean;
  }[];
  capabilities?: readonly string[];
  settingsVersion?: number;
  contributions?: {
    settings?: readonly import('./settings.ts').SettingDescriptor[];
    desktopLyrics?: {
      id: string;
      title?: string;
    };
  };
}

export type SettingsSubscription = Subscription<
  Readonly<Record<string, JsonValue>>
>;
