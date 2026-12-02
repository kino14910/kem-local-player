export class MediaSourceSession {
  readonly media: HTMLAudioElement;
  readonly source: MediaElementAudioSourceNode;

  private released = false;

  constructor(media: HTMLAudioElement, source: MediaElementAudioSourceNode) {
    this.media = media;
    this.source = source;
    media.volume = 1;
    media.muted = false;
    media.preload = 'metadata';
  }

  load(url: string) {
    this.media.pause();
    this.media.removeAttribute('src');
    this.released = false;
    this.media.src = url;
    this.media.load();
  }

  release() {
    if (this.released) return;
    this.released = true;
    this.media.pause();
    this.media.removeAttribute('src');
    this.media.load();
  }

  resume() {
    this.released = false;
  }

  dispose() {
    this.release();
    this.source.disconnect();
  }
}
