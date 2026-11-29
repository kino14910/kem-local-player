import type { PlayerApi } from '../../packages/plugin-api/src/index.ts';
import { PlayerService, playerService } from '../core/player-service.ts';

export function createPlayerApi(service: PlayerService): PlayerApi {
  return {
    version: 1,
    getCapabilities: async () => service.getCapabilities(),
    getSnapshot: async () => service.getSnapshot(),
    getCurrentTrack: async () => service.getCurrentTrack(),
    getPlaybackState: async () => service.getPlaybackState(),
    getProgress: async () => service.getProgress(),
    getClock: async () => service.getClock(),
    getVolume: async () => service.getVolume(),
    play: async (input) => service.play(input),
    pause: async () => service.pause(),
    stop: async () => service.stop(),
    next: async () => service.next(),
    previous: async () => service.previous(),
    seek: async (input) => service.seek(input.seconds),
    setVolume: async (input) => service.setVolume(input),
    subscribe: (input) => service.subscribeEvents(input),
    queue: {
      get: async (input) => service.queue.get(input),
      play: async (input) => service.queue.play(input),
      add: async (input) => service.queue.add(input),
      remove: async (input) => service.queue.remove(input),
      move: async (input) => service.queue.move(input),
      clear: async (input) => service.queue.clear(input),
    },
  };
}

export const playerApi = createPlayerApi(playerService);
