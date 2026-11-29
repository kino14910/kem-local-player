import { parseFile, selectCover } from 'music-metadata';
import { basename, extname } from 'node:path';
import { parseSyltLyrics } from '../../src/core/sylt.ts';
import type { LyricLine } from '../../src/shared/library-protocol.ts';

export interface TrackMetadata {
  title: string;
  artistText: string;
  artistNames: string[];
  albumTitle: string;
  durationMs: number;
  lyrics: LyricLine[];
  cover: Buffer | null;
  coverMime: string | null;
  errorMessage: string | null;
}

export async function readTrackMetadata(filePath: string): Promise<TrackMetadata> {
  const fileName = basename(filePath);
  try {
    const { common, format } = await parseFile(filePath, { duration: true });
    const title = common.title?.trim() || fileName.replace(/\.[^.]+$/, '') || fileName;
    const artistText =
      common.artist?.trim() ||
      common.artists?.map((value) => value.trim()).filter(Boolean).join('、') ||
      '未知歌手';
    const structuredArtists = common.artists?.map((value) => value.trim()).filter(Boolean) ?? [];
    const artistNames = structuredArtists.length
      ? structuredArtists
      : artistText === '未知歌手'
        ? []
        : [artistText];
    const albumTitle = common.album?.trim() || '';
    const duration = format.duration;
    const durationMs =
      typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration * 1000)
        : 0;
    const picture = selectCover(
      common.picture?.filter((entry) => /^image\//i.test(entry.format)),
    );

    return {
      title,
      artistText,
      artistNames,
      albumTitle,
      durationMs,
      lyrics: parseSyltLyrics(common.lyrics),
      cover: picture?.data.byteLength ? Buffer.from(picture.data) : null,
      coverMime: picture?.data.byteLength ? picture.format : null,
      errorMessage: null,
    };
  } catch (error) {
    return {
      title: fileName.replace(/\.[^.]+$/, '') || fileName,
      artistText: '未知歌手',
      artistNames: [],
      albumTitle: '',
      durationMs: 0,
      lyrics: [],
      cover: null,
      coverMime: null,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

export function audioExtension(filePath: string): boolean {
  return /\.(mp3|m4a|aac|ogg|opus|wav|flac|webm)$/i.test(extname(filePath));
}
