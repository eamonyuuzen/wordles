import { describe, expect, it } from 'vitest';
import { parseWordList } from '../src/core/parser';

describe('parseWordList', () => {
  it('preserves multi-word meanings separated by spaces (fixes legacy bug)', () => {
    const input = 'fallback n. safe degradation plan when service fails\ncache v. store temporary data';
    const result = parseWordList(input);
    expect(result.issues).toHaveLength(0);
    expect(result.entries).toEqual([
      { word: 'fallback', pos: 'n.', meaning: 'safe degradation plan when service fails' },
      { word: 'cache', pos: 'v.', meaning: 'store temporary data' },
    ]);
  });

  it('supports tab-separated, comma-separated, and bare-word lines', () => {
    const input = [
      '# comment line',
      'apple\tn.\t苹果',
      'bridge, n., 桥梁',
      'kernel',
      'socket 套接字',
    ].join('\n');
    const result = parseWordList(input);
    expect(result.issues).toHaveLength(0);
    expect(result.entries).toEqual([
      { word: 'apple', pos: 'n.', meaning: '苹果' },
      { word: 'bridge', pos: 'n.', meaning: '桥梁' },
      { word: 'kernel', pos: undefined, meaning: undefined },
      { word: 'socket', pos: undefined, meaning: '套接字' },
    ]);
  });

  it('deduplicates case-insensitively and reports invalid lines', () => {
    const input = 'Apple n. 苹果\napple n. 重复\n123bad n. 无效\na n. 太短';
    const result = parseWordList(input);
    expect(result.entries).toHaveLength(1);
    expect(result.duplicatesSkipped).toBe(1);
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0].lineNumber).toBe(3);
  });
});
