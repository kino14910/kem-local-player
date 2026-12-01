export type TrackStatus = 'available' | 'missing' | 'error';

export interface TrackSummary {
  id: number;
  name: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  status: TrackStatus;
}

export interface TrackDetail extends TrackSummary {
  cover?: {
    mime: string;
    data: string;
  };
}

export type ImportPhase =
  | 'scanning'
  | 'metadata'
  | 'writing'
  | 'finalizing'
  | 'done'
  | 'cancelled';

export interface ImportProgress {
  jobId: string;
  phase: ImportPhase;
  processed: number;
  total: number;
  warningCount: number;
}

export interface ImportWarning {
  path: string;
  message: string;
}

export interface ImportResult {
  sourceId: number;
  added: number;
  updated: number;
  unchanged: number;
  missing: number;
  warnings: ImportWarning[];
}

export interface ImportJob {
  id: string;
  sourceId: number | null;
  promise: Promise<ImportResult>;
}

export interface PlayerSettings {
  volume: number;
  fadeEnabled: boolean;
  unmuteVolume: number;
}

export interface LibraryService {
  listTracks(): Promise<TrackSummary[]>;
  getTrack(id: number): Promise<TrackDetail | null>;
  /** Removes rows for absolute paths whose files were moved to the OS trash. */
  removeTracksByPaths(paths: readonly string[]): Promise<number>;
  addSource(rootPath: string): Promise<ImportJob>;
  cancelImport(jobId: string): Promise<void>;
  onProgress(listener: (progress: ImportProgress) => void): () => void;
  getSettings(): Promise<PlayerSettings>;
  updateSettings(patch: Partial<PlayerSettings>): Promise<PlayerSettings>;
}
