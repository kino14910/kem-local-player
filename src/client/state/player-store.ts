import { createContext } from 'svelte';
import type { Readable } from 'svelte/store';
import type { PlayerService, PlayerState } from '../core/player-service.ts';
import type { FooterActionsRuntime } from '../services/footer-actions.ts';
import type { LibrarySyncRuntime } from '../services/library-sync.ts';
import type { TrackFilesRuntime } from '../services/track-files.ts';

export type {
  DirectoryImportResult,
  MusicDirectory,
  MusicDirectoryStatus,
  PlayerState,
  QueueEntry,
  Track,
} from '../core/player-service.ts';

export function createPlayerStore(service: PlayerService): Readable<PlayerState> {
  return { subscribe: service.subscribe.bind(service) };
}

export interface PlayerViewScope {
  player: Readable<PlayerState>;
  service: PlayerService;
  footerActions: Pick<FooterActionsRuntime, 'subscribe'>;
  trackFiles: TrackFilesRuntime;
  librarySync: LibrarySyncRuntime;
}

export const [getPlayerScope, setPlayerScope] = createContext<PlayerViewScope>();
