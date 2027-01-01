import type { ExtractedCandidate } from './types';

// Common English stopwords filtered out when turning a passage/abstract into spelling practice.
const STOPWORDS = new Set([
  'about', 'above', 'across', 'after', 'again', 'against', 'almost', 'alone', 'along', 'already',
  'also', 'although', 'always', 'among', 'another', 'around', 'because', 'become', 'becomes',
  'before', 'began', 'begin', 'behind', 'being', 'below', 'between', 'beyond', 'both', 'bring',
  'built', 'cannot', 'could', 'doing', 'during', 'either', 'enough', 'every', 'first', 'found',
  'from', 'further', 'given', 'going', 'great', 'have', 'having', 'hence', 'here', 'herself',
  'himself', 'however', 'indeed', 'instead', 'into', 'itself', 'just', 'keep', 'large', 'later',
  'least', 'less', 'like', 'likely', 'little', 'made', 'make', 'makes', 'making', 'many', 'maybe',
  'might', 'more', 'most', 'mostly', 'much', 'must', 'myself', 'near', 'need', 'never', 'next',
  'none', 'often', 'once', 'only', 'onto', 'other', 'others', 'otherwise', 'ours', 'ourselves',
  'over', 'part', 'perhaps', 'place', 'point', 'quite', 'rather', 'really', 'right', 'said',
  'same', 'second', 'seem', 'seems', 'seen', 'several', 'shall', 'should', 'show', 'shown',
  'shows', 'since', 'small', 'some', 'someone', 'something', 'sometimes', 'soon', 'still', 'such',
  'sure', 'take', 'taken', 'takes', 'than', 'that', 'their', 'theirs', 'them', 'themselves',
  'then', 'there', 'therefore', 'these', 'they', 'thing', 'things', 'think', 'third', 'this',
  'those', 'though', 'three', 'through', 'throughout', 'thus', 'time', 'times', 'today',
  'together', 'toward', 'towards', 'under', 'until', 'upon', 'used', 'uses', 'using', 'usually',
  'very', 'want', 'well', 'were', 'what', 'whatever', 'when', 'where', 'whereas', 'whereby',
  'whether', 'which', 'while', 'whose', 'will', 'with', 'within', 'without', 'work', 'works',
  'would', 'year', 'years', 'your', 'yours', 'yourself', 'paper', 'study', 'showed', 'based',
]);

export interface ExtractOptions {
  minLength?: number;
  maxLength?: number;
  maxWords?: number;
}

/**
 * Extracts unique, practice-worthy English vocabulary from arbitrary text
 * (such as an article, README, or research paper abstract) purely on the client.
 */
export function extractWordsFromPassage(
  text: string,
  options: ExtractOptions = {},
): ExtractedCandidate[] {
  const minLength = options.minLength ?? 4;
  const maxLength = options.maxLength ?? 14;
  const maxWords = options.maxWords ?? 40;

  const matches = text.match(/[A-Za-z]+/g);
  if (!matches) return [];

  const counts = new Map<string, number>();
  for (const raw of matches) {
    const word = raw.toLowerCase();
    if (word.length < minLength || word.length > maxLength) continue;
    if (STOPWORDS.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([word, count]) => ({ word, count, length: word.length }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.length !== a.length) return b.length - a.length;
      return a.word.localeCompare(b.word);
    })
    .slice(0, maxWords);
}
