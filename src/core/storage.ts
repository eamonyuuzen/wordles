import type { AppSettings, GameStats, PersistedState, WordDeck } from './types';

export const STORAGE_KEY = 'wordles_state_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  maxAttempts: 6,
  lowercase: false,
  showMeaningPrompt: false,
  autoSpeak: false,
  theme: 'light',
};

export const DEFAULT_STATS: GameStats = {
  played: 0,
  won: 0,
  currentStreak: 0,
  bestStreak: 0,
  guessDistribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
};

export function createDefaultState(defaultDeckId = 'junior'): PersistedState {
  return {
    version: 1,
    activeDeckId: defaultDeckId,
    settings: { ...DEFAULT_SETTINGS },
    stats: {
      ...DEFAULT_STATS,
      guessDistribution: { ...DEFAULT_STATS.guessDistribution },
    },
    customDecks: [],
    wordProgress: {},
  };
}

export function loadState(storage: Pick<Storage, 'getItem'> = window.localStorage): PersistedState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const base = createDefaultState();
    return {
      version: 1,
      activeDeckId: typeof parsed.activeDeckId === 'string' ? parsed.activeDeckId : base.activeDeckId,
      settings: {
        ...base.settings,
        ...(parsed.settings ?? {}),
      },
      stats: {
        ...base.stats,
        ...(parsed.stats ?? {}),
        guessDistribution: {
          ...base.stats.guessDistribution,
          ...(parsed.stats?.guessDistribution ?? {}),
        },
      },
      customDecks: Array.isArray(parsed.customDecks) ? sanitizeDecks(parsed.customDecks) : [],
      wordProgress:
        parsed.wordProgress && typeof parsed.wordProgress === 'object' ? parsed.wordProgress : {},
    };
  } catch {
    return createDefaultState();
  }
}

export function saveState(
  state: PersistedState,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function recordRoundOutcome(
  state: PersistedState,
  word: string,
  won: boolean,
  attemptsUsed: number,
  now = Date.now(),
): PersistedState {
  const key = word.toLowerCase();
  const prev = state.wordProgress[key] ?? {
    word: key,
    attempts: 0,
    wins: 0,
    mistakes: 0,
    lastPlayedAt: 0,
  };

  const nextStreak = won ? state.stats.currentStreak + 1 : 0;
  const dist = { ...state.stats.guessDistribution };
  if (won) {
    dist[attemptsUsed] = (dist[attemptsUsed] ?? 0) + 1;
  }

  return {
    ...state,
    stats: {
      played: state.stats.played + 1,
      won: state.stats.won + (won ? 1 : 0),
      currentStreak: nextStreak,
      bestStreak: Math.max(state.stats.bestStreak, nextStreak),
      guessDistribution: dist,
    },
    wordProgress: {
      ...state.wordProgress,
      [key]: {
        word: key,
        attempts: prev.attempts + 1,
        wins: prev.wins + (won ? 1 : 0),
        mistakes: prev.mistakes + (won ? 0 : 1),
        lastPlayedAt: now,
      },
    },
  };
}

export function exportStateJson(state: PersistedState): string {
  return JSON.stringify(state, null, 2);
}

export function parseImportedStateJson(raw: string): PersistedState | null {
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return null;
    }
    const base = createDefaultState();
    return {
      version: 1,
      activeDeckId: typeof parsed.activeDeckId === 'string' ? parsed.activeDeckId : base.activeDeckId,
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
      stats: {
        ...base.stats,
        ...(parsed.stats ?? {}),
        guessDistribution: {
          ...base.stats.guessDistribution,
          ...(parsed.stats?.guessDistribution ?? {}),
        },
      },
      customDecks: Array.isArray(parsed.customDecks) ? sanitizeDecks(parsed.customDecks) : [],
      wordProgress:
        parsed.wordProgress && typeof parsed.wordProgress === 'object' ? parsed.wordProgress : {},
    };
  } catch {
    return null;
  }
}

function sanitizeDecks(decks: WordDeck[]): WordDeck[] {
  return decks.filter(
    (d) =>
      d &&
      typeof d.id === 'string' &&
      typeof d.name === 'string' &&
      Array.isArray(d.words) &&
      d.words.length > 0,
  );
}
