(function () {
  'use strict';

  const APP_VERSION = '2.1.1';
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
  let activeSentenceIndex = 0;
  let activeSentenceReviewId = '';
  let planExpanded = false;
  let deferredInstallPrompt = null;
  let waitingWorker = null;
  let pendingImportState = null;
  let saveTimer = null;
  let speechRunToken = 0;
  let isSpeechPlaying = false;
  let currentAudio = null;
  let audioManifest = { revision: 'pending', files: [] };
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
      dailyAssignments: {},
      sentenceDays: {},
      sentenceErrors: {}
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
    merged.sentenceDays = raw.sentenceDays && typeof raw.sentenceDays === 'object' ? raw.sentenceDays : {};
    merged.sentenceErrors = raw.sentenceErrors && typeof raw.sentenceErrors === 'object' ? raw.sentenceErrors : {};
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
      { id: 'prep-audio', title: '检查声音与离线使用', desc: '播放一段测试声音，并确认断网后仍能正常学习。', minutes: 15, action: 'settings' },
        { id: 'prep-placement', title: '完成短分级测试', desc: '从 L1–L3 各抽取少量条目，确定听力起点。', minutes: 20, action: 'listening' }
      ],
      rest: [],
      ramp: [
        { id: 'ramp-vocab', title: '不背单词到期复习', desc: '只看英忆中，三秒规则；先暂停新增词。', minutes: 45 },
        { id: 'ramp-listening', title: '分级听力启动', desc: '完成一次当前级别短练；句子先逐块听，不追长材料。', minutes: 30, action: 'listening' },
        { id: 'ramp-grammar', title: '今日五句中译英', desc: '先独立翻译，再对照参考句并重做没把握的句子。', minutes: 20, action: 'sentences' },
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
        { id: 'winter-grammar', title: '今日五句中译英', desc: '先独立翻译，再对照参考句，没把握的句子进入错题。', minutes: 45, action: 'sentences' },
        { id: 'winter-reading', title: '精读与拆句', desc: '找谓语、主干和连接关系，仿写三个句型。', minutes: 45 },
        { id: 'winter-output', title: '写作或口语输出', desc: '独立写作或录音复述；不得先用 AI 代写。', minutes: 60 },
        { id: 'winter-feedback', title: 'AI 批改与重写', desc: '只记录错误类型，完成第二遍重写或重录。', minutes: 45 },
        { id: 'winter-recall2', title: '晚间主动回忆', desc: '不看材料回忆十个词块和三个句型。', minutes: 30 }
      ],
      winter_sunday: [
        { id: 'wintersun-test', title: '本周短测', desc: '只测本周内容：听辨、听写和三个句型，不做整套无关题。', minutes: 60, action: 'listening' },
        { id: 'wintersun-correct', title: '错题回收与重练', desc: '重做本周错题，把仍然遗漏的词块写回主动词块本。', minutes: 45, action: 'errors' },
        { id: 'wintersun-writing', title: '重写一段输出', desc: '从本周作文中选一段重写，重点修正已标出的语法错误。', minutes: 30 },
        { id: 'wintersun-report', title: '保存记录与周报', desc: '复制本周报告，并保存一份学习记录；然后结束本周。', minutes: 15, action: 'records' }
      ],
      term_weekday: [
        { id: 'termwd-vocab', title: '词汇到期复习', desc: '三秒规则复习 25 分钟。', minutes: 25 },
        { id: 'termwd-input', title: '听力或阅读输入', desc: '按当天安排完成一项短输入训练。', minutes: 35, action: 'listening' },
        { id: 'termwd-output', title: '今日五句中译英', desc: '完成五句翻译，对照参考句并重做不熟的句子。', minutes: 30, action: 'sentences' }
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

  function stableTextNumber(text) {
    let value = 0;
    for (let index = 0; index < text.length; index += 1) {
      value = ((value * 31) + text.charCodeAt(index)) >>> 0;
    }
    return value;
  }

  function sentencePool() {
    const preferredLevel = getLevelIndex(state.currentLevel) >= getLevelIndex('L3') ? state.currentLevel : 'L3';
    const level = getLevel(preferredLevel) || getLevel('L3');
    const items = level ? level.units.flatMap(unit => unit.items).filter(item => item.kind === 'sentence') : [];
    return items.length ? items : allLevels().flatMap(itemLevel => itemLevel.units.flatMap(unit => unit.items)).filter(item => item.kind === 'sentence');
  }

  function ensureSentencePlan(key) {
    const pool = sentencePool();
    const existing = state.sentenceDays[key];
    if (existing && Array.isArray(existing.ids) && existing.ids.length && existing.ids.every(id => getItem(id))) {
      if (!existing.items || typeof existing.items !== 'object') existing.items = {};
      if (!existing.reviews || typeof existing.reviews !== 'object') existing.reviews = {};
      return existing;
    }
    const count = Math.min(5, pool.length);
    const start = pool.length ? stableTextNumber(key) % pool.length : 0;
    const ids = [];
    for (let offset = 0; offset < count; offset += 1) ids.push(pool[(start + offset * 7) % pool.length].id);
    state.sentenceDays[key] = { ids, items: {}, reviews: {}, startedAt: '', completedAt: '' };
    queueSave();
    return state.sentenceDays[key];
  }

  function getSentenceRecord(itemId, key = dateKey()) {
    const plan = ensureSentencePlan(key);
    const bucket = plan.ids.includes(itemId) ? plan.items : plan.reviews;
    if (!bucket[itemId]) {
      bucket[itemId] = {
        draft: '', lastAttempt: '', attempts: 0, submittedAt: '', referenceShown: false,
        selfRating: '', updatedAt: ''
      };
    }
    return bucket[itemId];
  }

  function sentencePlanProgress(key = dateKey()) {
    const plan = ensureSentencePlan(key);
    const done = plan.ids.filter(id => {
      const record = plan.items[id];
      return record && record.selfRating === 'clear';
    }).length;
    return { done, total: plan.ids.length, percent: plan.ids.length ? Math.round(done / plan.ids.length * 100) : 100 };
  }

  function sentenceStatusLabel(rating) {
    return { clear: '已掌握', fuzzy: '还不太会', unclear: '没写出来' }[rating] || '待完成';
  }

  function getSentenceErrors(key = dateKey()) {
    return Object.values(state.sentenceErrors)
      .filter(error => error.nextDue && error.nextDue <= key)
      .sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
  }

  function getCombinedDueErrors(key = dateKey()) {
    return getDueErrors(key).length + getSentenceErrors(key).length;
  }

  function getCombinedErrorCount() {
    return Object.keys(state.errors).length + Object.keys(state.sentenceErrors).length;
  }

  function addOrUpdateSentenceError(item, rating, record) {
    const today = dateKey();
    const type = rating === 'unclear' ? 'sentence_unclear' : 'sentence_fuzzy';
    const existing = state.sentenceErrors[item.id];
    if (existing) {
      existing.errorTypes = [type];
      existing.wrongAnswer = record.lastAttempt || existing.wrongAnswer || '';
      existing.misses = (existing.misses || 0) + 1;
      existing.lastSeen = new Date().toISOString();
      existing.nextDue = addDays(today, 1);
      existing.intervalStage = 0;
      existing.status = 'due';
      return;
    }
    state.sentenceErrors[item.id] = {
      id: item.id,
      source: 'sentence',
      itemId: item.id,
      level: item.level,
      unitId: item.unitId,
      en: item.en,
      zh: item.zh,
      errorTypes: [type],
      wrongAnswer: record.lastAttempt || '',
      replays: 0,
      misses: 1,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      nextDue: addDays(today, 1),
      intervalStage: 0,
      status: 'due'
    };
  }

  function promoteSentenceReview(item) {
    const error = state.sentenceErrors[item.id];
    if (!error) return;
    const today = dateKey();
    error.intervalStage = Math.min((error.intervalStage || 0) + 1, REVIEW_STEPS.length);
    const days = REVIEW_STEPS[Math.min(error.intervalStage, REVIEW_STEPS.length - 1)];
    error.nextDue = addDays(today, days);
    error.status = 'reviewing';
    error.lastCorrect = new Date().toISOString();
    state.reviewHistory.push({ date: today, source: 'sentence', itemId: item.id, result: 'correct', nextDue: error.nextDue });
  }

  function finishSentenceTaskIfComplete(key = dateKey()) {
    const plan = ensureSentencePlan(key);
    const progress = sentencePlanProgress(key);
    if (!progress.total || progress.done < progress.total || plan.completedAt) return false;
    const now = new Date().toISOString();
    plan.completedAt = now;
    const mode = getModeForDate(key);
    const task = tasksForMode(mode).find(candidate => candidate.action === 'sentences');
    if (task) {
      const day = getTaskDay(key);
      const existing = day.tasks[task.id];
      if (!existing || !existing.done) {
        const start = plan.startedAt ? new Date(plan.startedAt).getTime() : NaN;
        const elapsed = Number.isFinite(start) ? Math.max(1, Math.round((Date.now() - start) / 60000)) : task.minutes;
        day.tasks[task.id] = {
          done: true,
          actualMinutes: existing && Number(existing.actualMinutes) > 0 ? Number(existing.actualMinutes) : Math.min(task.minutes * 2, elapsed),
          completedAt: now
        };
      }
    }
    return true;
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
      omission: '漏词', spelling_error: '拼写错误', retell_fuzzy: '复述不熟', retell_unfamiliar: '复述不会',
      sentence_fuzzy: '句子还不太会', sentence_unclear: '句子没写出来'
    };
    return labels[type] || type;
  }

  function normalizeAudioManifest(raw) {
    return {
      revision: raw && raw.revision ? String(raw.revision) : 'pending',
      voice: raw && raw.voice ? String(raw.voice) : 'en-US-AvaMultilingualNeural',
      files: raw && Array.isArray(raw.files) ? raw.files.filter(Boolean) : []
    };
  }

  function cancelSpeech() {
    speechRunToken += 1;
    isSpeechPlaying = false;
    if (currentAudio) {
      try { currentAudio.pause(); } catch (_) {}
      try { currentAudio.removeAttribute('src'); currentAudio.load(); } catch (_) {}
      currentAudio = null;
    }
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

  function audioPathFor(itemId, chunkIndex = null) {
    const suffix = chunkIndex == null ? 'full' : `c${String(chunkIndex + 1).padStart(2, '0')}`;
    return `audio/${String(itemId).toLowerCase()}-${suffix}.mp3`;
  }

  function playOneAudio(path, rate, token) {
    return new Promise((resolve, reject) => {
      if (token !== speechRunToken) { resolve(); return; }
      const audio = new Audio(path);
      currentAudio = audio;
      audio.preload = 'auto';
      audio.playbackRate = clamp(Number(rate) || 1, 0.5, 1.35);
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;
      let done = false;
      const complete = error => {
        if (done) return;
        done = true;
        if (currentAudio === audio) currentAudio = null;
        if (token !== speechRunToken) resolve();
        else if (error) reject(error);
        else resolve();
      };
      audio.addEventListener('ended', () => complete(null), { once: true });
      audio.addEventListener('error', () => complete(new Error('这条声音暂时无法播放，请稍后再试。')), { once: true });
      audio.play().catch(() => complete(new Error('这条声音暂时无法播放，请稍后再试。')));
    });
  }

  async function playAudioFiles(paths, rate) {
    cancelSpeech();
    const token = speechRunToken;
    setPlaybackUI(true);
    try {
      for (let index = 0; index < paths.length; index += 1) {
        if (token !== speechRunToken) return;
        await playOneAudio(paths[index], rate, token);
        if (index < paths.length - 1) await new Promise(resolve => setTimeout(resolve, 260));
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
    if (view === 'sentences') prepareSentenceView();
    else activeSentenceReviewId = '';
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
    else if (activeView === 'sentences') html = renderSentences();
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

  function renderTaskItems(key, tasks) {
    const day = getTaskDay(key);
    return tasks.map(task => {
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
    }).join('');
  }

  function renderTaskList(key, mode) {
    const tasks = tasksForMode(mode);
    if (!tasks.length) return '';
    return `<ul class="task-list">${renderTaskItems(key, tasks)}</ul>`;
  }

  function priorityTasksForMode(mode, tasks) {
    const preferred = {
      prep: ['prep-audio', 'prep-placement'],
      ramp: ['ramp-grammar', 'ramp-listening', 'ramp-vocab'],
      reduced: ['reduced-listening', 'reduced-vocab', 'reduced-log'],
      winter: ['winter-grammar', 'winter-listening', 'winter-output'],
      winter_sunday: ['wintersun-correct', 'wintersun-test', 'wintersun-writing'],
      term_weekday: ['termwd-output', 'termwd-input', 'termwd-vocab'],
      term_weekend: ['termwe-writing', 'termwe-listening', 'termwe-vocab']
    }[mode] || [];
    const chosen = preferred.map(id => tasks.find(task => task.id === id)).filter(Boolean);
    tasks.forEach(task => {
      if (chosen.length < 3 && !chosen.some(candidate => candidate.id === task.id)) chosen.push(task);
    });
    return chosen.slice(0, 3);
  }

  function renderToday() {
    const today = dateKey();
    const mode = getModeForDate(today);
    const meta = modeMeta(mode);
    const tasks = tasksForMode(mode);
    const completion = plannedTaskCompletion(today, mode);
    const plannedMinutes = tasks.reduce((sum, task) => sum + task.minutes, 0);
    const actualMinutes = totalActualMinutes(today);
    const dueListening = getDueErrors(today).length;
    const dueSentences = getSentenceErrors(today).length;
    const dueErrors = dueListening + dueSentences;
    const priorities = mode === 'rest' ? [] : priorityTasksForMode(mode, tasks);
    const priorityIds = new Set(priorities.map(task => task.id));
    const remainingTasks = tasks.filter(task => !priorityIds.has(task.id));
    const sentenceProgress = mode === 'rest' ? { done: 0, total: 0 } : sentencePlanProgress(today);
    const priorityDone = priorities.filter(task => {
      const record = getTaskDay(today).tasks[task.id];
      return record && record.done;
    }).length;
    const lastExport = state.settings.lastExportAt;
    const exportAge = lastExport ? Math.floor((dateFromKey(today) - new Date(lastExport)) / 86400000) : 99;
    const nextPriority = priorities.find(task => {
      const record = getTaskDay(today).tasks[task.id];
      return task.action && !(record && record.done);
    });
    const actionLabels = { sentences: '开始今日五句', listening: '开始听力', settings: '检查课程', errors: '复习错题', records: '查看记录' };
    let primaryButton = '';
    if (mode !== 'rest') {
      const target = nextPriority ? nextPriority.action : (dueErrors ? 'errors' : 'listening');
      const label = nextPriority ? actionLabels[nextPriority.action] || '进入下一项' : (dueErrors ? '复习到期内容' : '开始今日听力');
      primaryButton = `<button class="btn btn-secondary" type="button" data-action="open-task" data-target="${target}">${label}</button>`;
    }

    const backupNotice = exportAge >= 7 && completedStudyDays().length + state.sessions.length > 0
      ? `<div class="notice"><span>↻</span><div><strong>本周记录提醒</strong>学习进度只保存在这台设备上。建议每周复制一次报告，并保存一份学习记录，方便复盘或更换设备时恢复。</div><button class="btn btn-small btn-soft" type="button" data-action="backup-json">保存记录</button></div>`
      : '';
    const dueNotice = mode !== 'rest' && dueErrors ? `
      <div class="notice due-notice"><span>↻</span><div><strong>有 ${dueErrors} 条到期内容</strong>先回收以前没掌握的听力和句子，再继续新内容。</div><div class="button-row">
        ${dueListening ? '<button class="btn btn-small btn-secondary" type="button" data-action="start-due-review">复习听力</button>' : ''}
        ${dueSentences ? '<button class="btn btn-small btn-soft" type="button" data-action="open-task" data-target="sentences">重做句子</button>' : ''}
      </div></div>` : '';

    return `
      <div class="view">
        ${pageHeader('Today · 今日学习', meta.title, meta.note)}
        ${backupNotice}
        <section class="card hero-card ${mode === 'rest' ? 'rest' : ''} ${mode === 'ramp' || mode === 'reduced' ? 'compact' : ''}">
          <div class="hero-top">
            <div>
              <p class="hero-date">${escapeHTML(formatDateZh(today))}</p>
              <h3 class="hero-title">${mode === 'rest' ? '休息也是计划的一部分' : `今天先完成这 ${priorities.length} 件事`}</h3>
              <p class="hero-note">${mode === 'rest' ? '今天无需补做昨天的内容，明天再继续。' : `共 ${tasks.length} 项 · 计划 ${plannedMinutes} 分钟。其余任务收在下方，先把今天最重要的做完。`}</p>
            </div>
            <span class="hero-badge">${escapeHTML(meta.label)}</span>
          </div>
          <div class="hero-stats">
            <div class="hero-progress-wrap">
              <div class="progress-label"><span>全部任务</span><strong>${completion.done}/${completion.total}</strong></div>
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
          ${dueNotice}
          <div class="section dashboard-grid">
            <div class="priority-column">
              <section class="card priority-card">
                <div class="priority-head">
                  <div><p class="eyebrow">今日优先</p><h3>先把这三件事做好</h3></div>
                  <span class="tag">${priorityDone}/${priorities.length} 已完成</span>
                </div>
                <ul class="task-list">${renderTaskItems(today, priorities)}</ul>
              </section>
              ${remainingTasks.length ? `
                <section class="card plan-details">
                  <button class="plan-toggle" type="button" data-action="toggle-plan" aria-expanded="${planExpanded ? 'true' : 'false'}">
                    <span><strong>其他 ${remainingTasks.length} 项任务</strong><small>完成优先项后，再按当天状态选择</small></span><span aria-hidden="true">${planExpanded ? '收起' : '展开'}</span>
                  </button>
                  ${planExpanded ? `<div class="plan-details-body"><ul class="task-list">${renderTaskItems(today, remainingTasks)}</ul></div>` : ''}
                </section>` : ''}
            </div>
            <aside class="quick-stack">
              <section class="card quick-card">
                <h3>今日进度</h3>
                <div class="stat-row"><span class="stat-label">优先任务</span><span class="stat-number">${priorityDone}<small>/${priorities.length}</small></span></div>
                <div class="stat-row"><span class="stat-label">今日五句</span><span class="stat-number">${sentenceProgress.done}<small>/${sentenceProgress.total}</small></span></div>
                <div class="stat-row"><span class="stat-label">到期内容</span><span class="stat-number">${dueErrors}</span></div>
                <div class="stat-row"><span class="stat-label">实际学习</span><span class="stat-number">${actualMinutes}<small> 分钟</small></span></div>
                <div class="button-row" style="margin-top:12px">
                  <button class="btn btn-small btn-soft" type="button" data-action="open-task" data-target="errors">打开错题</button>
                  <button class="btn btn-small btn-secondary" type="button" data-action="open-task" data-target="records">周报</button>
                </div>
              </section>
            </aside>
          </div>`}
      </div>`;
  }

  function currentSentenceItem() {
    if (activeSentenceReviewId) return getItem(activeSentenceReviewId);
    const plan = ensureSentencePlan(dateKey());
    const itemId = plan.ids[activeSentenceIndex];
    return itemId ? getItem(itemId) : null;
  }

  function firstPendingSentenceIndex(plan) {
    const index = plan.ids.findIndex(id => {
      const record = plan.items[id];
      return !(record && record.selfRating === 'clear');
    });
    return index >= 0 ? index : plan.ids.length;
  }

  function prepareSentenceView() {
    if (activeSentenceReviewId) return;
    const plan = ensureSentencePlan(dateKey());
    activeSentenceIndex = firstPendingSentenceIndex(plan);
  }

  function renderSentenceCompletion(plan) {
    const completed = plan.ids.filter(id => {
      const record = plan.items[id];
      return record && record.selfRating === 'clear';
    }).length;
    return `
      <section class="card sentence-complete">
        <span class="empty-icon">✓</span>
        <h3>今天的五句完成了</h3>
        <p>已经完成 ${completed} / ${plan.ids.length} 句。写得不熟的句子已经放进错题，之后还会再出现。</p>
        <div class="button-row" style="justify-content:center">
          <button class="btn" type="button" data-action="open-task" data-target="errors">查看错题</button>
          <button class="btn btn-secondary" type="button" data-action="open-task" data-target="today">回到今日学习</button>
        </div>
      </section>`;
  }

  function renderSentences() {
    const today = dateKey();
    const plan = ensureSentencePlan(today);
    const reviewing = Boolean(activeSentenceReviewId);
    const item = currentSentenceItem();
    const progress = sentencePlanProgress(today);
    if (!reviewing && (!item || progress.done >= progress.total)) {
      return `
        <div class="view">
          ${pageHeader('Five Sentences · 今日五句', '每天五句，把想法写成英文', '先独立翻译，再对照参考句。写得不熟的句子会进入统一错题，之后重做。')}
          ${renderSentenceCompletion(plan)}
        </div>`;
    }
    if (!item) {
      return `
        <div class="view">
          ${pageHeader('Five Sentences · 今日五句', '这句话暂时找不到', '请返回今日学习，稍后再试。')}
          <button class="btn" type="button" data-action="open-task" data-target="today">回到今日学习</button>
        </div>`;
    }
    const record = getSentenceRecord(item.id, today);
    const referenceShown = Boolean(record.referenceShown);
    const prompt = `
      <div class="sentence-prompt-wrap">
        <p class="eyebrow">中文原句</p>
        <h3 class="sentence-prompt">${escapeHTML(item.zh)}</h3>
      </div>`;
    let body = '';
    if (!referenceShown) {
      body = `
        ${prompt}
        ${record.selfRating === 'fuzzy' || record.selfRating === 'unclear' ? `<div class="notice sentence-retry-note"><span>↻</span><div><strong>这句已经进入错题</strong>参考句先收起来，凭刚才的印象重新写一遍。</div></div>` : ''}
        <form class="sentence-form" data-form="sentence">
          <label class="field-label" for="sentenceDraft">你的翻译
            <textarea class="text-area sentence-input" id="sentenceDraft" data-sentence-input placeholder="先不看英文，写出完整句子" autocomplete="off" autocapitalize="sentences">${escapeHTML(record.draft || '')}</textarea>
          </label>
          <div class="button-row">
            <button class="btn" type="submit">核对参考句</button>
            <button class="btn btn-secondary" type="button" data-action="show-sentence-reference">直接看参考句</button>
          </div>
        </form>`;
    } else {
      body = `
        ${prompt}
        <div class="sentence-compare">
          <section><p class="eyebrow">我的翻译</p><p class="my-translation">${record.lastAttempt ? escapeHTML(record.lastAttempt) : '<span class="muted-copy">这次没有填写</span>'}</p></section>
          <section class="reference-sentence"><p class="eyebrow">参考句</p><p>${escapeHTML(item.en)}</p></section>
        </div>
        <p class="sentence-compare-note">重点比较主谓、时态、连接词和固定搭配。意思相近的写法也可能正确，以你能解释清楚的表达为准。</p>
        <div class="self-check-grid sentence-rating">
          <button class="self-check" type="button" data-action="rate-sentence" data-rating="clear">✓ 基本正确<br><small>下一句</small></button>
          <button class="self-check" type="button" data-action="rate-sentence" data-rating="fuzzy">◐ 还不太会<br><small>放进错题并重写</small></button>
          <button class="self-check" type="button" data-action="rate-sentence" data-rating="unclear">× 没写出来<br><small>放进错题并重写</small></button>
        </div>`;
    }
    const position = reviewing ? '错题重做' : `第 ${Math.min(activeSentenceIndex + 1, plan.ids.length)} / ${plan.ids.length} 句`;
    return `
      <div class="view">
        ${pageHeader(reviewing ? 'Sentence Review · 错题重做' : 'Five Sentences · 今日五句', reviewing ? '把没掌握的句子再写一遍' : '每天五句，把想法写成英文', reviewing ? '重新翻译后对照参考句，再按真实情况标记。' : '先独立翻译，再对照参考句。写得不熟的句子会进入统一错题。', reviewing ? '<button class="btn btn-small btn-secondary" type="button" data-action="exit-sentence-review">返回错题</button>' : '')}
        <section class="card sentence-shell">
          <div class="exercise-top">
            <div class="exercise-progress">
              <div class="progress-label" style="color:var(--muted)"><span>${position}</span><strong>${reviewing ? sentenceStatusLabel(record.selfRating) : `${progress.done}/${progress.total}`}</strong></div>
              <div class="progress-track"><div class="progress-fill" style="width:${reviewing ? (referenceShown ? 70 : 35) : progress.percent}%"></div></div>
            </div>
            <span class="tag">${escapeHTML(item.level)} · 第 ${escapeHTML(getUnit(item.unitId) ? getUnit(item.unitId).number : 1)} 单元</span>
          </div>
          <div class="exercise-body sentence-body">${body}</div>
        </section>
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
            <p class="section-description">共 12 项：L1、L2、L3 各 3 项，只听辨中文，不做长句听写。完成后会给出起始等级。</p>
          </div>
          <button class="btn" type="button" data-action="start-placement">开始分级测试</button>
        </div>
      </section>` : `<div class="notice success"><span>✓</span><div><strong>当前起点：${escapeHTML(currentLevelMeta.name)}</strong>可在下方查看已解锁等级；单元准确率达到 80% 才进入下一单元。</div></div>`;

    return `
      <div class="view">
        ${pageHeader('Listening Lab · 听力实验室', '固定难度，逐块重建', '每一项都支持重复播放、逐块听、听写和跟读复述。听不清就停在短块，不盲目重复整句。')}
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
    const displayMode = session.displayMode || 'both';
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
    let message = '本轮结果已保存，错题会按日期再次出现。';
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
    const listening = Object.values(state.errors).map(error => Object.assign({}, error, { source: error.source || 'listening' }));
    const sentences = Object.values(state.sentenceErrors).map(error => Object.assign({}, error, { source: 'sentence' }));
    const all = [...listening, ...sentences].sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const due = all.filter(error => error.nextDue && error.nextDue <= today);
    const dueListening = listening.filter(error => error.nextDue && error.nextDue <= today);
    const dueSentences = sentences.filter(error => error.nextDue && error.nextDue <= today);
    let list = all;
    if (errorFilter === 'due') list = due;
    if (errorFilter === 'listening') list = listening;
    if (errorFilter === 'sentences') list = sentences;
    const cards = list.map(error => {
      const isSentence = error.source === 'sentence';
      const detail = isSentence
        ? `${error.wrongAnswer ? `上次翻译：${escapeHTML(error.wrongAnswer)} · ` : ''}累计重做标记 ${error.misses || 0} 次 · 下次复习 ${escapeHTML(error.nextDue || '—')}`
        : `${error.wrongAnswer ? `上次答案：${escapeHTML(error.wrongAnswer)} · ` : ''}重播最多 ${error.replays || 0} 次 · 累计遗漏 ${error.misses || 0} 次 · 下次复习 ${escapeHTML(error.nextDue || '—')}`;
      const actions = isSentence
        ? `<button class="btn btn-small btn-secondary" type="button" data-action="review-sentence" data-item="${escapeHTML(error.itemId)}">重做这句</button>`
        : `<button class="btn btn-small btn-soft" type="button" data-action="play-error" data-item="${escapeHTML(error.itemId)}">听一次</button><button class="btn btn-small btn-secondary" type="button" data-action="review-single" data-item="${escapeHTML(error.itemId)}">现在复习</button>`;
      return `
        <article class="card error-card ${isSentence ? 'sentence-error-card' : ''}">
          <div>
            <p class="error-en">${escapeHTML(error.en)}</p>
            <p class="error-zh">${escapeHTML(error.zh)}</p>
            <p class="error-detail">${detail}</p>
            <div class="tag-row">
              <span class="tag">${isSentence ? '中译英' : '听力'} · ${escapeHTML(error.level)} · 第 ${escapeHTML(getUnit(error.unitId) ? getUnit(error.unitId).number : 1)} 单元</span>
              ${(error.errorTypes || []).map(type => `<span class="tag danger">${escapeHTML(errorTypeLabel(type))}</span>`).join('')}
              ${error.nextDue && error.nextDue <= today ? '<span class="tag danger">今日到期</span>' : '<span class="tag">已排期</span>'}
            </div>
          </div>
          <div class="button-row">${actions}</div>
        </article>`;
    }).join('');
    const dueActions = `
      ${dueListening.length ? '<button class="btn btn-small btn-secondary" type="button" data-action="start-due-review">复习听力</button>' : ''}
      ${dueSentences.length ? '<button class="btn btn-small btn-soft" type="button" data-action="review-sentence" data-item="' + escapeHTML(dueSentences[0].itemId) + '">重做句子</button>' : ''}`;

    return `
      <div class="view">
        ${pageHeader('Review Center · 错题中心', '听力错误和句子问题放在一起', '没听清的内容和中译英里没把握的句子都会按日期再次出现。先重做，再查看记录。', `<button class="btn btn-secondary" type="button" data-action="export-errors">复制错题包</button>`)}
        ${due.length ? `<div class="notice"><span>↻</span><div><strong>${due.length} 条已到期</strong>听力 ${dueListening.length} 条 · 句子 ${dueSentences.length} 条</div><div class="button-row">${dueActions}</div></div>` : '<div class="notice success"><span>✓</span><div><strong>今天没有到期内容</strong>新的听力错误和句子问题仍会自动排进复习。</div></div>'}
        <div class="toolbar">
          <div class="segmented" role="tablist" aria-label="错题筛选">
            <button class="${errorFilter === 'all' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="all">全部 ${all.length}</button>
            <button class="${errorFilter === 'due' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="due">今日到期 ${due.length}</button>
            <button class="${errorFilter === 'listening' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="listening">听力 ${listening.length}</button>
            <button class="${errorFilter === 'sentences' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="sentences">句子 ${sentences.length}</button>
          </div>
          <span class="section-description">总计 ${all.length} 条</span>
        </div>
        ${cards ? `<div class="error-list">${cards}</div>` : `<section class="card empty-state"><span class="empty-icon">✓</span><strong>${all.length ? '这个筛选下暂无内容' : '错题中心还是空的'}</strong><p>完成听力练习或每日五句后，没掌握的内容会自动收集到这里。</p><button class="btn btn-soft" type="button" style="margin-top:12px" data-action="open-task" data-target="sentences">去做今日五句</button></section>`}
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
    lines.push('## 每日五句');
    recentDateKeys(days).forEach(key => {
      const plan = state.sentenceDays[key];
      if (!plan || !Array.isArray(plan.ids)) return;
      const done = plan.ids.filter(id => plan.items && plan.items[id] && plan.items[id].selfRating === 'clear').length;
      lines.push(`- ${key}：完成 ${done}/${plan.ids.length} 句`);
      plan.ids.forEach(id => {
        const record = plan.items && plan.items[id];
        if (!record || (!record.attempts && !record.selfRating)) return;
        const item = getItem(id);
        if (!item) return;
        lines.push(`  - 中文：${item.zh}`);
        lines.push(`    参考句：${item.en}`);
        if (record.lastAttempt) lines.push(`    我的翻译：${record.lastAttempt}`);
        lines.push(`    状态：${sentenceStatusLabel(record.selfRating)}；尝试 ${record.attempts || 0} 次`);
      });
    });
    if (!recentDateKeys(days).some(key => state.sentenceDays[key])) lines.push('- 本周没有保存的句子练习。');
    lines.push('');
    lines.push('## 当前错题与句子问题');
    const listeningErrors = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const sentenceErrors = Object.values(state.sentenceErrors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!listeningErrors.length && !sentenceErrors.length) lines.push('- 暂无错题。');
    listeningErrors.slice(0, 30).forEach((error, index) => {
      lines.push(`${index + 1}. [${error.level} / ${error.unitId}] ${error.en}＝${error.zh}`);
      lines.push(`   - 错误类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`   - 我的答案：${error.wrongAnswer || '无记录'}；漏听/错误次数：${error.misses || 0}；单次最多重播：${error.replays || 0}`);
      lines.push(`   - 下次复习：${error.nextDue || '未排期'}`);
    });
    sentenceErrors.slice(0, 30).forEach((error, index) => {
      lines.push(`${listeningErrors.length + index + 1}. [中译英 / ${error.level}] ${error.zh}`);
      lines.push(`   - 参考句：${error.en}`);
      lines.push(`   - 我的翻译：${error.wrongAnswer || '无记录'}`);
      lines.push(`   - 问题类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}；标记次数：${error.misses || 0}`);
      lines.push(`   - 下次复习：${error.nextDue || '未排期'}`);
    });
    lines.push('');
    lines.push('## 请 AI 重点帮我');
    lines.push('1. 把听力问题和句子问题分开，再按共同原因归类，不要只逐条翻译。');
    lines.push('2. 听力判断词音、词块、语速和拼写；句子重点检查主谓、时态、连接词和表达是否自然。');
    lines.push('3. 给出下一周仍可执行的最小调整，并检查任务量是否超载。');
    return lines.join('\n');
  }

  function generateErrorPack() {
    const errors = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const sentenceErrors = Object.values(state.sentenceErrors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!errors.length && !sentenceErrors.length) return '# 英语错题包\n\n目前没有错题。';
    const lines = ['# 英语错题包（发给 AI）', '', `导出日期：${dateKey()}`, '', '## 听力错误与词块', ''];
    if (!errors.length) lines.push('- 暂无听力错题。', '');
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
    lines.push('## 中译英句子问题', '');
    if (!sentenceErrors.length) lines.push('- 暂无句子问题。', '');
    sentenceErrors.forEach(error => {
      lines.push(`### ${error.zh}`);
      lines.push(`- 参考句：${error.en}`);
      lines.push(`- 我的翻译：${error.wrongAnswer || '无'}`);
      lines.push(`- 等级与单元：${error.level} / ${error.unitId}`);
      lines.push(`- 问题类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`- 标记次数：${error.misses || 0}`);
      lines.push('- 请检查主谓、时态、连接和搭配，并给出一个更短的改句。');
      lines.push('');
    });
    return lines.join('\n');
  }

  function renderRecords() {
    const studyDays = completedStudyDays();
    const sessions = state.sessions;
    const todaySentencePlan = state.sentenceDays[dateKey()];
    const todaySentenceDone = todaySentencePlan && Array.isArray(todaySentencePlan.ids)
      ? todaySentencePlan.ids.filter(id => todaySentencePlan.items && todaySentencePlan.items[id] && todaySentencePlan.items[id].selfRating === 'clear').length
      : 0;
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
              <button class="btn btn-wide btn-secondary" type="button" style="margin-top:8px" data-action="backup-json">保存学习记录</button>
            </section>
            <section class="card quick-card">
              <h3>错题总览</h3>
              <div class="stat-row"><span class="stat-label">今天完成的句子</span><span class="stat-number">${todaySentenceDone}<small>/${todaySentencePlan && todaySentencePlan.ids ? todaySentencePlan.ids.length : 5}</small></span></div>
              <div class="stat-row"><span class="stat-label">错题总数</span><span class="stat-number">${getCombinedErrorCount()}</span></div>
              <div class="stat-row"><span class="stat-label">今日到期</span><span class="stat-number">${getCombinedDueErrors()}</span></div>
              <button class="btn btn-soft btn-wide" type="button" style="margin-top:10px" data-action="open-task" data-target="errors">打开错题中心</button>
            </section>
          </aside>
        </div>
      </div>`;
  }

  function renderSettings() {
    const audioReady = Array.isArray(audioManifest.files) && audioManifest.files.length > 0;
    const audioStatus = audioReady
      ? '<div class="voice-status ok"><strong>课程声音已准备好</strong><br>全部课程声音都可以在断网时继续播放。</div>'
      : '<div class="voice-status bad"><strong>课程声音还没有准备好</strong><br>请联网打开一次；准备完成后再来测试。</div>';
    const offlineStatus = 'serviceWorker' in navigator
      ? (window.isSecureContext ? '离线学习已可用。' : '请从手机上的常用入口打开，才能离线学习。')
      : '这台设备暂时不能离线使用，请从手机上的常用入口打开。';
    const offlineConfirmed = state.settings.offlineVoiceConfirmed;

    return `
      <div class="view">
        ${pageHeader('Settings · 设置与数据', '声音、日程与学习记录', '调整播放和学习安排，也可以保存或恢复自己的学习记录。')}
        ${!offlineConfirmed ? '<div class="notice"><span>!</span><div><strong>离线学习还未确认</strong>先联网打开一次课程并播放声音，再断网重新打开听听是否正常。确认后，记下这次检查结果。</div></div>' : '<div class="notice success"><span>✓</span><div><strong>离线学习已确认</strong>以后继续从同一个入口打开，断网时也能播放声音并查看学习进度。</div></div>'}
        <div class="settings-grid">
          <section class="card setting-group">
            <h3>声音与播放</h3>
            <p>课程声音支持逐词块、逐句重复和变速播放，可以按自己的节奏练习。</p>
            ${audioStatus}
            <div class="button-row">
              <button class="btn btn-soft" type="button" data-action="audio-test">播放音频测试</button>
              <button class="btn btn-secondary" type="button" data-action="audio-refresh">检查课程声音</button>
            </div>
            <label class="field-label">默认语速
              <select class="select-input" data-setting="defaultRate">
                ${[0.65, 0.75, 0.8, 0.9, 1, 1.1, 1.15].map(rate => `<option value="${rate}" ${Math.abs(Number(state.settings.defaultRate) - rate) < 0.01 ? 'selected' : ''}>${rate}×</option>`).join('')}
              </select>
            </label>
            <button class="btn ${offlineConfirmed ? 'btn-secondary' : ''}" type="button" data-action="confirm-offline-audio">${offlineConfirmed ? '重新记录断网播放测试' : '我已断网确认能够播放'}</button>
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
            <h3>学习记录与备份</h3>
            <p>打卡、用时、进度和错题会保存在当前设备。每天还会自动保存一份备用记录，最近保留 10 份。</p>
            <div class="button-row">
              <button class="btn" type="button" data-action="backup-json">保存学习记录</button>
              <button class="btn btn-secondary" type="button" data-action="import-json">恢复学习记录</button>
            </div>
            <input id="importFile" class="sr-only" type="file" accept="application/json,.json" data-import-file>
            <p>保存内容包括打卡、实际用时、单元进度、错题和设置，不包含账号或密码。</p>
          </section>

          <section class="card setting-group">
            <h3>离线使用与更新</h3>
            <p>${escapeHTML(offlineStatus)}</p>
            <div class="voice-status ${waitingWorker ? 'bad' : 'ok'}">
              ${waitingWorker ? '<strong>发现新版本</strong><br>先保存学习记录，再更新。现有进度会保留。' : `<strong>当前版本 ${APP_VERSION}</strong><br>更新后仍会保留现有学习记录。`}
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

  async function playCurrentItem() {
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
      await playAudioFiles([audioPathFor(item.id)], activeSession.rate);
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
      await playAudioFiles([audioPathFor(item.id, index)], activeSession.rate);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function playItemById(itemId) {
    const item = getItem(itemId);
    if (!item) return;
    try {
      await playAudioFiles([audioPathFor(item.id)], state.settings.defaultRate);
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

  function updateSentenceDraft(value) {
    const item = currentSentenceItem();
    if (!item) return;
    const record = getSentenceRecord(item.id);
    record.draft = value;
    record.updatedAt = new Date().toISOString();
    queueSave();
  }

  function submitSentence(event) {
    event.preventDefault();
    const item = currentSentenceItem();
    if (!item) return;
    const input = $('#sentenceDraft');
    const answer = input ? input.value.trim() : '';
    if (!answer) {
      showToast('先写下你的翻译，再核对参考句。', 'error');
      if (input) input.focus();
      return;
    }
    const today = dateKey();
    const plan = ensureSentencePlan(today);
    const record = getSentenceRecord(item.id, today);
    if (!plan.startedAt) plan.startedAt = new Date().toISOString();
    record.draft = answer;
    record.lastAttempt = answer;
    record.attempts = (Number(record.attempts) || 0) + 1;
    record.referenceShown = true;
    record.selfRating = '';
    record.submittedAt = new Date().toISOString();
    record.updatedAt = record.submittedAt;
    queueSave();
    render();
  }

  function revealSentenceReference() {
    const item = currentSentenceItem();
    if (!item) return;
    const input = $('#sentenceDraft');
    const answer = input ? input.value.trim() : '';
    const today = dateKey();
    const plan = ensureSentencePlan(today);
    const record = getSentenceRecord(item.id, today);
    if (!plan.startedAt) plan.startedAt = new Date().toISOString();
    record.draft = answer;
    record.lastAttempt = answer;
    record.attempts = (Number(record.attempts) || 0) + 1;
    record.referenceShown = true;
    record.selfRating = '';
    record.submittedAt = new Date().toISOString();
    record.updatedAt = record.submittedAt;
    queueSave();
    render();
  }

  function rateSentence(rating) {
    const item = currentSentenceItem();
    if (!item) return;
    const today = dateKey();
    const plan = ensureSentencePlan(today);
    const record = getSentenceRecord(item.id, today);
    const reviewing = Boolean(activeSentenceReviewId);
    record.selfRating = rating;
    record.updatedAt = new Date().toISOString();
    if (rating === 'clear') {
      promoteSentenceReview(item);
      record.referenceShown = true;
      record.draft = '';
      if (reviewing) {
        activeSentenceReviewId = '';
        queueSave();
        setView('errors');
        showToast('这句已重做通过，下次复习日期已经更新。', 'success');
        return;
      }
      const completed = finishSentenceTaskIfComplete(today);
      const nextIndex = plan.ids.findIndex((id, index) => {
        if (index <= activeSentenceIndex) return false;
        const candidate = plan.items[id];
        return !(candidate && candidate.selfRating === 'clear');
      });
      activeSentenceIndex = nextIndex >= 0 ? nextIndex : plan.ids.length;
      queueSave();
      render();
      if (completed) showToast('今日五句完成，对应的句子任务也已经记下。', 'success');
      return;
    }
    addOrUpdateSentenceError(item, rating, record);
    record.draft = '';
    record.referenceShown = false;
    queueSave();
    render();
    showToast(reviewing ? '这句还需要继续重做。' : '这句已经放进错题，请重新写一遍。', 'success');
    setTimeout(() => $('#sentenceDraft') && $('#sentenceDraft').focus(), 0);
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
      openModal('复制失败', `<p>这次未能自动复制。下面是完整文本，请长按或手动复制：</p><textarea class="text-area" style="min-height:320px">${escapeHTML(text)}</textarea>`, '<button class="btn" type="button" data-action="close-modal">关闭</button>');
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
    showToast('学习记录已保存。', 'success');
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
        openModal('确认恢复学习记录', `
          <p>恢复后，会用文件中的记录替换当前设备上的学习数据。</p>
          <div class="notice"><span>!</span><div>恢复前会先自动保存当前记录，避免误操作。</div></div>
          <p>文件保存时间：${escapeHTML(candidate.createdAt || '未知')}<br>错题数量：${Object.keys(candidate.errors || {}).length} · 学习日：${Object.keys(candidate.taskDays || {}).length}</p>`,
          '<button class="btn btn-secondary" type="button" data-action="close-modal">取消</button><button class="btn" type="button" data-action="confirm-import">保存当前记录并恢复</button>');
      } catch (error) {
        showToast(`导入失败：${error.message}`, 'error');
      }
    };
    reader.readAsText(file);
  }

  function confirmClearData() {
    openModal('清空全部学习数据', '<div class="notice danger"><span>!</span><div><strong>此操作不可撤销</strong>会删除当前设备上的打卡、错题、听力记录和设置，但不会卸载应用。</div></div><p>建议先保存一份学习记录。</p>', '<button class="btn btn-secondary" type="button" data-action="close-modal">取消</button><button class="btn btn-danger" type="button" data-action="confirm-clear">我已保存，清空</button>');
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
    if (action === 'toggle-plan') { planExpanded = !planExpanded; render(); return; }
    if (action === 'select-level') { activeLevel = target.dataset.level; render(); return; }
    if (action === 'start-placement') { startPlacementSession(); return; }
    if (action === 'start-unit') { startSession(target.dataset.unit, 'unit'); return; }
    if (action === 'start-due-review') { startReviewSession(); return; }
    if (action === 'play-level-example') {
      const level = getLevel(activeLevel);
      if (level) {
        try { await playAudioFiles([audioPathFor(level.units[0].items[0].id)], level.defaultRate); } catch (error) { showToast(error.message, 'error'); }
      }
      return;
    }
    if (action === 'play-current') { playCurrentItem(); return; }
    if (action === 'stop-speech' || action === 'play-error') { if (action === 'stop-speech') { cancelSpeech(); return; } if (isSpeechPlaying) { cancelSpeech(); return; } playItemById(target.dataset.item); return; }
    if (action === 'play-chunk') { playSingleChunk(Number(target.dataset.chunk)); return; }
    if (action === 'set-rate') { if (!activeSession) return; cancelSpeech(); activeSession.rate = Number(target.dataset.rate) || 1; render(); return; }
    if (action === 'set-display') { if (!activeSession) return; activeSession.displayMode = target.dataset.display || 'both'; render(); return; }
    if (action === 'answer-choice') { answerChoice(Number(target.dataset.option)); return; }
    if (action === 'show-sentence-reference') { revealSentenceReference(); return; }
    if (action === 'rate-sentence') { rateSentence(target.dataset.rating || 'fuzzy'); return; }
    if (action === 'review-sentence') {
      activeSentenceReviewId = target.dataset.item || '';
      activeSentenceIndex = 0;
      setView('sentences');
      return;
    }
    if (action === 'exit-sentence-review') {
      activeSentenceReviewId = '';
      setView('errors');
      return;
    }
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
    if (action === 'audio-test') {
      try {
        const preferred = [
          audioPathFor('L3-U1-01'),
          ...audioManifest.files.filter(path => path.endsWith('-full.mp3')),
          ...audioManifest.files
        ];
        const testPath = preferred.find(path => audioManifest.files.includes(path));
        if (!testPath) throw new Error('课程声音还没有准备好，请联网后再试。');
        await playAudioFiles([testPath], state.settings.defaultRate);
        showToast('测试播放完成。请断网后再试一次，确认没有网络也能听到声音。', 'success');
      } catch (error) { showToast(error.message, 'error'); }
      return;
    }
    if (action === 'audio-refresh') {
      audioManifest = normalizeAudioManifest(window.ENGLISH_STUDIO_AUDIO);
      render();
      showToast(audioManifest.files.length ? '课程声音已刷新。' : '课程声音还没有准备好，请稍后再试。', audioManifest.files.length ? 'success' : 'error');
      return;
    }
    if (action === 'confirm-offline-audio') {
      state.settings.offlineVoiceConfirmed = true;
      await saveStateNow();
      render();
      showToast('已记录：断网时也能正常播放课程声音。', 'success');
      return;
    }
    if (action === 'check-update') {
      if (navigator.serviceWorker) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) await registration.update();
        waitingWorker = registration && registration.waiting ? registration.waiting : null;
        render();
      showToast(waitingWorker ? '发现新版本，请先保存学习记录再更新。' : '当前已经是最新版本。', waitingWorker ? '' : 'success');
      } else showToast('这台设备暂时无法检查更新。', 'error');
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
    pill.textContent = online ? '自动保存' : '离线可用';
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
            showToast('发现新版本。请先在“设置与数据”保存学习记录，再更新。');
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
    test('预合成音频路径覆盖全部整项与短语切片', () => {
      const paths = [];
      DATA.levels.forEach(level => level.units.forEach(unit => unit.items.forEach(item => {
        paths.push(audioPathFor(item.id));
        item.chunks.forEach((chunk, index) => paths.push(audioPathFor(item.id, index)));
      })));
      assert(paths.length === 517, `音频路径 ${paths.length}`);
      assert(new Set(paths).size === 517, '音频路径存在重复');
      assert(paths.every(path => path.endsWith('.mp3')), '存在非 MP3 路径');
      return '192 个整项 + 325 个短语切片 = 517 个唯一 MP3';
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

    await record('听写正确后进入跟读与复述不会报错', async () => {
      startSession('L1-U1', 'unit');
      const item = currentSessionItem();
      activeSession.phase = 'shadow';
      activeSession.revealed = true;
      activeSession.displayMode = 'both';
      activeSession.dictationInput = item.en;
      activeSession.dictationResult = analyzeDictation(item.en, item.en);
      const html = renderExercise();
      assert(html.includes('第 3 步 · 跟读与复述'), '没有进入跟读页面');
      assert(html.includes('中英'), '显示模式按钮缺失');
      return `${item.id} · 跟读页正常`;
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

    await record('每日五句固定抽取并为句子错题安排复习', async () => {
      const key = '2027-01-08';
      const first = ensureSentencePlan(key);
      const ids = first.ids.slice();
      assert(ids.length === 5, `句子数量 ${ids.length}`);
      assert(new Set(ids).size === 5, '当日五句存在重复');
      const second = ensureSentencePlan(key);
      assert(second.ids.join(',') === ids.join(','), '重复打开后题目发生变化');
      const item = getItem(ids[0]);
      const record = { lastAttempt: 'My answer needs work.' };
      addOrUpdateSentenceError(item, 'unclear', record);
      assert(state.sentenceErrors[item.id], '句子问题未进入统一错题');
      assert(state.sentenceErrors[item.id].nextDue === addDays(dateKey(), 1), '句子问题未排到次日');
      assert(getSentenceErrors(addDays(dateKey(), 1)).some(error => error.itemId === item.id), '到期句子问题没有出现');
      promoteSentenceReview(item);
      assert(state.sentenceErrors[item.id].nextDue === addDays(dateKey(), 3), '句子重做通过后未推进复习');
      return `${ids.join('、')} · 下次 ${state.sentenceErrors[item.id].nextDue}`;
    });

    await record('五句全部掌握后完成对应任务并保留已有用时', async () => {
      const key = '2027-01-08';
      const plan = ensureSentencePlan(key);
      plan.ids.forEach(id => {
        plan.items[id] = Object.assign({}, plan.items[id] || {}, { selfRating: 'clear' });
      });
      plan.completedAt = '';
      const day = getTaskDay(key);
      day.tasks['winter-grammar'] = { done: false, actualMinutes: 23 };
      const completed = finishSentenceTaskIfComplete(key);
      assert(completed, '五句完成后未返回完成状态');
      assert(day.tasks['winter-grammar'].done, '对应句子任务未标记完成');
      assert(day.tasks['winter-grammar'].actualMinutes === 23, '已有实际用时被覆盖');
      return `${plan.ids.length} 句 · 保留 23 分钟`;
    });

    await record('周报和错题包同时包含句子训练', async () => {
      const report = generateWeeklyReport(7);
      const pack = generateErrorPack();
      assert(report.includes('## 每日五句'), '周报缺少每日五句');
      assert(report.includes('## 当前错题与句子问题'), '周报缺少句子错题');
      assert(pack.includes('## 中译英句子问题'), '错题包缺少句子问题');
      return `周报 ${report.length} 字 · 错题包 ${pack.length} 字`;
    });

    await record('旧学习记录升级后完整保留', async () => {
      const legacy = {
        schemaVersion: 1,
        taskDays: { '2026-12-30': { tasks: { old: { done: true, actualMinutes: 19 } } } },
        errors: { 'legacy-item': { itemId: 'legacy-item', misses: 2 } },
        sessions: [{ id: 'legacy-session', total: 8, correct: 6 }],
        unitProgress: { 'L1-U1': { passed: true, bestAccuracy: 88 } }
      };
      const migrated = migrateState(legacy);
      assert(migrated.taskDays['2026-12-30'].tasks.old.actualMinutes === 19, '旧任务用时丢失');
      assert(migrated.errors['legacy-item'].misses === 2, '旧听力错题丢失');
      assert(migrated.sessions[0].id === 'legacy-session', '旧练习记录丢失');
      assert(migrated.unitProgress['L1-U1'].passed, '旧单元进度丢失');
      assert(migrated.sentenceDays && migrated.sentenceErrors, '新字段未补齐');
      return '任务 / 错题 / 练习 / 单元进度全部保留';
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
      assert(saved.sentenceErrors && Object.keys(saved.sentenceErrors).length >= 1, '重读后句子错题丢失');
      assert(saved.sessions && saved.sessions.length >= 1, '重读后练习记录丢失');
      return `重读 ${Object.keys(saved.errors).length} 条听力错题 / ${Object.keys(saved.sentenceErrors).length} 条句子问题 / ${saved.sessions.length} 次练习`;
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
      if (event.target.matches('[data-form="sentence"]')) submitSentence(event);
    });
    $('#viewRoot').addEventListener('input', event => {
      const target = event.target;
      if (target.matches('[data-minutes-input]')) updateTaskMinutes(target.dataset.date, target.dataset.task, target.value);
      if (target.id === 'dictationInput' && activeSession) activeSession.dictationInput = target.value;
      if (target.matches('[data-sentence-input]')) updateSentenceDraft(target.value);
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
          if (key === 'defaultRate') showToast('默认播放速度已更新。', 'success');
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
    audioManifest = normalizeAudioManifest(window.ENGLISH_STUDIO_AUDIO);
    bindEvents();
    const requestedView = params.get('view');
    if (['today', 'listening', 'sentences', 'errors', 'records', 'settings'].includes(requestedView)) activeView = requestedView;
    else if (window.location.hash === '#listening') activeView = 'listening';
    else if (window.location.hash === '#settings') activeView = 'settings';
    if (activeView === 'sentences') prepareSentenceView();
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
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    init().catch(error => {
      console.error(error);
      const root = $('#viewRoot');
      if (root) root.innerHTML = '<div class="notice danger"><span>!</span><div><strong>学习台没有正常打开</strong>请关闭后重新进入。如果仍然无法使用，请先保留当前页面，不要清除学习记录。</div></div>';
    });
  });

  // APP_SECTIONS

})();
