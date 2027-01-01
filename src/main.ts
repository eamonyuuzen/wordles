import './styles/main.css';
import { BUILTIN_DECKS, SAMPLE_PASSAGE } from './data/decks';
import { evaluateGuess, formatShareGrid, mergeKeyboardStates } from './core/evaluator';
import { extractWordsFromPassage } from './core/extractor';
import { parseWordList } from './core/parser';
import {
  createDefaultState,
  exportStateJson,
  loadState,
  parseImportedStateJson,
  recordRoundOutcome,
  saveState,
} from './core/storage';
import type { EvalState, ExtractedCandidate, PersistedState, WordDeck, WordEntry } from './core/types';

type ModalKind = 'none' | 'decks' | 'stats' | 'settings';
type DeckTab = 'browse' | 'import' | 'extract';
type RoundStatus = 'playing' | 'won' | 'lost';

interface ToastState {
  text: string;
  tone: 'neutral' | 'success' | 'error' | 'hint';
}

interface RoundState {
  entry: WordEntry;
  guesses: string[];
  evaluations: EvalState[][];
  currentInput: string;
  keyboard: Record<string, EvalState>;
  status: RoundStatus;
  hintLevel: number;
  revealedIndices: number[];
  lastRevealedRow: number;
  shakeRow: number;
}

const KEYBOARD_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

const ICONS = {
  stats: `<svg viewBox="0 0 24 24"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>`,
  settings: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  moon: `<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  sun: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
  volume: `<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`,
  close: `<svg viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
};

class WordlesApp {
  private root: HTMLElement;
  private state: PersistedState;
  private round!: RoundState;
  private modal: ModalKind = 'none';
  private deckTab: DeckTab = 'browse';
  private toast: ToastState | null = null;
  private toastTimer: number | null = null;

  private importName = '';
  private importText = '';
  private extractDeckName = '段落抽词';
  private extractPassage = '';
  private extractedCandidates: ExtractedCandidate[] = [];
  private selectedExtracted = new Set<string>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.state = loadState();
    this.applyTheme();
    this.startNewRound();
    this.bindGlobalEvents();
    this.render();
  }

  private getAllDecks(): WordDeck[] {
    const decks: WordDeck[] = [...BUILTIN_DECKS, ...this.state.customDecks];
    const mistakeWords = this.getMistakeEntries();
    if (mistakeWords.length > 0) {
      decks.push({
        id: 'mistakes',
        name: '错词本',
        subtitle: `最近未猜出的 ${mistakeWords.length} 个词`,
        icon: '',
        category: 'review',
        words: mistakeWords,
      });
    }
    return decks;
  }

  private getMistakeEntries(): WordEntry[] {
    const pool = new Map<string, WordEntry>();
    for (const d of [...BUILTIN_DECKS, ...this.state.customDecks]) {
      for (const w of d.words) {
        pool.set(w.word.toLowerCase(), w);
      }
    }
    return Object.values(this.state.wordProgress)
      .filter((p) => p.mistakes > 0 && p.mistakes >= p.wins)
      .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
      .map((p) => pool.get(p.word) ?? { word: p.word });
  }

  private getActiveDeck(): WordDeck {
    const decks = this.getAllDecks();
    const found = decks.find((d) => d.id === this.state.activeDeckId);
    if (found && found.words.length > 0) return found;
    this.state.activeDeckId = BUILTIN_DECKS[0].id;
    return BUILTIN_DECKS[0];
  }

  private pickNextWord(deck: WordDeck, avoidWord?: string): WordEntry {
    const candidates =
      deck.words.length > 1 && avoidWord
        ? deck.words.filter((w) => w.word !== avoidWord)
        : deck.words;

    const weighted: WordEntry[] = [];
    for (const entry of candidates) {
      const prog = this.state.wordProgress[entry.word.toLowerCase()];
      const weight = !prog ? 3 : prog.mistakes > prog.wins ? 4 : 1;
      for (let i = 0; i < weight; i++) weighted.push(entry);
    }
    return weighted[Math.floor(Math.random() * weighted.length)];
  }

  private startNewRound(avoidWord?: string): void {
    const deck = this.getActiveDeck();
    const entry = this.pickNextWord(deck, avoidWord);
    this.round = {
      entry,
      guesses: [],
      evaluations: [],
      currentInput: '',
      keyboard: {},
      status: 'playing',
      hintLevel: 0,
      revealedIndices: [],
      lastRevealedRow: -1,
      shakeRow: -1,
    };
    this.clearToast();
  }

  private applyTheme(): void {
    document.documentElement.dataset.theme = this.state.settings.theme;
  }

  private persist(): void {
    saveState(this.state);
  }

  private showToast(text: string, tone: ToastState['tone'] = 'neutral', durationMs = 2400): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toast = { text, tone };
    this.renderToastOnly();
    if (durationMs > 0) {
      this.toastTimer = window.setTimeout(() => {
        this.toast = null;
        this.renderToastOnly();
      }, durationMs);
    }
  }

  private clearToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toast = null;
  }

  private renderToastOnly(): void {
    const slot = this.root.querySelector<HTMLElement>('[data-toast-slot]');
    if (!slot) return;
    slot.innerHTML = this.toast
      ? `<div class="toast ${this.toast.tone}">${escapeHtml(this.toast.text)}</div>`
      : '';
  }

  private bindGlobalEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (this.modal !== 'none') {
        if (e.key === 'Escape') {
          this.round.lastRevealedRow = -1;
          this.modal = 'none';
          this.render();
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (this.round.status !== 'playing') {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.startNewRound(this.round.entry.word);
          this.render();
        }
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        this.handleBackspace();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.handleSubmit();
      } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        this.handleLetter(e.key);
      }
    });

    window.addEventListener('resize', () => this.updateTileSizeVar());
  }

  private handleLetter(ch: string): void {
    if (this.round.status !== 'playing') return;
    const targetLen = this.round.entry.word.length;
    if (this.round.currentInput.length >= targetLen) return;
    this.round.currentInput += ch.toLowerCase();
    this.round.shakeRow = -1;
    this.round.lastRevealedRow = -1;
    this.render();
  }

  private handleBackspace(): void {
    if (this.round.status !== 'playing') return;
    if (this.round.currentInput.length === 0) return;
    this.round.currentInput = this.round.currentInput.slice(0, -1);
    this.round.shakeRow = -1;
    this.round.lastRevealedRow = -1;
    this.render();
  }

  private handleSubmit(): void {
    if (this.round.status !== 'playing') return;
    const targetLen = this.round.entry.word.length;

    if (this.round.currentInput.length < targetLen) {
      this.round.shakeRow = this.round.guesses.length;
      this.round.lastRevealedRow = -1;
      this.render();
      this.showToast(`还差 ${targetLen - this.round.currentInput.length} 个字母`, 'error', 1600);
      return;
    }

    const guess = this.round.currentInput.toLowerCase();
    const evaluation = evaluateGuess(guess, this.round.entry.word);
    this.round.guesses.push(guess);
    this.round.evaluations.push(evaluation);
    this.round.keyboard = mergeKeyboardStates(this.round.keyboard, guess, evaluation);
    this.round.currentInput = '';
    this.round.lastRevealedRow = this.round.guesses.length - 1;
    this.round.shakeRow = -1;

    const won = guess === this.round.entry.word.toLowerCase();
    const outOfTries = this.round.guesses.length >= this.state.settings.maxAttempts;

    if (won || outOfTries) {
      this.round.status = won ? 'won' : 'lost';
      this.state = recordRoundOutcome(
        this.state,
        this.round.entry.word,
        won,
        this.round.guesses.length,
      );
      this.persist();
      if (this.state.settings.autoSpeak) {
        this.speakWord(this.round.entry.word);
      }
      this.render();
      if (won) {
        this.showToast(`第 ${this.round.guesses.length} 次猜中`, 'success', 0);
      } else {
        this.showToast('次数用完，已记入错词本', 'error', 0);
      }
      return;
    }

    this.render();
  }

  private handleHint(): void {
    if (this.round.status !== 'playing') return;
    const { word, pos, meaning } = this.round.entry;
    this.round.hintLevel++;

    if (this.round.hintLevel === 1 && pos) {
      this.showToast(`词性：${pos}`, 'hint', 4000);
      return;
    }

    if (
      (this.round.hintLevel === 2 || (this.round.hintLevel === 1 && !pos)) &&
      meaning &&
      !this.state.settings.showMeaningPrompt
    ) {
      this.showToast(`释义：${pos ? `${pos} ` : ''}${meaning}`, 'hint', 5000);
      return;
    }

    const solved = new Set<number>(this.round.revealedIndices);
    for (const ev of this.round.evaluations) {
      ev.forEach((st, idx) => {
        if (st === 'correct') solved.add(idx);
      });
    }
    const candidates = [...word].map((_, idx) => idx).filter((idx) => !solved.has(idx));
    if (candidates.length === 0) {
      this.showToast('全部位置都已提示过', 'hint', 2600);
      return;
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.round.revealedIndices.push(pick);
    this.showToast(`第 ${pick + 1} 位是 ${this.formatLetter(word[pick])}`, 'hint', 4000);
  }

  private handleGiveUp(): void {
    if (this.round.status !== 'playing') return;
    this.round.status = 'lost';
    this.round.lastRevealedRow = -1;
    this.state = recordRoundOutcome(
      this.state,
      this.round.entry.word,
      false,
      this.state.settings.maxAttempts,
    );
    this.persist();
    if (this.state.settings.autoSpeak) {
      this.speakWord(this.round.entry.word);
    }
    this.render();
    this.showToast('已记入错词本', 'neutral', 0);
  }

  private async handleShare(): Promise<void> {
    const deck = this.getActiveDeck();
    const text = formatShareGrid({
      deckName: deck.name,
      wordLength: this.round.entry.word.length,
      evaluations: this.round.evaluations,
      maxAttempts: this.state.settings.maxAttempts,
      won: this.round.status === 'won',
    });
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('已复制战绩', 'success', 2000);
    } catch {
      this.showToast('无法访问剪贴板', 'error', 2000);
    }
  }

  private speakWord(word: string): void {
    if (!('speechSynthesis' in window)) {
      this.showToast('当前浏览器不支持朗读', 'error', 2000);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(word);
      utter.lang = 'en-US';
      utter.rate = 0.92;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore
    }
  }

  private formatLetter(ch: string): string {
    return this.state.settings.lowercase ? ch.toLowerCase() : ch.toUpperCase();
  }

  private updateTileSizeVar(): void {
    const len = this.round.entry.word.length;
    const vw = Math.min(window.innerWidth - 36, 560);
    const gap = 6;
    const computed = Math.floor((vw - gap * (len - 1)) / len);
    const clamped = Math.max(30, Math.min(54, computed));
    document.documentElement.style.setProperty('--tile-size', `${clamped}px`);
  }

  private render(): void {
    this.updateTileSizeVar();
    const deck = this.getActiveDeck();
    const allDecks = this.getAllDecks();
    const maxAttempts = this.state.settings.maxAttempts;
    const targetLen = this.round.entry.word.length;

    const boardRowsHtml = Array.from({ length: maxAttempts }, (_, rowIdx) => {
      const isSubmitted = rowIdx < this.round.guesses.length;
      const isCurrent = rowIdx === this.round.guesses.length && this.round.status === 'playing';
      const letters = isSubmitted
        ? this.round.guesses[rowIdx]
        : isCurrent
          ? this.round.currentInput
          : '';
      const evals = isSubmitted ? this.round.evaluations[rowIdx] : null;
      const shakeClass = rowIdx === this.round.shakeRow ? 'shake' : '';

      const tiles = Array.from({ length: targetLen }, (__, colIdx) => {
        const ch = letters[colIdx] ? this.formatLetter(letters[colIdx]) : '';
        const classes = ['tile'];
        if (evals) {
          classes.push(evals[colIdx]);
          if (rowIdx === this.round.lastRevealedRow) {
            classes.push('reveal');
          }
        } else if (ch) {
          classes.push('filled');
        }
        const delayStyle =
          evals && rowIdx === this.round.lastRevealedRow
            ? `style="animation-delay:${colIdx * 70}ms"`
            : '';
        return `<div class="${classes.join(' ')}" ${delayStyle}>${escapeHtml(ch)}</div>`;
      }).join('');

      return `<div class="board-row ${shakeClass}">${tiles}</div>`;
    }).join('');

    const keyboardHtml = KEYBOARD_ROWS.map((row) => {
      const keys = row
        .map((code) => {
          const isSpecial = code === 'ENTER' || code === 'BACK';
          const stateClass = !isSpecial && this.round.keyboard[code] ? this.round.keyboard[code] : '';
          const label =
            code === 'ENTER' ? 'ENTER' : code === 'BACK' ? '⌫' : this.formatLetter(code);
          return `<button type="button" class="key ${isSpecial ? 'wide' : ''} ${stateClass}" data-key="${code}">${label}</button>`;
        })
        .join('');
      return `<div class="keyboard-row">${keys}</div>`;
    }).join('');

    const masteredCount = deck.words.filter(
      (w) => (this.state.wordProgress[w.word.toLowerCase()]?.wins ?? 0) > 0,
    ).length;

    const showMeaningBlock =
      this.state.settings.showMeaningPrompt && (this.round.entry.meaning || this.round.entry.pos);

    const answerBarHtml =
      this.round.status !== 'playing'
        ? `
      <div class="answer-bar">
        <div>
          <div class="answer-word">${escapeHtml(this.formatLetter(this.round.entry.word))}</div>
          <div class="answer-meaning">
            ${this.round.entry.pos ? `${escapeHtml(this.round.entry.pos)} ` : ''}
            ${escapeHtml(this.round.entry.meaning ?? '')}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn" data-action="speak">${ICONS.volume} 读音</button>
          <button type="button" class="btn" data-action="share">复制</button>
          <button type="button" class="btn btn-primary" data-action="next">下一词</button>
        </div>
      </div>`
        : '';

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-group">
            <span class="brand-title">Wordles</span>
          </div>
          <div class="topbar-actions">
            <button type="button" class="icon-btn" data-open-modal="stats" title="统计" aria-label="统计">${ICONS.stats}</button>
            <button type="button" class="icon-btn" data-open-modal="settings" title="设置" aria-label="设置">${ICONS.settings}</button>
            <button type="button" class="icon-btn" data-action="toggle-theme" title="切换主题" aria-label="切换主题">
              ${this.state.settings.theme === 'dark' ? ICONS.sun : ICONS.moon}
            </button>
          </div>
        </header>

        <main class="stage">
          <nav class="deck-strip" aria-label="词库切换">
            ${allDecks
              .map(
                (d) => `
              <button type="button" class="deck-tab ${d.id === deck.id ? 'active' : ''}" data-select-deck="${escapeAttr(d.id)}">
                ${escapeHtml(d.name)}
              </button>`,
              )
              .join('')}
            <button type="button" class="deck-tab studio" data-open-studio="import">+ 导入 / 抽词</button>
          </nav>

          <div class="meta-strip">
            <div class="meta-left">
              <span>${targetLen} 字母</span>
              <span class="meta-sep">/</span>
              <span>剩余 ${Math.max(0, maxAttempts - this.round.guesses.length)} 次</span>
              <span class="meta-sep">/</span>
              <span>已掌握 ${masteredCount}/${deck.words.length}</span>
            </div>
            <label class="mode-toggle">
              <input type="checkbox" data-toggle="meaning" ${this.state.settings.showMeaningPrompt ? 'checked' : ''} />
              看释义拼写
            </label>
          </div>

          ${
            showMeaningBlock
              ? `<div class="meaning-line">
                  <div>
                    ${this.round.entry.pos ? `<span class="pos-tag">${escapeHtml(this.round.entry.pos)}</span>` : ''}
                    <span>${escapeHtml(this.round.entry.meaning ?? '')}</span>
                  </div>
                  <button type="button" class="icon-btn" data-action="speak" title="朗读">${ICONS.volume}</button>
                </div>`
              : ''
          }

          <div class="toast-slot" data-toast-slot>
            ${this.toast ? `<div class="toast ${this.toast.tone}">${escapeHtml(this.toast.text)}</div>` : ''}
          </div>

          <section class="board-wrap" aria-label="猜词棋盘">
            <div class="board">${boardRowsHtml}</div>
          </section>

          ${answerBarHtml}

          <div class="action-row">
            <button type="button" class="btn" data-action="hint" ${this.round.status !== 'playing' ? 'disabled' : ''}>提示</button>
            <button type="button" class="btn" data-action="speak">${ICONS.volume} 读音</button>
            <button type="button" class="btn btn-danger" data-action="giveup" ${this.round.status !== 'playing' ? 'disabled' : ''}>揭晓</button>
            <button type="button" class="btn" data-action="next">换一词</button>
          </div>

          <section class="keyboard" aria-label="虚拟键盘">
            ${keyboardHtml}
          </section>
        </main>

        ${this.renderModal()}
      </div>
    `;

    this.bindDomEvents();
  }

  private renderModal(): string {
    if (this.modal === 'none') return '';

    if (this.modal === 'decks') {
      const allDecks = this.getAllDecks();
      const parsedPreview = this.importText.trim() ? parseWordList(this.importText) : null;

      let tabBody = '';
      if (this.deckTab === 'browse') {
        tabBody = `
          <div class="deck-list">
            ${allDecks
              .map(
                (d) => `
              <div class="deck-row ${d.id === this.state.activeDeckId ? 'active' : ''}" data-pick-deck="${escapeAttr(d.id)}">
                <div>
                  <div class="deck-name">${escapeHtml(d.name)}</div>
                  <div class="deck-sub">${escapeHtml(d.subtitle)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <span class="deck-count">${d.words.length} 词</span>
                  ${
                    d.category === 'custom'
                      ? `<button type="button" class="btn btn-danger" style="padding:3px 8px;font-size:.76rem" data-delete-deck="${escapeAttr(d.id)}">删除</button>`
                      : ''
                  }
                </div>
              </div>`,
              )
              .join('')}
          </div>
        `;
      } else if (this.deckTab === 'import') {
        tabBody = `
          <div>
            <label class="field-label" for="deckNameInput">词库名称</label>
            <input id="deckNameInput" class="text-field" placeholder="例如：本周生词" value="${escapeAttr(this.importName)}" />
          </div>
          <div class="dropzone" id="dropzone">
            <div>点击或拖拽 <strong>.txt / .csv</strong> 文件</div>
            <div style="font-size:.78rem;margin-top:4px;">格式：<code>单词 词性 释义</code> 或每行一个单词</div>
            <input type="file" id="txtFileInput" accept=".txt,.csv" style="display:none" />
          </div>
          <div>
            <label class="field-label" for="wordListTextarea">或粘贴词表</label>
            <textarea id="wordListTextarea" class="textarea-field" placeholder="fallback n. 降级兜底方案&#10;latency n. network delay&#10;resilient adj. 有弹性的">${escapeHtml(this.importText)}</textarea>
          </div>
          ${
            parsedPreview
              ? `<div class="meta-strip">
                  <span>有效 ${parsedPreview.entries.length} 词${parsedPreview.duplicatesSkipped > 0 ? ` · 去重 ${parsedPreview.duplicatesSkipped}` : ''}${parsedPreview.issues.length > 0 ? ` · 异常 ${parsedPreview.issues.length} 行` : ''}</span>
                </div>`
              : ''
          }
          ${
            parsedPreview && parsedPreview.issues.length > 0
              ? `<div class="issue-box">
                  ${parsedPreview.issues
                    .slice(0, 4)
                    .map((i) => `第 ${i.lineNumber} 行（${escapeHtml(i.raw.slice(0, 24))}）：${escapeHtml(i.reason)}`)
                    .join('<br/>')}
                </div>`
              : ''
          }
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="btn" data-action="fill-sample-list">示例</button>
            <button type="button" class="btn btn-primary" data-action="save-import-deck" ${!parsedPreview || parsedPreview.entries.length === 0 ? 'disabled' : ''}>保存并开始</button>
          </div>
        `;
      } else {
        tabBody = `
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="field-label" style="margin:0" for="passageTextarea">粘贴英文段落或摘要</label>
              <button type="button" class="btn" style="padding:4px 9px;font-size:.78rem" data-action="fill-sample-passage">示例摘要</button>
            </div>
            <textarea id="passageTextarea" class="textarea-field" placeholder="粘贴英文文本，按词频提取候选词...">${escapeHtml(this.extractPassage)}</textarea>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" data-action="run-extract">提取词汇</button>
            ${
              this.extractedCandidates.length > 0
                ? `<span style="font-size:.82rem;color:var(--text-muted)">已选 ${this.selectedExtracted.size} / ${this.extractedCandidates.length}</span>
                   <button type="button" class="btn" style="padding:4px 9px;font-size:.78rem" data-action="select-all-extracted">全选</button>
                   <button type="button" class="btn" style="padding:4px 9px;font-size:.78rem" data-action="clear-all-extracted">清空</button>`
                : ''
            }
          </div>
          ${
            this.extractedCandidates.length > 0
              ? `
                <div class="chip-pool">
                  ${this.extractedCandidates
                    .map(
                      (c) => `
                    <button type="button" class="extract-chip ${this.selectedExtracted.has(c.word) ? 'selected' : ''}" data-toggle-extract="${escapeAttr(c.word)}">
                      ${escapeHtml(c.word)}${c.count > 1 ? ` ×${c.count}` : ''}
                    </button>`,
                    )
                    .join('')}
                </div>
                <div style="display:flex;gap:8px;align-items:center;">
                  <input id="extractDeckNameInput" class="text-field" value="${escapeAttr(this.extractDeckName)}" placeholder="词库名称" />
                  <button type="button" class="btn btn-primary" style="flex-shrink:0" data-action="save-extracted-deck" ${this.selectedExtracted.size === 0 ? 'disabled' : ''}>开始练习</button>
                </div>
              `
              : ''
          }
        `;
      }

      return `
        <div class="modal-backdrop" data-close-backdrop>
          <div class="modal" role="dialog" aria-modal="true" aria-label="词库管理">
            <div class="modal-header">
              <h2>词库</h2>
              <button type="button" class="icon-btn" data-close-modal aria-label="关闭">${ICONS.close}</button>
            </div>
            <div class="modal-body">
              <div class="tabs">
                <button type="button" class="tab-btn ${this.deckTab === 'browse' ? 'active' : ''}" data-deck-tab="browse">词库列表</button>
                <button type="button" class="tab-btn ${this.deckTab === 'import' ? 'active' : ''}" data-deck-tab="import">导入词表</button>
                <button type="button" class="tab-btn ${this.deckTab === 'extract' ? 'active' : ''}" data-deck-tab="extract">段落抽词</button>
              </div>
              ${tabBody}
            </div>
          </div>
        </div>
      `;
    }

    if (this.modal === 'stats') {
      const { played, won, currentStreak, bestStreak, guessDistribution } = this.state.stats;
      const winRate = played > 0 ? Math.round((won / played) * 100) : 0;
      const maxCount = Math.max(1, ...Object.values(guessDistribution));
      const mistakes = this.getMistakeEntries();
      const distRows = Array.from({ length: this.state.settings.maxAttempts }, (_, i) => i + 1)
        .map((n) => {
          const val = guessDistribution[n] ?? 0;
          const pct = Math.max(8, Math.round((val / maxCount) * 100));
          return `
            <div class="dist-row">
              <span style="width:18px;font-family:var(--font-mono)">${n}</span>
              <div class="dist-bar-wrap">
                <div class="dist-bar" style="width:${val > 0 ? pct : 8}%">${val}</div>
              </div>
            </div>`;
        })
        .join('');

      return `
        <div class="modal-backdrop" data-close-backdrop>
          <div class="modal" role="dialog" aria-modal="true" aria-label="统计">
            <div class="modal-header">
              <h2>统计</h2>
              <button type="button" class="icon-btn" data-close-modal aria-label="关闭">${ICONS.close}</button>
            </div>
            <div class="modal-body">
              <div class="stats-grid">
                <div class="stat-box"><div class="stat-val">${played}</div><div class="stat-lbl">轮次</div></div>
                <div class="stat-box"><div class="stat-val">${winRate}%</div><div class="stat-lbl">胜率</div></div>
                <div class="stat-box"><div class="stat-val">${currentStreak}</div><div class="stat-lbl">连胜</div></div>
                <div class="stat-box"><div class="stat-val">${bestStreak}</div><div class="stat-lbl">最高连胜</div></div>
              </div>

              <div>
                <div class="field-label">猜中次数分布</div>
                <div style="display:flex;flex-direction:column;gap:5px;">${distRows}</div>
              </div>

              ${
                mistakes.length > 0
                  ? `<div style="display:flex;align-items:center;justify-content:space-between;padding-top:12px;border-top:1px solid var(--border);">
                      <div>
                        <div style="font-weight:600;font-size:.88rem">错词本（${mistakes.length}）</div>
                        <div class="setting-desc">${escapeHtml(mistakes.slice(0, 6).map((m) => m.word).join(', '))}${mistakes.length > 6 ? ' ...' : ''}</div>
                      </div>
                      <button type="button" class="btn btn-primary" data-pick-deck="mistakes">复习</button>
                    </div>`
                  : ''
              }

              <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;border-top:1px solid var(--border);padding-top:12px;">
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn" data-action="export-backup">导出 JSON</button>
                  <button type="button" class="btn" data-action="trigger-import-backup">恢复备份</button>
                  <input type="file" id="backupFileInput" accept=".json" style="display:none" />
                </div>
                <button type="button" class="btn btn-danger" data-action="reset-stats">重置</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="modal-backdrop" data-close-backdrop>
        <div class="modal" role="dialog" aria-modal="true" aria-label="设置">
          <div class="modal-header">
            <h2>设置</h2>
            <button type="button" class="icon-btn" data-close-modal aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="modal-body">
            <div class="setting-row">
              <div>
                <div style="font-weight:600;font-size:.9rem">猜测行数</div>
                <div class="setting-desc">3–10 次，下一轮生效</div>
              </div>
              <input type="number" id="maxAttemptsInput" class="text-field" style="width:72px;text-align:center" min="3" max="10" value="${this.state.settings.maxAttempts}" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:600;font-size:.9rem">显示小写字母</div>
                <div class="setting-desc">棋盘和键盘改为小写</div>
              </div>
              <input type="checkbox" data-setting="lowercase" ${this.state.settings.lowercase ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--correct)" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:600;font-size:.9rem">看释义拼写</div>
                <div class="setting-desc">每轮直接显示词性与释义</div>
              </div>
              <input type="checkbox" data-setting="showMeaningPrompt" ${this.state.settings.showMeaningPrompt ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--correct)" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:600;font-size:.9rem">揭晓时自动朗读</div>
                <div class="setting-desc">使用浏览器内置英语语音</div>
              </div>
              <input type="checkbox" data-setting="autoSpeak" ${this.state.settings.autoSpeak ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--correct)" />
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private bindDomEvents(): void {
    this.root.querySelectorAll<HTMLElement>('[data-open-modal]').forEach((el) => {
      el.addEventListener('click', () => {
        this.round.lastRevealedRow = -1;
        this.modal = el.dataset.openModal as ModalKind;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-open-studio]').forEach((el) => {
      el.addEventListener('click', () => {
        this.round.lastRevealedRow = -1;
        this.modal = 'decks';
        this.deckTab = (el.dataset.openStudio as DeckTab) || 'import';
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => {
        this.round.lastRevealedRow = -1;
        this.modal = 'none';
        this.render();
      });
    });

    this.root.querySelector<HTMLElement>('[data-close-backdrop]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        this.round.lastRevealedRow = -1;
        this.modal = 'none';
        this.render();
      }
    });

    this.root.querySelectorAll<HTMLElement>('[data-deck-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        this.deckTab = el.dataset.deckTab as DeckTab;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-select-deck], [data-pick-deck]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-delete-deck]')) return;
        const id = el.dataset.selectDeck ?? el.dataset.pickDeck;
        if (!id) return;
        this.state.activeDeckId = id;
        this.persist();
        this.modal = 'none';
        this.startNewRound();
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-delete-deck]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.deleteDeck;
        if (!id) return;
        this.state.customDecks = this.state.customDecks.filter((d) => d.id !== id);
        if (this.state.activeDeckId === id) {
          this.state.activeDeckId = BUILTIN_DECKS[0].id;
          this.startNewRound();
        }
        this.persist();
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      el.addEventListener('click', () => {
        const key = el.dataset.key;
        if (!key) return;
        if (key === 'ENTER') this.handleSubmit();
        else if (key === 'BACK') this.handleBackspace();
        else this.handleLetter(key);
        el.blur();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) => {
      el.addEventListener('click', () => {
        const act = el.dataset.action;
        if (act === 'toggle-theme') {
          this.round.lastRevealedRow = -1;
          this.state.settings.theme = this.state.settings.theme === 'dark' ? 'light' : 'dark';
          this.applyTheme();
          this.persist();
          this.render();
        } else if (act === 'hint') {
          this.handleHint();
        } else if (act === 'speak') {
          this.speakWord(this.round.entry.word);
        } else if (act === 'giveup') {
          this.handleGiveUp();
        } else if (act === 'next') {
          this.startNewRound(this.round.entry.word);
          this.render();
        } else if (act === 'share') {
          void this.handleShare();
        } else if (act === 'fill-sample-list') {
          this.importName = this.importName || '自测词表';
          this.importText = [
            'idempotent adj. 幂等的（多次执行结果一致）',
            'sharding n. 数据分片 / 分库分表',
            'fallback n. 降级兜底方案',
            'latency n. 请求延迟',
            'deadlock n. 死锁',
          ].join('\n');
          this.render();
        } else if (act === 'save-import-deck') {
          const parsed = parseWordList(this.importText);
          if (parsed.entries.length === 0) return;
          const newDeck: WordDeck = {
            id: `custom-${Date.now()}`,
            name: this.importName.trim() || `自定义 (${parsed.entries.length} 词)`,
            subtitle: `导入词表 · ${parsed.entries.length} 词`,
            icon: '',
            category: 'custom',
            words: parsed.entries,
            createdAt: Date.now(),
          };
          this.state.customDecks.unshift(newDeck);
          this.state.activeDeckId = newDeck.id;
          this.persist();
          this.importName = '';
          this.importText = '';
          this.modal = 'none';
          this.startNewRound();
          this.render();
          this.showToast(`已导入 ${newDeck.words.length} 词`, 'success');
        } else if (act === 'fill-sample-passage') {
          this.extractPassage = SAMPLE_PASSAGE;
          this.extractedCandidates = extractWordsFromPassage(this.extractPassage);
          this.selectedExtracted = new Set(this.extractedCandidates.slice(0, 12).map((c) => c.word));
          this.render();
        } else if (act === 'run-extract') {
          const ta = this.root.querySelector<HTMLTextAreaElement>('#passageTextarea');
          this.extractPassage = ta ? ta.value : this.extractPassage;
          this.extractedCandidates = extractWordsFromPassage(this.extractPassage);
          this.selectedExtracted = new Set(this.extractedCandidates.slice(0, 15).map((c) => c.word));
          this.render();
        } else if (act === 'select-all-extracted') {
          this.selectedExtracted = new Set(this.extractedCandidates.map((c) => c.word));
          this.render();
        } else if (act === 'clear-all-extracted') {
          this.selectedExtracted.clear();
          this.render();
        } else if (act === 'save-extracted-deck') {
          const words: WordEntry[] = this.extractedCandidates
            .filter((c) => this.selectedExtracted.has(c.word))
            .map((c) => ({ word: c.word, meaning: '提取自英文段落' }));
          if (words.length === 0) return;
          const deck: WordDeck = {
            id: `extract-${Date.now()}`,
            name: this.extractDeckName.trim() || '段落抽词',
            subtitle: `段落提取 · ${words.length} 词`,
            icon: '',
            category: 'custom',
            words,
            createdAt: Date.now(),
          };
          this.state.customDecks.unshift(deck);
          this.state.activeDeckId = deck.id;
          this.persist();
          this.modal = 'none';
          this.startNewRound();
          this.render();
          this.showToast(`已生成 ${words.length} 词练习`, 'success');
        } else if (act === 'export-backup') {
          const blob = new Blob([exportStateJson(this.state)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `wordles-backup-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          URL.revokeObjectURL(url);
        } else if (act === 'trigger-import-backup') {
          this.root.querySelector<HTMLInputElement>('#backupFileInput')?.click();
        } else if (act === 'reset-stats') {
          const keepDecks = this.state.customDecks;
          const keepSettings = this.state.settings;
          const keepDeckId = this.state.activeDeckId;
          this.state = createDefaultState(keepDeckId);
          this.state.customDecks = keepDecks;
          this.state.settings = keepSettings;
          this.persist();
          this.render();
        }
        el.blur();
      });
    });

    this.root.querySelector<HTMLInputElement>('[data-toggle="meaning"]')?.addEventListener('change', (e) => {
      this.round.lastRevealedRow = -1;
      this.state.settings.showMeaningPrompt = (e.target as HTMLInputElement).checked;
      this.persist();
      this.render();
    });

    this.root.querySelector<HTMLInputElement>('#maxAttemptsInput')?.addEventListener('change', (e) => {
      const val = Math.min(10, Math.max(3, Number((e.target as HTMLInputElement).value) || 6));
      this.state.settings.maxAttempts = val;
      this.persist();
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-setting]').forEach((input) => {
      input.addEventListener('change', () => {
        this.round.lastRevealedRow = -1;
        const key = input.dataset.setting as 'lowercase' | 'showMeaningPrompt' | 'autoSpeak';
        this.state.settings[key] = input.checked;
        this.persist();
        this.render();
      });
    });

    this.root.querySelector<HTMLInputElement>('#deckNameInput')?.addEventListener('input', (e) => {
      this.importName = (e.target as HTMLInputElement).value;
    });

    this.root.querySelector<HTMLTextAreaElement>('#wordListTextarea')?.addEventListener('input', (e) => {
      this.importText = (e.target as HTMLTextAreaElement).value;
    });
    this.root.querySelector<HTMLTextAreaElement>('#wordListTextarea')?.addEventListener('blur', () => {
      this.render();
    });

    const dropzone = this.root.querySelector<HTMLElement>('#dropzone');
    const txtInput = this.root.querySelector<HTMLInputElement>('#txtFileInput');
    if (dropzone && txtInput) {
      dropzone.addEventListener('click', () => txtInput.click());
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) this.readWordFile(file);
      });
      txtInput.addEventListener('change', () => {
        const file = txtInput.files?.[0];
        if (file) this.readWordFile(file);
      });
    }

    this.root.querySelector<HTMLTextAreaElement>('#passageTextarea')?.addEventListener('input', (e) => {
      this.extractPassage = (e.target as HTMLTextAreaElement).value;
    });
    this.root.querySelector<HTMLInputElement>('#extractDeckNameInput')?.addEventListener('input', (e) => {
      this.extractDeckName = (e.target as HTMLInputElement).value;
    });
    this.root.querySelectorAll<HTMLElement>('[data-toggle-extract]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const word = chip.dataset.toggleExtract;
        if (!word) return;
        if (this.selectedExtracted.has(word)) this.selectedExtracted.delete(word);
        else this.selectedExtracted.add(word);
        this.render();
      });
    });

    this.root.querySelector<HTMLInputElement>('#backupFileInput')?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const imported = parseImportedStateJson(String(reader.result ?? ''));
        if (!imported) {
          this.showToast('备份格式无效', 'error');
          return;
        }
        this.state = imported;
        this.applyTheme();
        this.persist();
        this.modal = 'none';
        this.startNewRound();
        this.render();
        this.showToast('已恢复备份', 'success');
      };
      reader.readAsText(file);
    });
  }

  private readWordFile(file: File): void {
    const reader = new FileReader();
    reader.onload = () => {
      this.importText = String(reader.result ?? '');
      if (!this.importName.trim()) {
        this.importName = file.name.replace(/\.(txt|csv)$/i, '');
      }
      this.render();
    };
    reader.readAsText(file);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/'/g, '&#39;');
}

const mount = document.getElementById('app');
if (mount) {
  new WordlesApp(mount);
}
