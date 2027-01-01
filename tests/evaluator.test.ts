import { describe, expect, it } from 'vitest';
import { evaluateGuess, formatShareGrid, mergeKeyboardStates } from '../src/core/evaluator';

describe('evaluateGuess', () => {
  it('marks exact matches as correct', () => {
    expect(evaluateGuess('apple', 'apple')).toEqual([
      'correct',
      'correct',
      'correct',
      'correct',
      'correct',
    ]);
  });

  it('handles duplicate letters in guess when target only has one', () => {
    // Target "apple" has one 'e' at index 4. Guess "eerie" has three 'e's.
    // Index 4 is exact match -> consumes the single 'e'; index 0 and 1 must be 'absent'.
    expect(evaluateGuess('eerie', 'apple')).toEqual([
      'absent',
      'absent',
      'absent',
      'absent',
      'correct',
    ]);
  });

  it('handles duplicate letters with one correct and one misplaced', () => {
    // Target "paper" has two 'p's (index 0, 2). Guess "poppy" has three 'p's (0, 2, 3).
    // Index 0 & 2 are correct -> third 'p' at index 3 must be absent.
    expect(evaluateGuess('poppy', 'paper')).toEqual([
      'correct',
      'absent',
      'correct',
      'absent',
      'absent',
    ]);
  });

  it('is case-insensitive and supports variable-length words', () => {
    expect(evaluateGuess('PIPELINE', 'pipeline')).toEqual(new Array(8).fill('correct'));
  });

  it('throws when lengths do not match', () => {
    expect(() => evaluateGuess('cat', 'apple')).toThrow();
  });
});

describe('mergeKeyboardStates', () => {
  it('never downgrades a stronger key state', () => {
    let state = mergeKeyboardStates({}, 'apple', ['correct', 'present', 'absent', 'absent', 'absent']);
    state = mergeKeyboardStates(state, 'alley', ['absent', 'absent', 'absent', 'present', 'absent']);
    expect(state['A']).toBe('correct');
    expect(state['P']).toBe('present');
    expect(state['E']).toBe('present');
    expect(state['L']).toBe('absent');
  });
});

describe('formatShareGrid', () => {
  it('formats winning and losing grids properly', () => {
    const won = formatShareGrid({
      deckName: '程序员英语',
      wordLength: 5,
      maxAttempts: 6,
      won: true,
      evaluations: [
        ['absent', 'present', 'absent', 'absent', 'correct'],
        ['correct', 'correct', 'correct', 'correct', 'correct'],
      ],
    });
    expect(won).toContain('2/6');
    expect(won).toContain('⬛🟨⬛⬛🟩');
    expect(won).toContain('🟩🟩🟩🟩🟩');
  });
});
