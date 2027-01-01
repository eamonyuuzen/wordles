import { describe, expect, it } from 'vitest';
import { extractWordsFromPassage } from '../src/core/extractor';

describe('extractWordsFromPassage', () => {
  it('filters stopwords, deduplicates, and ranks by frequency', () => {
    const text =
      'Asynchronous pipeline handles latency. Another pipeline improves latency and throughput with resilient sharding.';
    const words = extractWordsFromPassage(text);
    const names = words.map((w) => w.word);
    expect(names).toContain('pipeline');
    expect(names).toContain('latency');
    expect(names).toContain('asynchronous');
    expect(names).toContain('sharding');
    expect(names).not.toContain('another');
    expect(names).not.toContain('with');
    expect(words[0].count).toBe(2);
  });

  it('respects minLength and maxWords options', () => {
    const words = extractWordsFromPassage('cat dog pipeline latency sharding fallback', {
      minLength: 6,
      maxWords: 2,
    });
    expect(words).toHaveLength(2);
    expect(words.every((w) => w.word.length >= 6)).toBe(true);
  });
});
