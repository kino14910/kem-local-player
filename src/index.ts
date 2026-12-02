import type { ClientServices, ClientSnapshot } from '@kem/client-api';
import type { Component } from 'svelte';
import {
  createDesktopMediaSession,
  createFooterActions,
  createLibrarySourceApi,
  createLibrarySync,
  createLyricsService,
  createPlayerApi,
  createPlayerStore,
  createShortcutSignal,
  createTrackFiles,
  FOOTER_ACTIONS_SERVICE_NAME,
  Icon,
  PlayerFooter,
  PlayerMain,
  PlayerScope,
  PlayerService,
  readShortcutSignal,
  registerLibrarySourceService,
  registerLyricsService,
  registerPlayerApi,
  registerService,
  type PlayerViewScope,
  type ServiceHost,
} from './client';
import styles from './client/assets/index.css?inline';

interface ClientContext
  extends Pick<
      ClientServices,
      'navRail' | 'surfaces' | 'mediaSession' | 'runtimeSnapshot' | 'desktop'
    >,
    ServiceHost {
  effect(setup: () => () => void | Promise<void>): unknown;
}

type ViewProps = { snapshot: ClientSnapshot | null };

function bindPlayerView(view: Component<ViewProps>, scope: PlayerViewScope): Component<ViewProps> {
  return (anchor, props) => PlayerScope(anchor, {
    scope,
    view,
    get snapshot() { return props.snapshot; },
  });
}

export default {
  inject: ['navRail', 'surfaces', 'mediaSession', 'runtimeSnapshot', 'desktop'],
  apply(ctx: ClientContext) {
    const service = new PlayerService();
    const trackFiles = createTrackFiles(ctx.desktop);
    const librarySync = createLibrarySync(ctx.desktop);
    ctx.effect(() => () => service.dispose());
    const shortcutSignal = createShortcutSignal(service);
    ctx.effect(() => {
      shortcutSignal.apply(readShortcutSignal(ctx.runtimeSnapshot.get()));
      const stop = ctx.runtimeSnapshot.subscribe((snapshot) => {
        shortcutSignal.apply(readShortcutSignal(snapshot));
      });
      return () => {
        stop();
        shortcutSignal.dispose();
      };
    });
    ctx.effect(() => {
      const style = document.createElement('style');
      style.dataset.plugin = 'kem-local-player';
      style.textContent = styles;
      document.head.append(style);
      return () => style.remove();
    });

    const playerApi = createPlayerApi(service);
    registerPlayerApi(ctx, playerApi);
    const footerActions = createFooterActions();
    registerService(ctx, FOOTER_ACTIONS_SERVICE_NAME, footerActions);
    registerLyricsService(ctx, createLyricsService({ player: playerApi.api }));
    registerLibrarySourceService(
      ctx,
      createLibrarySourceApi({
        resolve: (trackId, kind) => service.resolveSourceBlob(trackId, kind),
      }),
    );

    const scope = {
      player: createPlayerStore(service),
      service,
      footerActions,
      trackFiles,
      librarySync,
    } satisfies PlayerViewScope;
    ctx.navRail.add({
      id: 'local-player',
      label: '本地播放器',
      icon: Icon,
      view: bindPlayerView((anchor) => PlayerMain(anchor, {}), scope),
    });
    ctx.surfaces.register('footer', 'local-player', bindPlayerView(PlayerFooter, scope));

    const session = createDesktopMediaSession(playerApi.api);
    try {
      ctx.mediaSession.registerPlayer(session);
    } catch (error) {
      // A refused registration never transfers ownership to the host.
      session.dispose?.();
      throw error;
    }
  },
};
