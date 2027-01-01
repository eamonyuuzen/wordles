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

class WordlesApp {
  private root: HTMLElement;
  private state: PersistedState;
  private round!: RoundState;
  private modal: ModalKind = 'none';
  private deckTab: DeckTab = 'browse';
  private toast: ToastState | null = null;
  private toastTimer: number | null = null;

  // Studio transient form state
  private importName = '';
  private importText = '';
  private extractDeckName = '段落抽词练习';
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
        name: '错词复习',
        subtitle: `最近未猜出的 ${mistakeWords.length} 个词`,
        icon: '🔁',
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

    // Slightly favor unpracticed or previously missed words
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

  private showToast(text: string, tone: ToastState['tone'] = 'neutral', durationMs = 2800): void {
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
      this.render();
      this.showToast(`还需要输入 ${targetLen - this.round.currentInput.length} 个字母`, 'error', 1800);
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
        this.showToast(`漂亮！第 ${this.round.guesses.length} 次就猜中了`, 'success', 0);
      } else {
        this.showToast('本轮次数已用完，已自动加入错词复习', 'error', 0);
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
      this.showToast(`提示 · 词性：${pos}`, 'hint', 4500);
      return;
    }

    if (
      (this.round.hintLevel === 2 || (this.round.hintLevel === 1 && !pos)) &&
      meaning &&
      !this.state.settings.showMeaningPrompt
    ) {
      this.showToast(`提示 · 释义：${pos ? `${pos} ` : ''}${meaning}`, 'hint', 5500);
      return;
    }

    // Reveal a position letter not yet solved or revealed
    const solved = new Set<number>(this.round.revealedIndices);
    for (const ev of this.round.evaluations) {
      ev.forEach((st, idx) => {
        if (st === 'correct') solved.add(idx);
      });
    }
    const candidates = [...word].map((_, idx) => idx).filter((idx) => !solved.has(idx));
    if (candidates.length === 0) {
      this.showToast('所有位置字母都已揭晓啦', 'hint', 3000);
      return;
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.round.revealedIndices.push(pick);
    const letter = this.formatLetter(word[pick]);
    this.showToast(`提示 · 第 ${pick + 1} 个字母是「${letter}」`, 'hint', 4500);
  }

  private handleGiveUp(): void {
    if (this.round.status !== 'playing') return;
    this.round.status = 'lost';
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
    this.showToast('已揭晓答案，已记入错词复习', 'error', 0);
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
      this.showToast('战绩方块已复制到剪贴板！', 'success', 2400);
    } catch {
      this.showToast('当前环境不支持自动复制', 'error', 2400);
    }
  }

  private speakWord(word: string): void {
    if (!('speechSynthesis' in window)) {
      this.showToast('当前浏览器不支持语音朗读', 'error', 2200);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(word);
      utter.lang = 'en-US';
      utter.rate = 0.92;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors
    }
  }

  private formatLetter(ch: string): string {
    return this.state.settings.lowercase ? ch.toLowerCase() : ch.toUpperCase();
  }

  private updateTileSizeVar(): void {
    const len = this.round.entry.word.length;
    const vw = Math.min(window.innerWidth - 36, 620);
    const gap = 7;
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
            ? `style="animation-delay:${colIdx * 75}ms"`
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
            code === 'ENTER' ? '提交' : code === 'BACK' ? '⌫' : this.formatLetter(code);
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

    const answerCardHtml =
      this.round.status !== 'playing'
        ? `
      <div class="answer-card">
        <div>
          <div class="answer-word">${escapeHtml(this.formatLetter(this.round.entry.word))}</div>
          <div class="answer-meaning">
            ${this.round.entry.pos ? `<strong>${escapeHtml(this.round.entry.pos)}</strong> ` : ''}
            ${escapeHtml(this.round.entry.meaning ?? '（自定义词条，未填写释义）')}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-shrink:0;">
          <button type="button" class="btn" data-action="speak">🔊 发音</button>
          <button type="button" class="btn" data-action="share">📋 分享</button>
          <button type="button" class="btn btn-primary" data-action="next">下一词 ↵</button>
        </div>
      </div>`
        : '';

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand-group">
            <div class="brand-mark">W</div>
            <span class="brand-title">Wordles</span>
            <button type="button" class="deck-trigger" data-open-modal="decks" title="切换词库或导入自定义词表">
              <span>${deck.icon}</span>
              <span>${escapeHtml(deck.name)}</span>
              <span style="opacity:.6">▾</span>
            </button>
          </div>
          <div class="topbar-actions">
            <button type="button" class="icon-btn" data-open-modal="stats" title="学习统计">📊</button>
            <button type="button" class="icon-btn" data-open-modal="settings" title="设置">⚙️</button>
            <button type="button" class="icon-btn" data-action="toggle-theme" title="切换浅色/深色主题">
              ${this.state.settings.theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
        </header>

        <main class="stage">
          <div class="deck-strip" aria-label="词库快速切换">
            ${allDecks
              .map(
                (d) => `
              <button type="button" class="deck-chip ${d.id === deck.id ? 'active' : ''}" data-select-deck="${escapeAttr(d.id)}">
                <span>${d.icon}</span>
                <span>${escapeHtml(d.name)}</span>
              </button>`,
              )
              .join('')}
            <button type="button" class="deck-chip studio" data-open-studio="import">＋ 导入 / 段落抽词</button>
          </div>

          <section class="info-bar">
            <div class="info-meta">
              <span class="pill">${targetLen} 字母</span>
              <span class="pill">已掌握 ${masteredCount}/${deck.words.length}</span>
              <span>剩余 ${Math.max(0, maxAttempts - this.round.guesses.length)} 次</span>
            </div>
            <label class="mode-toggle" title="开启后先看中文释义再拼写英文">
              <input type="checkbox" data-toggle="meaning" ${this.state.settings.showMeaningPrompt ? 'checked' : ''} />
              看释义拼写
            </label>
            ${
              showMeaningBlock
                ? `<div class="meaning-prompt">
                    <div>
                      ${this.round.entry.pos ? `<span class="pos-tag">${escapeHtml(this.round.entry.pos)}</span>` : ''}
                      <span>${escapeHtml(this.round.entry.meaning ?? '')}</span>
                    </div>
                    <button type="button" class="btn" style="padding:4px 10px;font-size:.8rem" data-action="speak">🔊 听发音</button>
                  </div>`
                : ''
            }
          </section>

          <div class="toast-slot" data-toast-slot>
            ${this.toast ? `<div class="toast ${this.toast.tone}">${escapeHtml(this.toast.text)}</div>` : ''}
          </div>

          <section class="board-wrap" aria-label="猜词棋盘">
            <div class="board">${boardRowsHtml}</div>
          </section>

          ${answerCardHtml}

          <div class="action-row">
            <button type="button" class="btn" data-action="hint" ${this.round.status !== 'playing' ? 'disabled' : ''}>💡 渐进提示</button>
            <button type="button" class="btn" data-action="speak">🔊 朗读</button>
            <button type="button" class="btn btn-danger" data-action="giveup" ${this.round.status !== 'playing' ? 'disabled' : ''}>🏳️ 揭晓答案</button>
            <button type="button" class="btn" data-action="next">↻ 换一词</button>
          </div>

          <section class="keyboard" aria-label="虚拟键盘">
            ${keyboardHtml}
          </section>

          <footer class="footer-note">
            纯前端本地运行 · 无需登录 · 进度保存在当前浏览器
          </footer>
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
          <div class="deck-grid">
            ${allDecks
              .map(
                (d) => `
              <div class="deck-card ${d.id === this.state.activeDeckId ? 'active' : ''}" data-pick-deck="${escapeAttr(d.id)}">
                <div class="deck-card-head">
                  <span>${d.icon} ${escapeHtml(d.name)}</span>
                  <span class="pill">${d.words.length} 词</span>
                </div>
                <div class="deck-card-sub">${escapeHtml(d.subtitle)}</div>
                ${
                  d.category === 'custom'
                    ? `<div style="margin-top:6px;display:flex;justify-content:flex-end;">
                        <button type="button" class="btn btn-danger" style="padding:3px 9px;font-size:.76rem" data-delete-deck="${escapeAttr(d.id)}">删除</button>
                      </div>`
                    : ''
                }
              </div>`,
              )
              .join('')}
          </div>
        `;
      } else if (this.deckTab === 'import') {
        tabBody = `
          <div>
            <label class="field-label" for="deckNameInput">词库名称</label>
            <input id="deckNameInput" class="text-field" placeholder="例如：考研核心 50 词 / 本周生词" value="${escapeAttr(this.importName)}" />
          </div>
          <div class="dropzone" id="dropzone">
            <div>点击或拖拽上传 <strong>.txt / .csv</strong> 词库文件</div>
            <div style="font-size:.78rem;margin-top:4px;">每行支持：<code>单词 词性 释义</code>、<code>单词 释义</code> 或纯单词（释义允许含空格）</div>
            <input type="file" id="txtFileInput" accept=".txt,.csv" style="display:none" />
          </div>
          <div>
            <label class="field-label" for="wordListTextarea">或直接粘贴词表</label>
            <textarea id="wordListTextarea" class="textarea-field" placeholder="fallback n. 降级兜底方案&#10;latency n. network request delay&#10;resilient adj. 有弹性的">${escapeHtml(this.importText)}</textarea>
          </div>
          ${
            parsedPreview
              ? `<div class="info-meta">
                  <span class="pill">识别有效词：${parsedPreview.entries.length} 个</span>
                  ${parsedPreview.duplicatesSkipped > 0 ? `<span class="pill">已去重：${parsedPreview.duplicatesSkipped}</span>` : ''}
                  ${parsedPreview.issues.length > 0 ? `<span class="pill" style="color:var(--danger)">格式异常：${parsedPreview.issues.length} 行</span>` : ''}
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
            <button type="button" class="btn" data-action="fill-sample-list">填入示例格式</button>
            <button type="button" class="btn btn-primary" data-action="save-import-deck" ${!parsedPreview || parsedPreview.entries.length === 0 ? 'disabled' : ''}>保存并开始练习</button>
          </div>
        `;
      } else {
        tabBody = `
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="field-label" style="margin:0" for="passageTextarea">粘贴任意英文段落 / 论文摘要 / README</label>
              <button type="button" class="btn" style="padding:4px 10px;font-size:.78rem" data-action="fill-sample-passage">填入示例摘要</button>
            </div>
            <textarea id="passageTextarea" class="textarea-field" placeholder="粘贴一段英文，自动过滤基础虚词并提取核心词汇...">${escapeHtml(this.extractPassage)}</textarea>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" data-action="run-extract">🔍 提取候选词汇</button>
            ${
              this.extractedCandidates.length > 0
                ? `<span class="pill">已选 ${this.selectedExtracted.size} / ${this.extractedCandidates.length} 词</span>
                   <button type="button" class="btn" style="padding:5px 10px;font-size:.8rem" data-action="select-all-extracted">全选</button>
                   <button type="button" class="btn" style="padding:5px 10px;font-size:.8rem" data-action="clear-all-extracted">清空</button>`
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
                  <input id="extractDeckNameInput" class="text-field" value="${escapeAttr(this.extractDeckName)}" placeholder="给这组练习起个名字" />
                  <button type="button" class="btn btn-primary" style="flex-shrink:0" data-action="save-extracted-deck" ${this.selectedExtracted.size === 0 ? 'disabled' : ''}>生成练习</button>
                </div>
              `
              : `<div class="setting-desc">纯前端本地词频过滤，不上传文本，也不依赖任何外部 API。</div>`
          }
        `;
      }

      return `
        <div class="modal-backdrop" data-close-backdrop>
          <div class="modal" role="dialog" aria-modal="true" aria-label="词库与自定义工坊">
            <div class="modal-header">
              <h2>词库中心</h2>
              <button type="button" class="icon-btn" data-close-modal>✕</button>
            </div>
            <div class="modal-body">
              <div class="tabs">
                <button type="button" class="tab-btn ${this.deckTab === 'browse' ? 'active' : ''}" data-deck-tab="browse">📚 内置与我的词库</button>
                <button type="button" class="tab-btn ${this.deckTab === 'import' ? 'active' : ''}" data-deck-tab="import">📂 导入词表</button>
                <button type="button" class="tab-btn ${this.deckTab === 'extract' ? 'active' : ''}" data-deck-tab="extract">✨ 英文段落抽词</button>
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
              <span style="width:20px;font-weight:700">${n}</span>
              <div class="dist-bar-wrap">
                <div class="dist-bar" style="width:${val > 0 ? pct : 8}%">${val}</div>
              </div>
            </div>`;
        })
        .join('');

      return `
        <div class="modal-backdrop" data-close-backdrop>
          <div class="modal" role="dialog" aria-modal="true" aria-label="学习统计">
            <div class="modal-header">
              <h2>学习统计</h2>
              <button type="button" class="icon-btn" data-close-modal>✕</button>
            </div>
            <div class="modal-body">
              <div class="stats-grid">
                <div class="stat-box"><div class="stat-val">${played}</div><div class="stat-lbl">总轮次</div></div>
                <div class="stat-box"><div class="stat-val">${winRate}%</div><div class="stat-lbl">胜率</div></div>
                <div class="stat-box"><div class="stat-val">${currentStreak}</div><div class="stat-lbl">当前连胜</div></div>
                <div class="stat-box"><div class="stat-val">${bestStreak}</div><div class="stat-lbl">最高连胜</div></div>
              </div>

              <div>
                <div class="field-label">猜中次数分布</div>
                <div style="display:flex;flex-direction:column;gap:6px;">${distRows}</div>
              </div>

              ${
                mistakes.length > 0
                  ? `<div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg);padding:12px;border-radius:12px;border:1px solid var(--border);">
                      <div>
                        <div style="font-weight:700;font-size:.9rem">错词复习本（${mistakes.length} 词）</div>
                        <div class="setting-desc">${escapeHtml(mistakes.slice(0, 6).map((m) => m.word).join(', '))}${mistakes.length > 6 ? ' ...' : ''}</div>
                      </div>
                      <button type="button" class="btn btn-primary" data-pick-deck="mistakes">去复习</button>
                    </div>`
                  : ''
              }

              <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;border-top:1px solid var(--border);padding-top:14px;">
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn" data-action="export-backup">⬇ 导出备份 JSON</button>
                  <button type="button" class="btn" data-action="trigger-import-backup">⬆ 恢复备份</button>
                  <input type="file" id="backupFileInput" accept=".json" style="display:none" />
                </div>
                <button type="button" class="btn btn-danger" data-action="reset-stats">清空统计</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    // Settings modal
    return `
      <div class="modal-backdrop" data-close-backdrop>
        <div class="modal" role="dialog" aria-modal="true" aria-label="游戏设置">
          <div class="modal-header">
            <h2>设置</h2>
            <button type="button" class="icon-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            <div class="setting-row">
              <div>
                <div style="font-weight:700;font-size:.92rem">最大猜测行数</div>
                <div class="setting-desc">可设 3~10 次机会（修改后下一轮生效）</div>
              </div>
              <input type="number" id="maxAttemptsInput" class="text-field" style="width:76px;text-align:center" min="3" max="10" value="${this.state.settings.maxAttempts}" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:700;font-size:.92rem">显示小写字母</div>
                <div class="setting-desc">棋盘与虚拟键盘切换为小写展示，更贴近日常阅读习惯</div>
              </div>
              <input type="checkbox" data-setting="lowercase" ${this.state.settings.lowercase ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent)" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:700;font-size:.92rem">看释义拼写模式</div>
                <div class="setting-desc">顶部先给出词性与中文释义，适合针对性背词</div>
              </div>
              <input type="checkbox" data-setting="showMeaningPrompt" ${this.state.settings.showMeaningPrompt ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent)" />
            </div>

            <div class="setting-row">
              <div>
                <div style="font-weight:700;font-size:.92rem">揭晓答案时自动朗读</div>
                <div class="setting-desc">调用浏览器原生英语发音（无需联网 API）</div>
              </div>
              <input type="checkbox" data-setting="autoSpeak" ${this.state.settings.autoSpeak ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent)" />
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private bindDomEvents(): void {
    // Modal openers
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
        this.modal = 'none';
        this.render();
      }
    });

    // Deck tabs
    this.root.querySelectorAll<HTMLElement>('[data-deck-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        this.deckTab = el.dataset.deckTab as DeckTab;
        this.render();
      });
    });

    // Deck selection (strip & modal)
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

    // Delete custom deck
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

    // Virtual keyboard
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

    // Action buttons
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
          this.importName = this.importName || '后端高频自测';
          this.importText = [
            'idempotent adj. 幂等的（多次执行结果一致）',
            'sharding n. 分库分表 / 数据分片',
            'fallback n. 服务降级兜底方案',
            'latency n. 请求延迟',
            'deadlock n. 死锁',
          ].join('\n');
          this.render();
        } else if (act === 'save-import-deck') {
          const parsed = parseWordList(this.importText);
          if (parsed.entries.length === 0) return;
          const newDeck: WordDeck = {
            id: `custom-${Date.now()}`,
            name: this.importName.trim() || `自定义词库 (${parsed.entries.length} 词)`,
            subtitle: `导入词表 · ${parsed.entries.length} 词`,
            icon: '📝',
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
          this.showToast(`已导入「${newDeck.name}」（${newDeck.words.length} 词）`, 'success');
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
            name: this.extractDeckName.trim() || '段落抽词练习',
            subtitle: `英文段落提取 · ${words.length} 词`,
            icon: '✨',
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
          this.showToast(`已生成「${deck.name}」（${words.length} 词）`, 'success');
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

    // Inline meaning toggle
    this.root.querySelector<HTMLInputElement>('[data-toggle="meaning"]')?.addEventListener('change', (e) => {
      this.state.settings.showMeaningPrompt = (e.target as HTMLInputElement).checked;
      this.persist();
      this.render();
    });

    // Settings inputs
    this.root.querySelector<HTMLInputElement>('#maxAttemptsInput')?.addEventListener('change', (e) => {
      const val = Math.min(10, Math.max(3, Number((e.target as HTMLInputElement).value) || 6));
      this.state.settings.maxAttempts = val;
      this.persist();
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-setting]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.setting as 'lowercase' | 'showMeaningPrompt' | 'autoSpeak';
        this.state.settings[key] = input.checked;
        this.persist();
        this.render();
      });
    });

    // Import form inputs
    this.root.querySelector<HTMLInputElement>('#deckNameInput')?.addEventListener('input', (e) => {
      this.importName = (e.target as HTMLInputElement).value;
    });

    this.root.querySelector<HTMLTextAreaElement>('#wordListTextarea')?.addEventListener('input', (e) => {
      this.importText = (e.target as HTMLTextAreaElement).value;
      // Update live preview cleanly without losing focus by re-rendering on blur/debounce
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

    // Passage extract inputs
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

    // Backup restore
    this.root.querySelector<HTMLInputElement>('#backupFileInput')?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const imported = parseImportedStateJson(String(reader.result ?? ''));
        if (!imported) {
          this.showToast('备份文件格式无效', 'error');
          return;
        }
        this.state = imported;
        this.applyTheme();
        this.persist();
        this.modal = 'none';
        this.startNewRound();
        this.render();
        this.showToast('备份恢复成功', 'success');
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
