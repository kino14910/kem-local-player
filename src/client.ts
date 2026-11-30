import Icon from './Icon.svelte';
import PlayerMain from './PlayerMain.svelte';
import PlayerFooter from './PlayerFooter.svelte';
import { useDesktop, type DesktopContext } from './sdk/desktop.ts';
import {
  toggle,
  next,
  previous,
  disposePlayer,
} from './player-store.ts';
import { playerService } from './core/player-service.ts';
import { createPlayerApi, registerPlayerApi } from './services/player-api.ts';
import { createLyricsService, registerLyricsService } from './services/lyrics-service.ts';
import {
  createLibrarySourceApi,
  registerLibrarySourceService,
} from './services/library-source-api.ts';
import tailwindStyles from './tailwind.css?inline';

interface ClientContext extends DesktopContext {
  provide(name: string, value: unknown): unknown;
  get?(name: string, strict?: boolean): unknown;
  navRail: {
    add(item: { id: string; label: string; icon?: typeof Icon; view: unknown }): () => Promise<void>;
  };
  surfaces: {
    register(name: 'footer', id: string, component: unknown): () => Promise<void>;
  };
}

export default {
  inject: ['navRail', 'surfaces'],
  async apply(ctx: ClientContext) {
    const style = document.createElement('style');
    style.dataset.plugin = 'kem-local-player';
    style.textContent = tailwindStyles;
    document.head.append(style);

    ctx.effect(() => () => style.remove());

    // Both contributions import the same store module, so the page and the
    // footer read and write one live PlayerState inside this bundle.
    const removeNav = ctx.navRail.add({
      id: 'local-player',
      label: '本地播放器',
      icon: Icon,
      view: PlayerMain,
    });
    const removeFooter = ctx.surfaces.register('footer', 'local-player', PlayerFooter);
    ctx.effect(() => async () => {
      await Promise.all([removeNav(), removeFooter(), disposePlayer()]);
    });

    const desktop = await useDesktop(ctx, (id) => {
      if (id === 'toggle') void toggle();
      if (id === 'next') void next();
      if (id === 'previous') void previous();
    });
    await desktop.menu([
      { id: 'previous', label: '上一首' },
      { id: 'toggle', label: '播放 / 暂停' },
      { id: 'next', label: '下一首' },
    ]);

    // The desktop scope stays open for the tray menu only. The lyric overlay
    // belongs to `local-lyrics`, which owns its own caption scope.
    // Published last so that Cordis tears them down first on unload, in reverse
    // order: librarySource → lyrics → player. Consumers lose the APIs before
    // the player state and media are disposed.
    const playerApi = createPlayerApi(playerService);
    registerPlayerApi(ctx, playerApi);

    // No provider is registered here: parsing and lyrics UI belong to the
    // independent `local-lyrics` plugin. `lyrics` stays as the shared service.
    registerLyricsService(ctx, createLyricsService({ player: playerApi.api }));

    registerLibrarySourceService(
      ctx,
      createLibrarySourceApi({
        resolve: (trackId, kind) => playerService.resolveSourceBlob(trackId, kind),
      }),
    );
  },
};
