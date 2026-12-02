/**
 * Public surface of the local-player client (renderer) layer.
 *
 * Layering, outermost first — an import may only point downwards:
 *   index.ts (entry)   →  client/*
 *   features/*         →  components/ui, state, core, utils, shared
 *   state              →  services, core
 *   services           →  core, utils, shared
 *   core               →  core/audio, shared
 *   components/ui      →  (leaf)
 *   utils              →  shared
 *
 * `shared/` is the only tree the Host also compiles; keep it runtime-free.
 */

// Views mounted by the entry
export { default as Icon } from './components/ui/Icon.svelte';
export { default as PlayerMain } from './features/library/PlayerMain.svelte';
export { default as PlayerFooter } from './features/player/PlayerFooter.svelte';
export { default as PlayerScope } from './state/PlayerScope.svelte';

// View scope
export { createPlayerStore } from './state/player-store.ts';
export type { PlayerViewScope } from './state/player-store.ts';

// Playback core
export { PlayerService } from './core/player-service.ts';

// Published services and host adapters
export { createPlayerApi, registerPlayerApi } from './services/player-api.ts';
export {
  createLibrarySourceApi,
  registerLibrarySourceService,
} from './services/library-source-api.ts';
export { createLyricsService, registerLyricsService } from './services/lyrics-service.ts';
export {
  createFooterActions,
  FOOTER_ACTIONS_SERVICE_NAME,
} from './services/footer-actions.ts';
export { createLibrarySync } from './services/library-sync.ts';
export { createShortcutSignal } from './services/shortcut-signal.ts';
export { createTrackFiles } from './services/track-files.ts';
export { createDesktopMediaSession } from './services/desktop-media.ts';
export { registerService } from './services/register-service.ts';
export type { ServiceHost } from './services/register-service.ts';

// Host settings projection
export { readShortcutSignal } from './utils/settings.ts';
