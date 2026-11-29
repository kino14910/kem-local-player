export function synchsafe(size) {
  return Uint8Array.of(
    (size >>> 21) & 127,
    (size >>> 14) & 127,
    (size >>> 7) & 127,
    size & 127,
  );
}

export function id3Frame(id, ...parts) {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
  const frame = Buffer.alloc(10 + body.length);
  frame.write(id, 0, 4, 'ascii');
  Buffer.from(synchsafe(body.length)).copy(frame, 4);
  body.copy(frame, 10);
  return frame;
}

export function syltFrame(lines) {
  const encoder = new TextEncoder();
  const body = [
    Uint8Array.of(3),
    encoder.encode('zho'),
    Uint8Array.of(2, 1, 0),
  ];
  for (const [text, timestamp] of lines) {
    const time = Buffer.alloc(4);
    time.writeUInt32BE(timestamp);
    body.push(encoder.encode(`${text}\0`), time);
  }
  return id3Frame('SYLT', ...body);
}
