import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSyltLyrics } from '../src/core/sylt.ts';

test('SYLT lyrics use millisecond timestamps and ignore unsynchronized entries', () => {
  assert.deepEqual(parseSyltLyrics([
    { timeStampFormat: 2, syncText: [] },
    { timeStampFormat: 1, syncText: [{ text: 'MPEG 帧', timestamp: 100 }] },
    {
      timeStampFormat: 2,
      syncText: [
        { text: '第二行', timestamp: 2500 },
        { text: '第一行', timestamp: 1000 },
        { text: '  ' },
        { text: '无时间戳' },
      ],
    },
  ]), [
    { time: 1, text: '第一行' },
    { time: 2.5, text: '第二行' },
  ]);
  assert.deepEqual(parseSyltLyrics(undefined), []);
});
