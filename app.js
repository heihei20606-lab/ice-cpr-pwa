(() => {
  'use strict';

  const STORAGE_KEY = 'ice_cpr_pwa_state_v1';
  const PASS_THRESHOLD_PERCENT = 70;

  const DEFAULT_STATE = () => ({
    records: {},      // { [questionId]: { selected: 'A'|'B'|'C'|'D', status: 'correct'|'wrong', updatedAt: string } }
    bookmarks: [],    // string[]
    mockHistory: [],  // Array<{ id, date, total, correct, wrong, blank, percent, passed, durationSec, limitMin }>
    settings: {
      autoExpandExplanation: false
    }
  });

  // App runtime data
  let questionBank = {
    version: '1.0.0',
    updatedAt: '',
    categories: [],
    questions: []
  };
  let state = loadState();
  let activeTab = 'home';

  // Active Quiz Session (Practice or Mock)
  let session = null;
  /*
    Practice session shape:
    {
      kind: 'practice',
      mode: 'category' | 'wrong' | 'bookmarks',
      title: string,
      questions: Question[],
      index: number,
      unlockedIds: Set<string>,   // questions allowed to be answered/re-answered right now
      explanationOpen: boolean
    }

    Mock session shape:
    {
      kind: 'mock',
      title: '模擬考試',
      questions: Question[],
      index: number,
      answers: { [questionId]: 'A'|'B'|'C'|'D' },
      limitMin: number,
      totalSec: number,
      remainingSec: number,
      startedAt: number,
      timerId: number | null
    }
  */

  let mockConfig = {
    count: 20,
    minutes: 30
  };

  let lastMockResult = null; // { summary, questions, answers }
  let resultFilter = 'wrong';
  let toastTimer = null;
  let modalConfirmHandler = null;

  // DOM References
  const $ = (id) => document.getElementById(id);

  const views = {
    home: $('view-home'),
    mock: $('view-mock-setup'),
    profile: $('view-profile'),
    quiz: $('view-quiz'),
    grid: $('view-grid'),
    result: $('view-mock-result')
  };

  const tabbar = $('bottom-tabbar');
  const tabItems = Array.from(document.querySelectorAll('.tab-item'));

  // ==================== Persistence (localStorage) ====================

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_STATE();
      const parsed = JSON.parse(raw);
      return normalizeState(parsed);
    } catch (err) {
      console.warn('Failed to parse saved state, falling back to default:', err);
      return DEFAULT_STATE();
    }
  }

  function normalizeState(raw) {
    const base = DEFAULT_STATE();
    if (!raw || typeof raw !== 'object') return base;

    if (raw.records && typeof raw.records === 'object') {
      Object.entries(raw.records).forEach(([qId, rec]) => {
        if (rec && (rec.status === 'correct' || rec.status === 'wrong') && typeof rec.selected === 'string') {
          base.records[qId] = {
            selected: rec.selected,
            status: rec.status,
            updatedAt: rec.updatedAt || new Date().toISOString()
          };
        }
      });
    }

    if (Array.isArray(raw.bookmarks)) {
      base.bookmarks = Array.from(new Set(raw.bookmarks.filter((id) => typeof id === 'string')));
    }

    if (Array.isArray(raw.mockHistory)) {
      base.mockHistory = raw.mockHistory
        .filter((item) => item && typeof item.total === 'number' && typeof item.percent === 'number')
        .slice(0, 30);
    }

    if (raw.settings && typeof raw.settings === 'object') {
      base.settings.autoExpandExplanation = Boolean(raw.settings.autoExpandExplanation);
    }

    return base;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save state:', err);
      showToast('儲存進度失敗：瀏覽器空間不足或處於無痕模式');
    }
  }

  // ==================== View Navigation ====================

  function showView(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle('view-active', key === name);
    });

    const isMainTab = name === 'home' || name === 'mock' || name === 'profile';
    tabbar.classList.toggle('hidden', !isMainTab);

    if (isMainTab) {
      activeTab = name;
      tabItems.forEach((btn) => {
        const isActive = btn.dataset.tab === name;
        btn.classList.toggle('active', isActive);
        if (isActive) {
          btn.setAttribute('aria-current', 'page');
        } else {
          btn.removeAttribute('aria-current');
        }
      });
    }
  }

  // ==================== Helpers ====================

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimeMMSS(totalSeconds) {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatDateTime(isoString) {
    try {
      const d = new Date(isoString);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const min = String(d.getMinutes()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
    } catch {
      return '';
    }
  }

  function shuffleArray(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function getValidQuestionIdSet() {
    return new Set(questionBank.questions.map((q) => q.id));
  }

  function getWrongQuestions() {
    return questionBank.questions.filter((q) => state.records[q.id]?.status === 'wrong');
  }

  function getBookmarkedQuestions() {
    const bmSet = new Set(state.bookmarks);
    return questionBank.questions.filter((q) => bmSet.has(q.id));
  }

  function isBookmarked(qId) {
    return state.bookmarks.includes(qId);
  }

  function toggleBookmark(qId) {
    const idx = state.bookmarks.indexOf(qId);
    if (idx >= 0) {
      state.bookmarks.splice(idx, 1);
      saveState();
      showToast('已取消收藏書籤');
      return false;
    } else {
      state.bookmarks.push(qId);
      saveState();
      showToast('已收藏至書籤');
      return true;
    }
  }

  function showToast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2200);
  }

  function openModal({ title, message, confirmText = '確定', cancelText = '取消', danger = false, onConfirm }) {
    $('modal-title').textContent = title;
    $('modal-message').textContent = message;
    $('modal-btn-cancel').textContent = cancelText;
    const confirmBtn = $('modal-btn-confirm');
    confirmBtn.textContent = confirmText;
    confirmBtn.classList.toggle('btn-danger', danger);
    confirmBtn.classList.toggle('btn-next', !danger);
    modalConfirmHandler = onConfirm || null;
    $('modal-backdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('modal-backdrop').classList.add('hidden');
    modalConfirmHandler = null;
  }

  // ==================== Render: Home (Tab 1) ====================

  function renderHome() {
    const total = questionBank.questions.length;
    let mastered = 0;
    let wrong = 0;

    questionBank.questions.forEach((q) => {
      const rec = state.records[q.id];
      if (rec?.status === 'correct') mastered++;
      else if (rec?.status === 'wrong') wrong++;
    });

    const unanswered = Math.max(0, total - mastered - wrong);
    const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;

    $('home-total-progress').textContent = `${mastered} / ${total}`;
    $('home-total-bar').style.width = `${pct}%`;
    $('home-mastered-count').textContent = String(mastered);
    $('home-wrong-inline-count').textContent = String(wrong);
    $('home-unanswered-count').textContent = String(unanswered);

    const validIds = getValidQuestionIdSet();
    const validBookmarksCount = state.bookmarks.filter((id) => validIds.has(id)).length;
    $('badge-wrong-count').textContent = String(wrong);
    $('badge-bookmark-count').textContent = String(validBookmarksCount);

    const listEl = $('category-list');
    listEl.innerHTML = '';

    const sortedCategories = questionBank.categories
      .slice()
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    sortedCategories.forEach((cat) => {
      const catQuestions = questionBank.questions.filter((q) => q.categoryId === cat.id);
      const catTotal = catQuestions.length;
      let catCorrect = 0;
      let catWrong = 0;

      catQuestions.forEach((q) => {
        const rec = state.records[q.id];
        if (rec?.status === 'correct') catCorrect++;
        else if (rec?.status === 'wrong') catWrong++;
      });

      const catDone = catCorrect + catWrong;
      const correctPct = catTotal > 0 ? (catCorrect / catTotal) * 100 : 0;
      const wrongPct = catTotal > 0 ? (catWrong / catTotal) * 100 : 0;
      const allMastered = catTotal > 0 && catCorrect === catTotal;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'category-card';
      card.setAttribute('role', 'listitem');
      card.dataset.categoryId = cat.id;

      card.innerHTML = `
        <div class="category-card-top">
          <div class="category-info">
            <h3 class="category-title">${escapeHtml(cat.title)}</h3>
            <p class="category-subtitle">${escapeHtml(cat.subtitle || '')}</p>
          </div>
          <span class="category-progress-pill ${allMastered ? 'is-done' : ''}">${catDone} / ${catTotal}</span>
        </div>
        <div class="category-card-bottom">
          <div class="category-bar-track" aria-hidden="true">
            <div class="cat-bar-correct" style="width: ${correctPct}%"></div>
            <div class="cat-bar-wrong" style="width: ${wrongPct}%"></div>
          </div>
          <span class="category-mini-status">綠 ${catCorrect} · 紅 ${catWrong}</span>
        </div>
      `;

      card.addEventListener('click', () => startCategoryPractice(cat));
      listEl.appendChild(card);
    });
  }

  // ==================== Practice Mode ====================

  function startCategoryPractice(cat) {
    const qs = questionBank.questions.filter((q) => q.categoryId === cat.id);
    if (qs.length === 0) {
      showToast('此分類暫時未有題目');
      return;
    }

    // Resume from first unanswered question, else start from 0
    const firstUnansweredIdx = qs.findIndex((q) => !state.records[q.id]);
    const startIdx = firstUnansweredIdx >= 0 ? firstUnansweredIdx : 0;

    session = {
      kind: 'practice',
      mode: 'category',
      title: cat.title,
      questions: qs,
      index: startIdx,
      unlockedIds: new Set(),
      explanationOpen: false
    };

    syncExplanationDefaultForCurrentQuestion();
    showView('quiz');
    renderQuiz();
  }

  function startWrongPractice() {
    const wrongQs = getWrongQuestions();
    if (wrongQs.length === 0) {
      showToast('太好了！目前沒有錯題（紅題）');
      return;
    }

    // Unlock all wrong questions in this session so user can immediately re-attempt them
    session = {
      kind: 'practice',
      mode: 'wrong',
      title: '只溫錯題（紅題）',
      questions: wrongQs,
      index: 0,
      unlockedIds: new Set(wrongQs.map((q) => q.id)),
      explanationOpen: false
    };

    showView('quiz');
    renderQuiz();
  }

  function startBookmarksPractice() {
    const bmQs = getBookmarkedQuestions();
    if (bmQs.length === 0) {
      showToast('尚未收藏任何書籤題目');
      return;
    }

    session = {
      kind: 'practice',
      mode: 'bookmarks',
      title: '已收藏書籤',
      questions: bmQs,
      index: 0,
      unlockedIds: new Set(),
      explanationOpen: false
    };

    syncExplanationDefaultForCurrentQuestion();
    showView('quiz');
    renderQuiz();
  }

  function syncExplanationDefaultForCurrentQuestion() {
    if (!session || session.kind !== 'practice') return;
    const q = session.questions[session.index];
    const hasLockedRecord = Boolean(state.records[q.id]) && !session.unlockedIds.has(q.id);
    session.explanationOpen = hasLockedRecord && state.settings.autoExpandExplanation;
  }

  // ==================== Render: Quiz View (Practice + Mock) ====================

  function renderQuiz() {
    if (!session) return;

    const q = session.questions[session.index];
    const total = session.questions.length;
    const isMock = session.kind === 'mock';

    // Toggle topbars
    $('quiz-topbar-practice').classList.toggle('hidden', isMock);
    $('quiz-topbar-mock').classList.toggle('hidden', !isMock);

    if (isMock) {
      $('mock-progress-pill').textContent = `${session.index + 1} / ${total}`;
      updateMockTimerDisplay();
    } else {
      $('quiz-progress-text').textContent = `${session.index + 1} / ${total}`;
      $('quiz-mode-subtitle').textContent = session.title;
      const bmBtn = $('btn-toggle-bookmark');
      const bmActive = isBookmarked(q.id);
      bmBtn.classList.toggle('bookmarked', bmActive);
      bmBtn.setAttribute('aria-pressed', String(bmActive));
    }

    // Question meta & text
    $('question-id-tag').textContent = q.id;
    $('question-text').textContent = q.question;

    const statusPill = $('question-status-pill');
    const redoBtn = $('btn-redo-question');
    const rec = state.records[q.id];
    const isAnsweredLocked = !isMock && Boolean(rec) && !session.unlockedIds.has(q.id);

    if (!isMock && isAnsweredLocked) {
      statusPill.classList.remove('hidden', 'status-correct', 'status-wrong');
      if (rec.status === 'correct') {
        statusPill.textContent = '已掌握（綠）';
        statusPill.classList.add('status-correct');
      } else {
        statusPill.textContent = '錯題（紅）';
        statusPill.classList.add('status-wrong');
      }
      redoBtn.classList.remove('hidden');
    } else if (!isMock && session.mode === 'wrong' && session.unlockedIds.has(q.id)) {
      statusPill.classList.remove('hidden', 'status-correct');
      statusPill.textContent = '重刷錯題';
      statusPill.classList.add('status-wrong');
      redoBtn.classList.add('hidden');
    } else {
      statusPill.classList.add('hidden');
      redoBtn.classList.add('hidden');
    }

    // Render 4 options
    const optionsEl = $('options-list');
    optionsEl.innerHTML = '';
    const letters = ['A', 'B', 'C', 'D'];

    letters.forEach((letter) => {
      const optText = q.options?.[letter];
      if (optText === undefined) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
      btn.dataset.option = letter;

      let indicator = '';

      if (isMock) {
        const chosen = session.answers[q.id];
        if (chosen === letter) {
          btn.classList.add('opt-selected');
          indicator = '●';
        }
      } else if (isAnsweredLocked) {
        btn.disabled = true;
        if (letter === q.answer) {
          btn.classList.add('opt-correct');
          indicator = '✓';
        } else if (letter === rec.selected && rec.selected !== q.answer) {
          btn.classList.add('opt-wrong');
          indicator = '✕';
        }
      }

      btn.innerHTML = `
        <span class="option-letter">${letter}</span>
        <span class="option-text">${escapeHtml(optText)}</span>
        <span class="option-indicator" aria-hidden="true">${indicator}</span>
      `;

      btn.addEventListener('click', () => handleSelectOption(letter));
      optionsEl.appendChild(btn);
    });

    // Explanation Section (Practice mode only)
    const expSection = $('explanation-section');
    if (isMock) {
      expSection.classList.add('hidden');
    } else {
      expSection.classList.remove('hidden');
      $('explanation-answer-line').textContent = `正確答案：${q.answer}`;
      $('explanation-text').textContent = q.explanation || '暫無解釋';
      const refEl = $('explanation-ref');
      if (q.reference) {
        refEl.textContent = `出處 / 條款：${q.reference}`;
        refEl.classList.remove('hidden');
      } else {
        refEl.classList.add('hidden');
      }
      renderExplanationCollapseState();
    }

    // Bottom Prev / Next Buttons
    const prevBtn = $('btn-prev-question');
    const nextBtn = $('btn-next-question');
    prevBtn.disabled = session.index === 0;

    if (isMock && session.index === total - 1) {
      nextBtn.textContent = '交卷';
      nextBtn.disabled = false;
    } else {
      nextBtn.textContent = '下一題';
      nextBtn.disabled = session.index >= total - 1;
    }

    // Scroll quiz area back to top smoothly when switching questions
    $('quiz-scroll-area').scrollTop = 0;
  }

  function renderExplanationCollapseState() {
    if (!session || session.kind !== 'practice') return;
    const panel = $('explanation-panel');
    const toggleBtn = $('btn-toggle-explanation');
    const caret = $('exp-toggle-caret');

    const isOpen = Boolean(session.explanationOpen);
    panel.classList.toggle('hidden', !isOpen);
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
    caret.textContent = isOpen ? '收合 ▴' : '展開 ▾';
  }

  function handleSelectOption(letter) {
    if (!session) return;
    const q = session.questions[session.index];

    if (session.kind === 'mock') {
      session.answers[q.id] = letter;
      renderQuiz();
      return;
    }

    // Practice mode: instant judgement
    const isCorrect = letter === q.answer;
    state.records[q.id] = {
      selected: letter,
      status: isCorrect ? 'correct' : 'wrong',
      updatedAt: new Date().toISOString()
    };
    session.unlockedIds.delete(q.id);
    saveState();

    if (state.settings.autoExpandExplanation) {
      session.explanationOpen = true;
    }

    renderQuiz();
  }

  function goPrevQuestion() {
    if (!session || session.index <= 0) return;
    session.index--;
    if (session.kind === 'practice') {
      syncExplanationDefaultForCurrentQuestion();
    }
    renderQuiz();
  }

  function goNextQuestion() {
    if (!session) return;
    const lastIdx = session.questions.length - 1;

    if (session.kind === 'mock' && session.index === lastIdx) {
      promptSubmitMock();
      return;
    }

    if (session.index < lastIdx) {
      session.index++;
      if (session.kind === 'practice') {
        syncExplanationDefaultForCurrentQuestion();
      }
      renderQuiz();
    }
  }

  // ==================== 6-Column Grid Overview ====================

  function openQuestionGrid() {
    if (!session) return;

    const isMock = session.kind === 'mock';
    $('grid-subtitle').textContent = `${session.title}（共 ${session.questions.length} 題）`;

    const legendEl = $('grid-legend');
    if (isMock) {
      legendEl.innerHTML = `
        <span class="legend-item"><i class="legend-swatch swatch-blue"></i>已作答</span>
        <span class="legend-item"><i class="legend-swatch swatch-gray"></i>未作答</span>
        <span class="legend-item"><i class="legend-swatch swatch-current"></i>當前題目</span>
      `;
    } else {
      legendEl.innerHTML = `
        <span class="legend-item"><i class="legend-swatch swatch-green"></i>答啱</span>
        <span class="legend-item"><i class="legend-swatch swatch-red"></i>答錯</span>
        <span class="legend-item"><i class="legend-swatch swatch-gray"></i>未做</span>
        <span class="legend-item"><i class="legend-swatch swatch-current"></i>當前題目</span>
      `;
    }

    const gridEl = $('question-grid-cells');
    gridEl.innerHTML = '';

    session.questions.forEach((q, idx) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'grid-cell';
      cell.setAttribute('role', 'listitem');
      cell.setAttribute('aria-label', `第 ${idx + 1} 題`);

      if (isMock) {
        if (session.answers[q.id]) {
          cell.classList.add('cell-answered-mock');
        } else {
          cell.classList.add('cell-unanswered');
        }
      } else {
        const rec = state.records[q.id];
        if (rec?.status === 'correct') {
          cell.classList.add('cell-correct');
        } else if (rec?.status === 'wrong') {
          cell.classList.add('cell-wrong');
        } else {
          cell.classList.add('cell-unanswered');
        }
      }

      if (idx === session.index) {
        cell.classList.add('cell-current');
      }

      cell.textContent = String(idx + 1);

      if (!isMock && isBookmarked(q.id)) {
        const dot = document.createElement('span');
        dot.className = 'grid-cell-bookmark-dot';
        dot.setAttribute('aria-hidden', 'true');
        cell.appendChild(dot);
      }

      cell.addEventListener('click', () => {
        session.index = idx;
        if (session.kind === 'practice') {
          syncExplanationDefaultForCurrentQuestion();
        }
        showView('quiz');
        renderQuiz();
      });

      gridEl.appendChild(cell);
    });

    showView('grid');
  }

  // ==================== Mock Exam Mode ====================

  function renderMockSetup() {
    const bankCount = questionBank.questions.length;
    const noteEl = $('mock-count-note');

    if (bankCount === 0) {
      noteEl.textContent = '題庫尚未載入題目';
    } else if (mockConfig.count > bankCount) {
      noteEl.textContent = `目前題庫共 ${bankCount} 題，將隨機抽取全部 ${bankCount} 題作答。`;
    } else {
      noteEl.textContent = `將由題庫（共 ${bankCount} 題）隨機抽取 ${mockConfig.count} 題。`;
    }

    // Render mock history
    const historyCountEl = $('mock-history-count');
    const historyListEl = $('mock-history-list');
    historyCountEl.textContent = `${state.mockHistory.length} 次紀錄`;
    historyListEl.innerHTML = '';

    if (state.mockHistory.length === 0) {
      historyListEl.innerHTML = '<div class="empty-state">尚未有模擬考試紀錄，立即挑戰一次吧！</div>';
      return;
    }

    state.mockHistory.slice(0, 10).forEach((item) => {
      const row = document.createElement('div');
      row.className = 'history-item';
      row.innerHTML = `
        <div class="history-left">
          <span class="history-title">${item.percent}%（${item.correct} / ${item.total} 題）</span>
          <span class="history-meta">${formatDateTime(item.date)} · 用時 ${formatTimeMMSS(item.durationSec)}</span>
        </div>
        <span class="history-badge ${item.passed ? 'history-pass' : 'history-fail'}">
          ${item.passed ? '合格' : '未合格'}
        </span>
      `;
      historyListEl.appendChild(row);
    });
  }

  function startMockExam() {
    const bankCount = questionBank.questions.length;
    if (bankCount === 0) {
      showToast('題庫暫時未有題目');
      return;
    }

    const actualCount = Math.min(mockConfig.count, bankCount);
    const chosenQuestions = shuffleArray(questionBank.questions).slice(0, actualCount);
    const totalSec = mockConfig.minutes * 60;

    stopMockTimer();

    session = {
      kind: 'mock',
      title: '模擬考試',
      questions: chosenQuestions,
      index: 0,
      answers: {},
      limitMin: mockConfig.minutes,
      totalSec,
      remainingSec: totalSec,
      startedAt: Date.now(),
      timerId: null
    };

    session.timerId = setInterval(() => {
      if (!session || session.kind !== 'mock') {
        stopMockTimer();
        return;
      }
      session.remainingSec--;
      updateMockTimerDisplay();

      if (session.remainingSec <= 0) {
        stopMockTimer();
        showToast('時間到，已自動交卷！');
        finalizeMockExam();
      }
    }, 1000);

    showView('quiz');
    renderQuiz();
  }

  function stopMockTimer() {
    if (session && session.kind === 'mock' && session.timerId) {
      clearInterval(session.timerId);
      session.timerId = null;
    }
  }

  function updateMockTimerDisplay() {
    if (!session || session.kind !== 'mock') return;
    $('mock-timer-display').textContent = formatTimeMMSS(session.remainingSec);
    const pct = session.totalSec > 0 ? Math.max(0, (session.remainingSec / session.totalSec) * 100) : 0;
    $('mock-time-fill').style.width = `${pct}%`;

    const bar = $('quiz-topbar-mock');
    bar.classList.toggle('is-urgent', session.remainingSec <= 180);
  }

  function promptSubmitMock() {
    if (!session || session.kind !== 'mock') return;
    const total = session.questions.length;
    const answeredCount = Object.keys(session.answers).length;
    const unanswered = total - answeredCount;

    const msg = unanswered > 0
      ? `你仲有 ${unanswered} 題未作答，確定要立即交卷計分嗎？`
      : `全部 ${total} 題已作答，確定要立即交卷計分嗎？`;

    openModal({
      title: '確認交卷',
      message: msg,
      confirmText: '立即交卷',
      cancelText: '繼續檢查',
      onConfirm: () => {
        closeModal();
        finalizeMockExam();
      }
    });
  }

  function promptExitMock() {
    openModal({
      title: '退出模擬考試？',
      message: '退出後本次作答進度將不會儲存或計分，確定離開嗎？',
      confirmText: '確定退出',
      cancelText: '留低繼續',
      danger: true,
      onConfirm: () => {
        closeModal();
        stopMockTimer();
        session = null;
        showView('mock');
        renderMockSetup();
      }
    });
  }

  function finalizeMockExam() {
    if (!session || session.kind !== 'mock') return;
    stopMockTimer();

    const qs = session.questions;
    const answers = session.answers;
    let correct = 0;
    let wrong = 0;
    let blank = 0;

    qs.forEach((q) => {
      const chosen = answers[q.id];
      if (!chosen) {
        blank++;
      } else if (chosen === q.answer) {
        correct++;
      } else {
        wrong++;
      }
    });

    const total = qs.length;
    const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
    const passed = percent >= PASS_THRESHOLD_PERCENT;
    const durationSec = Math.min(
      session.totalSec,
      Math.max(1, Math.round((Date.now() - session.startedAt) / 1000))
    );

    const summary = {
      id: `mock-${Date.now()}`,
      date: new Date().toISOString(),
      total,
      correct,
      wrong,
      blank,
      percent,
      passed,
      durationSec,
      limitMin: session.limitMin
    };

    state.mockHistory.unshift(summary);
    state.mockHistory = state.mockHistory.slice(0, 30);
    saveState();

    lastMockResult = { summary, questions: qs, answers };
    session = null;
    resultFilter = wrong + blank > 0 ? 'wrong' : 'all';

    renderMockResult();
    showView('result');
  }

  function renderMockResult() {
    if (!lastMockResult) return;
    const { summary, questions, answers } = lastMockResult;

    $('result-date-subtitle').textContent = formatDateTime(summary.date);
    const badge = $('result-pass-badge');
    badge.textContent = summary.passed ? '合格 PASS' : '未合格 FAIL';
    badge.classList.toggle('is-pass', summary.passed);
    badge.classList.toggle('is-fail', !summary.passed);

    $('result-score-percent').textContent = `${summary.percent}%`;
    $('result-score-detail').textContent =
      `答對 ${summary.correct} / ${summary.total} 題 · 用時 ${formatTimeMMSS(summary.durationSec)}（合格線 ${PASS_THRESHOLD_PERCENT}%）`;

    $('result-correct-num').textContent = String(summary.correct);
    $('result-wrong-num').textContent = String(summary.wrong);
    $('result-blank-num').textContent = String(summary.blank);

    $('btn-review-wrong').classList.toggle('active', resultFilter === 'wrong');
    $('btn-review-all').classList.toggle('active', resultFilter === 'all');

    const reviewListEl = $('result-review-list');
    reviewListEl.innerHTML = '';

    const items = questions
      .map((q, idx) => ({ q, idx, chosen: answers[q.id] || null }))
      .filter(({ q, chosen }) => {
        if (resultFilter === 'all') return true;
        return chosen !== q.answer;
      });

    if (items.length === 0) {
      reviewListEl.innerHTML = '<div class="empty-state">全對滿分！沒有任何錯題或未答題目。</div>';
      return;
    }

    items.forEach(({ q, idx, chosen }) => {
      const isCorrect = chosen === q.answer;
      const isBlank = !chosen;

      const card = document.createElement('article');
      card.className = 'review-card';

      let statusHtml = '';
      if (isCorrect) {
        statusHtml = '<span class="review-status-tag tag-correct">答對 ✓</span>';
      } else if (isBlank) {
        statusHtml = '<span class="review-status-tag tag-blank">未作答</span>';
      } else {
        statusHtml = '<span class="review-status-tag tag-wrong">答錯 ✕</span>';
      }

      const yourAnsBlock = !isCorrect
        ? `<div class="review-ans-line review-ans-yours-wrong">
            <strong>你嘅選擇：</strong>${
              isBlank
                ? '未作答'
                : `${chosen}. ${escapeHtml(q.options[chosen] || '')}`
            }
          </div>`
        : '';

      const correctAnsBlock = `
        <div class="review-ans-line review-ans-correct">
          <strong>正確答案：</strong>${q.answer}. ${escapeHtml(q.options[q.answer] || '')}
        </div>
      `;

      const bmActive = isBookmarked(q.id);

      card.innerHTML = `
        <div class="review-card-head">
          <span class="review-q-num">第 ${idx + 1} 題 · ${escapeHtml(q.id)}</span>
          <div style="display:flex;align-items:center;gap:6px;">
            ${statusHtml}
            <button type="button" class="redo-pill review-bm-btn" data-qid="${escapeHtml(q.id)}">
              ${bmActive ? '★ 已收藏' : '☆ 收藏'}
            </button>
          </div>
        </div>
        <h3 class="review-question-text">${escapeHtml(q.question)}</h3>
        <div class="review-answers-box">
          ${yourAnsBlock}
          ${correctAnsBlock}
        </div>
        <div class="review-exp-box">
          <div>${escapeHtml(q.explanation || '')}</div>
          ${q.reference ? `<div class="review-exp-ref">出處 / 條款：${escapeHtml(q.reference)}</div>` : ''}
        </div>
      `;

      const bmBtn = card.querySelector('.review-bm-btn');
      bmBtn.addEventListener('click', () => {
        const nowActive = toggleBookmark(q.id);
        bmBtn.textContent = nowActive ? '★ 已收藏' : '☆ 收藏';
      });

      reviewListEl.appendChild(card);
    });
  }

  // ==================== Profile Page (Tab 3) ====================

  function renderProfile() {
    const validIds = getValidQuestionIdSet();
    let correct = 0;
    let wrong = 0;

    questionBank.questions.forEach((q) => {
      const rec = state.records[q.id];
      if (rec?.status === 'correct') correct++;
      else if (rec?.status === 'wrong') wrong++;
    });

    const answered = correct + wrong;
    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    const bmCount = state.bookmarks.filter((id) => validIds.has(id)).length;

    $('stat-answered').textContent = `${answered} / ${questionBank.questions.length}`;
    $('stat-accuracy').textContent = `${accuracy}%`;
    $('stat-wrong').textContent = String(wrong);
    $('stat-bookmarks').textContent = String(bmCount);

    $('toggle-auto-explain').checked = Boolean(state.settings.autoExpandExplanation);

    $('profile-bank-meta').textContent =
      `題庫版本：v${questionBank.version || '1.0.0'} · 共 ${questionBank.questions.length} 題 · 模擬考紀錄 ${state.mockHistory.length} 次`;
  }

  function exportProgressJson() {
    const payload = {
      app: 'ICE CPR 刷題神器',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      data: state
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    const d = new Date();
    const dateTag = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const filename = `ice-cpr-progress-${dateTag}.json`;

    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showToast(`已匯出進度檔 ${filename}`);
  }

  function handleImportFileSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const incoming = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
        if (!incoming || typeof incoming !== 'object' || (!incoming.records && !incoming.bookmarks && !incoming.mockHistory)) {
          showToast('匯入失敗：JSON 檔案格式不正確');
          return;
        }

        const normalized = normalizeState(incoming);
        const recCount = Object.keys(normalized.records).length;
        const bmCount = normalized.bookmarks.length;
        const mockCount = normalized.mockHistory.length;

        openModal({
          title: '確認匯入進度？',
          message: `偵測到 ${recCount} 條作答紀錄、${bmCount} 個書籤及 ${mockCount} 次模考紀錄。匯入將會覆蓋目前裝置上的進度。`,
          confirmText: '覆蓋匯入',
          cancelText: '取消',
          onConfirm: () => {
            state = normalized;
            saveState();
            closeModal();
            renderHome();
            renderMockSetup();
            renderProfile();
            showToast('進度匯入成功！');
          }
        });
      } catch (err) {
        console.error('Import error:', err);
        showToast('匯入失敗：無法解析 JSON 檔案');
      }
    };
    reader.readAsText(file);
  }

  function promptResetProgress() {
    openModal({
      title: '確認重設所有進度？',
      message: '此操作將永久清除所有答題紀錄、錯題、書籤及模擬考試成績，建議先「匯出進度 (JSON)」備份。',
      confirmText: '確定重設',
      cancelText: '取消',
      danger: true,
      onConfirm: () => {
        state = DEFAULT_STATE();
        saveState();
        closeModal();
        renderHome();
        renderMockSetup();
        renderProfile();
        showToast('已重設所有學習進度');
      }
    });
  }

  // ==================== Network & Service Worker ====================

  function updateNetworkStatus() {
    const pill = $('network-status-pill');
    if (navigator.onLine) {
      pill.textContent = '離線就緒';
      pill.classList.remove('is-offline');
    } else {
      pill.textContent = '離線模式';
      pill.classList.add('is-offline');
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('ServiceWorker registration failed:', err);
        });
      });
    }
  }

  // ==================== Event Wiring ====================

  function bindEvents() {
    // Bottom 3-tab navigation
    tabItems.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        if (target === 'home') {
          renderHome();
          showView('home');
        } else if (target === 'mock') {
          renderMockSetup();
          showView('mock');
        } else if (target === 'profile') {
          renderProfile();
          showView('profile');
        }
      });
    });

    // Home shortcuts
    $('btn-shortcut-wrong').addEventListener('click', startWrongPractice);
    $('btn-shortcut-bookmarks').addEventListener('click', startBookmarksPractice);

    // Practice Quiz topbar & controls
    $('btn-quiz-back').addEventListener('click', () => {
      session = null;
      renderHome();
      showView('home');
    });

    $('btn-open-grid').addEventListener('click', openQuestionGrid);
    $('btn-mock-grid').addEventListener('click', openQuestionGrid);

    $('btn-toggle-bookmark').addEventListener('click', () => {
      if (!session || session.kind !== 'practice') return;
      const q = session.questions[session.index];
      toggleBookmark(q.id);
      renderQuiz();
    });

    $('btn-redo-question').addEventListener('click', () => {
      if (!session || session.kind !== 'practice') return;
      const q = session.questions[session.index];
      session.unlockedIds.add(q.id);
      session.explanationOpen = false;
      renderQuiz();
    });

    $('btn-toggle-explanation').addEventListener('click', () => {
      if (!session || session.kind !== 'practice') return;
      session.explanationOpen = !session.explanationOpen;
      renderExplanationCollapseState();
    });

    $('btn-prev-question').addEventListener('click', goPrevQuestion);
    $('btn-next-question').addEventListener('click', goNextQuestion);

    // Mock topbar buttons
    $('btn-mock-exit').addEventListener('click', promptExitMock);
    $('btn-mock-submit-top').addEventListener('click', promptSubmitMock);

    // Grid view back
    $('btn-grid-back').addEventListener('click', () => {
      showView('quiz');
      renderQuiz();
    });

    // Mock Setup segmented buttons
    $('mock-count-options').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      mockConfig.count = Number(btn.dataset.count);
      $('mock-count-options').querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderMockSetup();
    });

    $('mock-time-options').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      mockConfig.minutes = Number(btn.dataset.minutes);
      $('mock-time-options').querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });

    $('btn-start-mock').addEventListener('click', startMockExam);

    // Mock Result buttons
    $('btn-result-back').addEventListener('click', () => {
      renderMockSetup();
      showView('mock');
    });

    $('btn-result-home').addEventListener('click', () => {
      renderHome();
      showView('home');
    });

    $('btn-result-retake').addEventListener('click', () => {
      renderMockSetup();
      showView('mock');
    });

    $('btn-review-wrong').addEventListener('click', () => {
      resultFilter = 'wrong';
      renderMockResult();
    });

    $('btn-review-all').addEventListener('click', () => {
      resultFilter = 'all';
      renderMockResult();
    });

    // Profile settings & backup
    $('toggle-auto-explain').addEventListener('change', (e) => {
      state.settings.autoExpandExplanation = e.target.checked;
      saveState();
      showToast(e.target.checked ? '已開啟：答題後自動展開解釋' : '已關閉：答案解釋預設收合');
    });

    $('btn-export-progress').addEventListener('click', exportProgressJson);
    $('btn-import-progress').addEventListener('click', () => $('input-import-file').click());
    $('input-import-file').addEventListener('change', handleImportFileSelected);
    $('btn-reset-progress').addEventListener('click', promptResetProgress);

    // Modal actions
    $('modal-btn-cancel').addEventListener('click', closeModal);
    $('modal-btn-confirm').addEventListener('click', () => {
      if (typeof modalConfirmHandler === 'function') {
        modalConfirmHandler();
      } else {
        closeModal();
      }
    });
    $('modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('modal-backdrop')) closeModal();
    });

    // Gentle swipe left/right on quiz screen for mobile ergonomics
    let touchStartX = 0;
    let touchStartY = 0;
    const quizArea = $('quiz-scroll-area');
    quizArea.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    quizArea.addEventListener('touchend', (e) => {
      if (!session || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) {
        if (dx < 0) goNextQuestion();
        else goPrevQuestion();
      }
    }, { passive: true });

    // Online / offline status listeners
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);
  }

  // ==================== Initialization ====================

  async function loadQuestionBank() {
    try {
      const res = await fetch('./questions.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.categories) || !Array.isArray(data.questions)) {
        throw new Error('Invalid questions.json format');
      }
      questionBank = data;
    } catch (err) {
      console.error('Failed to load questions.json:', err);
      showToast('無法載入題庫 questions.json，請透過網頁伺服器或 GitHub Pages 開啟');
    }
  }

  async function init() {
    bindEvents();
    updateNetworkStatus();
    registerServiceWorker();
    await loadQuestionBank();
    renderHome();
    renderMockSetup();
    renderProfile();
    showView(activeTab);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
