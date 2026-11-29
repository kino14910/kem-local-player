export interface Lyric {
  time: number;
  text: string;
}

interface SyltEntry {
  timeStampFormat: number;
  syncText: readonly { text: string; timestamp?: number }[];
}

export function parseSyltLyrics(entries: readonly SyltEntry[] | undefined): Lyric[] {
  const entry = entries?.find(({ timeStampFormat, syncText }) => timeStampFormat === 2 && syncText.length);
  if (!entry) return [];
  return entry.syncText
    .flatMap((line) =>
      line.timestamp === undefined || !line.text.trim()
        ? []
        : [{ time: line.timestamp / 1000, text: line.text.trim() }],
    )
    .sort((left, right) => left.time - right.time);
}
