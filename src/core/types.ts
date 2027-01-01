export type LetterState = 'empty' | 'typing' | 'correct' | 'present' | 'absent';
export type EvalState = 'correct' | 'present' | 'absent';

export interface WordEntry {
  word: string;
  pos?: string;
  meaning?: string;
}

export interface WordDeck {
  id: string;
  name: string;
  subtitle: string;
  icon: string;
  category: 'builtin' | 'custom' | 'review';
  words: WordEntry[];
  createdAt?: number;
}

export interface WordProgress {
  word: string;
  attempts: number;
  wins: number;
  mistakes: number;
  lastPlayedAt: number;
}

export interface AppSettings {
  maxAttempts: number;
  lowercase: boolean;
  showMeaningPrompt: boolean;
  autoSpeak: boolean;
  theme: 'light' | 'dark';
}

export interface GameStats {
  played: number;
  won: number;
  currentStreak: number;
  bestStreak: number;
  guessDistribution: Record<number, number>;
}

export interface PersistedState {
  version: number;
  activeDeckId: string;
  settings: AppSettings;
  stats: GameStats;
  customDecks: WordDeck[];
  wordProgress: Record<string, WordProgress>;
}

export interface ParseIssue {
  lineNumber: number;
  raw: string;
  reason: string;
}

export interface ParseResult {
  entries: WordEntry[];
  issues: ParseIssue[];
  duplicatesSkipped: number;
}

export interface ExtractedCandidate {
  word: string;
  count: number;
  length: number;
}
