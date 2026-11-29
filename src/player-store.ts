import { playerService } from './core/player-service.ts';
import type { Lyric } from './core/sylt.ts';
import type { PlayerState, Track } from './core/player-service.ts';

export type { Lyric, PlayerState, Track };

export const player = {
  subscribe(listener: (state: PlayerState) => void) {
    return playerService.subscribe(listener);
  },
  set(value: PlayerState) {
    playerService.setState(value);
  },
  update(updater: (state: PlayerState) => PlayerState) {
    playerService.setState(updater({ ...playerService.getState() }));
  },
};

export function disposePlayer() {
  return playerService.dispose();
}

export function observeHostBoot(bootId: string | undefined) {
  return playerService.observeHostBoot(bootId);
}

export function selectFolder(files: FileList | File[]) {
  return playerService.selectFolder(files);
}

export function playAt(index: number) {
  return playerService.playAt(index);
}

export function playAlbum(indices: readonly number[]) {
  return playerService.playAlbum(indices);
}

export function toggle() {
  return playerService.toggle();
}

export function play() {
  return playerService.play();
}

export function pause() {
  return playerService.pause();
}

export function stop() {
  return playerService.stop();
}

export function next() {
  return playerService.next();
}

export function previous() {
  return playerService.previous();
}

export function seek(seconds: number) {
  return playerService.seek(seconds);
}

export function setVolume(volume: number) {
  playerService.setVolume(volume);
}

export function setMuted(muted: boolean) {
  playerService.setMuted(muted);
}

export function setFadeEnabled(enabled: boolean) {
  playerService.setFadeEnabled(enabled);
}

export function currentLyric() {
  return playerService.currentLyric();
}
