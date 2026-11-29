import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLibraryDatabase } from './database/connection.ts';
import { LibraryRepository } from './database/repository.ts';
import { LocalLibraryService } from './library/service.ts';
import type { LibraryService } from '../src/shared/library-protocol.ts';

export interface LocalPlayerHostConfig {
  dataDir?: string;
  batchSize?: number;
  metadataConcurrency?: number;
}

interface HostContext {
  baseUrl?: string;
  effect(setup: () => (() => void) | Promise<() => void>): unknown;
  provide(name: string, service: unknown): unknown;
}

function dataDirectory(ctx: HostContext, config: LocalPlayerHostConfig): string {
  if (config.dataDir) return resolve(config.dataDir);
  if (ctx.baseUrl?.startsWith('file:')) {
    return join(dirname(fileURLToPath(ctx.baseUrl)), 'local-player');
  }
  throw new Error('KEM Host baseUrl is unavailable; configure local-player.dataDir');
}

export function createLocalPlayerHostPlugin() {
  return {
    apply(ctx: HostContext, config: LocalPlayerHostConfig = {}) {
      const directory = dataDirectory(ctx, config);
      const db = openLibraryDatabase(join(directory, 'library.sqlite3'));
      const service = new LocalLibraryService(new LibraryRepository(db), {
        batchSize: config.batchSize,
        metadataConcurrency: config.metadataConcurrency,
      });
      const facade: LibraryService = {
        listTracks: () => service.listTracks(),
        getTrack: (id) => service.getTrack(id),
        addSource: (rootPath) => service.addSource(rootPath),
        cancelImport: (jobId) => service.cancelImport(jobId),
        onProgress: (listener) => service.onProgress(listener),
        getSettings: () => service.getSettings(),
        updateSettings: (patch) => service.updateSettings(patch),
      };
      ctx.provide('localPlayerLibrary', facade);
      ctx.effect(() => async () => {
        await service.close();
        db.close();
      });
    },
  };
}

export default createLocalPlayerHostPlugin();
