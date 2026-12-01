import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLibraryDatabase } from './database/connection.ts';
import { LibraryRepository } from './database/repository.ts';
import { LocalLibraryService } from './library/service.ts';
import { registerLibrarySync } from './library-sync.ts';
import { registerPlayerShortcuts, type PlayerShortcutHost } from './shortcuts.ts';
import type { LibraryService } from '../src/shared/library-protocol.ts';

export interface LocalPlayerHostConfig {
  dataDir?: string;
  allowedRoots?: readonly string[];
  batchSize?: number;
  metadataConcurrency?: number;
}

interface HostContext extends PlayerShortcutHost {
  baseUrl?: string;
  effect(setup: () => () => void | Promise<void>): unknown;
  provide(name: string, service: unknown): unknown;
}

function dataDirectory(ctx: HostContext, config: LocalPlayerHostConfig): string {
  if (config.dataDir) return resolve(config.dataDir);
  if (ctx.baseUrl?.startsWith('file:')) {
    return join(dirname(fileURLToPath(ctx.baseUrl)), 'local-player');
  }
  throw new Error('KEM Host baseUrl is unavailable; configure local-player.dataDir');
}

const activeDatabases = new Set<string>();

export function createLocalPlayerHostPlugin() {
  return {
    async apply(ctx: HostContext, config: LocalPlayerHostConfig = {}) {
      const directory = dataDirectory(ctx, config);
      mkdirSync(directory, { recursive: true });
      const databasePath = join(realpathSync.native(directory), 'library.sqlite3');
      if (activeDatabases.has(databasePath)) throw new Error('Local player database is already active');
      activeDatabases.add(databasePath);

      let db: ReturnType<typeof openLibraryDatabase> | undefined;
      let service: LocalLibraryService | undefined;
      let closing: Promise<void> | undefined;
      const close = () => (closing ??= (async () => {
        try {
          await service?.close();
        } finally {
          try {
            db?.close();
          } finally {
            activeDatabases.delete(databasePath);
          }
        }
      })());

      try {
        db = openLibraryDatabase(databasePath);
        const library = new LocalLibraryService(new LibraryRepository(db), {
          allowedRoots: config.allowedRoots,
          batchSize: config.batchSize,
          metadataConcurrency: config.metadataConcurrency,
        });
        service = library;
        ctx.effect(() => close);
        const facade: LibraryService = {
          listTracks: () => library.listTracks(),
          getTrack: (id) => library.getTrack(id),
          removeTracksByPaths: (paths) => library.removeTracksByPaths(paths),
          addSource: (rootPath) => library.addSource(rootPath),
          cancelImport: (jobId) => library.cancelImport(jobId),
          onProgress: (listener) => library.onProgress(listener),
          getSettings: () => library.getSettings(),
          updateSettings: (patch) => library.updateSettings(patch),
        };
        ctx.provide('localPlayerLibrary', facade);
        registerPlayerShortcuts(ctx);
        registerLibrarySync(ctx, library);
      } catch (error) {
        await close();
        throw error;
      }
    },
  };
}

export default createLocalPlayerHostPlugin();
