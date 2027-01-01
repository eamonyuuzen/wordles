import type { EvalState } from './types';

const STATE_PRIORITY: Record<EvalState, number> = {
  absent: 1,
  present: 2,
  correct: 3,
};

/**
 * Standard two-pass Wordle evaluation algorithm.
 * Handles duplicate letters accurately: exact matches consume letter budget first,
 * then misplaced matches only claim remaining occurrences in the target.
 */
export function evaluateGuess(guess: string, target: string): EvalState[] {
  const g = guess.toLowerCase();
  const t = target.toLowerCase();

  if (g.length !== t.length) {
    throw new Error(`Guess length (${g.length}) must match target length (${t.length})`);
  }

  const result: EvalState[] = new Array(g.length).fill('absent');
  const remaining = new Map<string, number>();

  for (let i = 0; i < t.length; i++) {
    if (g[i] === t[i]) {
      result[i] = 'correct';
    } else {
      remaining.set(t[i], (remaining.get(t[i]) ?? 0) + 1);
    }
  }

  for (let i = 0; i < g.length; i++) {
    if (result[i] === 'correct') continue;
    const count = remaining.get(g[i]) ?? 0;
    if (count > 0) {
      result[i] = 'present';
      remaining.set(g[i], count - 1);
    }
  }

  return result;
}

/**
 * Merges keyboard letter highlights while preserving the strongest known state:
 * correct > present > absent.
 */
export function mergeKeyboardStates(
  current: Record<string, EvalState>,
  guess: string,
  evaluation: EvalState[],
): Record<string, EvalState> {
  const next = { ...current };
  const chars = guess.toUpperCase();

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const incoming = evaluation[i];
    const existing = next[ch];
    if (!existing || STATE_PRIORITY[incoming] > STATE_PRIORITY[existing]) {
      next[ch] = incoming;
    }
  }

  return next;
}

/**
 * Formats a Wordle-style emoji grid for sharing without spoiling the target word.
 */
export function formatShareGrid(options: {
  deckName: string;
  wordLength: number;
  evaluations: EvalState[][];
  maxAttempts: number;
  won: boolean;
}): string {
  const score = options.won ? `${options.evaluations.length}/${options.maxAttempts}` : `X/${options.maxAttempts}`;
  const header = `Wordles · ${options.deckName} (${options.wordLength} letters) ${score}`;
  const rows = options.evaluations.map((row) =>
    row
      .map((cell) => {
        if (cell === 'correct') return '🟩';
        if (cell === 'present') return '🟨';
        return '⬛';
      })
      .join(''),
  );
  return [header, '', ...rows].join('\n');
}
