import type { ParseIssue, ParseResult, WordEntry } from './types';

const WORD_PATTERN = /^[a-zA-Z]{2,16}$/;
const POS_PATTERN = /^(n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|phr|abbr|det|aux)\.?(\/(n|v|vt|vi|adj|adv|prep|conj)\.?)*$/i;

/**
 * Parses user-supplied word lists supporting multiple common formats:
 * 1) "apple n. 苹果" (space-separated, preserving spaces inside meaning!)
 * 2) "apple\tn.\t苹果" or "apple\t苹果" (tab-separated)
 * 3) "apple, n., 苹果" or "apple, 苹果" (comma-separated)
 * 4) "apple" (bare word per line)
 */
export function parseWordList(input: string): ParseResult {
  const lines = input.split(/\r?\n/);
  const entries: WordEntry[] = [];
  const issues: ParseIssue[] = [];
  const seen = new Set<string>();
  let duplicatesSkipped = 0;

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      return;
    }

    const parsed = parseSingleLine(trimmed);
    if (!parsed) {
      issues.push({
        lineNumber: idx + 1,
        raw: trimmed,
        reason: '首列必须是 2~16 位纯英文字母单词',
      });
      return;
    }

    const key = parsed.word.toLowerCase();
    if (seen.has(key)) {
      duplicatesSkipped++;
      return;
    }

    seen.add(key);
    entries.push({
      word: key,
      pos: parsed.pos,
      meaning: parsed.meaning,
    });
  });

  return { entries, issues, duplicatesSkipped };
}

function parseSingleLine(line: string): WordEntry | null {
  // Check tab or comma delimited first
  if (line.includes('\t')) {
    const cols = line.split('\t').map((c) => c.trim()).filter(Boolean);
    return buildEntryFromColumns(cols);
  }

  if (line.includes(',') || line.includes('，')) {
    const cols = line.split(/[,，]/).map((c) => c.trim()).filter(Boolean);
    if (cols.length >= 2 && WORD_PATTERN.test(cols[0])) {
      return buildEntryFromColumns(cols);
    }
  }

  // Space-delimited: preserve multi-word meanings (fixes old split(/\s+/) truncation bug)
  const firstSpace = line.search(/\s/);
  if (firstSpace === -1) {
    return WORD_PATTERN.test(line) ? { word: line.toLowerCase() } : null;
  }

  const word = line.slice(0, firstSpace).trim();
  if (!WORD_PATTERN.test(word)) {
    return null;
  }

  const rest = line.slice(firstSpace).trim();
  const secondSpace = rest.search(/\s/);

  if (secondSpace === -1) {
    if (POS_PATTERN.test(rest)) {
      return { word: word.toLowerCase(), pos: rest };
    }
    return { word: word.toLowerCase(), meaning: rest };
  }

  const maybePos = rest.slice(0, secondSpace).trim();
  const remainder = rest.slice(secondSpace).trim();

  if (POS_PATTERN.test(maybePos)) {
    return { word: word.toLowerCase(), pos: maybePos, meaning: remainder };
  }

  return { word: word.toLowerCase(), meaning: rest };
}

function buildEntryFromColumns(cols: string[]): WordEntry | null {
  if (cols.length === 0 || !WORD_PATTERN.test(cols[0])) {
    return null;
  }
  const word = cols[0].toLowerCase();
  if (cols.length === 1) {
    return { word };
  }
  if (cols.length === 2) {
    return POS_PATTERN.test(cols[1])
      ? { word, pos: cols[1] }
      : { word, meaning: cols[1] };
  }
  if (POS_PATTERN.test(cols[1])) {
    return { word, pos: cols[1], meaning: cols.slice(2).join('；') };
  }
  return { word, meaning: cols.slice(1).join('；') };
}
