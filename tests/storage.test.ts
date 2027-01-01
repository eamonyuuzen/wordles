import { describe, expect, it } from 'vitest';
import {
  createDefaultState,
  exportStateJson,
  parseImportedStateJson,
  recordRoundOutcome,
} from '../src/core/storage';

describe('storage helpers', () => {
  it('updates streaks, win count, distribution, and mistake tracking', () => {
    let state = createDefaultState('junior');
    state = recordRoundOutcome(state, 'apple', true, 3, 1000);
    state = recordRoundOutcome(state, 'bridge', true, 2, 2000);
    state = recordRoundOutcome(state, 'kernel', false, 6, 3000);

    expect(state.stats.played).toBe(3);
    expect(state.stats.won).toBe(2);
    expect(state.stats.currentStreak).toBe(0);
    expect(state.stats.bestStreak).toBe(2);
    expect(state.stats.guessDistribution[3]).toBe(1);
    expect(state.wordProgress['kernel'].mistakes).toBe(1);
  });

  it('round-trips JSON export and rejects invalid payloads', () => {
    const state = recordRoundOutcome(createDefaultState('developer'), 'cache', true, 4, 5000);
    const parsed = parseImportedStateJson(exportStateJson(state));
    expect(parsed?.stats.won).toBe(1);
    expect(parsed?.activeDeckId).toBe('developer');
    expect(parseImportedStateJson('{"version": 999}')).toBeNull();
    expect(parseImportedStateJson('not-json')).toBeNull();
  });
});
