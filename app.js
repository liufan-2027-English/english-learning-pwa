(function () {
  'use strict';

  const APP_VERSION = '1.0.0';
  const SCHEMA_VERSION = 1;
  const DB_NAME = 'englishStudioDB';
  const DB_VERSION = 1;
  const DATA = window.ENGLISH_STUDIO_DATA;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  let state;
  let db = null;
  let storageMode = 'IndexedDB';
  let activeView = 'today';
  let activeSession = null;
  let activeLevel = 'L1';
  let errorFilter = 'all';
  let deferredInstallPrompt = null;
  let waitingWorker = null;
  let pendingImportState = null;
  let saveTimer = null;
  let speechVoices = [];
  let speechRunToken = 0;
  let isSpeechPlaying = false;
  let simulatedDate = '';

  const FALLBACK_KEY = 'englishStudioFallbackState';
  const REVIEW_STEPS = [1, 3, 7, 14, 30];
  const LEVEL_ORDER = ['L1', 'L2', 'L3', 'L4'];

  function escapeHTML(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function pad(number) {
    return String(number).padStart(2, '0');
  }

  function dateKey(date = new Date()) {
    if (arguments.length === 0 && simulatedDate) return simulatedDate;
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function dateFromKey(key) {
    const parts = String(key).split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  }

  function addDays(key, amount) {
    const date = dateFromKey(key);
    date.setDate(date.getDate() + amount);
    return dateKey(date);
  }

  function formatDateZh(key) {
    const date = dateFromKey(key);
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 · ${weekdays[date.getDay()]}`;
  }

  function localTime(iso) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function randomId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function shuffle(array) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function createDefaultState() {
    return {
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: {
        voiceURI: '',
        defaultRate: 0.8,
        termStartDate: '2027-03-01',
        offlineVoiceConfirmed: false,
        manualRestDates: [],
        lastExportAt: '',
        lastAutoBackupDate: ''
      },
      placement: {
        done: false,
        suggestedLevel: '',
        date: '',
        score: null,
        pending: null
      },
      currentLevel: 'L1',
      unitProgress: {},
      itemStats: {},
      taskDays: {},
      errors: {},
      sessions: [],
      reviewHistory: [],
      dailyAssignments: {}
    };
  }

  function migrateState(raw) {
    const defaults = createDefaultState();
    if (!raw || typeof raw !== 'object') return defaults;
    if (Number(raw.schemaVersion) > SCHEMA_VERSION) {
      throw new Error('检测到更新版本的数据，请先升级网站程序。');
    }
    const merged = Object.assign({}, defaults, raw);
    merged.settings = Object.assign({}, defaults.settings, raw.settings || {});
    merged.placement = Object.assign({}, defaults.placement, raw.placement || {});
    merged.unitProgress = raw.unitProgress && typeof raw.unitProgress === 'object' ? raw.unitProgress : {};
    merged.itemStats = raw.itemStats && typeof raw.itemStats === 'object' ? raw.itemStats : {};
    merged.taskDays = raw.taskDays && typeof raw.taskDays === 'object' ? raw.taskDays : {};
    merged.errors = raw.errors && typeof raw.errors === 'object' ? raw.errors : {};
    merged.dailyAssignments = raw.dailyAssignments && typeof raw.dailyAssignments === 'object' ? raw.dailyAssignments : {};
    merged.sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
    merged.reviewHistory = Array.isArray(raw.reviewHistory) ? raw.reviewHistory : [];
    merged.currentLevel = LEVEL_ORDER.includes(raw.currentLevel) ? raw.currentLevel : 'L1';
    merged.schemaVersion = SCHEMA_VERSION;
    merged.appVersion = APP_VERSION;
    return merged;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('浏览器不支持 IndexedDB'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = event => {
        const database = event.target.result;
        if (!database.objectStoreNames.contains('kv')) database.createObjectStore('kv');
        if (!database.objectStoreNames.contains('snapshots')) database.createObjectStore('snapshots');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开本地数据库'));
    });
  }

  function idbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function idbPut(storeName, key, value) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('保存被中止'));
    });
  }

  function idbKeys(storeName) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).getAllKeys();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  function idbDelete(storeName, key) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  function withTimeout(promise, milliseconds, message) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), milliseconds);
      Promise.resolve(promise).then(
        value => { clearTimeout(timer); resolve(value); },
        error => { clearTimeout(timer); reject(error); }
      );
    });
  }

  async function loadState() {
    try {
      db = await withTimeout(openDatabase(), 1800, 'IndexedDB启动超时');
      storageMode = 'IndexedDB';
      const saved = await withTimeout(idbGet('kv', 'appState'), 1200, 'IndexedDB读取超时');
      state = migrateState(saved);
    } catch (error) {
      console.warn('IndexedDB不可用，使用本地备份存储。', error);
      storageMode = 'localStorage 兼容模式';
      try {
        const savedText = localStorage.getItem(FALLBACK_KEY);
        state = migrateState(savedText ? JSON.parse(savedText) : null);
      } catch (fallbackError) {
        console.error('本地存储不可用，使用临时内存。', fallbackError);
        storageMode = '临时内存模式';
        state = createDefaultState();
      }
    }
  }

  async function saveStateNow(options = {}) {
    state.updatedAt = new Date().toISOString();
    if (db) {
      await idbPut('kv', 'appState', state);
    } else if (storageMode === 'localStorage 兼容模式') {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
    }
    if (!options.skipSnapshot) await ensureDailySnapshot();
  }

  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveStateNow().catch(error => showToast(`保存失败：${error.message}`, 'error'));
    }, 120);
  }

  async function ensureDailySnapshot() {
    const today = dateKey();
    if (!db || state.settings.lastAutoBackupDate === today) return;
    try {
      const snapshot = JSON.parse(JSON.stringify(state));
      await idbPut('snapshots', `auto-${today}-${Date.now()}`, snapshot);
      state.settings.lastAutoBackupDate = today;
      await idbPut('kv', 'appState', state);
      const keys = (await idbKeys('snapshots')).filter(key => String(key).startsWith('auto-')).sort();
      const stale = keys.slice(0, Math.max(0, keys.length - 10));
      await Promise.all(stale.map(key => idbDelete('snapshots', key)));
    } catch (error) {
      console.warn('自动快照失败', error);
    }
  }

  function allLevels() {
    return DATA.levels;
  }

  function getLevel(levelId) {
    return DATA.levels.find(level => level.id === levelId);
  }

  function getUnit(unitId) {
    for (const level of DATA.levels) {
      const unit = level.units.find(candidate => candidate.id === unitId);
      if (unit) return unit;
    }
    return null;
  }

  function getItem(itemId) {
    for (const level of DATA.levels) {
      for (const unit of level.units) {
        const item = unit.items.find(candidate => candidate.id === itemId);
        if (item) return item;
      }
    }
    return null;
  }

  function getLevelIndex(levelId) {
    return LEVEL_ORDER.indexOf(levelId);
  }

  function getModeForDate(key) {
    const settings = state.settings;
    const restDates = new Set(['2026-12-31', ...(settings.manualRestDates || [])]);
    if (restDates.has(key)) return 'rest';
    if (key < '2026-12-31') return 'prep';
    if (key >= '2027-01-01' && key <= '2027-01-05') return 'ramp';
    if (key === '2027-01-06' || key === '2027-01-07') return 'reduced';
    const termStart = settings.termStartDate || '2027-03-01';
    const day = dateFromKey(key).getDay();
    if (key < termStart) return day === 0 ? 'winter_sunday' : 'winter';
    return day === 0 || day === 6 ? 'term_weekend' : 'term_weekday';
  }

  function modeMeta(mode) {
    const map = {
      prep: { label: '准备日', title: '先让网站认识你的起点', note: '完成语音检查与简短分级，明天按跨年计划休息。' },
      rest: { label: '休息日', title: '今天不安排任务', note: '这是计划中的休息日，不扣进度，也不打断连续学习记录。' },
      ramp: { label: '寒假前启动', title: '轻量恢复节奏', note: '处理一部分到期词，再用稳定短块重建听音链路。' },
      reduced: { label: '最低保底日', title: '时间不多，只守住核心', note: '词汇复习＋当前级别短练即可，不补课、不堆任务。' },
      winter: { label: '寒假强化', title: '把六个小时用在关键处', note: '所有任务包含词汇、听力、语法、阅读、输出和复盘。' },
      winter_sunday: { label: '寒假周日复盘', title: '收束一周，留时间恢复', note: '只做周测、纠错、重写和备份；下午晚上不再加量。' },
      term_weekday: { label: '学期工作日', title: '短时、连续、不断档', note: '工作日晚间完成一项输入、一项输出，周末再做整套和复盘。' },
      term_weekend: { label: '学期周末', title: '集中诊断与输出', note: '把本周错误收束成可复用的句子和词块。' }
    };
    return map[mode] || map.winter;
  }

  function tasksForMode(mode) {
    const common = {
      prep: [
        { id: 'prep-voice', title: '完成 TTS 与离线语音检查', desc: '确认英语语音能逐项播放，并按提示完成手机离线语音测试。', minutes: 15, action: 'settings' },
        { id: 'prep-placement', title: '完成短分级测试', desc: '从 L1–L3 各抽取少量条目，确定听力起点。', minutes: 20, action: 'listening' }
      ],
      rest: [],
      ramp: [
        { id: 'ramp-vocab', title: '不背单词到期复习', desc: '只看英忆中，三秒规则；先暂停新增词。', minutes: 45 },
        { id: 'ramp-listening', title: '分级听力启动', desc: '完成一次当前级别短练；句子先逐块听，不追长材料。', minutes: 30, action: 'listening' },
        { id: 'ramp-grammar', title: '短句纠错与仿写', desc: '完成 6 个中译英短句，标出主谓一致和时态错误。', minutes: 20 },
        { id: 'ramp-record', title: '记录问题', desc: '写下今天最没听清的三个词块或一个语法问题。', minutes: 10 }
      ],
      reduced: [
        { id: 'reduced-vocab', title: '词汇到期复习', desc: '限时处理到期队列，不新增词。', minutes: 20 },
        { id: 'reduced-listening', title: '当前级别保底短练', desc: '只完成一个短单元或到期错题复习。', minutes: 20, action: 'listening' },
        { id: 'reduced-log', title: '留下一句记录', desc: '写下一个没听出的词块或今天最不熟的句块。', minutes: 5 }
      ],
      winter: [
        { id: 'winter-vocab', title: '不背单词到期复习', desc: '45 分钟内执行三秒规则；前两周不增加新词。', minutes: 45 },
        { id: 'winter-word-sound', title: '单词声音识别', desc: '从今天的词中挑 10 个，听音辨义并回写。', minutes: 15, action: 'listening' },
        { id: 'winter-listening', title: '分级听力训练', desc: '当前级别逐块听、选择、听写、跟读并复述。', minutes: 60, action: 'listening' },
        { id: 'winter-recall', title: '前一天句子复述', desc: '关闭字幕听昨天的 3–5 个句块并口头复述。', minutes: 15 },
        { id: 'winter-grammar', title: '语法与中译英短句', desc: '一个语法点＋6–8 句翻译＋改写。', minutes: 45 },
        { id: 'winter-reading', title: '精读与拆句', desc: '找谓语、主干和连接关系，仿写三个句型。', minutes: 45 },
        { id: 'winter-output', title: '写作或口语输出', desc: '独立写作或录音复述；不得先用 AI 代写。', minutes: 60 },
        { id: 'winter-feedback', title: 'AI 批改与重写', desc: '只记录错误类型，完成第二遍重写或重录。', minutes: 45 },
        { id: 'winter-recall2', title: '晚间主动回忆', desc: '不看材料回忆十个词块和三个句型。', minutes: 30 }
      ],
      winter_sunday: [
        { id: 'wintersun-test', title: '本周短测', desc: '只测本周内容：听辨、听写和三个句型，不做整套无关题。', minutes: 60, action: 'listening' },
        { id: 'wintersun-correct', title: '错题回收与重练', desc: '重做本周错题，把仍然遗漏的词块写回主动词块本。', minutes: 45, action: 'errors' },
        { id: 'wintersun-writing', title: '重写一段输出', desc: '从本周作文中选一段重写，重点修正已标出的语法错误。', minutes: 30 },
        { id: 'wintersun-report', title: '导出备份与周报', desc: '复制周报给 AI，并导出 JSON；然后结束本周。', minutes: 15, action: 'records' }
      ],
      term_weekday: [
        { id: 'termwd-vocab', title: '词汇到期复习', desc: '三秒规则复习 25 分钟。', minutes: 25 },
        { id: 'termwd-input', title: '听力或阅读输入', desc: '按当天安排完成一项短输入训练。', minutes: 35, action: 'listening' },
        { id: 'termwd-output', title: '句子或输出训练', desc: '五句中译英，或一次 60 秒录音复述。', minutes: 30 }
      ],
      term_weekend: [
        { id: 'termwe-vocab', title: '本周词汇与词块回收', desc: '回看本周错题与搭配，做一次主动回忆。', minutes: 45 },
        { id: 'termwe-listening', title: '阶段听力', desc: '完成一个单元或一次限时训练。', minutes: 90, action: 'listening' },
        { id: 'termwe-writing', title: '限时写作与重写', desc: '独立完成后交 AI 批改，再重写。', minutes: 60 },
        { id: 'termwe-report', title: '周报与下周调整', desc: '复制周报，记录最大问题和课表变化。', minutes: 45, action: 'records' }
      ]
    };
    return (common[mode] || []).map(task => Object.assign({}, task));
  }

  function getTaskDay(key) {
    if (!state.taskDays[key]) state.taskDays[key] = { tasks: {} };
    if (!state.taskDays[key].tasks) state.taskDays[key].tasks = {};
    return state.taskDays[key];
  }

  function ensureDailyAssignment(key) {
    if (state.dailyAssignments[key]) return state.dailyAssignments[key];
    const level = getLevel(state.currentLevel) || getLevel('L1');
    let unit = level.units.find(candidate => !(state.unitProgress[candidate.id] && state.unitProgress[candidate.id].passed));
    if (!unit) unit = level.units[level.units.length - 1];
    state.dailyAssignments[key] = unit.id;
    queueSave();
    return unit.id;
  }

  function getDueErrors(key = dateKey()) {
    return Object.values(state.errors)
      .filter(error => error.nextDue && error.nextDue <= key)
      .sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
  }

  function getErrorCount() {
    return Object.keys(state.errors).length;
  }

  function getLevelProgress(levelId) {
    const level = getLevel(levelId);
    if (!level) return { attempts: 0, correct: 0 };
    let attempts = 0;
    let correct = 0;
    level.units.forEach(unit => unit.items.forEach(item => {
      const stats = state.itemStats[item.id];
      if (!stats) return;
      attempts += (stats.dictAttempts || 0) + (stats.choiceAttempts || 0);
      correct += (stats.dictCorrect || 0) + (stats.choiceCorrect || 0);
    }));
    return { attempts, correct };
  }

  function levelUnlocked(levelId) {
    return getLevelIndex(levelId) <= getLevelIndex(state.currentLevel);
  }

  function unitUnlocked(unit) {
    const level = getLevel(unit.level);
    if (!level || !levelUnlocked(unit.level)) return false;
    if (unit.number === 1) return true;
    const previous = level.units[unit.number - 2];
    return Boolean(state.unitProgress[previous.id] && state.unitProgress[previous.id].passed);
  }

  function normalizedText(text) {
    return String(text || '')
      .normalize('NFKC')
      .replace(/[‘’]/g, "'")
      .toLowerCase()
      .replace(/[^a-z0-9'\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    const rows = a.length + 1;
    const cols = b.length + 1;
    const matrix = Array.from({ length: rows }, () => Array(cols).fill(0));
    for (let i = 0; i < rows; i += 1) matrix[i][0] = i;
    for (let j = 0; j < cols; j += 1) matrix[0][j] = j;
    for (let i = 1; i < rows; i += 1) {
      for (let j = 1; j < cols; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
      }
    }
    return matrix[a.length][b.length];
  }

  function analyzeDictation(userText, correctText) {
    const user = normalizedText(userText);
    const correct = normalizedText(correctText);
    if (!user) return { correct: false, type: 'missed_completely', distance: correct.length, detail: '完全没有听写出来' };
    if (user === correct) return { correct: true, type: 'correct', distance: 0, detail: '拼写与词序正确' };
    const correctWords = correct.split(' ').filter(Boolean);
    const userWords = user.split(' ').filter(Boolean);
    const missing = correctWords.filter(word => !userWords.includes(word));
    const extra = userWords.filter(word => !correctWords.includes(word));
    const distance = levenshtein(user, correct);
    let type = 'dictation_error';
    if (missing.length && extra.length === 0) type = 'omission';
    else if (distance <= 2 && correct.length >= 4) type = 'spelling_error';
    const detailParts = [];
    if (missing.length) detailParts.push(`可能漏掉：${missing.slice(0, 4).join('、')}`);
    if (extra.length) detailParts.push(`需要核对：${extra.slice(0, 4).join('、')}`);
    if (!detailParts.length) detailParts.push('单词顺序或拼写存在差异');
    return { correct: false, type, distance, detail: detailParts.join('；') };
  }

  function ensureItemStats(itemId) {
    if (!state.itemStats[itemId]) {
      state.itemStats[itemId] = {
        choiceAttempts: 0, choiceCorrect: 0,
        dictAttempts: 0, dictCorrect: 0,
        totalReplays: 0, lastSeen: '', lastCorrect: null
      };
    }
    return state.itemStats[itemId];
  }

  function recordChoice(item, correct, selectedText, replays) {
    const stats = ensureItemStats(item.id);
    stats.choiceAttempts += 1;
    stats.choiceCorrect += correct ? 1 : 0;
    stats.totalReplays += replays || 0;
    stats.lastSeen = dateKey();
    if (!correct) addOrUpdateError(item, 'meaning_misheard', selectedText, replays || 0);
    queueSave();
  }

  function recordDictation(item, userText, analysis, replays) {
    const stats = ensureItemStats(item.id);
    stats.dictAttempts += 1;
    stats.dictCorrect += analysis.correct ? 1 : 0;
    stats.totalReplays += replays || 0;
    stats.lastSeen = dateKey();
    stats.lastCorrect = analysis.correct;
    if (!analysis.correct) addOrUpdateError(item, analysis.type, userText, replays || 0);
    else promoteReviewIfDue(item);
    queueSave();
  }

  function recordSelfRating(item, rating, replays) {
    if (rating === 'clear') return;
    addOrUpdateError(item, rating === 'unfamiliar' ? 'retell_unfamiliar' : 'retell_fuzzy', `自评：${rating === 'unfamiliar' ? '不会' : '不熟'}`, replays || 0, false);
    queueSave();
  }

  function addOrUpdateError(item, type, wrongAnswer, replays, incrementMiss = true) {
    const today = dateKey();
    const existing = state.errors[item.id];
    if (existing) {
      existing.errorTypes = Array.from(new Set([...(existing.errorTypes || []), type]));
      existing.wrongAnswer = wrongAnswer || existing.wrongAnswer;
      existing.replays = Math.max(existing.replays || 0, replays || 0);
      if (incrementMiss) existing.misses = (existing.misses || 0) + 1;
      existing.lastSeen = new Date().toISOString();
      existing.nextDue = addDays(today, 1);
      existing.intervalStage = 0;
      existing.status = 'due';
      return;
    }
    state.errors[item.id] = {
      itemId: item.id,
      level: item.level,
      unitId: item.unitId,
      en: item.en,
      zh: item.zh,
      errorTypes: [type],
      wrongAnswer: wrongAnswer || '',
      replays: replays || 0,
      misses: incrementMiss ? 1 : 0,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      nextDue: addDays(today, 1),
      intervalStage: 0,
      status: 'due'
    };
  }

  function promoteReviewIfDue(item) {
    const error = state.errors[item.id];
    if (!error) return;
    const today = dateKey();
    if (error.nextDue && error.nextDue > today && activeSession && activeSession.mode !== 'review') return;
    error.intervalStage = Math.min((error.intervalStage || 0) + 1, REVIEW_STEPS.length);
    const days = REVIEW_STEPS[Math.min(error.intervalStage, REVIEW_STEPS.length - 1)];
    error.nextDue = addDays(today, days);
    error.status = 'reviewing';
    error.lastCorrect = new Date().toISOString();
    state.reviewHistory.push({ date: today, itemId: item.id, result: 'correct', nextDue: error.nextDue });
  }

  function errorTypeLabel(type) {
    const labels = {
      meaning_misheard: '听音辨义错误', missed_completely: '完全没听出', dictation_error: '听写错误',
      omission: '漏词', spelling_error: '拼写错误', retell_fuzzy: '复述不熟', retell_unfamiliar: '复述不会'
    };
    return labels[type] || type;
  }

  function refreshVoices() {
    try {
      speechVoices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    } catch (error) {
      speechVoices = [];
    }
    return speechVoices;
  }

  function englishVoices() {
    if (!speechVoices.length) refreshVoices();
    return speechVoices.filter(voice => /^en([-_]|$)/i.test(voice.lang || ''));
  }

  function getSelectedVoice() {
    const available = englishVoices();
    if (!available.length) return null;
    return available.find(voice => voice.voiceURI === state.settings.voiceURI) || available[0];
  }

  function waitForVoices() {
    return new Promise(resolve => {
      refreshVoices();
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        refreshVoices();
        resolve(speechVoices);
      };
      if (window.speechSynthesis) window.speechSynthesis.addEventListener('voiceschanged', finish, { once: true });
      setTimeout(finish, 850);
    });
  }

  function cancelSpeech() {
    speechRunToken += 1;
    isSpeechPlaying = false;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    updatePlaybackUI();
  }

  function setPlaybackUI(playing) {
    isSpeechPlaying = playing;
    updatePlaybackUI();
  }

  function updatePlaybackUI() {
    const orb = $('#playOrb');
    if (!orb) return;
    orb.classList.toggle('playing', isSpeechPlaying);
    orb.setAttribute('aria-label', isSpeechPlaying ? '正在播放，点击停止' : '播放当前听力');
    orb.textContent = isSpeechPlaying ? '■' : '▶';
  }

  function speakText(text, rate = 1) {
    return new Promise((resolve, reject) => {
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
        reject(new Error('当前浏览器不支持 TTS。请使用最新版 Chrome 或 Edge。'));
        return;
      }
      const voice = getSelectedVoice();
      if (!voice) {
        reject(new Error('没有检测到英语语音。请在“设置与数据”运行语音检查并安装离线英语语音包。'));
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang || 'en-US';
      utterance.rate = clamp(Number(rate) || 1, 0.5, 1.35);
      utterance.pitch = 1;
      utterance.volume = 1;
      const token = speechRunToken;
      let done = false;
      const complete = (error) => {
        if (done) return;
        done = true;
        if (token !== speechRunToken) {
          resolve();
        } else if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      utterance.onend = () => complete(null);
      utterance.onerror = event => {
        if (event.error === 'canceled' || event.error === 'interrupted') complete(null);
        else complete(new Error(`语音播放失败：${event.error || '未知错误'}`));
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  async function speakParts(parts, rate) {
    cancelSpeech();
    const token = speechRunToken;
    setPlaybackUI(true);
    try {
      for (let index = 0; index < parts.length; index += 1) {
        if (token !== speechRunToken) return;
        await speakText(parts[index], rate);
        if (index < parts.length - 1) await new Promise(resolve => setTimeout(resolve, 380));
      }
    } finally {
      if (token === speechRunToken) setPlaybackUI(false);
    }
  }

  function showToast(message, type = '') {
    const stack = $('#toastStack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`.trim();
    toast.textContent = message;
    stack.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  function openModal(title, bodyHTML, footerHTML = '', onMount = null) {
    const root = $('#modalRoot');
    root.innerHTML = `
      <div class="modal-backdrop" data-action="close-modal">
        <section class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle" data-modal-panel>
          <header class="modal-header">
            <h3 id="modalTitle">${escapeHTML(title)}</h3>
            <button class="modal-close" type="button" data-action="close-modal" aria-label="关闭">×</button>
          </header>
          <div class="modal-body">${bodyHTML}</div>
          ${footerHTML ? `<footer class="modal-footer">${footerHTML}</footer>` : ''}
        </section>
      </div>`;
    if (typeof onMount === 'function') onMount(root);
  }

  function closeModal() {
    const root = $('#modalRoot');
    if (root) root.innerHTML = '';
  }

  function setView(view) {
    cancelSpeech();
    activeView = view;
    $$('.nav-button').forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function render() {
    const root = $('#viewRoot');
    if (!root) return;
    let html = '';
    if (activeView === 'today') html = renderToday();
    else if (activeView === 'listening') html = renderListening();
    else if (activeView === 'errors') html = renderErrors();
    else if (activeView === 'records') html = renderRecords();
    else html = renderSettings();
    root.innerHTML = html;
    updateNetworkPill();
    setTimeout(updatePlaybackUI, 0);
  }

  function pageHeader(eyebrow, title, description, trailing = '') {
    return `
      <header class="view-header">
        <div>
          <p class="eyebrow">${escapeHTML(eyebrow)}</p>
          <h2>${escapeHTML(title)}</h2>
          <p>${escapeHTML(description)}</p>
        </div>
        ${trailing}
      </header>`;
  }

  function plannedTaskCompletion(key, mode) {
    const tasks = tasksForMode(mode);
    const day = getTaskDay(key);
    const done = tasks.filter(task => day.tasks[task.id] && day.tasks[task.id].done).length;
    return { done, total: tasks.length, percent: tasks.length ? Math.round(done / tasks.length * 100) : 100 };
  }

  function totalActualMinutes(key) {
    const day = state.taskDays[key];
    if (!day || !day.tasks) return 0;
    return Object.values(day.tasks).reduce((sum, item) => sum + (Number(item.actualMinutes) || 0), 0);
  }

  function renderTaskList(key, mode) {
    const tasks = tasksForMode(mode);
    if (!tasks.length) return '';
    const day = getTaskDay(key);
    return `
      <ul class="task-list">
        ${tasks.map(task => {
          const record = day.tasks[task.id] || { done: false, actualMinutes: task.minutes };
          const actionButton = task.action
            ? `<button class="task-action" type="button" data-action="open-task" data-target="${escapeHTML(task.action)}">进入</button>`
            : '';
          return `
            <li class="task-item ${record.done ? 'done' : ''}">
              <button class="task-check ${record.done ? 'checked' : ''}" type="button" data-action="toggle-task" data-date="${key}" data-task="${task.id}" aria-label="${record.done ? '标记为未完成' : '标记为完成'}"></button>
              <div class="task-main">
                <p class="task-title">${escapeHTML(task.title)}</p>
                <p class="task-meta">${escapeHTML(task.desc)}${actionButton ? ` ${actionButton}` : ''}</p>
              </div>
              <label class="task-meta">
                <span class="sr-only">实际分钟数</span>
                <input class="number-input task-minute-input" style="width:72px;min-height:34px;padding:5px 7px" type="number" min="0" max="600" value="${Number(record.actualMinutes) || task.minutes}" data-minutes-input data-date="${key}" data-task="${task.id}"> 分
              </label>
            </li>`;
        }).join('')}
      </ul>`;
  }

  function renderToday() {
    const today = dateKey();
    const mode = getModeForDate(today);
    const meta = modeMeta(mode);
    const tasks = tasksForMode(mode);
    const completion = plannedTaskCompletion(today, mode);
    const plannedMinutes = tasks.reduce((sum, task) => sum + task.minutes, 0);
    const actualMinutes = totalActualMinutes(today);
    const dueErrors = getDueErrors(today);
    const assignment = mode !== 'rest' ? ensureDailyAssignment(today) : '';
    const assignedUnit = assignment ? getUnit(assignment) : null;
    const placementText = state.placement.done
      ? `已分级：${state.placement.suggestedLevel} · ${state.placement.score}%`
      : '尚未完成分级测试';
    const lastExport = state.settings.lastExportAt;
    const exportAge = lastExport ? Math.floor((dateFromKey(today) - new Date(lastExport)) / 86400000) : 99;
    let primaryButton = '';
    if (mode === 'prep') primaryButton = '<button class="btn btn-secondary" type="button" data-action="open-task" data-target="settings">语音检查</button>';
    else if (mode !== 'rest') primaryButton = '<button class="btn btn-secondary" type="button" data-action="open-task" data-target="listening">开始今日听力</button>';

    const backupNotice = exportAge >= 7 && completedStudyDays().length + state.sessions.length > 0
      ? `<div class="notice"><span>↻</span><div><strong>本周备份提醒</strong>记录只保存在当前浏览器，建议导出一次 JSON 并复制周报到 AI 复盘。</div><button class="btn btn-small btn-soft" type="button" data-action="backup-json">导出备份</button></div>`
      : '';

    return `
      <div class="view">
        ${pageHeader('Today · 今日学习', meta.title, meta.note)}
        ${backupNotice}
        <section class="card hero-card ${mode === 'rest' ? 'rest' : ''} ${mode === 'ramp' || mode === 'reduced' ? 'compact' : ''}">
          <div class="hero-top">
            <div>
              <p class="hero-date">${escapeHTML(formatDateZh(today))}</p>
              <h3 class="hero-title">${mode === 'rest' ? '休息也是计划的一部分' : `${tasks.length} 项任务 · 计划 ${plannedMinutes} 分钟`}</h3>
              <p class="hero-note">${mode === 'rest' ? '今天无需补做昨天的内容。关掉学习软件，明天再继续。' : '每项只记录真实完成的分钟数。做不完时先完成标有“进入”的核心任务。'}</p>
            </div>
            <span class="hero-badge">${escapeHTML(meta.label)}</span>
          </div>
          <div class="hero-stats">
            <div class="hero-progress-wrap">
              <div class="progress-label"><span>任务完成</span><strong>${completion.done}/${completion.total}</strong></div>
              <div class="progress-track"><div class="progress-fill" style="width:${completion.percent}%"></div></div>
            </div>
            <div>${primaryButton}</div>
          </div>
        </section>

        ${mode === 'rest' ? `
          <section class="section card empty-state">
            <span class="empty-icon">☕</span>
            <strong>${escapeHTML(meta.title)}</strong>
            <p>休息日不会降低连续学习统计，也不需要清空学习记录。</p>
          </section>` : `
          <div class="section dashboard-grid">
            <section class="card card-body">
              <h3 class="section-heading">今日清单</h3>
              ${renderTaskList(today, mode)}
            </section>
            <aside class="quick-stack">
              <section class="card quick-card">
                <h3>当前听力</h3>
                <p>${assignedUnit ? `${escapeHTML(getLevel(assignedUnit.level).name)} · 第 ${assignedUnit.number} 单元《${escapeHTML(assignedUnit.title)}》` : escapeHTML(placementText)}</p>
                <button class="btn btn-wide" type="button" data-action="open-task" data-target="listening">${state.placement.done ? '进入当前单元' : '先完成分级测试'}</button>
              </section>
              <section class="card quick-card">
                <h3>今日回收</h3>
                <div class="stat-row"><span class="stat-label">到期错题</span><span class="stat-number">${dueErrors.length}</span></div>
                <div class="stat-row"><span class="stat-label">实际学习</span><span class="stat-number">${actualMinutes}<small> 分钟</small></span></div>
                <div class="stat-row"><span class="stat-label">当前等级</span><span class="stat-number">${state.currentLevel}</span></div>
                <div class="button-row" style="margin-top:12px">
                  <button class="btn btn-small btn-soft" type="button" data-action="open-task" data-target="errors">看错题</button>
                  <button class="btn btn-small btn-secondary" type="button" data-action="open-task" data-target="records">周报</button>
                </div>
              </section>
            </aside>
          </div>`}
      </div>`;
  }

  function placementItemIds() {
    const ids = [];
    ['L1', 'L2', 'L3'].forEach(levelId => {
      const level = getLevel(levelId);
      ids.push(level.units[0].items[1].id, level.units[2].items[3].id, level.units[4].items[5].id);
    });
    return ids;
  }

  function renderListening() {
    if (activeSession) return renderExercise();
    if (state.placement.pending) {
      const items = state.placement.pending.itemIds.map(getItem).filter(Boolean);
      if (items.length) {
        activeSession = {
          mode: 'placement', items, index: state.placement.pending.index || 0,
          results: state.placement.pending.results || [], rate: 0.85, phase: 'choice',
          replays: 0, options: [], choiceAnswered: false, choiceCorrect: null,
          selectedOption: null, dictationInput: '', dictationResult: null,
          revealed: false, selfRating: '', completed: false
        };
        prepareSessionItem();
        return renderExercise();
      }
    }
    if (!levelUnlocked(activeLevel)) activeLevel = state.currentLevel;
    const level = getLevel(activeLevel);
    const dueErrors = getDueErrors();
    const currentLevelMeta = getLevel(state.currentLevel);

    const placementPanel = !state.placement.done ? `
      <section class="card card-body" style="margin-bottom:16px">
        <div class="toolbar" style="margin-bottom:8px">
          <div>
            <p class="eyebrow">起始定位</p>
            <h3 class="section-heading">先做一次短分级，不靠感觉猜起点</h3>
            <p class="section-description">共 12 项：L1、L2、L3 各 3 项，只听辨中文，不做长句听写。完成后系统给出起始等级。</p>
          </div>
          <button class="btn" type="button" data-action="start-placement">开始分级测试</button>
        </div>
      </section>` : `<div class="notice success"><span>✓</span><div><strong>当前起点：${escapeHTML(currentLevelMeta.name)}</strong>可在下方查看已解锁等级；单元准确率达到 80% 才进入下一单元。</div></div>`;

    return `
      <div class="view">
        ${pageHeader('Listening Lab · 听力实验室', '固定难度，逐块重建', '每一条都单独生成 TTS：先听辨，再听写，最后跟读和复述。听不清就停在短块，不盲目重复整句。')}
        ${placementPanel}
        ${dueErrors.length ? `<div class="notice"><span>↻</span><div><strong>有 ${dueErrors.length} 条到期错题</strong>复习优先于新单元，避免只学新的、不回收旧的。</div><button class="btn btn-small btn-soft" type="button" data-action="start-due-review">开始到期复习</button></div>` : ''}
        <div class="level-tabs">
          ${DATA.levels.map(item => {
            const unlocked = levelUnlocked(item.id);
            const progress = getLevelProgress(item.id);
            const doneUnits = item.units.filter(unit => state.unitProgress[unit.id] && state.unitProgress[unit.id].passed).length;
            return `
              <button class="level-tab ${activeLevel === item.id ? 'active' : ''} ${unlocked ? '' : 'locked'}" type="button" data-action="select-level" data-level="${item.id}" ${unlocked ? '' : 'disabled'}>
                <strong>${escapeHTML(item.name)}</strong>
                <span>${escapeHTML(item.range)}</span>
                <span>${unlocked ? `${doneUnits}/6 单元 · ${progress.attempts} 次作答` : '先完成前一级'}</span>
              </button>`;
          }).join('')}
        </div>
        <section class="card card-body" style="margin-bottom:16px">
          <div class="toolbar" style="margin-bottom:6px">
            <div>
              <h3 class="section-heading">${escapeHTML(level.name)}</h3>
              <p class="section-description">${escapeHTML(level.description)} 默认语速 ${level.defaultRate}×；变速只改变播放速度，不改变材料等级。</p>
            </div>
            <button class="btn btn-small btn-secondary" type="button" data-action="play-level-example">播放本级示例</button>
          </div>
        </section>
        <div class="unit-grid">
          ${level.units.map(unit => {
            const unlocked = unitUnlocked(unit);
            const progress = state.unitProgress[unit.id];
            const assigned = ensureDailyAssignment(dateKey()) === unit.id;
            let status = unlocked ? (progress && progress.passed ? '已通过' : '可学习') : '未解锁';
            if (assigned && unlocked && !(progress && progress.passed)) status = '今日当前';
            return `
              <article class="unit-card ${assigned ? 'current' : ''} ${progress && progress.passed ? 'passed' : ''} ${unlocked ? '' : 'locked'}">
                <div class="unit-number">Unit ${unit.number}</div>
                <h3>${escapeHTML(unit.title)}</h3>
                <p>8 项 · ${escapeHTML(level.range)}<br>${progress && progress.bestAccuracy != null ? `最好成绩 ${progress.bestAccuracy}%` : '尚未完成'}</p>
                <span class="unit-status">${status}</span>
                <button class="btn btn-wide ${unlocked ? '' : 'btn-secondary'}" type="button" data-action="start-unit" data-unit="${unit.id}" ${unlocked ? '' : 'disabled'}>进入学习</button>
              </article>`;
          }).join('')}
        </div>
      </div>`;
  }

  function buildChoiceOptions(item) {
    const pool = getLevel(item.level).units.flatMap(unit => unit.items)
      .filter(candidate => candidate.id !== item.id && candidate.zh !== item.zh);
    const distractors = shuffle(pool).slice(0, 3).map(candidate => candidate.zh);
    return shuffle([item.zh, ...distractors]);
  }

  function prepareSessionItem() {
    if (!activeSession) return;
    const item = activeSession.items[activeSession.index];
    if (!item) return;
    activeSession.phase = activeSession.mode === 'review' ? 'dictation' : 'choice';
    activeSession.replays = 0;
    activeSession.options = buildChoiceOptions(item);
    activeSession.choiceAnswered = false;
    activeSession.choiceCorrect = null;
    activeSession.selectedOption = null;
    activeSession.dictationInput = '';
    activeSession.dictationResult = null;
    activeSession.revealed = false;
    activeSession.selfRating = '';
    activeSession.displayMode = 'both';
    const defaultRate = activeSession.mode === 'review' ? state.settings.defaultRate : getLevel(item.level).defaultRate;
    activeSession.rate = defaultRate || 0.8;
  }

  function startSession(unitId, mode = 'unit') {
    const unit = getUnit(unitId);
    if (!unit) return;
    activeSession = {
      mode, unitId, level: unit.level, items: unit.items.slice(), index: 0,
      results: [], rate: getLevel(unit.level).defaultRate, phase: 'choice',
      replays: 0, options: [], choiceAnswered: false, choiceCorrect: null,
      selectedOption: null, dictationInput: '', dictationResult: null,
      revealed: false, selfRating: '', displayMode: 'both', completed: false, startedAt: Date.now()
    };
    prepareSessionItem();
    activeView = 'listening';
    render();
  }

  function startPlacementSession() {
    const ids = placementItemIds();
    state.placement.pending = { itemIds: ids, index: 0, results: [] };
    activeSession = {
      mode: 'placement', items: ids.map(getItem), index: 0, results: [], rate: 0.85,
      phase: 'choice', replays: 0, options: [], choiceAnswered: false,
      choiceCorrect: null, selectedOption: null, dictationInput: '',
      dictationResult: null, revealed: false, selfRating: '', displayMode: 'both', completed: false,
      startedAt: Date.now()
    };
    prepareSessionItem();
    queueSave();
    render();
  }

  function startReviewSession() {
    const due = getDueErrors();
    if (!due.length) {
      showToast('目前没有到期错题。', 'success');
      return;
    }
    const items = due.map(error => getItem(error.itemId)).filter(Boolean);
    activeSession = {
      mode: 'review', level: '复习', items, index: 0, results: [], rate: state.settings.defaultRate,
      phase: 'dictation', replays: 0, options: [], choiceAnswered: false,
      choiceCorrect: null, selectedOption: null, dictationInput: '',
      dictationResult: null, revealed: false, selfRating: '', displayMode: 'both', completed: false,
      startedAt: Date.now()
    };
    prepareSessionItem();
    activeView = 'listening';
    render();
  }

  function currentSessionItem() {
    return activeSession ? activeSession.items[activeSession.index] : null;
  }

  function renderExercise() {
    const session = activeSession;
    if (!session) return renderListening();
    if (session.completed) return renderSessionComplete();
    const item = currentSessionItem();
    if (!item) return renderSessionComplete();
    const progress = Math.round(session.index / session.items.length * 100);
    const level = getLevel(item.level);
    const modeLabel = session.mode === 'placement' ? '分级测试' : session.mode === 'review' ? '到期复习' : `${level.name} · 第 ${getUnit(session.unitId).number} 单元`;
    const showChunkText = session.phase === 'shadow';
    const chunkButtons = item.chunks.map((chunk, index) => `<button class="chunk-button" type="button" data-action="play-chunk" data-chunk="${index}">${showChunkText ? escapeHTML(chunk) : `第 ${index + 1} 块`}</button>`).join('');

    let stageHTML = '';
    if (session.phase === 'choice') {
      const selectedIndex = session.selectedOption;
      stageHTML = `
        <div class="listen-stage">
          <span class="listen-badge">第 1 步 · 听辨选择</span>
          <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
          <p class="play-meta">已重播 ${session.replays} 次 · 最多建议三遍，仍不会就看答案并缩短回 L1</p>
        </div>
        <div class="audio-controls">
          ${[0.65, 0.8, 1, 1.15].map(rate => `<button class="rate-button ${Math.abs(session.rate - rate) < 0.01 ? 'active' : ''}" type="button" data-action="set-rate" data-rate="${rate}">${rate}×</button>`).join('')}
          <button class="ghost-button" type="button" data-action="stop-speech">停止</button>
        </div>
        <div class="chunk-row" aria-label="逐短语播放">${chunkButtons}</div>
        <div class="choice-grid" style="margin-top:18px">
          ${session.options.map((option, index) => {
            let stateClass = '';
            if (session.choiceAnswered) {
              if (option === item.zh) stateClass = 'correct';
              else if (index === selectedIndex) stateClass = 'wrong';
            }
            return `<button class="choice-button ${stateClass}" type="button" data-action="answer-choice" data-option="${index}" ${session.choiceAnswered ? 'disabled' : ''}>${escapeHTML(option)}</button>`;
          }).join('')}
        </div>
        ${session.choiceAnswered ? `
          <div class="feedback ${session.choiceCorrect ? 'correct' : 'wrong'}">
            <strong>${session.choiceCorrect ? '听辨正确。' : '这次没有听对，已进入错题本。'}</strong>
            ${session.mode === 'placement' ? '下一项继续测试。' : '下一步把声音落实到拼写；看清拼写后再模仿发音。'}
          </div>
          <div class="button-row" style="margin-top:15px">
            ${session.mode === 'placement'
              ? '<button class="btn btn-wide" type="button" data-action="next-item">下一项</button>'
              : '<button class="btn" type="button" data-action="to-dictation">进入听写</button>'}
          </div>` : ''}`;
    } else if (session.phase === 'dictation') {
      const result = session.dictationResult;
      const displayMode = session.displayMode || 'both';
      stageHTML = `
        <div class="listen-stage">
          <span class="listen-badge">第 2 步 · 听写整块</span>
          <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
          <p class="play-meta">已重播 ${session.replays} 次。写错可以重试；连续三遍仍不会，直接查看答案。</p>
        </div>
        <div class="audio-controls">
          ${[0.65, 0.8, 1, 1.15].map(rate => `<button class="rate-button ${Math.abs(session.rate - rate) < 0.01 ? 'active' : ''}" type="button" data-action="set-rate" data-rate="${rate}">${rate}×</button>`).join('')}
          <button class="ghost-button" type="button" data-action="stop-speech">停止</button>
        </div>
        <div class="chunk-row">${chunkButtons}</div>
        <form class="dictation-box" data-form="dictation">
          <input class="text-input" id="dictationInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入你听到的英文" value="${escapeHTML(session.dictationInput)}" ${session.revealed ? 'disabled' : ''}>
          <button class="btn" type="submit" ${session.revealed ? 'disabled' : ''}>检查</button>
        </form>
        ${result ? `<div class="feedback ${result.correct ? 'correct' : 'wrong'}"><strong>${result.correct ? '听写正确。' : '还有差异。'}</strong> ${escapeHTML(result.detail || '')}</div>` : ''}
        ${!session.revealed ? `
          <div class="button-row" style="margin-top:13px">
            <button class="btn btn-small btn-secondary" type="button" data-action="reveal-current">没听出，直接看答案</button>
            ${result && result.correct ? '<button class="btn btn-small" type="button" data-action="to-shadow">查看答案并跟读</button>' : ''}
          </div>` : ''}`;
    } else {
      const result = session.dictationResult;
      stageHTML = `
        <div class="listen-stage" style="padding-bottom:8px">
          <span class="listen-badge">第 3 步 · 跟读与复述</span>
        </div>
        <div class="answer-block">
          ${displayMode === 'both' || displayMode === 'en' ? `<p class="answer-en">${escapeHTML(item.en)}</p>` : ''}
          ${displayMode === 'both' || displayMode === 'zh' ? `<p class="answer-zh">${escapeHTML(item.zh)}</p>` : ''}
          ${displayMode === 'none' ? '<p class="answer-zh">参考文本已隐藏，先尝试完整复述。</p>' : ''}
        </div>
        <div class="audio-controls">
          <button class="rate-button ${displayMode === 'both' ? 'active' : ''}" type="button" data-action="set-display" data-display="both">中英</button>
          <button class="rate-button ${displayMode === 'en' ? 'active' : ''}" type="button" data-action="set-display" data-display="en">仅英文</button>
          <button class="rate-button ${displayMode === 'zh' ? 'active' : ''}" type="button" data-action="set-display" data-display="zh">仅中文</button>
          <button class="rate-button ${displayMode === 'none' ? 'active' : ''}" type="button" data-action="set-display" data-display="none">隐藏文本</button>
        </div>
        <div class="audio-controls">
          ${[0.65, 0.8, 1, 1.15].map(rate => `<button class="rate-button ${Math.abs(session.rate - rate) < 0.01 ? 'active' : ''}" type="button" data-action="set-rate" data-rate="${rate}">${rate}×</button>`).join('')}
        </div>
        <div class="chunk-row">${chunkButtons}</div>
        <p class="section-description" style="text-align:center">先跟读三遍，再遮住英文复述。这里记录自评，不做不可靠的自动发音打分。</p>
        <div class="self-check-grid" style="margin-top:14px">
          <button class="self-check" type="button" data-action="self-rate" data-rating="clear">✓ 清楚<br><small>能主动复述</small></button>
          <button class="self-check" type="button" data-action="self-rate" data-rating="fuzzy">◐ 不熟<br><small>需要提示</small></button>
          <button class="self-check" type="button" data-action="self-rate" data-rating="unfamiliar">× 不会<br><small>再次进入错题</small></button>
        </div>`;
    }

    return `
      <div class="view">
        ${pageHeader('Listening Lab · 练习中', modeLabel, '当前练习的每次重播都会计入记录；答错内容会自动进入错题本。', '<button class="btn btn-small btn-secondary" type="button" data-action="exit-session">退出本轮</button>')}
        <section class="card exercise-shell">
          <div class="exercise-top">
            <div class="exercise-progress">
              <div class="progress-label" style="color:var(--muted)"><span>第 ${session.index + 1} / ${session.items.length} 项</span><strong>${progress}%</strong></div>
              <div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
            </div>
            <span class="tag">${escapeHTML(item.level)} · ${escapeHTML(item.kind === 'sentence' ? '句子' : item.kind === 'chunk' ? '词块' : '单词')}</span>
          </div>
          <div class="exercise-body">${stageHTML}</div>
        </section>
      </div>`;
  }

  function renderSessionComplete() {
    const session = activeSession;
    if (!session) return renderListening();
    const total = Math.max(session.results.length, 1);
    const correctItems = session.results.filter(result => result.correct).length;
    const accuracy = Math.round(correctItems / total * 100);
    const dictCorrect = session.results.filter(result => result.dictationCorrect).length;
    const choiceCorrect = session.results.filter(result => result.choiceCorrect).length;
    let title = '本轮完成';
    let message = '结果已保存到本地，错题会按日期再次出现。';
    if (session.mode === 'placement') {
      const suggested = state.placement.suggestedLevel || state.currentLevel;
      title = `建议从 ${suggested} 开始`;
      message = '分级只看当前听辨表现，不代表能力上限。你可以先在建议级别稳定完成几个单元。';
    } else if (session.mode === 'unit') {
      const passed = accuracy >= 80;
      title = passed ? '单元通过' : '本单元还没有通过';
      message = passed ? '准确率已达到 80%，下一单元已经解锁。' : '准确率需要达到 80%。先复习错题和自动进入次日复习的词块，再重做本单元。';
    }
    return `
      <div class="view">
        ${pageHeader('Session Complete · 本轮结果', title, message)}
        <section class="card session-complete">
          <div class="score-circle"><strong>${accuracy}%</strong></div>
          <h3>${escapeHTML(title)}</h3>
          <p>${escapeHTML(message)}</p>
          <div class="stats-grid" style="margin:20px 0">
            <div class="card stat-card"><strong>${choiceCorrect}</strong><span>听辨正确</span></div>
            <div class="card stat-card"><strong>${dictCorrect}</strong><span>听写正确</span></div>
            <div class="card stat-card"><strong>${session.results.length}</strong><span>完成条目</span></div>
            <div class="card stat-card"><strong>${getDueErrors().length}</strong><span>当前到期错题</span></div>
          </div>
          <div class="button-row" style="justify-content:center">
            <button class="btn" type="button" data-action="return-listening">返回听力首页</button>
            ${session.mode === 'unit' && accuracy < 80 ? `<button class="btn btn-secondary" type="button" data-action="retry-unit" data-unit="${session.unitId}">再练本单元</button>` : ''}
            ${getDueErrors().length ? '<button class="btn btn-soft" type="button" data-action="start-due-review">复习到期错题</button>' : ''}
          </div>
        </section>
      </div>`;
  }

  function renderErrors() {
    const today = dateKey();
    const all = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const due = all.filter(error => error.nextDue && error.nextDue <= today);
    const weak = all.filter(error => (error.errorTypes || []).some(type => type.startsWith('retell_')));
    let list = all;
    if (errorFilter === 'due') list = due;
    if (errorFilter === 'weak') list = weak;
    const cards = list.map(error => `
      <article class="card error-card">
        <div>
          <p class="error-en">${escapeHTML(error.en)}</p>
          <p class="error-zh">${escapeHTML(error.zh)}</p>
          <p class="error-detail">${error.wrongAnswer ? `上次答案：${escapeHTML(error.wrongAnswer)} · ` : ''}重播最多 ${error.replays || 0} 次 · 累计遗漏 ${error.misses || 0} 次 · 下次复习 ${escapeHTML(error.nextDue || '—')}</p>
          <div class="tag-row">
            <span class="tag">${escapeHTML(error.level)} · ${escapeHTML(error.unitId)}</span>
            ${(error.errorTypes || []).map(type => `<span class="tag danger">${escapeHTML(errorTypeLabel(type))}</span>`).join('')}
            ${error.nextDue && error.nextDue <= today ? '<span class="tag danger">今日到期</span>' : '<span class="tag">已排期</span>'}
          </div>
        </div>
        <div class="button-row">
          <button class="btn btn-small btn-soft" type="button" data-action="play-error" data-item="${escapeHTML(error.itemId)}">听一次</button>
          <button class="btn btn-small btn-secondary" type="button" data-action="review-single" data-item="${escapeHTML(error.itemId)}">现在复习</button>
        </div>
      </article>`).join('');

    return `
      <div class="view">
        ${pageHeader('Error Notebook · 错题与词块', '把每次没听出留下痕迹', '错误不是收藏品。每条内容按 1、3、7、14、30 天自动排期；先重做，再看 AI 周报。', `<button class="btn btn-secondary" type="button" data-action="export-errors">复制错题包</button>`)}
        ${due.length ? `<div class="notice"><span>↻</span><div><strong>${due.length} 条已到期</strong>先完成到期复习，再进入新单元。</div><button class="btn btn-small btn-soft" type="button" data-action="start-due-review">开始复习</button></div>` : '<div class="notice success"><span>✓</span><div><strong>今天没有到期错题</strong>新的错误仍会自动进入间隔复习。</div></div>'}
        <div class="toolbar">
          <div class="segmented" role="tablist" aria-label="错题筛选">
            <button class="${errorFilter === 'all' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="all">全部 ${all.length}</button>
            <button class="${errorFilter === 'due' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="due">今日到期 ${due.length}</button>
            <button class="${errorFilter === 'weak' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="weak">复述不熟 ${weak.length}</button>
          </div>
          <span class="section-description">总计 ${all.length} 条</span>
        </div>
        ${cards ? `<div class="error-list">${cards}</div>` : `<section class="card empty-state"><span class="empty-icon">✓</span><strong>${all.length ? '这个筛选下暂无内容' : '错题本还是空的'}</strong><p>进入“听力实验室”完成当前级别，错误会自动收集到这里。</p><button class="btn btn-soft" type="button" style="margin-top:12px" data-action="open-task" data-target="listening">去练听力</button></section>`}
      </div>`;
  }

  function completedStudyDays() {
    return Object.keys(state.taskDays).filter(key => {
      const day = state.taskDays[key];
      return day && day.tasks && Object.values(day.tasks).some(item => item.done);
    }).sort();
  }

  function calculateStreak() {
    let cursor = dateKey();
    let streak = 0;
    const todayDone = completedStudyDays().includes(cursor);
    if (!todayDone) cursor = addDays(cursor, -1);
    for (let steps = 0; steps < 366; steps += 1) {
      const mode = getModeForDate(cursor);
      if (mode === 'rest') {
        cursor = addDays(cursor, -1);
        continue;
      }
      if (completedStudyDays().includes(cursor)) {
        streak += 1;
        cursor = addDays(cursor, -1);
      } else {
        break;
      }
    }
    return streak;
  }

  function recentDateKeys(count) {
    const keys = [];
    for (let offset = count - 1; offset >= 0; offset -= 1) keys.push(addDays(dateKey(), -offset));
    return keys;
  }

  function generateWeeklyReport(days = 7) {
    const end = dateKey();
    const start = addDays(end, -(days - 1));
    const lines = [];
    lines.push('# 英语学习周报（发给 AI 复盘）');
    lines.push('');
    lines.push(`- 范围：${start} 至 ${end}`);
    lines.push(`- 网站版本：${APP_VERSION} / 内容版本：${DATA.contentVersion}`);
    lines.push(`- 当前起点：${state.currentLevel}${state.placement.done ? `；分级测试 ${state.placement.score}%` : '；尚未完成分级'}`);
    lines.push('');
    lines.push('## 每日任务与真实用时');
    recentDateKeys(days).forEach(key => {
      const mode = getModeForDate(key);
      const tasks = tasksForMode(mode);
      const day = getTaskDay(key);
      const done = tasks.filter(task => day.tasks[task.id] && day.tasks[task.id].done).length;
      lines.push(`- ${key}（${modeMeta(mode).label}）：完成 ${done}/${tasks.length} 项，实际 ${totalActualMinutes(key)} 分钟`);
      tasks.forEach(task => {
        const record = day.tasks[task.id];
        if (record && record.done) lines.push(`  - 已完成：${task.title}（${record.actualMinutes || task.minutes} 分钟）`);
      });
    });
    lines.push('');
    lines.push('## 最近听力练习');
    const sessions = state.sessions.filter(session => session.date >= start && session.date <= end).slice(-12);
    if (!sessions.length) lines.push('- 本周没有保存的完整听力练习。');
    else sessions.forEach(session => {
      lines.push(`- ${session.date}｜${session.mode}｜${session.unitId || session.level || ''}｜准确率 ${session.accuracy}%｜完成 ${session.total} 项`);
    });
    lines.push('');
    lines.push('## 当前错题与词块');
    const errors = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!errors.length) lines.push('- 暂无错题。');
    errors.slice(0, 30).forEach((error, index) => {
      lines.push(`${index + 1}. [${error.level} / ${error.unitId}] ${error.en}＝${error.zh}`);
      lines.push(`   - 错误类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`   - 我的答案：${error.wrongAnswer || '无记录'}；漏听/错误次数：${error.misses || 0}；单次最多重播：${error.replays || 0}`);
      lines.push(`   - 下次复习：${error.nextDue || '未排期'}`);
    });
    lines.push('');
    lines.push('## 请 AI 重点帮我');
    lines.push('1. 按共同错误类型归类，不要只逐条翻译。');
    lines.push('2. 判断是词音、词块、语速、拼写还是记忆提取问题。');
    lines.push('3. 给出下一周仍可执行的最小调整，并检查任务量是否超载。');
    return lines.join('\n');
  }

  function generateErrorPack() {
    const errors = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!errors.length) return '# 英语错题包\n\n目前没有错题。';
    const lines = ['# 英语错题包（发给 AI）', '', `导出日期：${dateKey()}`, ''];
    errors.forEach(error => {
      lines.push(`## ${error.en}`);
      lines.push(`- 中文：${error.zh}`);
      lines.push(`- 等级与单元：${error.level} / ${error.unitId}`);
      lines.push(`- 错误类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`- 我的答案：${error.wrongAnswer || '无'}`);
      lines.push(`- 重播/遗漏：${error.replays || 0} / ${error.misses || 0}`);
      lines.push('- 请解释：为什么没听出或写错；然后给 2 个更短练习。');
      lines.push('');
    });
    return lines.join('\n');
  }

  function renderRecords() {
    const studyDays = completedStudyDays();
    const sessions = state.sessions;
    const totalAttempts = sessions.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
    const weightedCorrect = sessions.reduce((sum, item) => sum + (Number(item.correct) || 0), 0);
    const listeningAccuracy = totalAttempts ? Math.round(weightedCorrect / totalAttempts * 100) : 0;
    const totalMinutes = Object.keys(state.taskDays).reduce((sum, key) => sum + totalActualMinutes(key), 0);
    const history = recentDateKeys(14).map(key => {
      const mode = getModeForDate(key);
      if (mode === 'rest') return `<div class="history-cell rest" title="${key} 休息日">休</div>`;
      const completion = plannedTaskCompletion(key, mode);
      const cls = completion.percent >= 100 ? 'high' : completion.done ? 'has-data' : '';
      return `<div class="history-cell ${cls}" title="${key} · ${completion.percent}%">${dateFromKey(key).getDate()}</div>`;
    }).join('');
    const levelBars = DATA.levels.map(level => {
      const progress = getLevelProgress(level.id);
      const accuracy = progress.attempts ? Math.round(progress.correct / progress.attempts * 100) : 0;
      return `
        <div class="skill-bar">
          <div class="skill-bar-head"><span>${escapeHTML(level.name)}</span><strong>${progress.attempts ? `${accuracy}% · ${progress.attempts} 次` : '暂无记录'}</strong></div>
          <div class="progress-track"><div class="progress-fill" style="width:${accuracy}%"></div></div>
        </div>`;
    }).join('');

    return `
      <div class="view">
        ${pageHeader('Records · 记录与复盘', '看趋势，不只看感觉', '连续学习会跳过计划休息日。真实用时和错误类型比“今天学了很久”更有用。', `<button class="btn btn-secondary" type="button" data-action="copy-weekly-report">复制本周报告</button>`)}
        <div class="stats-grid">
          <div class="card stat-card"><strong>${studyDays.length}</strong><span>累计学习日</span></div>
          <div class="card stat-card"><strong>${calculateStreak()}</strong><span>当前连续学习日</span></div>
          <div class="card stat-card"><strong>${totalMinutes}</strong><span>累计实际分钟</span></div>
          <div class="card stat-card"><strong>${listeningAccuracy}%</strong><span>听力累计准确率</span></div>
        </div>
        <div class="section dashboard-grid">
          <section class="card card-body">
            <h3 class="section-heading">最近 14 天</h3>
            <p class="section-description" style="margin-bottom:13px">浅绿表示已打卡，深绿表示任务全部完成，“休”为计划休息日。</p>
            <div class="history-grid">${history}</div>
            <h3 class="section-heading" style="margin-top:24px">各级表现</h3>
            <div class="skill-bars">${levelBars}</div>
          </section>
          <aside class="quick-stack">
            <section class="card quick-card">
              <h3>本周报告</h3>
              <p>报告包含任务完成、真实用时、听力准确率和所有重点错题，复制后直接发到 Codex 对话。</p>
              <button class="btn btn-wide" type="button" data-action="copy-weekly-report">复制给 AI</button>
              <button class="btn btn-wide btn-secondary" type="button" style="margin-top:8px" data-action="backup-json">导出 JSON 备份</button>
            </section>
            <section class="card quick-card">
              <h3>错题总览</h3>
              <div class="stat-row"><span class="stat-label">词块总数</span><span class="stat-number">${getErrorCount()}</span></div>
              <div class="stat-row"><span class="stat-label">今日到期</span><span class="stat-number">${getDueErrors().length}</span></div>
              <button class="btn btn-soft btn-wide" type="button" style="margin-top:10px" data-action="open-task" data-target="errors">打开错题本</button>
            </section>
          </aside>
        </div>
      </div>`;
  }

  function renderSettings() {
    const voices = englishVoices();
    const selectedVoice = getSelectedVoice();
    const voiceStatus = selectedVoice
      ? (selectedVoice.localService
        ? `<div class="voice-status ok"><strong>已检测到本地英语语音：${escapeHTML(selectedVoice.name)}</strong><br>语言：${escapeHTML(selectedVoice.lang)} · 安装后仍需开启飞机模式实测一次。</div>`
        : `<div class="voice-status bad"><strong>当前英语语音可能依赖网络：${escapeHTML(selectedVoice.name)}</strong><br>请选择标有“离线”的语音；如果列表中没有，请安装安卓/系统的英语离线语音包，再用飞机模式测试。</div>`)
      : '<div class="voice-status bad"><strong>尚未检测到英语语音</strong><br>先在手机系统设置中安装 Google 文本转语音的英语离线数据，再返回本页重新检测。</div>';
    const swStatus = 'serviceWorker' in navigator
      ? (window.isSecureContext ? '支持离线缓存（HTTPS 或 localhost）' : '当前地址不能注册离线缓存；请使用 GitHub Pages 的 HTTPS 地址')
      : '当前浏览器不支持 Service Worker';
    const offlineConfirmed = state.settings.offlineVoiceConfirmed;

    return `
      <div class="view">
        ${pageHeader('Settings · 设置与数据', '语音、离线与进度保护', '代码更新和浏览器数据库分开保存。更新不会覆盖学习记录，但更换网址或清理站点数据前必须导出备份。')}
        ${!offlineConfirmed ? '<div class="notice"><span>!</span><div><strong>离线验收还没完成</strong>安装 PWA 后，先联网播放一次；再打开飞行模式，重新打开网站并播放下面的测试句。确认有声后再勾选。</div></div>' : '<div class="notice success"><span>✓</span><div><strong>已确认离线语音测试</strong>请继续使用同一个 GitHub Pages 地址，避免本地进度彼此隔离。</div></div>'}
        <div class="settings-grid">
          <section class="card setting-group">
            <h3>语音与播放</h3>
            <p>网站使用浏览器 TTS，不把整段文章自动切句。每个词块和句子由课程数据单独控制。</p>
            ${voiceStatus}
            <label class="field-label">英语语音
              <select class="select-input" data-setting="voiceURI">
                ${voices.length ? voices.map(voice => `<option value="${escapeHTML(voice.voiceURI)}" ${selectedVoice && selectedVoice.voiceURI === voice.voiceURI ? 'selected' : ''}>${voice.localService ? '离线' : '可能联网'} · ${escapeHTML(voice.name)} · ${escapeHTML(voice.lang)}</option>`).join('') : '<option value="">未检测到英语语音</option>'}
              </select>
            </label>
            <div class="button-row">
              <button class="btn btn-soft" type="button" data-action="voice-test">播放测试句</button>
              <button class="btn btn-secondary" type="button" data-action="voice-refresh">重新检测语音</button>
            </div>
            <label class="field-label">默认语速
              <select class="select-input" data-setting="defaultRate">
                ${[0.65, 0.75, 0.8, 0.9, 1, 1.1, 1.15].map(rate => `<option value="${rate}" ${Math.abs(Number(state.settings.defaultRate) - rate) < 0.01 ? 'selected' : ''}>${rate}×</option>`).join('')}
              </select>
            </label>
            <button class="btn ${offlineConfirmed ? 'btn-secondary' : ''}" type="button" data-action="confirm-offline-voice">${offlineConfirmed ? '重新记录离线语音验收' : '我已用飞机模式确认离线有声'}</button>
          </section>

          <section class="card setting-group">
            <h3>日程模式</h3>
            <p>1 月 8 日起自动使用寒假六小时任务；学期模式的起始日期可自行调整。</p>
            <label class="field-label">学期模式开始日期
              <input class="text-input" type="date" value="${escapeHTML(state.settings.termStartDate || '2027-03-01')}" data-setting="termStartDate">
            </label>
            <div class="notice" style="margin:0"><span>i</span><div>2026-12-31 休息；2027-01-01 至 01-05 启动；01-06 至 01-07 保底；01-08 起寒假强化。</div></div>
            <label class="field-label">临时休息日（逗号分隔，如 2027-02-10）
              <input class="text-input" type="text" value="${escapeHTML((state.settings.manualRestDates || []).join(', '))}" data-setting="manualRestDates" placeholder="YYYY-MM-DD">
            </label>
          </section>

          <section class="card setting-group">
            <h3>本地数据与备份</h3>
            <p>当前存储：${escapeHTML(storageMode)}。每天首次打开保存自动快照，最多保留最近 10 份。</p>
            <div class="button-row">
              <button class="btn" type="button" data-action="backup-json">导出 JSON 备份</button>
              <button class="btn btn-secondary" type="button" data-action="import-json">导入 JSON</button>
            </div>
            <input id="importFile" class="sr-only" type="file" accept="application/json,.json" data-import-file>
            <p>JSON 包含打卡、真实用时、单元进度、错题和设置，不包含账号或密码。</p>
          </section>

          <section class="card setting-group">
            <h3>离线与更新</h3>
            <p>${escapeHTML(swStatus)}</p>
            <div class="voice-status ${waitingWorker ? 'bad' : 'ok'}">
              ${waitingWorker ? '<strong>发现新版本，等待更新</strong><br>先导出备份，再点击下方按钮应用更新。IndexedDB 学习记录不会被清理。' : '<strong>当前程序版本 1.0.0</strong><br>Service Worker 只清理旧程序缓存，不操作学习数据库。'}
            </div>
            <div class="button-row">
              <button class="btn btn-secondary" type="button" data-action="check-update">检查更新</button>
              ${waitingWorker ? '<button class="btn" type="button" data-action="apply-update">备份并更新</button>' : ''}
            </div>
            <button class="btn btn-danger" type="button" data-action="clear-data">清空全部学习数据</button>
          </section>
        </div>
      </div>`;
  }

  function refreshReplayLabels() {
    const meta = $('.play-meta');
    if (!meta || !activeSession) return;
    if (activeSession.phase === 'choice') meta.textContent = `已重播 ${activeSession.replays} 次 · 最多建议三遍，仍不会就看答案并缩短回 L1`;
    if (activeSession.phase === 'dictation') meta.textContent = `已重播 ${activeSession.replays} 次。写错可以重试；连续三遍仍不会，直接查看答案。`;
  }

  async function playCurrentItem(parts) {
    if (!activeSession) return;
    const item = currentSessionItem();
    if (!item) return;
    if (isSpeechPlaying) {
      cancelSpeech();
      return;
    }
    activeSession.replays += 1;
    refreshReplayLabels();
    try {
      await speakParts(parts || item.chunks, activeSession.rate);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function playSingleChunk(index) {
    if (!activeSession) return;
    const item = currentSessionItem();
    if (!item || !item.chunks[index]) return;
    if (isSpeechPlaying) cancelSpeech();
    activeSession.replays += 1;
    refreshReplayLabels();
    try {
      await speakParts([item.chunks[index]], activeSession.rate);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function playItemById(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    try {
      await speakParts(item.chunks, state.settings.defaultRate);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function toggleTask(date, taskId) {
    const mode = getModeForDate(date);
    const task = tasksForMode(mode).find(candidate => candidate.id === taskId);
    if (!task) return;
    const day = getTaskDay(date);
    if (!day.tasks[taskId]) day.tasks[taskId] = { done: false, actualMinutes: task.minutes };
    day.tasks[taskId].done = !day.tasks[taskId].done;
    day.tasks[taskId].actualMinutes = Number(day.tasks[taskId].actualMinutes) || task.minutes;
    day.tasks[taskId].completedAt = day.tasks[taskId].done ? new Date().toISOString() : '';
    queueSave();
    render();
  }

  function updateTaskMinutes(date, taskId, value) {
    const day = getTaskDay(date);
    if (!day.tasks[taskId]) day.tasks[taskId] = { done: false, actualMinutes: 0 };
    day.tasks[taskId].actualMinutes = clamp(Number(value) || 0, 0, 600);
    queueSave();
  }

  function answerChoice(optionIndex) {
    if (!activeSession || activeSession.choiceAnswered) return;
    const item = currentSessionItem();
    const selected = activeSession.options[optionIndex];
    const correct = selected === item.zh;
    activeSession.choiceAnswered = true;
    activeSession.choiceCorrect = correct;
    activeSession.selectedOption = optionIndex;
    recordChoice(item, correct, selected, activeSession.replays);
    render();
  }

  function submitDictation(event) {
    event.preventDefault();
    if (!activeSession || activeSession.phase !== 'dictation' || activeSession.revealed) return;
    const item = currentSessionItem();
    const input = $('#dictationInput');
    activeSession.dictationInput = input ? input.value : activeSession.dictationInput;
    const analysis = analyzeDictation(activeSession.dictationInput, item.en);
    activeSession.dictationResult = analysis;
    recordDictation(item, activeSession.dictationInput, analysis, activeSession.replays);
    render();
    setTimeout(() => {
      const nextInput = $('#dictationInput');
      if (nextInput && !analysis.correct) nextInput.focus();
    }, 0);
  }

  function revealCurrentAnswer() {
    if (!activeSession) return;
    const item = currentSessionItem();
    if (!activeSession.dictationResult) {
      const input = $('#dictationInput');
      if (input) activeSession.dictationInput = input.value;
      const analysis = analyzeDictation(activeSession.dictationInput, item.en);
      activeSession.dictationResult = analysis;
      recordDictation(item, activeSession.dictationInput, analysis, activeSession.replays);
    }
    activeSession.revealed = true;
    activeSession.phase = 'shadow';
    cancelSpeech();
    render();
  }

  function pushCurrentResult(selfRating = '') {
    if (!activeSession) return;
    const item = currentSessionItem();
    const dictationCorrect = activeSession.mode === 'review'
      ? Boolean(activeSession.dictationResult && activeSession.dictationResult.correct)
      : Boolean(activeSession.dictationResult && activeSession.dictationResult.correct);
    const choiceCorrect = activeSession.mode === 'review' ? true : Boolean(activeSession.choiceCorrect);
    const correct = activeSession.mode === 'placement'
      ? choiceCorrect
      : (activeSession.mode === 'review' ? dictationCorrect : choiceCorrect && dictationCorrect);
    const result = {
      itemId: item.id,
      level: item.level,
      unitId: item.unitId,
      choiceCorrect,
      dictationCorrect,
      correct,
      replays: activeSession.replays,
      selfRating,
      userAnswer: activeSession.dictationInput || ''
    };
    activeSession.results.push(result);
    if (activeSession.mode === 'placement') {
      state.placement.pending.results = activeSession.results;
      state.placement.pending.index = activeSession.index + 1;
    }
  }

  function nextItem() {
    if (!activeSession) return;
    cancelSpeech();
    activeSession.index += 1;
    if (activeSession.index >= activeSession.items.length) {
      finishSession();
      return;
    }
    if (activeSession.mode === 'placement' && state.placement.pending) {
      state.placement.pending.index = activeSession.index;
      queueSave();
    }
    prepareSessionItem();
    render();
  }

  function selfRateCurrent(rating) {
    if (!activeSession) return;
    const item = currentSessionItem();
    activeSession.selfRating = rating;
    recordSelfRating(item, rating, activeSession.replays);
    pushCurrentResult(rating);
    nextItem();
  }

  function finishSession() {
    if (!activeSession) return;
    const session = activeSession;
    const total = Math.max(session.results.length, 1);
    const correct = session.results.filter(result => result.correct).length;
    const accuracy = Math.round(correct / total * 100);
    const today = dateKey();

    if (session.mode === 'placement') {
      const byLevel = {};
      session.results.forEach(result => {
        if (!byLevel[result.level]) byLevel[result.level] = { total: 0, correct: 0 };
        byLevel[result.level].total += 1;
        if (result.correct) byLevel[result.level].correct += 1;
      });
      const rate = level => byLevel[level] && byLevel[level].total ? byLevel[level].correct / byLevel[level].total : 0;
      let suggested = 'L4';
      if (rate('L1') < 0.6) suggested = 'L1';
      else if (rate('L2') < 0.6) suggested = 'L2';
      else if (rate('L3') < 0.6) suggested = 'L3';
      state.placement = { done: true, suggestedLevel: suggested, date: today, score: accuracy, pending: null };
      state.currentLevel = suggested;
      activeLevel = suggested;
      state.sessions.push({ id: randomId('place'), date: today, mode: 'placement', level: suggested, unitId: '', total, correct, accuracy, completedAt: new Date().toISOString() });
    } else if (session.mode === 'unit') {
      const old = state.unitProgress[session.unitId] || { bestAccuracy: 0, attempts: 0, passed: false };
      const passed = accuracy >= 80;
      state.unitProgress[session.unitId] = {
        bestAccuracy: Math.max(old.bestAccuracy || 0, accuracy),
        attempts: (old.attempts || 0) + 1,
        passed: Boolean(old.passed || passed),
        passedAt: old.passedAt || (passed ? new Date().toISOString() : '')
      };
      state.sessions.push({ id: randomId('unit'), date: today, mode: 'unit', level: session.level, unitId: session.unitId, total, correct, accuracy, completedAt: new Date().toISOString() });
      const level = getLevel(session.level);
      if (passed && level) {
        const allPassed = level.units.every(unit => state.unitProgress[unit.id] && state.unitProgress[unit.id].passed);
        const nextIndex = getLevelIndex(session.level) + 1;
        if (allPassed && nextIndex < LEVEL_ORDER.length && getLevelIndex(state.currentLevel) <= getLevelIndex(session.level)) {
          state.currentLevel = LEVEL_ORDER[nextIndex];
          activeLevel = state.currentLevel;
          showToast(`本级已全部通过，已解锁 ${state.currentLevel}。`, 'success');
        }
      }
    } else {
      state.sessions.push({ id: randomId('review'), date: today, mode: 'review', level: '复习', unitId: '', total, correct, accuracy, completedAt: new Date().toISOString() });
    }
    session.completed = true;
    session.finishedAccuracy = accuracy;
    queueSave();
    render();
  }

  function startReviewForItem(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    activeSession = {
      mode: 'review', level: item.level, items: [item], index: 0, results: [],
      rate: state.settings.defaultRate, phase: 'dictation', replays: 0,
      options: [], choiceAnswered: false, choiceCorrect: null, selectedOption: null,
      dictationInput: '', dictationResult: null, revealed: false,
      selfRating: '', completed: false, startedAt: Date.now()
    };
    prepareSessionItem();
    activeView = 'listening';
    render();
  }

  async function copyText(text, successMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      showToast(successMessage || '已复制到剪贴板。', 'success');
    } catch (error) {
      openModal('复制失败', `<p>浏览器没有允许自动复制。下面是完整文本，请长按或手动复制：</p><textarea class="text-area" style="min-height:320px">${escapeHTML(text)}</textarea>`, '<button class="btn" type="button" data-action="close-modal">关闭</button>');
    }
  }

  function downloadBlob(filename, content, mime = 'application/json') {
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function backupJson() {
    state.settings.lastExportAt = new Date().toISOString();
    await saveStateNow();
    const payload = JSON.stringify({
      product: 'english-learning-pwa',
      exportedAt: new Date().toISOString(),
      state
    }, null, 2);
    downloadBlob(`英语学习台-备份-${dateKey()}.json`, payload);
    showToast('JSON 备份已导出。', 'success');
    render();
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const imported = parsed.state || parsed;
        const candidate = migrateState(imported);
        pendingImportState = candidate;
        openModal('确认导入备份', `
          <p>导入后将用备份中的记录替换当前浏览器中的学习数据。</p>
          <div class="notice"><span>!</span><div>当前记录会先自动导出一次备份，再执行导入，避免误操作。</div></div>
          <p>备份创建时间：${escapeHTML(candidate.createdAt || '未知')}<br>错题数量：${Object.keys(candidate.errors || {}).length} · 学习日：${Object.keys(candidate.taskDays || {}).length}</p>`,
          '<button class="btn btn-secondary" type="button" data-action="close-modal">取消</button><button class="btn" type="button" data-action="confirm-import">导出当前备份并导入</button>');
      } catch (error) {
        showToast(`导入失败：${error.message}`, 'error');
      }
    };
    reader.readAsText(file);
  }

  function confirmClearData() {
    openModal('清空全部学习数据', '<div class="notice danger"><span>!</span><div><strong>此操作不可撤销</strong>会删除当前浏览器中的打卡、错题、听力记录和设置，但不会关闭已安装的 PWA。</div></div><p>建议先导出 JSON 备份。</p>', '<button class="btn btn-secondary" type="button" data-action="close-modal">取消</button><button class="btn btn-danger" type="button" data-action="confirm-clear">我已备份，清空</button>');
  }

  async function clearAllData() {
    state = createDefaultState();
    activeSession = null;
    await saveStateNow({ skipSnapshot: true });
    closeModal();
    render();
    showToast('学习数据已清空。', 'success');
  }

  async function handleAction(action, target, event) {
    if (!action) return;
    if (action === 'close-modal') {
      if (target.classList.contains('modal-backdrop') && event.target.closest('[data-modal-panel]') && !event.target.closest('.modal-close')) return;
      closeModal();
      return;
    }
    if (action === 'toggle-task') { toggleTask(target.dataset.date, target.dataset.task); return; }
    if (action === 'open-task') { closeModal(); setView(target.dataset.target || 'today'); return; }
    if (action === 'select-level') { activeLevel = target.dataset.level; render(); return; }
    if (action === 'start-placement') { startPlacementSession(); return; }
    if (action === 'start-unit') { startSession(target.dataset.unit, 'unit'); return; }
    if (action === 'start-due-review') { startReviewSession(); return; }
    if (action === 'play-level-example') {
      const level = getLevel(activeLevel);
      if (level) {
        try { await speakParts(level.units[0].items[0].chunks, level.defaultRate); } catch (error) { showToast(error.message, 'error'); }
      }
      return;
    }
    if (action === 'play-current') { playCurrentItem(); return; }
    if (action === 'stop-speech' || action === 'play-error') { if (action === 'stop-speech') { cancelSpeech(); return; } if (isSpeechPlaying) { cancelSpeech(); return; } playItemById(target.dataset.item); return; }
    if (action === 'play-chunk') { playSingleChunk(Number(target.dataset.chunk)); return; }
    if (action === 'set-rate') { if (!activeSession) return; cancelSpeech(); activeSession.rate = Number(target.dataset.rate) || 1; render(); return; }
    if (action === 'set-display') { if (!activeSession) return; activeSession.displayMode = target.dataset.display || 'both'; render(); return; }
    if (action === 'answer-choice') { answerChoice(Number(target.dataset.option)); return; }
    if (action === 'to-dictation') { if (!activeSession) return; activeSession.phase = 'dictation'; render(); setTimeout(() => $('#dictationInput') && $('#dictationInput').focus(), 0); return; }
    if (action === 'reveal-current') { revealCurrentAnswer(); return; }
    if (action === 'to-shadow') { if (!activeSession) return; activeSession.phase = 'shadow'; activeSession.revealed = true; render(); return; }
    if (action === 'self-rate') { selfRateCurrent(target.dataset.rating); return; }
    if (action === 'next-item') { pushCurrentResult(''); nextItem(); return; }
    if (action === 'exit-session') {
      cancelSpeech();
      activeSession = null;
      if (state.placement.pending) state.placement.pending = null;
      queueSave();
      setView('listening');
      return;
    }
    if (action === 'return-listening') { activeSession = null; setView('listening'); return; }
    if (action === 'retry-unit') { activeSession = null; startSession(target.dataset.unit, 'unit'); return; }
    if (action === 'filter-errors') { errorFilter = target.dataset.filter; render(); return; }
    if (action === 'review-single') { startReviewForItem(target.dataset.item); return; }
    if (action === 'export-errors') { copyText(generateErrorPack(), '错题包已复制，可以直接发给 AI。'); return; }
    if (action === 'copy-weekly-report') {
      state.settings.lastExportAt = new Date().toISOString();
      await saveStateNow();
      await copyText(generateWeeklyReport(7), '本周报告已复制，可以直接粘贴给 AI。');
      if (activeView === 'records' || activeView === 'today') render();
      return;
    }
    if (action === 'backup-json') { await backupJson(); return; }
    if (action === 'import-json') { const input = $('#importFile'); if (input) input.click(); return; }
    if (action === 'confirm-import') {
      await backupJson();
      try {
        if (!pendingImportState) throw new Error('没有待导入的备份');
        state = migrateState(JSON.parse(JSON.stringify(pendingImportState)));
        pendingImportState = null;
        activeSession = null;
        await saveStateNow();
        closeModal();
        activeView = 'today';
        render();
        showToast('备份已导入，学习记录已恢复。', 'success');
      } catch (error) {
        showToast(`导入失败：${error.message}`, 'error');
      }
      return;
    }
    if (action === 'voice-test') {
      try {
        await speakParts(['This is an offline voice test.', 'Please listen and repeat.'], state.settings.defaultRate);
        showToast('测试句播放完成。请再用飞机模式重复一次。', 'success');
      } catch (error) { showToast(error.message, 'error'); }
      return;
    }
    if (action === 'voice-refresh') { await waitForVoices(); render(); showToast(`检测到 ${englishVoices().length} 个英语语音。`, englishVoices().length ? 'success' : 'error'); return; }
    if (action === 'confirm-offline-voice') {
      state.settings.offlineVoiceConfirmed = true;
      await saveStateNow();
      render();
      showToast('已记录：飞机模式下仍能播放英语语音。', 'success');
      return;
    }
    if (action === 'check-update') {
      if (navigator.serviceWorker) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) await registration.update();
        waitingWorker = registration && registration.waiting ? registration.waiting : null;
        render();
        showToast(waitingWorker ? '发现新版本，请先备份再更新。' : '当前已经是最新版本。', waitingWorker ? '' : 'success');
      } else showToast('当前浏览器不支持在线更新检查。', 'error');
      return;
    }
    if (action === 'apply-update') {
      await backupJson();
      if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => window.location.reload(), 500);
      return;
    }
    if (action === 'clear-data') { confirmClearData(); return; }
    if (action === 'confirm-clear') { await clearAllData(); return; }
  }

  function updateNetworkPill() {
    const pill = $('#networkPill');
    if (!pill) return;
    const online = navigator.onLine;
    pill.classList.toggle('offline', !online);
    pill.textContent = online ? '本地保存' : '离线可用';
  }

  function showWelcomeModal() {
    openModal('开始使用前，只做三件事', `
      <div class="task-list">
        <div class="task-item"><span class="tag">1</span><div class="task-main"><p class="task-title">安装到主屏幕</p><p class="task-meta">通过 GitHub Pages 的 HTTPS 地址首次联网打开，再安装 PWA，之后才能稳定离线使用。</p></div></div>
        <div class="task-item"><span class="tag">2</span><div class="task-main"><p class="task-title">运行语音检查</p><p class="task-meta">确认英语 TTS 正常，再安装安卓离线英语语音包并用飞机模式测试。</p></div></div>
        <div class="task-item"><span class="tag">3</span><div class="task-main"><p class="task-title">完成短分级与启动任务</p><p class="task-meta">12 月 31 日休息；1 月 1–5 日轻量启动；1 月 6–7 日保底；1 月 8 日进入六小时寒假。</p></div></div>
      </div>`, '<button class="btn btn-secondary" type="button" data-action="close-modal">先看看</button><button class="btn" type="button" data-action="open-task" data-target="settings">去语音检查</button>');
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    try {
      const registration = await navigator.serviceWorker.register('./sw.js');
      if (registration.waiting) waitingWorker = registration.waiting;
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            waitingWorker = installing;
            showToast('发现新版本。请先在“设置与数据”导出备份，再应用更新。');
            if (activeView === 'settings') render();
          }
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!window.__reloadingForUpdate) {
          window.__reloadingForUpdate = true;
        }
      });
    } catch (error) {
      console.warn('Service Worker 注册失败', error);
    }
  }

  function runSelfTests() {
    const results = [];
    const test = (name, callback) => {
      try {
        const detail = callback();
        results.push({ ok: true, name, detail: detail || '通过' });
      } catch (error) {
        results.push({ ok: false, name, detail: error.message });
      }
    };
    const assert = (condition, message) => { if (!condition) throw new Error(message); };
    test('课程规模为 4 级 × 6 单元 × 8 项', () => {
      const units = DATA.levels.flatMap(level => level.units);
      const items = units.flatMap(unit => unit.items);
      assert(DATA.levels.length === 4, `等级数量 ${DATA.levels.length}`);
      assert(units.length === 24, `单元数量 ${units.length}`);
      assert(items.length === 192, `条目数量 ${items.length}`);
      assert(units.every(unit => unit.items.length === 8), '存在非 8 项单元');
      return `${DATA.levels.length} 级 / ${units.length} 单元 / ${items.length} 条目`;
    });
    test('每级词数与固定难度一致', () => {
      const limits = { L1: [1, 3], L2: [3, 5], L3: [6, 10], L4: [10, 16] };
      const violations = [];
      DATA.levels.forEach(level => level.units.forEach(unit => unit.items.forEach(item => {
        const count = normalizedText(item.en).split(' ').filter(Boolean).length;
        const [minimum, maximum] = limits[level.id];
        if (count < minimum || count > maximum) violations.push(`${item.id}:${count}`);
        if (!item.chunks.length || item.chunks.join(' ') !== item.en) violations.push(`${item.id}:chunks`);
      })));
      assert(!violations.length, `不符合：${violations.slice(0, 8).join('、')}`);
      return '所有条目的词数与短语切片通过';
    });
    test('听写只忽略大小写、标点和多余空格', () => {
      const item = getItem('L3-U1-01');
      assert(analyzeDictation('i  usually wake up at seven in the morning!!!', item.en).correct, '大小写标点应通过');
      assert(!analyzeDictation('I usually wake at seven in the morning', item.en).correct, '漏词不应通过');
      assert(analyzeDictation('', item.en).type === 'missed_completely', '空答案应判为完全没听出');
      return '正确、漏词、空答案三类判定通过';
    });
    test('阶段日期按计划切换', () => {
      assert(getModeForDate('2026-12-31') === 'rest', '12月31日应为休息');
      assert(getModeForDate('2027-01-01') === 'ramp', '1月1日应为启动');
      assert(getModeForDate('2027-01-06') === 'reduced', '1月6日应为保底');
      assert(getModeForDate('2027-01-08') === 'winter', '1月8日应为寒假');
      assert(getModeForDate('2027-01-10') === 'winter_sunday', '寒假周日应为复盘日');
      assert(getModeForDate('2027-03-01') === 'term_weekday', '学期起始应为学期模式');
      return '休息 / 启动 / 保底 / 寒假 / 学期全部通过';
    });
    test('间隔复习阶梯完整', () => {
      assert(REVIEW_STEPS.join(',') === '1,3,7,14,30', '复习阶梯异常');
      assert(addDays('2027-01-01', 7) === '2027-01-08', '跨日期计算错误');
      return REVIEW_STEPS.join(' / ') + ' 天';
    });
    test('学习记录持久层可用', () => {
      assert(Boolean(storageMode), '未初始化存储模式');
      if (storageMode !== '临时内存模式') localStorage.setItem('englishStudioTest', 'ok');
      assert(storageMode === '临时内存模式' || localStorage.getItem('englishStudioTest') === 'ok', '存储读写失败');
      localStorage.removeItem('englishStudioTest');
      return storageMode;
    });
    return results;
  }

  async function runIntegrationTests() {
    const results = [];
    const assert = (condition, message) => { if (!condition) throw new Error(message); };
    const record = async (name, callback) => {
      try {
        const detail = await callback();
        results.push({ ok: true, name, detail: detail || '通过' });
      } catch (error) {
        results.push({ ok: false, name, detail: error.message });
      }
    };
    const originalState = JSON.parse(JSON.stringify(state));
    cancelSpeech();
    activeSession = null;

    await record('完成一个 L1 单元并触发通过状态', async () => {
      startSession('L1-U1', 'unit');
      const unit = getUnit('L1-U1');
      while (activeSession && !activeSession.completed) {
        const item = currentSessionItem();
        activeSession.choiceAnswered = true;
        activeSession.choiceCorrect = true;
        recordChoice(item, true, item.zh, 0);
        activeSession.phase = 'dictation';
        activeSession.dictationInput = item.en;
        activeSession.dictationResult = analyzeDictation(item.en, item.en);
        recordDictation(item, item.en, activeSession.dictationResult, 0);
        activeSession.phase = 'shadow';
        pushCurrentResult('clear');
        activeSession.index += 1;
        if (activeSession.index >= activeSession.items.length) finishSession();
        else prepareSessionItem();
      }
      assert(state.unitProgress['L1-U1'] && state.unitProgress['L1-U1'].passed, '单元未标记为通过');
      assert(state.sessions.length >= 1, '未写入 session');
      return `准确率 ${state.unitProgress['L1-U1'].bestAccuracy}% · ${unit.items.length} 项`;
    });

    await record('分级测试按逐级表现推荐等级', async () => {
      activeSession = null;
      startPlacementSession();
      while (activeSession && !activeSession.completed) {
        const item = currentSessionItem();
        activeSession.choiceAnswered = true;
        activeSession.choiceCorrect = true;
        activeSession.selectedOption = activeSession.options.indexOf(item.zh);
        recordChoice(item, true, item.zh, 1);
        pushCurrentResult('');
        activeSession.index += 1;
        if (activeSession.index >= activeSession.items.length) finishSession();
        else prepareSessionItem();
      }
      assert(state.placement.done, '分级未完成');
      assert(state.placement.suggestedLevel === 'L4', `建议等级 ${state.placement.suggestedLevel}`);
      assert(state.placement.score === 100, `分级准确率 ${state.placement.score}`);
      return `${state.placement.suggestedLevel} · ${state.placement.score}%`;
    });

    await record('错误答案进入错题本并设置次日复习', async () => {
      const item = getItem('L1-U1-02');
      activeSession = { mode: 'unit', rate: 0.8, replays: 3, results: [] };
      addOrUpdateError(item, 'dictation_error', 'schedual', 3, true);
      assert(state.errors[item.id], '未创建错题');
      assert(state.errors[item.id].nextDue === addDays(dateKey(), 1), '首次错误未排到次日复习');
      assert(state.errors[item.id].errorTypes.includes('dictation_error'), '错误类型缺失');
      return `${item.id} · ${state.errors[item.id].errorTypes.join('、')}`;
    });

    await record('答对到期错题后推进到 3 天复习', async () => {
      const item = getItem('L1-U1-02');
      activeSession = { mode: 'review', rate: 0.8, replays: 0, results: [] };
      state.errors[item.id].nextDue = dateKey();
      state.errors[item.id].status = 'due';
      promoteReviewIfDue(item);
      assert(state.errors[item.id].nextDue === addDays(dateKey(), 3), `下一次为 ${state.errors[item.id].nextDue}`);
      return `下次复习 ${state.errors[item.id].nextDue}`;
    });

    await record('任务打卡保存真实分钟数', async () => {
      const mode = getModeForDate(dateKey());
      const tasks = tasksForMode(mode);
      const task = tasks[0] || { id: 'test-task', minutes: 10 };
      const day = getTaskDay(dateKey());
      day.tasks[task.id] = { done: true, actualMinutes: 17, completedAt: new Date().toISOString() };
      assert(totalActualMinutes(dateKey()) >= 17, '分钟数未累加');
      return `${task.id} · 17 分钟`;
    });

    await record('保存后能从本地存储重新读取', async () => {
      clearTimeout(saveTimer);
      await saveStateNow({ skipSnapshot: true });
      let saved;
      if (db) saved = await idbGet('kv', 'appState');
      else saved = JSON.parse(localStorage.getItem(FALLBACK_KEY));
      assert(saved && saved.errors && saved.errors['L1-U1-02'], '重读后错题丢失');
      assert(saved.sessions && saved.sessions.length >= 1, '重读后练习记录丢失');
      return `重读 ${Object.keys(saved.errors).length} 条错题 / ${saved.sessions.length} 次练习`;
    });

    state = originalState;
    activeSession = null;
    clearTimeout(saveTimer);
    await saveStateNow({ skipSnapshot: true });
    render();
    return results;
  }

  function bindEvents() {
    document.addEventListener('click', event => {
      const target = event.target.closest('[data-action]');
      if (!target) return;
      handleAction(target.dataset.action, target, event).catch(error => {
        console.error(error);
        showToast(error.message || '操作失败', 'error');
      });
    });

    $$('.nav-button').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
    $('#viewRoot').addEventListener('submit', event => {
      if (event.target.matches('[data-form="dictation"]')) submitDictation(event);
    });
    $('#viewRoot').addEventListener('input', event => {
      const target = event.target;
      if (target.matches('[data-minutes-input]')) updateTaskMinutes(target.dataset.date, target.dataset.task, target.value);
      if (target.id === 'dictationInput' && activeSession) activeSession.dictationInput = target.value;
    });
    document.addEventListener('change', event => {
      const target = event.target;
      if (target.matches('[data-setting]')) {
        const key = target.dataset.setting;
        if (key === 'manualRestDates') {
          const values = target.value.split(/[,，\s]+/).map(value => value.trim()).filter(Boolean);
          state.settings.manualRestDates = Array.from(new Set(values.filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))));
          queueSave();
          showToast('临时休息日已更新。', 'success');
          render();
        } else {
          state.settings[key] = key === 'defaultRate' ? Number(target.value) : target.value;
          queueSave();
          if (key === 'voiceURI') showToast('英语语音已切换。', 'success');
        }
      }
      if (target.matches('[data-import-file]')) importJsonFile(target.files && target.files[0]);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeModal();
    });
    window.addEventListener('online', updateNetworkPill);
    window.addEventListener('offline', updateNetworkPill);
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      deferredInstallPrompt = event;
      const button = $('#installButton');
      if (button) button.classList.add('show');
    });
    $('#installButton').addEventListener('click', async () => {
      if (!deferredInstallPrompt) {
        showToast('如未弹出安装窗口，请在 Chrome 菜单中选择“添加到主屏幕”或“安装应用”。');
        return;
      }
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      $('#installButton').classList.remove('show');
    });
    window.addEventListener('appinstalled', () => {
      showToast('英语学习台已安装到主屏幕。', 'success');
      $('#installButton').classList.remove('show');
    });
    window.addEventListener('beforeunload', () => {
      if (speechRunToken) cancelSpeech();
    });
  }

  async function init() {
    await loadState();
    const params = new URLSearchParams(window.location.search);
    const queryDate = params.get('testDate');
    if (queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate)) simulatedDate = queryDate;
    await waitForVoices();
    if (!state.settings.voiceURI && englishVoices().length) {
      const detectedEnglish = englishVoices();
      const localEnglish = detectedEnglish.filter(voice => voice.localService);
      const preferred = localEnglish.find(voice => /zira/i.test(voice.name))
        || localEnglish.find(voice => /en-us/i.test(voice.lang))
        || localEnglish[0]
        || detectedEnglish.find(voice => /zira/i.test(voice.name))
        || detectedEnglish[0];
      state.settings.voiceURI = preferred.voiceURI;
      queueSave();
    }
    bindEvents();
    const requestedView = params.get('view');
    if (['today', 'listening', 'errors', 'records', 'settings'].includes(requestedView)) activeView = requestedView;
    else if (window.location.hash === '#listening') activeView = 'listening';
    else if (window.location.hash === '#settings') activeView = 'settings';
    $$('.nav-button').forEach(button => button.classList.toggle('active', button.dataset.view === activeView));
    render();
    await registerServiceWorker();
    if (params.get('selftest') === '1') {
      const results = runSelfTests();
      openModal('应用自检结果', `
        <div class="task-list">
          ${results.map(item => `<div class="task-item"><span class="tag ${item.ok ? '' : 'danger'}">${item.ok ? '通过' : '失败'}</span><div class="task-main"><p class="task-title">${escapeHTML(item.name)}</p><p class="task-meta">${escapeHTML(item.detail)}</p></div></div>`).join('')}
        </div>`,
        '<button class="btn" type="button" data-action="close-modal">关闭</button>');
    } else if (params.get('integrationtest') === '1') {
      const results = await runIntegrationTests();
      openModal('流程集成测试结果', `
        <div class="task-list">
          ${results.map(item => `<div class="task-item"><span class="tag ${item.ok ? '' : 'danger'}">${item.ok ? '通过' : '失败'}</span><div class="task-main"><p class="task-title">${escapeHTML(item.name)}</p><p class="task-meta">${escapeHTML(item.detail)}</p></div></div>`).join('')}
        </div>`,
        '<button class="btn" type="button" data-action="close-modal">关闭</button>');
    } else if (params.get('demo') && getUnit(params.get('demo'))) {
      startSession(params.get('demo'), 'unit');
    } else if (params.get('nointro') === '1') {
      closeModal();
    } else if (!sessionStorage.getItem('welcomeSeen')) {
      sessionStorage.setItem('welcomeSeen', '1');
      setTimeout(showWelcomeModal, 350);
    }
  }

  if (window.speechSynthesis) {
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
  }
  document.addEventListener('DOMContentLoaded', () => {
    init().catch(error => {
      console.error(error);
      const root = $('#viewRoot');
      if (root) root.innerHTML = `<div class="notice danger"><span>!</span><div><strong>学习台启动失败</strong>${escapeHTML(error.message)}。请先导出浏览器站点数据或更换最新版 Chrome/Edge。</div></div>`;
    });
  });

  // APP_SECTIONS

})();
