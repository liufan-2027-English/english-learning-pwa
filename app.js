(function () {
  'use strict';

  const APP_VERSION = '3.2.2';
  const SCHEMA_VERSION = 1;
  const DB_NAME = 'englishStudioDB';
  const DB_VERSION = 1;
  const DATA = window.ENGLISH_STUDIO_DATA;
  const DAILY_SENTENCES = window.ENGLISH_STUDIO_DAILY_SENTENCES || { items: [] };
  const VOCABULARY = window.ENGLISH_STUDIO_VOCABULARY || { items: [] };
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
  let activeReadingId = '';
  let activeMoreView = 'home';
  let studyTask = 'meaning';
  let currentWordDetail = null;
  let playerState = { source: 'all', items: [], index: 0, playing: false, loop: false, hideZh: false, hideEn: false, rate: 0.9, pass: 0, runToken: 0 };
  let recognition = null;
  let speechAttempt = { active: false, startedAt: 0, transcript: '', interim: '' };
  let mediaRecorder = null;
  let mediaStream = null;
  let mediaChunks = [];
  let vocabularyIndex = null;
  let reviewFlipped = false;
  let activeReviewKey = '';
  let reviewSessionKeys = [];
  let moreSearch = '';
  let searchFilter = '';
  let vocabularyDeckFilter = 'all';
  let studyLoop = false;
  let audioUnlocked = false;
  let studyPlayBlocked = false;
  let studyAutoTimer = null;
  let studyMoreOpen = false;
  let studyLookupMode = false;
  let historyApplying = false;
  let historyLocked = false;

  const FALLBACK_KEY = 'englishStudioFallbackState';
  const CHECKPOINT_KEY = 'englishStudioResumeCheckpointV1';
  const SPEECH_CONFIG_KEY = 'englishStudioOnlineScoringConfigV1';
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
        defaultRate: 0.9,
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
      sentenceErrors: {},
      sentenceAdaptive: {
        level: 1,
        lastPlanDate: '',
        lastAccuracy: null,
        lastAdjustment: '先从短句开始，做够几次后再按表现调整。'
      },
      wordErrors: {},
      preferences: {
        theme: 'light',
        fontScale: 1,
        buttonScale: 1,
        tasks: { meaning: true, translation: false, listening: true, dictation: false, speaking: false },
        speechRate: 0.8
      },
      wordbook: {},
      wordHistory: [],
      dictionaryCache: {},
      annotations: {},
      reviewCards: {},
      readings: {},
      phrases: { custom: {} },
      speechAttempts: [],
      studyResume: { itemId: '', task: 'meaning', index: 0, draft: '', revealed: false, wordInputs: [], requeueKeys: [] },
      playerSaved: { source: 'all', rate: 0.9, loop: false, hideZh: false, hideEn: false }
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
    if (String(raw.appVersion || '0').localeCompare('2.2.0', undefined, { numeric: true }) < 0
      && ![0.75, 1, 1.25].some(rate => Math.abs(Number(merged.settings.defaultRate) - rate) < 0.01)) {
      merged.settings.defaultRate = 0.9;
    }
    merged.placement = Object.assign({}, defaults.placement, raw.placement || {});
    merged.unitProgress = raw.unitProgress && typeof raw.unitProgress === 'object' ? raw.unitProgress : {};
    merged.itemStats = raw.itemStats && typeof raw.itemStats === 'object' ? raw.itemStats : {};
    merged.taskDays = raw.taskDays && typeof raw.taskDays === 'object' ? raw.taskDays : {};
    merged.errors = raw.errors && typeof raw.errors === 'object' ? raw.errors : {};
    merged.dailyAssignments = raw.dailyAssignments && typeof raw.dailyAssignments === 'object' ? raw.dailyAssignments : {};
    merged.sentenceDays = raw.sentenceDays && typeof raw.sentenceDays === 'object' ? raw.sentenceDays : {};
    merged.sentenceErrors = raw.sentenceErrors && typeof raw.sentenceErrors === 'object' ? raw.sentenceErrors : {};
    merged.sentenceAdaptive = Object.assign({}, defaults.sentenceAdaptive, raw.sentenceAdaptive || {});
    merged.wordErrors = raw.wordErrors && typeof raw.wordErrors === 'object' ? raw.wordErrors : {};
    merged.preferences = Object.assign({}, defaults.preferences, raw.preferences || {});
    merged.preferences.tasks = Object.assign({}, defaults.preferences.tasks, raw.preferences && raw.preferences.tasks ? raw.preferences.tasks : {});
    merged.wordbook = raw.wordbook && typeof raw.wordbook === 'object' ? raw.wordbook : {};
    merged.wordHistory = Array.isArray(raw.wordHistory) ? raw.wordHistory : [];
    merged.dictionaryCache = raw.dictionaryCache && typeof raw.dictionaryCache === 'object' ? raw.dictionaryCache : {};
    merged.annotations = raw.annotations && typeof raw.annotations === 'object' ? raw.annotations : {};
    merged.reviewCards = raw.reviewCards && typeof raw.reviewCards === 'object' ? raw.reviewCards : {};
    merged.readings = raw.readings && typeof raw.readings === 'object' ? raw.readings : {};
    merged.phrases = Object.assign({}, defaults.phrases, raw.phrases || {});
    merged.phrases.custom = raw.phrases && raw.phrases.custom && typeof raw.phrases.custom === 'object' ? raw.phrases.custom : {};
    merged.speechAttempts = Array.isArray(raw.speechAttempts) ? raw.speechAttempts : [];
    merged.studyResume = Object.assign({}, defaults.studyResume, raw.studyResume || {});
    merged.playerSaved = Object.assign({}, defaults.playerSaved, raw.playerSaved || {});
    merged.sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
    merged.reviewHistory = Array.isArray(raw.reviewHistory) ? raw.reviewHistory : [];
    merged.currentLevel = LEVEL_ORDER.includes(raw.currentLevel) ? raw.currentLevel : 'L1';
    merged.schemaVersion = SCHEMA_VERSION;
    merged.appVersion = APP_VERSION;
    return merged;
  }

  function applyPreferences() {
    const pref = state.preferences || {};
    document.documentElement.dataset.theme = pref.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.style.setProperty('--font-scale', String(clamp(Number(pref.fontScale) || 1, 0.9, 1.3)));
    document.documentElement.style.setProperty('--button-scale', String(clamp(Number(pref.buttonScale) || 1, 0.95, 1.2)));
  }

  function courseSentenceItems() {
    return DATA.levels.flatMap(level => level.units.flatMap(unit => unit.items)).filter(item => item.kind === 'sentence');
  }

  function unifiedSentences() {
    const course = courseSentenceItems().map(item => Object.assign({}, item, { key: item.id, source: 'course', audioId: item.id }));
    const daily = (DAILY_SENTENCES.items || []).map(item => Object.assign({}, item, {
      key: 'daily:' + item.id, source: 'daily', audioId: '', unitId: '', level: '每日', kind: 'sentence'
    }));
    return course.concat(daily);
  }

  function findUnifiedSentence(key) {
    if (!key) return null;
    return unifiedSentences().find(item => item.key === key) || resolveSentenceItem(key);
  }

  function studyQueue() {
    return unifiedSentences();
  }

  function currentStudyItem() {
    const queue = studyQueue();
    const saved = String(state.studyResume.itemId || '');
    const savedIndex = saved ? queue.findIndex(item => item.key === saved) : -1;
    const index = savedIndex >= 0 ? savedIndex : clamp(Number(state.studyResume.index) || 0, 0, Math.max(0, queue.length - 1));
    state.studyResume.index = index;
    return queue[index] || null;
  }

  function getAnnotation(itemId) {
    if (!state.annotations[itemId]) {
      state.annotations[itemId] = { favorite: false, note: '', tags: [], difficulty: 'medium', updatedAt: '' };
    }
    return state.annotations[itemId];
  }

  function saveAnnotation(itemId, patch) {
    const annotation = getAnnotation(itemId);
    Object.assign(annotation, patch, { updatedAt: new Date().toISOString() });
    queueSave();
  }

  function reviewKey(source, itemId, skill) {
    return [source || 'course', itemId, skill || 'meaning'].join(':');
  }

  function ensureReviewCard(item, skill, source = 'course') {
    const key = reviewKey(source, item.key || item.id, skill);
    if (!state.reviewCards[key]) {
      state.reviewCards[key] = {
        key, itemId: item.key || item.id, source, skill,
        level: 'new', due: dateKey(), intervalIndex: 0,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        lastResult: '', correctCount: 0, wrongCount: 0
      };
    }
    return state.reviewCards[key];
  }

  function reviewConfig(level, currentIndex = 0) {
    const map = {
      unknown: { label: '陌生', intervals: [1], reset: true },
      fuzzy: { label: '模糊', intervals: [1, 3], reset: false },
      familiar: { label: '熟练', intervals: [3, 7, 14, 30], reset: false },
      mastered: { label: '掌握', intervals: [14, 30, 60, 120], reset: false }
    };
    const config = map[level] || map.unknown;
    const index = config.reset ? 0 : Math.min(currentIndex, config.intervals.length - 1);
    return { label: config.label, days: config.intervals[index], nextIndex: config.reset ? 0 : Math.min(index + 1, config.intervals.length - 1) };
  }

  function rateReviewCard(key, rating) {
    const card = state.reviewCards[key];
    if (!card) return null;
    const config = reviewConfig(rating, card.intervalIndex || 0);
    card.level = rating;
    card.due = addDays(dateKey(), config.days);
    card.intervalIndex = config.nextIndex;
    card.lastResult = rating;
    card.updatedAt = new Date().toISOString();
    if (rating === 'unknown' || rating === 'fuzzy') card.wrongCount = (card.wrongCount || 0) + 1;
    else card.correctCount = (card.correctCount || 0) + 1;
    state.reviewHistory.push({ date: dateKey(), itemId: card.itemId, skill: card.skill, result: rating, nextDue: card.due, source: 'mastery' });
    queueSave();
    forceSaveProgress();
    return card;
  }

  function dueReviewCards() {
    return Object.values(state.reviewCards)
      .filter(card => card.due && card.due <= dateKey())
      .sort((a, b) => (a.due || '').localeCompare(b.due || ''));
  }

  function wordLookupKey(word) {
    return String(word || '').normalize('NFKC').replace(/[’]/g, "'").toLowerCase().replace(/^[^a-z0-9'’]+|[^a-z0-9'’]+$/g, '').trim();
  }

  function ensureVocabularyIndex() {
    if (vocabularyIndex) return vocabularyIndex;
    vocabularyIndex = new Map();
    (VOCABULARY.items || []).forEach(entry => {
      const key = wordLookupKey(entry.normalized || entry.word);
      if (key) vocabularyIndex.set(key, entry);
    });
    return vocabularyIndex;
  }

  function wordLemmaCandidates(word) {
    const key = wordLookupKey(word);
    const candidates = [key];
    const irregular = {
      was: 'be', were: 'be', been: 'be', went: 'go', gone: 'go', did: 'do', done: 'do',
      had: 'have', made: 'make', took: 'take', taken: 'take', came: 'come', saw: 'see', seen: 'see',
      found: 'find', gave: 'give', given: 'give', thought: 'think', brought: 'bring', bought: 'buy',
      people: 'person', children: 'child', men: 'man', women: 'woman'
    };
    if (irregular[key]) candidates.push(irregular[key]);
    if (key.endsWith('ies')) candidates.push(key.slice(0, -3) + 'y');
    if (key.endsWith('ied')) candidates.push(key.slice(0, -3) + 'y');
    if (key.endsWith('ing')) {
      candidates.push(key.slice(0, -3), key.slice(0, -3) + 'e');
      if (key.length > 4 && key[key.length - 4] === key[key.length - 5]) candidates.push(key.slice(0, -4));
    }
    if (key.endsWith('ed')) candidates.push(key.slice(0, -2), key.slice(0, -1));
    if (key.endsWith('es')) candidates.push(key.slice(0, -2), key.slice(0, -1));
    if (key.endsWith('s')) candidates.push(key.slice(0, -1));
    return Array.from(new Set(candidates.filter(Boolean)));
  }

  function lookupVocabulary(word) {
    const index = ensureVocabularyIndex();
    const candidates = wordLemmaCandidates(word);
    for (const candidate of candidates) {
      if (index.has(candidate)) return { entry: index.get(candidate), matchedKey: candidate, exact: candidate === candidates[0] };
    }
    return null;
  }

  function wordAudioPath(word) {
    const local = lookupVocabulary(word);
    return local && local.entry.audio ? local.entry.audio : '';
  }

  function wordAudioState(word) {
    const key = wordLookupKey(word);
    const localPath = wordAudioPath(word);
    const local = lookupVocabulary(word);
    if (localPath && audioManifest.files.includes(localPath)) return { ready: true, path: localPath, source: 'word-pack' };
    const direct = directCourseWord(word);
    if (direct) return { ready: true, path: audioPathFor(direct.id), source: 'course' };
    const cached = state.dictionaryCache[key];
    if (cached && cached.audio) return { ready: true, url: cached.audio, source: 'dictionary' };
    const spokenWord = local && local.entry ? local.entry.word : word;
    return {
      ready: true,
      url: 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(spokenWord) + '&type=2',
      source: 'online-dictionary'
    };
  }

  function wordOccurrences(word) {
    const target = wordLookupKey(word);
    if (!target) return [];
    return unifiedSentences().filter(item => wordTokens(item).some(token => wordLookupKey(token.target) === target)).slice(0, 8);
  }

  function directCourseWord(word) {
    const target = wordLookupKey(word);
    return DATA.levels.flatMap(level => level.units.flatMap(unit => unit.items))
      .find(item => wordLookupKey(item.en) === target) || null;
  }

  function sentenceTextHTML(text, action = 'lookup-word') {
    const raw = String(text || '');
    return raw.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/g).map(part => {
      if (!/^[A-Za-z]/.test(part)) return escapeHTML(part);
      return `<button class="word-token" type="button" data-action="${action}" data-word="${escapeHTML(part.replace(/[’]/g, "'"))}">${escapeHTML(part)}</button>`;
    }).join('');
  }

  function wordCardHTML(word, loading = false) {
    const key = wordLookupKey(word);
    const saved = state.wordbook[key];
    const annotation = saved || { status: 'seen', note: '', source: 'lookup' };
    const direct = directCourseWord(word);
    const local = lookupVocabulary(word);
    const occurrences = wordOccurrences(word).filter(item => item.source === 'course' && item.audioId).slice(0, 3);
    return `
      <div class="word-card">
        <div class="word-card-head">
          <div><h3>${escapeHTML(word)}</h3>${local && !local.exact ? `<p class="word-source">${escapeHTML(word)} → ${escapeHTML(local.entry.word)}</p>` : ''}</div>
          <button class="btn btn-small" type="button" data-action="play-word-audio" data-word="${escapeHTML(word)}">▶ 听读音</button>
        </div>
        ${local ? `<div class="word-primary-meaning wordbook-primary"><span>中文释义</span><strong>${escapeHTML(local.entry.meaning)}</strong></div>` : ''}
        ${direct && !local ? `<div class="word-primary-meaning"><span>课程释义</span><strong>${escapeHTML(direct.zh)}</strong></div>` : ''}
        ${!local && !direct ? '<p class="section-description">本地词书暂时没有这个词的释义。</p>' : ''}
        ${occurrences.length ? `<section class="word-occurrences"><h4>带声音的例句</h4>${occurrences.map(item => `<div><p>${sentenceTextHTML(item.en)}</p><small>${escapeHTML(item.zh)}</small><button class="example-play" type="button" data-action="play-example-audio" data-item="${escapeHTML(item.audioId || item.id)}">▶ 播放例句</button></div>`).join('')}</section>` : ''}
        <label class="field-label">我的笔记<textarea class="text-area" id="wordCardNote" style="min-height:90px" placeholder="搭配、易错点、自己的记忆方法">${escapeHTML(annotation.note || '')}</textarea></label>
        <div class="button-row">
          <button class="btn btn-small ${annotation.status === 'learning' ? '' : 'btn-secondary'}" type="button" data-action="save-word-status" data-word="${escapeHTML(word)}" data-status="learning" data-note-id="wordCardNote">正在学</button>
          <button class="btn btn-small ${annotation.status === 'known' ? '' : 'btn-secondary'}" type="button" data-action="save-word-status" data-word="${escapeHTML(word)}" data-status="known" data-note-id="wordCardNote">已认识</button>
          <button class="btn btn-small btn-soft" type="button" data-action="save-word-status" data-word="${escapeHTML(word)}" data-status="favorite" data-note-id="wordCardNote">收藏</button>
        </div>
      </div>`;
  }

  async function openWordCard(word) {
    const key = wordLookupKey(word);
    if (!key) return;
    if (!state.wordbook[key]) {
      state.wordbook[key] = {
        word, status: 'seen', note: '', source: 'lookup',
        firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString()
      };
    } else {
      state.wordbook[key].lastSeen = new Date().toISOString();
    }
    state.wordHistory.unshift({ word, at: new Date().toISOString() });
    state.wordHistory = state.wordHistory.slice(0, 120);
    queueSave();
    currentWordDetail = key;
    openModal('单词详情', `<div id="wordCardBody">${wordCardHTML(word, !state.dictionaryCache[key])}</div>`, '<button class="btn" type="button" data-action="close-modal">关闭</button>');
    if (wordAudioState(word).ready) playWordAudio(word).catch(() => {});
  }

  function playRemoteAudioUrl(url) {
    return new Promise(async (resolve, reject) => {
      cancelSpeech();
      const normalized = url.startsWith('//') ? 'https:' + url : url;
      const audio = new Audio(normalized);
      currentAudio = audio;
      audio.playbackRate = 0.9;
      audio.addEventListener('ended', () => {
        if (currentAudio === audio) currentAudio = null;
        resolve();
      }, { once: true });
      audio.addEventListener('error', () => {
        if (currentAudio === audio) currentAudio = null;
        reject(new Error('在线词典读音无法播放。'));
      }, { once: true });
      try {
        await audio.play();
      } catch (error) {
        if (currentAudio === audio) currentAudio = null;
        reject(error);
      }
    });
  }

  async function playWordAudio(word, remoteUrl = '') {
    const audioState = wordAudioState(word);
    const local = lookupVocabulary(word);
    const spokenWord = local && local.entry ? local.entry.word : word;
    const candidates = [];
    if (audioState.path && audioManifest.files.includes(audioState.path)) candidates.push({ type: 'file', value: audioState.path });
    const direct = directCourseWord(word);
    if (direct) candidates.push({ type: 'file', value: audioPathFor(direct.id) });
    if (remoteUrl) candidates.push({ type: 'url', value: remoteUrl });
    if (audioState.url) candidates.push({ type: 'url', value: audioState.url });
    candidates.push({ type: 'url', value: 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(spokenWord) + '&type=2' });
    for (const candidate of candidates) {
      const seen = candidates.indexOf(candidate);
      if (candidates.findIndex(item => item.value === candidate.value) !== seen) continue;
      try {
        if (candidate.type === 'file') await playAudioFiles([candidate.value], 0.9, 0);
        else await playRemoteAudioUrl(candidate.value);
        return;
      } catch (_) {}
    }
    if ('speechSynthesis' in window && window.SpeechSynthesisUtterance) {
      try {
        cancelSpeech();
        speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(spokenWord);
        utterance.lang = 'en-US';
        utterance.rate = 0.9;
        speechSynthesis.speak(utterance);
        return;
      } catch (_) {}
    }
    showToast('这个单词的读音暂时无法播放，请检查网络后再试。', 'error');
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
    saveCheckpoint();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveStateNow().catch(error => showToast(`保存失败：${error.message}`, 'error'));
    }, 0);
  }

  function saveCheckpoint() {
    if (!state) return;
    try {
      localStorage.setItem(CHECKPOINT_KEY, JSON.stringify({
        updatedAt: new Date().toISOString(),
        activeView,
        studyTask,
        studyResume: state.studyResume,
        activeSession: activeSession ? Object.assign({}, activeSession, {
          items: (activeSession.items || []).map(item => item.id),
          runToken: undefined,
          playing: undefined
        }) : null,
        review: { activeReviewKey, reviewFlipped, reviewSessionKeys },
        player: {
          source: playerState.source, index: playerState.index, pass: playerState.pass,
          loop: playerState.loop, hideZh: playerState.hideZh, hideEn: playerState.hideEn, rate: playerState.rate
        }
      }));
    } catch (_) {}
  }

  function restoreCheckpoint() {
    try {
      const checkpoint = JSON.parse(localStorage.getItem(CHECKPOINT_KEY) || 'null');
      if (!checkpoint || typeof checkpoint !== 'object') return null;
      if (checkpoint.studyResume && typeof checkpoint.studyResume === 'object') {
        state.studyResume = Object.assign({}, state.studyResume, checkpoint.studyResume);
      }
      if (checkpoint.studyTask) {
        state.studyResume.task = checkpoint.studyTask;
        studyTask = checkpoint.studyTask;
      }
      if (checkpoint.review) {
        activeReviewKey = checkpoint.review.activeReviewKey || '';
        reviewFlipped = Boolean(checkpoint.review.reviewFlipped);
        reviewSessionKeys = Array.isArray(checkpoint.review.reviewSessionKeys) ? checkpoint.review.reviewSessionKeys : [];
      }
      if (checkpoint.player) {
        playerState = Object.assign({}, playerState, checkpoint.player, { items: [], playing: false, runToken: 0 });
      }
      if (checkpoint.activeSession && Array.isArray(checkpoint.activeSession.items)) {
        const items = checkpoint.activeSession.items.map(id => getItem(id) || findUnifiedSentence(id)).filter(Boolean);
        activeSession = items.length ? Object.assign({}, checkpoint.activeSession, { items, completed: false }) : null;
      }
      return checkpoint;
    } catch (_) {
      return null;
    }
  }

  function forceSaveProgress() {
    saveCheckpoint();
    if (state) state.updatedAt = new Date().toISOString();
    saveStateNow({ skipSnapshot: true }).catch(() => {});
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
        { id: 'ramp-grammar', title: '今日至少十句', desc: '看英文，先在心里想中文，再对照中文答案。', minutes: 20, action: 'sentences' },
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
        { id: 'winter-grammar', title: '今日至少十句', desc: '按当前难度看英文想中文，没翻对的句子进入错题。', minutes: 45, action: 'sentences' },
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
        { id: 'termwd-output', title: '今日至少十句', desc: '看英文想中文，至少完成十句，想继续可以再加。', minutes: 30, action: 'sentences' }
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

  function dailySentenceBaseId(instanceId) {
    return String(instanceId || '').split('#')[0];
  }

  function resolveSentenceItem(instanceId) {
    const baseId = dailySentenceBaseId(instanceId);
    const daily = (DAILY_SENTENCES.items || []).find(item => item.id === baseId);
    if (daily) {
      return Object.assign({}, daily, {
        id: instanceId,
        baseId: baseId,
        source: 'daily',
        level: '每日',
        unitId: 'daily',
        kind: 'sentence'
      });
    }
    const original = getItem(baseId);
    return original ? Object.assign({}, original, { id: instanceId, baseId: original.id, source: 'unit' }) : null;
  }

  function sentenceErrorKey(item) {
    return item.baseId || item.id;
  }

  function recentSentenceStats(excludeDate = '') {
    const attempts = [];
    Object.keys(state.sentenceDays).sort().reverse().forEach(key => {
      if (key === excludeDate) return;
      const plan = state.sentenceDays[key];
      if (!plan || !plan.items) return;
      plan.ids.slice().reverse().forEach(id => {
        const record = plan.items[id];
        if (!record || !record.selfRating) return;
        attempts.push(record.selfRating === 'clear' ? 1 : 0);
      });
    });
    const recent = attempts.slice(0, 20);
    return {
      attempts: recent.length,
      correct: recent.reduce((sum, value) => sum + value, 0),
      accuracy: recent.length ? Math.round(recent.reduce((sum, value) => sum + value, 0) / recent.length * 100) : null
    };
  }

  function ensureSentenceAdaptive(key) {
    const adaptive = state.sentenceAdaptive || (state.sentenceAdaptive = {
      level: 1, lastPlanDate: '', lastAccuracy: null,
      lastAdjustment: '先从短句开始，做够几次后再按表现调整。'
    });
    if (adaptive.lastPlanDate === key) return adaptive;
    const stats = recentSentenceStats(key);
    let level = clamp(Number(adaptive.level) || 1, 1, 6);
    let adjustment = '最近还在积累记录，今天先保持现在的难度。';
    if (stats.attempts >= 10) {
      if (stats.accuracy >= 80) {
        const oldLevel = level;
        level = clamp(level + 0.5, 1, 6);
        adjustment = level > oldLevel
          ? '最近翻得比较稳，今天把难度往上调了半档，继续慢慢加。'
          : '最近翻得很稳，现在已经在最高一档，今天继续把长句理解练扎实。';
      } else if (stats.accuracy < 60) {
        const oldLevel = level;
        level = clamp(level - 1, 1, 6);
        adjustment = level < oldLevel
          ? '最近还有不少没翻对，今天先把难度降一档，不硬追进度。'
          : '最近还有不少没翻对，今天先停在最基础的短句，把意思抓稳。';
      } else {
        adjustment = '最近正确率在中间，今天先保持现在的难度。';
      }
    }
    adaptive.level = level;
    adaptive.lastPlanDate = key;
    adaptive.lastAccuracy = stats.accuracy;
    adaptive.lastAdjustment = adjustment;
    return adaptive;
  }

  function sentenceStageName(level) {
    const stage = Math.max(1, Math.min(6, Math.ceil(Number(level) || 1)));
    return ['短句入门', '五词短句', '中句起步', '中句练习', '长句理解', '复合句理解'][stage - 1];
  }

  function sentenceStageGroups(key) {
    const adaptive = ensureSentenceAdaptive(key);
    const level = clamp(Number(adaptive.level) || 1, 1, 6);
    const stages = Number.isInteger(level) ? [level] : [Math.floor(level), Math.ceil(level)];
    const seed = stableTextNumber(key);
    return stages.map(stage => {
      const items = (DAILY_SENTENCES.items || []).filter(item => item.stage === stage);
      const offset = items.length ? seed % items.length : 0;
      return items.slice(offset).concat(items.slice(0, offset));
    });
  }

  function sentenceInstanceId(baseId, usedIds) {
    const count = usedIds.filter(id => dailySentenceBaseId(id) === baseId).length;
    return count ? `${baseId}#${count + 1}` : baseId;
  }

  function appendSentenceInstances(key, count, providedPlan = null) {
    const plan = providedPlan || ensureSentencePlan(key);
    const groups = sentenceStageGroups(key);
    const picked = [];
    const usedBases = new Set(plan.ids.map(dailySentenceBaseId));
    const pickedBases = new Set();
    const seed = stableTextNumber(key) % 10;
    let round = 0;
    while (picked.length < count && groups.some(group => group.length)) {
      groups.forEach(group => {
        if (picked.length >= count || !group.length) return;
        const fresh = group.filter(item => !usedBases.has(item.id) && !pickedBases.has(item.id));
        const reusable = group.filter(item => !pickedBases.has(item.id));
        const source = fresh.length ? fresh : reusable;
        if (!source.length) return;
        const item = source[(seed + round) % source.length];
        picked.push(item);
        pickedBases.add(item.id);
      });
      round += 1;
      if (round > 200) break;
    }
    const allUsed = plan.ids.slice();
    const instances = picked.map(item => {
      const instanceId = sentenceInstanceId(item.id, allUsed);
      allUsed.push(instanceId);
      return instanceId;
    });
    const candidates = instances.sort((a, b) => {
      const left = resolveSentenceItem(a);
      const right = resolveSentenceItem(b);
      return (left.stage - right.stage) || (left.order - right.order);
    });
    plan.ids.push(...candidates);
    return candidates;
  }

  function ensureSentencePlan(key) {
    const existing = state.sentenceDays[key];
    if (existing && Array.isArray(existing.ids) && existing.ids.length && existing.ids.every(id => resolveSentenceItem(id))) {
      if (!existing.items || typeof existing.items !== 'object') existing.items = {};
      if (!existing.reviews || typeof existing.reviews !== 'object') existing.reviews = {};
      if (!Number(existing.target) || Number(existing.target) < 10) existing.target = 10;
      if (existing.ids.length < 10) appendSentenceInstances(key, 10 - existing.ids.length, existing);
      return existing;
    }
    ensureSentenceAdaptive(key);
    state.sentenceDays[key] = { ids: [], items: {}, reviews: {}, target: 10, startedAt: '', completedAt: '' };
    appendSentenceInstances(key, 10, state.sentenceDays[key]);
    queueSave();
    return state.sentenceDays[key];
  }

  function getSentenceRecord(itemId, key = dateKey()) {
    const plan = ensureSentencePlan(key);
    const bucket = plan.ids.includes(itemId) ? plan.items : plan.reviews;
    if (!bucket[itemId]) {
      bucket[itemId] = {
        draft: '', lastAttempt: '', attempts: 0, submittedAt: '', referenceShown: false,
        selfRating: '', meaningInput: '', meaningScore: null, meaningHits: 0, meaningTotal: 0,
        direction: 'en-zh', updatedAt: ''
      };
    }
    if (!bucket[itemId].direction) {
      const legacy = bucket[itemId];
      legacy.legacyDraft = legacy.draft || legacy.lastAttempt || '';
      legacy.legacyAttempts = legacy.attempts || 0;
      legacy.draft = '';
      legacy.lastAttempt = '';
      legacy.attempts = 0;
      legacy.referenceShown = false;
      legacy.direction = 'en-zh';
    }
    return bucket[itemId];
  }

  function sentencePlanProgress(key = dateKey()) {
    const plan = ensureSentencePlan(key);
    const done = plan.ids.filter(id => {
      const record = plan.items[id];
      return record && record.selfRating;
    }).length;
    const clear = plan.ids.filter(id => plan.items[id] && plan.items[id].selfRating === 'clear').length;
    const target = Number(plan.target) || 10;
    return { done, clear, total: target, planned: plan.ids.length, percent: Math.min(100, Math.round(done / target * 100)) };
  }

  function sentenceStatusLabel(rating) {
    return { clear: '翻对了', fuzzy: '没翻对', unclear: '没翻对' }[rating] || '待完成';
  }

  function getSentenceErrors(key = dateKey()) {
    return Object.values(state.sentenceErrors)
      .filter(error => error.nextDue && error.nextDue <= key)
      .sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
  }

  function getWordErrors(key = dateKey()) {
    return Object.values(state.wordErrors)
      .filter(error => error.inNotebook && error.nextDue && error.nextDue <= key)
      .sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
  }

  function getCombinedDueErrors(key = dateKey()) {
    return getDueErrors(key).length + getSentenceErrors(key).length + getWordErrors(key).length;
  }

  function getCombinedErrorCount() {
    return Object.keys(state.errors).length + Object.keys(state.sentenceErrors).length + Object.keys(state.wordErrors).length;
  }

  function addOrUpdateSentenceError(item, rating, record) {
    const today = dateKey();
    const type = rating === 'unclear' ? 'sentence_unclear' : 'sentence_fuzzy';
    const key = sentenceErrorKey(item);
    const existing = state.sentenceErrors[key];
    if (existing) {
      existing.errorTypes = [type];
      existing.wrongAnswer = record.meaningInput || record.lastAttempt || existing.wrongAnswer || '';
      existing.misses = (existing.misses || 0) + 1;
      existing.lastSeen = new Date().toISOString();
      existing.nextDue = addDays(today, 1);
      existing.intervalStage = 0;
      existing.status = 'due';
      return;
    }
    state.sentenceErrors[key] = {
      id: key,
      source: 'sentence',
      itemId: item.id,
      level: item.level,
      unitId: item.unitId,
      en: item.en,
      zh: item.zh,
      errorTypes: [type],
      wrongAnswer: record.meaningInput || record.lastAttempt || '',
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
    const error = state.sentenceErrors[sentenceErrorKey(item)];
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
    if (progress.done < progress.total || plan.completedAt) return false;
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

  function normalizeWord(value) {
    return normalizedText(String(value || '').replace(/[^a-zA-Z0-9'\s-]/g, ' '));
  }

  function wordTokens(item) {
    return String(item.en || '').split(/\s+/).map(raw => ({
      raw: raw,
      target: normalizeWord(raw)
    })).filter(token => token.target);
  }

  function recordWordCheck(item, word, correct) {
    const key = normalizeWord(word);
    if (!key) return;
    const existing = state.wordErrors[key];
    const now = new Date().toISOString();
    if (correct) {
      if (!existing) return;
      existing.correctStreak = (existing.correctStreak || 0) + 1;
      existing.lastCorrect = now;
      existing.lastSeen = now;
      existing.status = existing.inNotebook ? 'reviewing' : 'improving';
      if (existing.correctStreak >= 2) delete state.wordErrors[key];
      return;
    }
    if (existing) {
      existing.misses = (existing.misses || 0) + 1;
      existing.correctStreak = 0;
      existing.lastSeen = now;
      existing.context = existing.context || item.en;
      if (existing.misses >= 2) {
        existing.inNotebook = true;
        existing.nextDue = addDays(dateKey(), 1);
        existing.intervalStage = 0;
        existing.status = 'due';
      }
      return;
    }
    state.wordErrors[key] = {
      id: key,
      source: 'word',
      word: word,
      en: word,
      zh: item.zh || '',
      context: item.en,
      wrongAnswer: '',
      misses: 1,
      correctStreak: 0,
      firstSeen: now,
      lastSeen: now,
      inNotebook: false,
      nextDue: '',
      intervalStage: 0,
      status: 'wrong'
    };
  }

  function recordWordDictationAttempt(item, allCorrect, userText, replays) {
    const stats = ensureItemStats(item.id);
    stats.dictAttempts += 1;
    stats.dictCorrect += allCorrect ? 1 : 0;
    stats.totalReplays += replays || 0;
    stats.lastSeen = dateKey();
    stats.lastCorrect = allCorrect;
    if (allCorrect) promoteReviewIfDue(item);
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
      sentence_fuzzy: '句子没翻对', sentence_unclear: '句子没翻对'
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
      audio.play().catch(error => complete(error));
    });
  }

  async function playAudioFiles(paths, rate, gapMs = 260) {
    cancelSpeech();
    const token = speechRunToken;
    setPlaybackUI(true);
    try {
      for (let index = 0; index < paths.length; index += 1) {
        if (token !== speechRunToken) return;
        await playOneAudio(paths[index], rate, token);
        if (index < paths.length - 1) await new Promise(resolve => setTimeout(resolve, gapMs));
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

  function setView(view, options = {}) {
    cancelSpeech();
    if (activeView === 'study' && view !== 'study') cancelSpeechAttempt();
    if (view === 'sentences') prepareSentenceView();
    else activeSentenceReviewId = '';
    if (view === 'review') prepareReviewView();
    if (view === 'more') activeMoreView = activeMoreView || 'home';
    activeView = view;
    const navView = view === 'listening' || view === 'sentences' ? 'study'
      : ['errors', 'records', 'settings', 'more'].includes(view) ? 'more' : view;
    $$('.nav-button').forEach(button => {
      const active = button.dataset.view === navView;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    render();
    if (view === 'study') scheduleStudyAutoplay();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (options.pushHistory !== false && window.history) {
      const nextState = { app: true, view: activeView, more: activeMoreView };
      const currentState = history.state;
      const same = currentState && currentState.app && currentState.view === nextState.view && currentState.more === nextState.more;
      if (options.replace || historyApplying || !currentState || !currentState.app || same) {
        history.replaceState(nextState, '');
      } else {
        history.pushState(nextState, '');
      }
    }
  }

  function pushCurrentHistoryState() {
    if (!window.history || historyApplying) return;
    history.replaceState({ app: true, view: activeView, more: activeMoreView, reading: activeReadingId }, '');
  }

  function handlePopState(event) {
    if (historyLocked) return;
    historyLocked = true;
    setTimeout(() => { historyLocked = false; }, 0);
    const modalRoot = $('#modalRoot');
    if (modalRoot && modalRoot.innerHTML) {
      closeModal();
      if (window.history) history.pushState({ app: true, view: activeView, more: activeMoreView, reading: activeReadingId }, '');
      return;
    }
    const next = event.state && event.state.app ? event.state : { view: 'today', more: 'home', reading: '' };
    activeMoreView = next.more || 'home';
    activeReadingId = next.reading || '';
    historyApplying = true;
    try {
      setView(next.view || 'today', { pushHistory: false });
    } finally {
      historyApplying = false;
    }
  }

  function render() {
    const root = $('#viewRoot');
    if (!root) return;
    applyPreferences();
    document.body.classList.toggle('focus-mode', activeView === 'study');
    let html = '';
    if (activeView === 'today') html = renderHome();
    else if (activeView === 'study') html = renderStudy();
    else if (activeView === 'review') html = renderReview();
    else if (activeView === 'reading') html = renderReading();
    else if (activeView === 'more') html = renderMore();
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

  function renderHome() {
    const today = dateKey();
    const plan = state.sentenceDays[today];
    const sentenceDone = plan && Array.isArray(plan.ids)
      ? plan.ids.filter(id => plan.items && plan.items[id] && plan.items[id].selfRating).length
      : 0;
    const todayReviewDone = Object.values(state.reviewCards).filter(card => String(card.updatedAt || '').slice(0, 10) === today).length;
    const todayListening = state.sessions.filter(session => session.date === today).reduce((sum, session) => sum + Number(session.total || 0), 0);
    const doneToday = sentenceDone + todayReviewDone + todayListening;
    const dueCount = dueReviewCards().length + getCombinedDueErrors();
    const redoCount = Object.values(state.errors).filter(error => error.nextDue && error.nextDue <= today).length
      + Object.values(state.sentenceErrors).filter(error => error.nextDue && error.nextDue <= today).length
      + Object.values(state.wordErrors).filter(error => error.inNotebook && error.nextDue && error.nextDue <= today).length;
    const item = currentStudyItem();
    const rest = getModeForDate(today) === 'rest';
    return `
      <div class="view home-simple">
        ${pageHeader('Today · 首页', rest ? '今天休息，也可以轻量练几句' : '先听一句，再想中文', rest ? '休息日不会影响连续记录。' : '一次只看一张句子卡，听完、看答案、选择掌握程度。')}
        <section class="home-number-grid">
          <div class="card home-number"><strong>${doneToday}</strong><span>今天已完成</span></div>
          <div class="card home-number"><strong>${dueCount}</strong><span>待复习</span></div>
          <div class="card home-number"><strong>${redoCount}</strong><span>需要重做</span></div>
        </section>
        <section class="card home-continue-card">
          <p class="eyebrow">继续学习</p>
          <h3>${item ? studyProgressLabel(studyQueue(), item) : '准备第一句'}</h3>
          <p>${item ? studySentenceHTMLPlain(item.en) : '还没有学习内容'}</p>
          <button class="btn btn-wide" type="button" data-action="home-continue">继续学习</button>
        </section>
      </div>`;
  }

  function studySentenceHTMLPlain(text) {
    return escapeHTML(String(text || '').slice(0, 120));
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
    const dueWords = getWordErrors(today).length;
    const dueErrors = dueListening + dueSentences + dueWords;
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
    const actionLabels = { sentences: '开始今日十句', listening: '开始听力', settings: '检查课程', errors: '复习错题', records: '查看记录' };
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
        ${dueWords ? '<button class="btn btn-small btn-secondary" type="button" data-action="open-task" data-target="listening">练听写错词</button>' : ''}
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

        <section class="home-quick-grid section">
          <button class="card home-quick" type="button" data-action="open-task" data-target="study"><span>继续学习</span><strong>回到当前句子</strong></button>
          <button class="card home-quick" type="button" data-action="open-task" data-target="review"><span>待复习</span><strong>${dueReviewCards().length} 张卡片</strong></button>
          <button class="card home-quick" type="button" data-action="open-task" data-target="reading"><span>阅读</span><strong>导入短文与查词</strong></button>
          <button class="card home-quick" type="button" data-action="open-task" data-target="errors"><span>错题</span><strong>${getCombinedErrorCount()} 条记录</strong></button>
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
                <div class="stat-row"><span class="stat-label">今日句子</span><span class="stat-number">${sentenceProgress.done}<small>/${sentenceProgress.total}</small></span></div>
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
    if (activeSentenceReviewId) return resolveSentenceItem(activeSentenceReviewId);
    const plan = ensureSentencePlan(dateKey());
    const itemId = plan.ids[activeSentenceIndex];
    return itemId ? resolveSentenceItem(itemId) : null;
  }

  function firstPendingSentenceIndex(plan) {
    const index = plan.ids.findIndex(id => {
      const record = plan.items[id];
      return !(record && record.selfRating);
    });
    return index >= 0 ? index : plan.ids.length;
  }

  function prepareSentenceView() {
    if (activeSentenceReviewId) return;
    const plan = ensureSentencePlan(dateKey());
    activeSentenceIndex = firstPendingSentenceIndex(plan);
  }

  function renderSentenceCompletion(plan) {
    const progress = sentencePlanProgress(dateKey());
    return `
      <section class="card sentence-complete">
        <span class="empty-icon">✓</span>
        <h3>今天的句子练完了</h3>
        <p>今日 <strong>${progress.done}/${progress.total}</strong>。翻对了 ${progress.clear} 句，没翻对的已经放进错题。想继续也可以再加五句。</p>
        <div class="button-row" style="justify-content:center">
          <button class="btn" type="button" data-action="extend-sentence-plan">再练 5 句</button>
          <button class="btn btn-secondary" type="button" data-action="open-task" data-target="errors">查看错题</button>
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
    if (!reviewing && (!item || progress.done >= plan.ids.length)) {
      return `
        <div class="view">
          ${pageHeader('Daily Sentences · 今日十句', '看英文，先在心里想中文', '先独立理解，再点开中文对照。没翻对的句子会进入统一错题，之后重做。')}
          ${renderSentenceCompletion(plan)}
        </div>`;
    }
    if (!item) {
      return `
        <div class="view">
          ${pageHeader('Daily Sentences · 今日十句', '这句话暂时找不到', '请返回今日学习，稍后再试。')}
          <button class="btn" type="button" data-action="open-task" data-target="today">回到今日学习</button>
        </div>`;
    }
    const record = getSentenceRecord(item.id, today);
    const referenceShown = Boolean(record.referenceShown);
    const prompt = `
      <div class="sentence-prompt-wrap">
        <p class="eyebrow">英文句子</p>
        <h3 class="sentence-prompt english-prompt">${escapeHTML(item.en)}</h3>
      </div>`;
    let body = '';
    if (!referenceShown) {
      body = `
        ${prompt}
        <p class="sentence-think-note">先在心里或口头翻成中文，想好以后再看答案。</p>
        <div class="button-row" style="justify-content:center">
          <button class="btn" type="button" data-action="show-sentence-reference">看中文</button>
        </div>`;
    } else {
      body = `
        ${prompt}
        <div class="sentence-compare">
          <section><p class="eyebrow">英文</p><p>${escapeHTML(item.en)}</p></section>
          <section class="reference-sentence"><p class="eyebrow">中文意思</p><p>${escapeHTML(item.zh)}</p></section>
        </div>
        <p class="sentence-compare-note">先自己判断意思有没有翻对。需要参考时，可以把刚才想到的中文写下来，看看命中了几个关键词。</p>
        <form class="sentence-form" data-form="sentence-score">
          <label class="field-label" for="sentenceMeaningInput">可选：写下你刚才想到的中文
            <textarea class="text-area sentence-input meaning-input" id="sentenceMeaningInput" data-meaning-input placeholder="不用逐字照抄，写出你的意思就可以" autocomplete="off">${escapeHTML(record.meaningInput || '')}</textarea>
          </label>
          <div class="button-row">
            <button class="btn btn-secondary" type="submit">看看关键词命中率</button>
          </div>
        </form>
        ${record.meaningScore == null ? '' : `<div class="feedback ${record.meaningScore >= 80 ? 'correct' : record.meaningScore >= 60 ? '' : 'wrong'}"><strong>关键词命中 ${record.meaningHits}/${record.meaningTotal} 个</strong> · 命中率 ${record.meaningScore}%。意思差不多就算翻对了，不用逐字一样。</div>`}
        <div class="self-check-grid sentence-rating two-choices">
          <button class="self-check" type="button" data-action="rate-sentence" data-rating="clear">✓ 翻对了<br><small>下一句</small></button>
          <button class="self-check" type="button" data-action="rate-sentence" data-rating="fuzzy">× 没翻对<br><small>放进错题，继续下一句</small></button>
        </div>`;
    }
    const position = reviewing ? '错题重做' : `今日 ${progress.done}/${progress.total}`;
    const itemTag = item.stage ? `${sentenceStageName(item.stage)} · 第 ${activeSentenceIndex + 1} 句` : `${item.level} · 第 ${getUnit(item.unitId) ? getUnit(item.unitId).number : 1} 单元`;
    const adaptive = ensureSentenceAdaptive(today);
    return `
      <div class="view">
        ${pageHeader(reviewing ? 'Sentence Review · 错题重做' : 'Daily Sentences · 今日十句', reviewing ? '把没翻对的句子再理解一遍' : '看英文，先在心里想中文', reviewing ? '先自己理解，再点开中文对照。' : '先自己理解，再对照中文；没翻对的会进入错题。', reviewing ? '<button class="btn btn-small btn-secondary" type="button" data-action="exit-sentence-review">返回错题</button>' : '')}
        ${reviewing ? '' : `<div class="notice sentence-level-note"><span>i</span><div><strong>今天练：${escapeHTML(sentenceStageName(adaptive.level))}</strong>${escapeHTML(adaptive.lastAdjustment)}</div></div>`}
        <section class="card sentence-shell">
          <div class="exercise-top">
            <div class="exercise-progress">
              <div class="progress-label" style="color:var(--muted)"><span>${position}</span><strong>${reviewing ? sentenceStatusLabel(record.selfRating) : `${progress.done}/${progress.total}`}</strong></div>
              <div class="progress-track"><div class="progress-fill" style="width:${reviewing ? (referenceShown ? 70 : 35) : progress.percent}%"></div></div>
            </div>
            <span class="tag">${escapeHTML(itemTag)}</span>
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
          results: state.placement.pending.results || [], rate: Number(state.settings.defaultRate) || 0.9, phase: 'choice',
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
    activeSession.phase = activeSession.mode === 'unit' ? 'listen' : activeSession.mode === 'review' ? 'dictation' : 'choice';
    activeSession.listenStep = activeSession.mode === 'unit' ? 'blind' : '';
    activeSession.blindHeard = false;
    activeSession.textHeard = false;
    activeSession.chunksHeard = false;
    activeSession.replays = 0;
    activeSession.options = buildChoiceOptions(item);
    activeSession.choiceAnswered = false;
    activeSession.choiceCorrect = null;
    activeSession.selectedOption = null;
    activeSession.dictationInput = '';
    activeSession.dictationResult = null;
    activeSession.wordInputs = wordTokens(item).map(() => '');
    activeSession.wordResults = wordTokens(item).map(() => null);
    activeSession.wordOverLimit = wordTokens(item).map(() => false);
    activeSession.dictationChecks = 0;
    activeSession.wordPassed = false;
    activeSession.wrongWords = [];
    activeSession.revealed = false;
    activeSession.selfRating = '';
    activeSession.displayMode = 'both';
    activeSession.rate = Number(state.settings.defaultRate) || 0.9;
  }

  function startSession(unitId, mode = 'unit') {
    const unit = getUnit(unitId);
    if (!unit) return;
    activeSession = {
      mode, unitId, level: unit.level, items: unit.items.slice(), index: 0,
      results: [], rate: Number(state.settings.defaultRate) || 0.9, phase: 'listen',
      replays: 0, options: [], choiceAnswered: false, choiceCorrect: null,
      selectedOption: null, dictationInput: '', dictationResult: null,
      wordInputs: [], wordResults: [], wordOverLimit: [], wrongWords: [],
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
      mode: 'placement', items: ids.map(getItem), index: 0, results: [], rate: Number(state.settings.defaultRate) || 0.9,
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
      mode: 'review', level: '复习', items, index: 0, results: [], rate: Number(state.settings.defaultRate) || 0.9,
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

  function listeningChunkGroups(item) {
    const source = Array.isArray(item.chunks) && item.chunks.length ? item.chunks : [item.en];
    const groups = [];
    let current = { text: '', indexes: [], words: 0 };
    source.forEach((chunk, index) => {
      const count = normalizeWord(chunk).split(' ').filter(Boolean).length;
      if (!count) return;
      if (current.indexes.length && (count > 5 || current.words + count > 5)) {
        groups.push(current);
        current = { text: '', indexes: [], words: 0 };
      }
      if (!current.indexes.length) current.text = chunk;
      else current.text += ` ${chunk}`;
      current.indexes.push(index);
      current.words += count;
      if (current.words >= 5) {
        groups.push(current);
        current = { text: '', indexes: [], words: 0 };
      }
    });
    if (current.indexes.length) groups.push(current);
    return groups.length ? groups : [{ text: item.en, indexes: [0], words: wordTokens(item).length }];
  }

  function rateButtonsHTML(rate) {
    return [0.9, 0.75, 1, 1.25].map(value => `
      <button class="rate-button ${Math.abs(rate - value) < 0.01 ? 'active' : ''}" type="button" data-action="set-rate" data-rate="${value}">${value}×${value === 0.9 ? ' 默认' : ''}</button>`).join('');
  }

  function renderWordDictation(session, item) {
    const tokens = wordTokens(item);
    const wrong = [];
    const inputs = tokens.map((token, index) => {
      const result = session.wordResults[index];
      const overLimit = session.wordOverLimit[index];
      const value = (session.wordInputs || [])[index] || '';
      const overflowAt = String(token.target || '').length;
      const statusClass = result === 'correct' ? 'correct locked' : (result === 'wrong' || overLimit) ? 'wrong' : '';
      if (result === 'wrong') wrong.push(index);
      return `
        <div class="word-slot">
          <input class="word-input ${statusClass} ${overLimit ? 'over-limit' : ''}" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false"
            data-word-input data-word-index="${index}" value="${escapeHTML(value)}"
            ${result === 'correct' ? 'readonly' : ''} aria-label="第 ${index + 1} 个单词">
          <span class="word-mirror" aria-hidden="true"><span>${escapeHTML(value.slice(0, overflowAt))}</span><span class="word-overflow">${escapeHTML(value.slice(overflowAt))}</span></span>
          ${result === 'wrong' ? `<small class="word-correction">${escapeHTML(token.target)}</small>` : '<small class="word-correction"></small>'}
        </div>`;
    }).join('');
    const wrongSummary = wrong.length
      ? `<div class="wrong-word-panel"><strong>本轮错词</strong><span>${wrong.map(index => escapeHTML(tokens[index].target)).join(' · ')}</span></div>`
      : '';
    return `
      <div class="listen-stage dictation-head">
        <span class="listen-badge">${session.mode === 'review' ? '错题复习 · 每词听写' : '第 4 步 · 每词听写'}</span>
        <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
        <p class="play-meta">每格写一个词。按空格会跳到下一格；写错的词保留在原格里，下一次只重写红色部分。</p>
      </div>
      <div class="audio-controls">
        ${rateButtonsHTML(session.rate)}
        <button class="ghost-button" type="button" data-action="stop-speech">停止</button>
      </div>
      <form class="word-dictation-form" data-form="dictation">
        <div class="word-grid">${inputs}</div>
        ${wrongSummary}
        ${session.wordPassed ? '<div class="word-passed">本句通过</div>' : '<button class="btn btn-wide" type="submit">检查</button>'}
      </form>`;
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
    const showChunkText = session.phase === 'shadow' || (session.phase === 'listen' && session.listenStep === 'chunks');
    const displayMode = session.displayMode || 'both';
    const chunkGroups = listeningChunkGroups(item);
    const chunkButtons = chunkGroups.map((group, index) => `<button class="chunk-button" type="button" data-action="play-listening-chunk" data-group="${index}">${showChunkText ? escapeHTML(group.text) : `第 ${index + 1} 块`}</button>`).join('');

    let stageHTML = '';
    if (session.phase === 'listen') {
      const step = session.listenStep || 'blind';
      if (step === 'blind') {
        stageHTML = `
          <div class="listen-stage">
            <span class="listen-badge">第 1 步 · 先听整句</span>
            <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
            <p class="play-meta">先不看文字，完整听一遍。听完再显示英文。</p>
          </div>
          <div class="audio-controls">${rateButtonsHTML(session.rate)}<button class="ghost-button" type="button" data-action="stop-speech">停止</button></div>
          <div class="button-row" style="justify-content:center">
            <button class="btn" type="button" data-action="to-listen-text" ${session.blindHeard ? '' : 'disabled'}>我听完了，显示英文</button>
          </div>`;
      } else if (step === 'text') {
        stageHTML = `
          <div class="listen-stage">
            <span class="listen-badge">第 2 步 · 看着英文再听一遍</span>
            <div class="answer-block"><p class="answer-en">${escapeHTML(item.en)}</p></div>
            <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
            <p class="play-meta">一边看英文一边听，留意连读和停顿。</p>
          </div>
          <div class="audio-controls">${rateButtonsHTML(session.rate)}<button class="ghost-button" type="button" data-action="stop-speech">停止</button></div>
          <div class="button-row" style="justify-content:center">
            <button class="btn" type="button" data-action="to-listen-chunks" ${session.textHeard ? '' : 'disabled'}>继续逐词块听</button>
          </div>`;
      } else {
        stageHTML = `
          <div class="listen-stage">
            <span class="listen-badge">第 3 步 · 逐词块听</span>
            <p class="play-meta">长句会按小词块分开听，每块之间停一下。</p>
          </div>
          <div class="chunk-row" aria-label="逐词块播放">${chunkButtons}</div>
          <div class="button-row" style="justify-content:center">
            <button class="btn btn-secondary" type="button" data-action="play-listening-chunks">按词块听一遍</button>
          </div>
          <div class="button-row" style="justify-content:center;margin-top:12px">
            <button class="btn" type="button" data-action="to-dictation">开始每词听写</button>
          </div>`;
      }
    } else if (session.phase === 'choice') {
      const selectedIndex = session.selectedOption;
      stageHTML = `
        <div class="listen-stage">
          <span class="listen-badge">第 1 步 · 听辨选择</span>
          <button id="playOrb" class="play-orb" type="button" data-action="play-current" aria-label="播放当前听力">▶</button>
          <p class="play-meta">已重播 ${session.replays} 次 · 最多建议三遍，仍不会就看答案并缩短回 L1</p>
        </div>
        <div class="audio-controls">
          ${rateButtonsHTML(session.rate)}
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
      stageHTML = renderWordDictation(session, item);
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
          ${rateButtonsHTML(session.rate)}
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
    const words = Object.values(state.wordErrors).map(error => Object.assign({}, error, { source: 'word' }));
    const all = [...listening, ...sentences, ...words].sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const due = all.filter(error => error.nextDue && error.nextDue <= today);
    const dueListening = listening.filter(error => error.nextDue && error.nextDue <= today);
    const dueSentences = sentences.filter(error => error.nextDue && error.nextDue <= today);
    const dueWords = words.filter(error => error.inNotebook && error.nextDue && error.nextDue <= today);
    let list = all;
    if (errorFilter === 'due') list = due;
    if (errorFilter === 'listening') list = listening;
    if (errorFilter === 'sentences') list = sentences;
    if (errorFilter === 'words') list = words;
    const cards = list.map(error => {
      const isSentence = error.source === 'sentence';
      const isWord = error.source === 'word';
      const detail = isWord
        ? `来自：${escapeHTML(error.context || '听写')} · 连续写对 ${error.correctStreak || 0}/2 次 · 已写错 ${error.misses || 0} 次 · ${error.inNotebook ? `下次复习 ${escapeHTML(error.nextDue || '—')}` : '还在错词表里'}`
        : isSentence
          ? `${error.wrongAnswer ? `上次想到的中文：${escapeHTML(error.wrongAnswer)} · ` : ''}累计没翻对 ${error.misses || 0} 次 · 下次复习 ${escapeHTML(error.nextDue || '—')}`
          : `${error.wrongAnswer ? `上次答案：${escapeHTML(error.wrongAnswer)} · ` : ''}重播最多 ${error.replays || 0} 次 · 累计遗漏 ${error.misses || 0} 次 · 下次复习 ${escapeHTML(error.nextDue || '—')}`;
      const mainAction = isWord
        ? ''
        : isSentence
          ? `<button class="btn btn-small btn-secondary" type="button" data-action="review-sentence" data-item="${escapeHTML(error.itemId)}">重做这句</button>`
          : `<button class="btn btn-small btn-soft" type="button" data-action="play-error" data-item="${escapeHTML(error.itemId)}">听一次</button><button class="btn btn-small btn-secondary" type="button" data-action="review-single" data-item="${escapeHTML(error.itemId)}">现在复习</button>`;
      const actions = mainAction + `<button class="btn btn-small btn-secondary" type="button" data-action="edit-error" data-source="${isWord ? 'word' : isSentence ? 'sentence' : 'listening'}" data-id="${escapeHTML(error.id || error.itemId)}">编辑</button>`;
      return `
        <article class="card error-card ${isSentence ? 'sentence-error-card' : ''} ${isWord ? 'word-error-card' : ''}">
          <div>
            <p class="error-en">${escapeHTML(isWord ? error.word : error.en)}</p>
            <p class="error-zh">${escapeHTML(isWord ? (error.context || '') : error.zh)}</p>
            <p class="error-detail">${detail}</p>
            <div class="tag-row">
              <span class="tag">${isWord ? '听写错词' : isSentence ? '看英文想中文' : '听力'} ${isWord ? '' : `· ${escapeHTML(error.level)} · 第 ${escapeHTML(getUnit(error.unitId) ? getUnit(error.unitId).number : 1)} 单元`}</span>
              ${(error.errorTypes || []).map(type => `<span class="tag danger">${escapeHTML(errorTypeLabel(type))}</span>`).join('')}
              ${isWord ? (error.inNotebook ? (error.nextDue && error.nextDue <= today ? '<span class="tag danger">今日到期</span>' : '<span class="tag">已排期</span>') : '<span class="tag">错词表</span>') : (error.nextDue && error.nextDue <= today ? '<span class="tag danger">今日到期</span>' : '<span class="tag">已排期</span>')}
            </div>
          </div>
          <div class="button-row">${actions}</div>
        </article>`;
    }).join('');
    const dueActions = `
      ${dueListening.length ? '<button class="btn btn-small btn-secondary" type="button" data-action="start-due-review">复习听力</button>' : ''}
      ${dueSentences.length ? '<button class="btn btn-small btn-soft" type="button" data-action="review-sentence" data-item="' + escapeHTML(dueSentences[0].itemId) + '">重做句子</button>' : ''}
      ${dueWords.length ? '<button class="btn btn-small btn-secondary" type="button" data-action="open-task" data-target="listening">练听写错词</button>' : ''}`;

    return `
      <div class="view">
        ${pageHeader('Review Center · 错题中心', '听力、句子和错词放在一起', '没听清的内容、没翻对的句子和听写错词都按日期再次出现。每张卡都可以手动修改。', `<button class="btn btn-secondary" type="button" data-action="export-errors">复制错题包</button>`)}
        ${due.length ? `<div class="notice"><span>↻</span><div><strong>${due.length} 条已到期</strong>听力 ${dueListening.length} 条 · 句子 ${dueSentences.length} 条 · 错词 ${dueWords.length} 条</div><div class="button-row">${dueActions}</div></div>` : '<div class="notice success"><span>✓</span><div><strong>今天没有到期内容</strong>新的听力错误、句子问题和错词仍会自动排进复习。</div></div>'}
        <div class="toolbar">
          <div class="segmented" role="tablist" aria-label="错题筛选">
            <button class="${errorFilter === 'all' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="all">全部 ${all.length}</button>
            <button class="${errorFilter === 'due' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="due">今日到期 ${due.length}</button>
            <button class="${errorFilter === 'listening' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="listening">听力 ${listening.length}</button>
            <button class="${errorFilter === 'sentences' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="sentences">句子 ${sentences.length}</button>
            <button class="${errorFilter === 'words' ? 'active' : ''}" type="button" data-action="filter-errors" data-filter="words">错词 ${words.length}</button>
          </div>
          <span class="section-description">总计 ${all.length} 条</span>
        </div>
        ${cards ? `<div class="error-list">${cards}</div>` : `<section class="card empty-state"><span class="empty-icon">✓</span><strong>${all.length ? '这个筛选下暂无内容' : '错题中心还是空的'}</strong><p>完成听力练习或每日句子后，没掌握的内容会自动收集到这里。</p><button class="btn btn-soft" type="button" style="margin-top:12px" data-action="open-task" data-target="sentences">去做今日十句</button></section>`}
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
    lines.push('## 每日句子（看英文想中文）');
    recentDateKeys(days).forEach(key => {
      const plan = state.sentenceDays[key];
      if (!plan || !Array.isArray(plan.ids)) return;
      const done = plan.ids.filter(id => plan.items && plan.items[id] && plan.items[id].selfRating).length;
      lines.push(`- ${key}：完成 ${done}/${Number(plan.target) || 10} 句`);
      plan.ids.forEach(id => {
        const record = plan.items && plan.items[id];
        if (!record || !record.selfRating) return;
        const item = resolveSentenceItem(id);
        if (!item) return;
        lines.push(`  - 英文：${item.en}`);
        lines.push(`    中文意思：${item.zh}`);
        if (record.meaningInput) lines.push(`    我写的中文：${record.meaningInput}`);
        if (record.meaningScore != null) lines.push(`    关键词命中率：${record.meaningScore}%`);
        lines.push(`    自评：${sentenceStatusLabel(record.selfRating)}`);
      });
    });
    if (!recentDateKeys(days).some(key => state.sentenceDays[key])) lines.push('- 本周没有保存的句子练习。');
    lines.push('');
    lines.push('## 当前错题与句子问题');
    const listeningErrors = Object.values(state.errors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const sentenceErrors = Object.values(state.sentenceErrors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    const wordErrors = Object.values(state.wordErrors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!listeningErrors.length && !sentenceErrors.length && !wordErrors.length) lines.push('- 暂无错题。');
    listeningErrors.slice(0, 30).forEach((error, index) => {
      lines.push(`${index + 1}. [${error.level} / ${error.unitId}] ${error.en}＝${error.zh}`);
      lines.push(`   - 错误类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`   - 我的答案：${error.wrongAnswer || '无记录'}；漏听/错误次数：${error.misses || 0}；单次最多重播：${error.replays || 0}`);
      lines.push(`   - 下次复习：${error.nextDue || '未排期'}`);
    });
    sentenceErrors.slice(0, 30).forEach((error, index) => {
      lines.push(`${listeningErrors.length + index + 1}. [看英文想中文] ${error.en}`);
      lines.push(`   - 中文意思：${error.zh}`);
      lines.push(`   - 我写的中文：${error.wrongAnswer || '无记录'}`);
      lines.push(`   - 问题类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}；标记次数：${error.misses || 0}`);
      lines.push(`   - 下次复习：${error.nextDue || '未排期'}`);
    });
    wordErrors.slice(0, 30).forEach((error, index) => {
      lines.push(`${listeningErrors.length + sentenceErrors.length + index + 1}. [听写错词] ${error.word}`);
      lines.push(`   - 来自：${error.context || ''}`);
      lines.push(`   - 连续写对 ${error.correctStreak || 0}/2 次；已写错 ${error.misses || 0} 次`);
      lines.push(`   - 错题本：${error.inNotebook ? '已进入，下次 ' + (error.nextDue || '未排期') : '还在错词表'}`);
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
    const wordErrors = Object.values(state.wordErrors).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
    if (!errors.length && !sentenceErrors.length && !wordErrors.length) return '# 英语错题包\n\n目前没有错题。';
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
    lines.push('## 看英文想中文的问题', '');
    if (!sentenceErrors.length) lines.push('- 暂无句子问题。', '');
    sentenceErrors.forEach(error => {
      lines.push(`### ${error.zh}`);
      lines.push(`- 参考句：${error.en}`);
      lines.push(`- 我写的中文：${error.wrongAnswer || '无'}`);
      lines.push(`- 等级与单元：${error.level} / ${error.unitId}`);
      lines.push(`- 问题类型：${(error.errorTypes || []).map(errorTypeLabel).join('、')}`);
      lines.push(`- 标记次数：${error.misses || 0}`);
      lines.push('- 请检查主谓、时态、连接和搭配，并给出一个更短的改句。');
      lines.push('');
    });
    lines.push('## 听写错词', '');
    if (!wordErrors.length) lines.push('- 暂无听写错词。', '');
    wordErrors.forEach(error => {
      lines.push(`### ${error.word}`);
      lines.push(`- 来自：${error.context || '听写'}`);
      lines.push(`- 连续写对：${error.correctStreak || 0}/2；写错次数：${error.misses || 0}`);
      lines.push(`- 状态：${error.inNotebook ? '错题本，下次 ' + (error.nextDue || '未排期') : '错词表'}`);
      lines.push('');
    });
    return lines.join('\n');
  }

  function renderRecords() {
    const studyDays = completedStudyDays();
    const sessions = state.sessions;
    const todaySentencePlan = state.sentenceDays[dateKey()];
    const todaySentenceDone = todaySentencePlan && Array.isArray(todaySentencePlan.ids)
      ? todaySentencePlan.ids.filter(id => todaySentencePlan.items && todaySentencePlan.items[id] && todaySentencePlan.items[id].selfRating).length
      : 0;
    const totalAttempts = sessions.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
    const weightedCorrect = sessions.reduce((sum, item) => sum + (Number(item.correct) || 0), 0);
    const listeningAccuracy = totalAttempts ? Math.round(weightedCorrect / totalAttempts * 100) : 0;
    const speechAverage = state.speechAttempts.length
      ? Math.round(state.speechAttempts.reduce((sum, attempt) => sum + Number(attempt.score || 0), 0) / state.speechAttempts.length)
      : 0;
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
        <div class="stats-grid" style="margin-top:10px">
          <div class="card stat-card"><strong>${speechAverage}%</strong><span>跟读平均分</span></div>
          <div class="card stat-card"><strong>${state.speechAttempts.length}</strong><span>跟读记录</span></div>
          <div class="card stat-card"><strong>${Object.keys(state.wordbook).length}</strong><span>词库单词</span></div>
          <div class="card stat-card"><strong>${Object.keys(state.annotations).filter(key => state.annotations[key].favorite).length}</strong><span>收藏句子</span></div>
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
              <div class="stat-row"><span class="stat-label">今天完成的句子</span><span class="stat-number">${todaySentenceDone}<small>/${Number(todaySentencePlan && todaySentencePlan.target) || 10}</small></span></div>
              <div class="stat-row"><span class="stat-label">错题总数</span><span class="stat-number">${getCombinedErrorCount()}</span></div>
              <div class="stat-row"><span class="stat-label">今日到期</span><span class="stat-number">${getCombinedDueErrors()}</span></div>
              <button class="btn btn-soft btn-wide" type="button" style="margin-top:10px" data-action="open-task" data-target="errors">打开错题中心</button>
            </section>
          </aside>
        </div>
      </div>`;
  }

  function enabledStudyTasks() {
    const labels = {
      meaning: '理解', translation: '翻译', listening: '听力', dictation: '听写', speaking: '跟读'
    };
    return Object.keys(labels).filter(key => state.preferences.tasks[key]).map(key => ({ key, label: labels[key] }));
  }

  function studyProgressLabel(queue, item) {
    const index = queue.findIndex(candidate => candidate.key === (item && item.key));
    return `第 ${Math.max(1, index + 1)} / ${queue.length} 句`;
  }

  function renderStudyPanel(item) {
    const resume = state.studyResume;
    if (studyTask === 'meaning') {
      return `
        <div class="study-task-panel">
          <p class="study-instruction">先看英文，在心里或口头翻成中文。</p>
          <button class="btn" type="button" data-action="study-reveal">看中文</button>
          ${resume.revealed ? `<div class="answer-block"><p class="answer-zh">${escapeHTML(item.zh)}</p></div>
            <label class="field-label">可选：写下刚才想到的中文<input class="text-input" id="studyDraft" value="${escapeHTML(resume.draft || '')}" data-study-draft></label>
            <button class="btn btn-secondary" type="button" data-action="study-score-meaning">看看命中率</button>
            ${resume.meaningScore != null ? `<div class="feedback">关键词命中率 ${resume.meaningScore}%</div>` : ''}` : ''}
        </div>`;
    }
    if (studyTask === 'translation') {
      return `
        <div class="study-task-panel">
          <p class="study-instruction">看着中文，自己写英文翻译。</p>
          <div class="translation-prompt">${escapeHTML(item.zh)}</div>
          <textarea class="text-area" id="studyDraft" data-study-draft placeholder="写出你的英文翻译">${escapeHTML(resume.draft || '')}</textarea>
          <div class="button-row"><button class="btn" type="button" data-action="study-reveal">${resume.revealed ? '参考句已显示' : '对照参考句'}</button></div>
          ${resume.revealed ? `<div class="answer-block"><p class="answer-en">${escapeHTML(item.en)}</p></div>` : ''}
        </div>`;
    }
    if (studyTask === 'listening') {
      const groups = item.source === 'course' ? listeningChunkGroups(item) : [];
      return `
        <div class="study-task-panel">
          <div class="study-sentence ${resume.hideEn ? 'text-hidden' : ''}">${sentenceTextHTML(item.en)}</div>
          <div class="${resume.hideZh ? 'text-hidden' : ''}">${escapeHTML(item.zh)}</div>
          <div class="audio-controls">${rateButtonsHTML(Number(state.settings.defaultRate) || 0.9)}</div>
          <div class="button-row" style="justify-content:center">
            <button class="btn" type="button" data-action="study-play-full">播放整句</button>
            <button class="btn btn-secondary" type="button" data-action="study-toggle-loop">${studyLoop ? '关闭单句循环' : '单句循环'}</button>
            <button class="btn btn-secondary" type="button" data-action="study-toggle-en">${resume.hideEn ? '显示英文' : '隐藏英文'}</button>
            <button class="btn btn-secondary" type="button" data-action="study-toggle-zh">${resume.hideZh ? '显示中文' : '隐藏中文'}</button>
          </div>
          ${groups.length > 1 ? `<div class="chunk-row">${groups.map((group, index) => `<button class="chunk-button" type="button" data-action="study-play-chunk" data-group="${index}">${escapeHTML(group.text)}</button>`).join('')}</div>` : ''}
        </div>`;
    }
    if (studyTask === 'dictation') {
      return `
        <div class="study-task-panel">
          <p class="study-instruction">听写是单独练习，不会顺带要求翻译或跟读。</p>
          <button class="btn" type="button" data-action="start-study-dictation">开始逐词听写</button>
        </div>`;
    }
    return `
      <div class="study-task-panel">
        <p class="study-instruction">先听原句，再点录音朗读。识别结果和分数会保存在本机。</p>
        <div class="audio-controls">${[0.65, 0.8, 0.9, 1].map(rate => `<button class="rate-button ${Math.abs(Number(state.preferences.speechRate) - rate) < 0.01 ? 'active' : ''}" type="button" data-action="set-speech-rate" data-rate="${rate}">${rate}×</button>`).join('')}</div>
        <div class="button-row" style="justify-content:center">
          <button class="btn btn-secondary" type="button" data-action="study-play-full">播放原句</button>
          <button class="btn" type="button" data-action="speech-toggle" ${speechAttempt.stopping ? 'disabled' : ''}>${speechAttempt.active ? (speechAttempt.stopping ? '正在结束并评分…' : '停止录音并评分') : '开始录音'}</button>
        </div>
        <div id="speechLive" class="speech-live">${escapeHTML(speechAttempt.active ? (speechAttempt.stopping ? '正在结束录音并计算结果…' : (speechAttempt.noRecognition ? '正在录音；这台设备暂时只保存回放，不自动评分。' : (speechAttempt.interim || speechAttempt.transcript || '正在听你朗读…'))) : '')}</div>
        ${renderSpeechResult()}
      </div>`;
  }

  function speechTokens(value) {
    return normalizeWord(value).split(' ').filter(Boolean);
  }

  function compareSpeech(targetText, transcript) {
    const target = speechTokens(targetText);
    const spoken = speechTokens(transcript);
    const used = new Set();
    const wordResults = target.map(word => {
      const index = spoken.findIndex((candidate, candidateIndex) => !used.has(candidateIndex) && candidate === word);
      if (index >= 0) used.add(index);
      return { word, correct: index >= 0 };
    });
    const extra = spoken.filter((_, index) => !used.has(index));
    const matched = wordResults.filter(item => item.correct).length;
    const completeness = target.length ? matched / target.length : 0;
    const kept = target.length ? 1 - extra.length / Math.max(target.length, spoken.length, 1) : 0;
    return { target, spoken, wordResults, extra, matched, completeness: Math.round(completeness * 100), cleanliness: Math.round(Math.max(0, kept) * 100) };
  }

  function scoreSpeechAttempt(item, transcript, durationMs) {
    const comparison = compareSpeech(item.en, transcript);
    const wordsPerMinute = durationMs > 0 ? comparison.spoken.length / (durationMs / 60000) : 0;
    let speedScore = 100;
    let speedNote = '语速比较合适。';
    if (wordsPerMinute && wordsPerMinute < 90) {
      speedScore = Math.max(55, Math.round(wordsPerMinute / 90 * 100));
      speedNote = '读得偏慢，先把词连成短块，再慢慢提速。';
    } else if (wordsPerMinute > 190) {
      speedScore = Math.max(55, Math.round(190 / wordsPerMinute * 100));
      speedNote = '读得偏快，句尾容易吞音，可以再放慢一点。';
    }
    const score = clamp(Math.round(comparison.completeness * 0.7 + comparison.cleanliness * 0.2 + speedScore * 0.1), 0, 100);
    const missing = comparison.wordResults.filter(result => !result.correct).map(result => result.word);
    const notes = [];
    if (missing.length) notes.push('没有识别到：' + missing.join('、') + '。先单独读清楚这些词。');
    if (comparison.extra.length) notes.push('多识别出：' + comparison.extra.join('、') + '，注意不要添词。');
    notes.push(speedNote);
    notes.push('可能需要留意：重读实词、句末降调，以及相邻单词之间自然连读。这里只给提醒，不把识别结果当成精确音素判断。');
    return { score, comparison, wordsPerMinute: Math.round(wordsPerMinute), feedback: notes };
  }

  function renderSpeechResult() {
    const item = currentStudyItem();
    if (!item) return '';
    const attempt = state.speechAttempts.slice().reverse().find(entry => entry.itemKey === item.key);
    const currentAudio = speechAttempt.itemKey === item.key && speechAttempt.audioUrl ? speechAttempt.audioUrl : '';
    const audioHTML = currentAudio ? `<div class="speech-playback"><audio controls src="${escapeHTML(currentAudio)}"></audio><small>我的录音${speechAttempt.audioBlobSize ? ` · ${Math.round(speechAttempt.audioBlobSize / 1024)} KB` : ''}</small></div>` : '';
    if (speechAttempt.itemKey === item.key && speechAttempt.cloudStatus === 'scoring') {
      return `<div class="speech-result">${audioHTML}<p class="speech-scoring">正在现场评分，请稍候…</p></div>`;
    }
    if (speechAttempt.itemKey === item.key && speechAttempt.cloudStatus === 'error') {
      return `<div class="speech-result">${audioHTML}<p class="feedback wrong">${escapeHTML(speechAttempt.cloudError || '现场评分失败。')}</p><button class="btn btn-small btn-secondary" type="button" data-action="retry-online-score">重新评分</button></div>`;
    }
    if (!attempt) {
      return audioHTML ? `<div class="speech-result">${audioHTML}<p>这次录音已保存，可以回放；浏览器没有返回可评分的文字。</p></div>` : '';
    }
    return `
      <div class="speech-result">
        ${audioHTML}
        <div class="speech-score"><strong>${attempt.score}</strong><span>分</span></div>
        <div class="speech-words">${(attempt.wordResults || []).map(result => `<span class="${result.correct ? 'correct' : 'wrong'}">${escapeHTML(result.word)}</span>`).join(' ')}</div>
        <p><strong>我读的：</strong>${escapeHTML(attempt.transcript || '没有识别出完整内容')}</p>
        <ul>${(attempt.feedback || []).map(note => `<li>${escapeHTML(note)}</li>`).join('')}</ul>
        <small>${escapeHTML((attempt.at || '').slice(0, 16).replace('T', ' '))}</small>
      </div>`;
  }

  function getOnlineSpeechConfig() {
    try {
      const config = JSON.parse(localStorage.getItem(SPEECH_CONFIG_KEY) || '{}');
      return {
        key: String(config.key || '').trim(), region: String(config.region || '').trim().toLowerCase(),
        tested: Boolean(config.tested), lastTest: config.lastTest || '', lastError: config.lastError || ''
      };
    } catch (_) {
      return { key: '', region: '' };
    }
  }

  function saveOnlineSpeechConfig(key, region, patch = {}) {
    try {
      const current = getOnlineSpeechConfig();
      localStorage.setItem(SPEECH_CONFIG_KEY, JSON.stringify(Object.assign({}, current, {
        key: String(key || '').trim(), region: String(region || '').trim().toLowerCase()
      }, patch)));
    } catch (_) {}
  }

  function encodePcmWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeText = (offset, text) => { for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index)); };
    writeText(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    let offset = 44;
    for (let index = 0; index < samples.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  async function convertBlobToWav16k(blob) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const OfflineContextClass = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AudioContextClass || !OfflineContextClass) throw new Error('当前浏览器不能转换评分音频。');
    const context = new AudioContextClass();
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    try { await context.close(); } catch (_) {}
    const targetRate = 16000;
    const frames = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineContextClass(1, frames, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return encodePcmWav(rendered.getChannelData(0), targetRate);
  }

  function encodeAssessmentHeader(item) {
    const payload = {
      ReferenceText: item.en, GradingSystem: 'HundredMark', Granularity: 'Phoneme',
      Dimension: 'Comprehensive', EnableMiscue: true
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = '';
    bytes.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  }

  async function requestOnlinePronunciationScore(item, wavBlob, config) {
    const endpoint = `https://${config.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': config.key,
        'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
        'Pronunciation-Assessment': encodeAssessmentHeader(item)
      },
      body: wavBlob
    });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? '评分密钥无效或无权使用。' : `评分服务暂时不可用（${response.status}）。`);
    const data = await response.json();
    const best = data.NBest && data.NBest[0] ? data.NBest[0] : null;
    if (!best) throw new Error('评分服务没有返回可用结果，请重录一次。');
    const assessment = best.PronunciationAssessment || {};
    const words = (best.Words || []).map(word => {
      const wa = word.PronunciationAssessment || {};
      return {
        word: word.Word || '', correct: Number(wa.AccuracyScore || 0) >= 60,
        accuracy: Number(wa.AccuracyScore || 0), errorType: wa.ErrorType || 'None',
        phonemes: (word.Phonemes || []).map(phoneme => ({ phoneme: phoneme.Phoneme, score: Number(phoneme.PronunciationAssessment && phoneme.PronunciationAssessment.AccuracyScore || 0) }))
      };
    });
    const lowWords = words.filter(word => !word.correct || word.errorType === 'Omission' || word.errorType === 'Mispronunciation');
    const feedback = [
      `准确度 ${Math.round(assessment.AccuracyScore || 0)}，流利度 ${Math.round(assessment.FluencyScore || 0)}，完整度 ${Math.round(assessment.CompletenessScore || 0)}。`,
      lowWords.length ? `需要重点改善：${lowWords.slice(0, 5).map(word => `${word.word}（${Math.round(word.accuracy)}分${word.errorType !== 'None' ? '，' + word.errorType : ''}）`).join('、')}。` : '每个词都被识别为基本正确，可以继续练习语调和自然停顿。',
      Number(assessment.FluencyScore || 0) < 70 ? '停顿或节奏还不够稳定，可以先分短语慢读，再把短语连起来。' : '句间节奏比较稳定，继续注意重读实词和句末降调。'
    ];
    return {
      transcript: data.DisplayText || best.Display || '',
      score: Math.round(Number(assessment.PronScore != null ? assessment.PronScore : assessment.AccuracyScore) || 0),
      accuracy: Math.round(Number(assessment.AccuracyScore || 0)),
      fluency: Math.round(Number(assessment.FluencyScore || 0)),
      completeness: Math.round(Number(assessment.CompletenessScore || 0)),
      prosody: assessment.ProsodyScore != null ? Math.round(Number(assessment.ProsodyScore)) : null,
      wordResults: words, feedback
    };
  }

  async function probeOnlineSpeechConfig(config) {
    const endpoint = `https://${config.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`;
    const testItem = { en: 'This is a short test.' };
    const wav = encodePcmWav(new Float32Array(8000), 16000);
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': config.key,
          'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
          'Pronunciation-Assessment': encodeAssessmentHeader(testItem)
        },
        body: wav
      });
    } catch (_) {
      throw new Error('无法连接评分服务，请检查网络或稍后再试。');
    }
    if (response.status === 401) throw new Error('密钥无效，请重新复制“密钥1”。');
    if (response.status === 403) throw new Error('密钥没有语音服务权限，请检查资源和订阅。');
    if (response.status === 404) throw new Error('服务区域填写错误，请检查区域代码。');
    if (response.status === 429) throw new Error('评分额度或请求次数已用完。');
    if (!response.ok) throw new Error(`评分服务返回错误（${response.status}）。`);
    return true;
  }

  async function startOnlineSpeechAssessment(attempt) {
    const config = getOnlineSpeechConfig();
    if (!config.key || !config.region || !config.tested || !attempt.audioBlob) return false;
    attempt.cloudStatus = 'scoring';
    attempt.cloudError = '';
    render();
    try {
      const wav = await convertBlobToWav16k(attempt.audioBlob);
      const result = await requestOnlinePronunciationScore(attempt.item, wav, config);
      state.speechAttempts.push({
        id: randomId('speech'), itemKey: attempt.item.key, transcript: result.transcript,
        duration: Math.max(0, Date.now() - attempt.startedAt), score: result.score,
        accuracy: result.accuracy, fluency: result.fluency, completeness: result.completeness,
        prosody: result.prosody, wordResults: result.wordResults, feedback: result.feedback,
        provider: 'online', at: new Date().toISOString()
      });
      state.speechAttempts = state.speechAttempts.slice(-150);
      const review = ensureReviewCard(attempt.item, 'speaking', attempt.item.source);
      review.wrongCount = (review.wrongCount || 0) + (result.score < 80 ? 1 : 0);
      review.correctCount = (review.correctCount || 0) + (result.score >= 80 ? 1 : 0);
      attempt.cloudStatus = 'done';
      attempt.cloudError = '';
      queueSave();
      forceSaveProgress();
      render();
      return true;
    } catch (error) {
      attempt.cloudStatus = 'error';
      attempt.cloudError = error && error.message ? error.message : '现场评分失败。';
      render();
      return false;
    }
  }

  function speechRecognitionAvailable() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function clearSpeechTimers(attempt) {
    if (!attempt) return;
    clearTimeout(attempt.autoStopTimer);
    clearTimeout(attempt.stopTimer);
    clearTimeout(attempt.hardTimer);
    clearTimeout(attempt.mediaFallbackTimer);
  }

  function releaseMediaCapture() {
    try {
      if (mediaStream) mediaStream.getTracks().forEach(track => track.stop());
    } catch (_) {}
    mediaStream = null;
    mediaRecorder = null;
    mediaChunks = [];
  }

  function completeSpeechAttempt(attempt, reason = '') {
    if (!attempt || attempt.finished) return;
    clearSpeechTimers(attempt);
    attempt.finished = true;
    attempt.active = false;
    attempt.stopping = false;
    recognition = null;
    releaseMediaCapture();
    if (attempt.cancelled) {
      render();
      return;
    }
    const onlineConfig = getOnlineSpeechConfig();
    if (attempt.audioBlob && onlineConfig.key && onlineConfig.region && onlineConfig.tested) {
      render();
      startOnlineSpeechAssessment(attempt);
      return;
    }
    const transcript = String(attempt.transcript || '').trim();
    const duration = Math.max(0, Date.now() - attempt.startedAt);
    if (transcript) {
      const result = scoreSpeechAttempt(attempt.item, transcript, duration);
      state.speechAttempts.push({
        id: randomId('speech'), itemKey: attempt.item.key, transcript, duration,
        score: result.score, wordsPerMinute: result.wordsPerMinute,
        wordResults: result.comparison.wordResults, feedback: result.feedback,
        at: new Date().toISOString()
      });
      state.speechAttempts = state.speechAttempts.slice(-150);
      const review = ensureReviewCard(attempt.item, 'speaking', attempt.item.source);
      review.wrongCount = (review.wrongCount || 0) + (result.score < 80 ? 1 : 0);
      review.correctCount = (review.correctCount || 0) + (result.score >= 80 ? 1 : 0);
      queueSave();
    } else if (attempt.audioBlobSize > 0) {
      showToast('录音已经保存，可以回放；这次没有获得自动评分。', 'success');
    } else if (reason === 'not-allowed' || reason === 'service-not-allowed' || reason === 'audio-capture') {
      showToast('没有拿到麦克风权限，请允许麦克风后再试。', 'error');
    } else if (reason === 'network') {
      showToast('这次识别需要联网，当前没有成功连接。', 'error');
    } else {
      showToast('没有识别到朗读内容，可以重新录一次。', 'error');
    }
    render();
  }

  function finishSpeechAttempt(reason = '') {
    const attempt = speechAttempt;
    if (!attempt || attempt.finished) return;
    if (attempt.recorderStarted && !attempt.mediaReady) {
      attempt.pendingFinishReason = attempt.pendingFinishReason || reason;
      attempt.stopping = true;
      render();
      try {
        if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
      } catch (_) {}
      if (!attempt.mediaFallbackTimer) {
        attempt.mediaFallbackTimer = setTimeout(() => {
          attempt.mediaReady = true;
          completeSpeechAttempt(attempt, attempt.pendingFinishReason || reason);
        }, 900);
      }
      return;
    }
    completeSpeechAttempt(attempt, reason);
  }

  function stopSpeechAttempt() {
    if (!speechAttempt.active || speechAttempt.stopping) return;
    speechAttempt.stopping = true;
    render();
    try {
      if (recognition) recognition.stop();
    } catch (_) {}
    finishSpeechAttempt('stopped');
  }

  function cancelSpeechAttempt() {
    if (!speechAttempt.active && !speechAttempt.stopping) return;
    const attempt = speechAttempt;
    attempt.cancelled = true;
    clearSpeechTimers(attempt);
    try {
      if (recognition) recognition.abort();
    } catch (_) {}
    try {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    } catch (_) {}
    recognition = null;
    releaseMediaCapture();
    speechAttempt = { active: false, stopping: false, finished: true, cancelled: true, startedAt: 0, transcript: '', interim: '' };
  }

  async function beginMediaRecording(attempt) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      throw new Error('media-unsupported');
    }
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    const mimeType = candidates.find(type => !MediaRecorder.isTypeSupported || MediaRecorder.isTypeSupported(type)) || '';
    mediaChunks = [];
    mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
    attempt.recorderStarted = true;
    attempt.mediaReady = false;
    attempt.mediaMime = mediaRecorder.mimeType || mimeType;
    mediaRecorder.ondataavailable = event => {
      if (event.data && event.data.size) mediaChunks.push(event.data);
    };
    mediaRecorder.onerror = () => {
      attempt.lastError = 'recorder-error';
      attempt.mediaReady = true;
      finishSpeechAttempt(attempt.lastError);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(mediaChunks, { type: attempt.mediaMime || 'audio/webm' });
      attempt.audioBlob = blob;
      attempt.audioBlobSize = blob.size;
      attempt.audioUrl = blob.size ? URL.createObjectURL(blob) : '';
      attempt.mediaReady = true;
      releaseMediaCapture();
      if (attempt.pendingFinishReason || attempt.noRecognition) {
        completeSpeechAttempt(attempt, attempt.pendingFinishReason || 'recorded');
      }
    };
    mediaRecorder.start(200);
  }

  function attachRecognition(attempt, SpeechRecognitionClass) {
    recognition = new SpeechRecognitionClass();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    attempt.recognitionStarted = true;
    recognition.onresult = event => {
      if (speechAttempt !== attempt || attempt.finished) return;
      let finalText = '';
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const text = event.results[index][0].transcript;
        if (event.results[index].isFinal) finalText += ' ' + text;
        else interim += ' ' + text;
      }
      attempt.transcript = (attempt.transcript + ' ' + finalText).trim();
      attempt.interim = interim.trim();
      const live = $('#speechLive');
      if (live) live.textContent = attempt.interim || attempt.transcript || '正在听你朗读…';
    };
    recognition.onerror = event => {
      if (speechAttempt !== attempt || attempt.finished) return;
      attempt.lastError = event.error || 'unknown';
      if (!attempt.stopping) {
        attempt.stopping = true;
        render();
      }
      attempt.stopTimer = setTimeout(() => finishSpeechAttempt(attempt.lastError), 100);
    };
    recognition.onend = () => {
      if (speechAttempt === attempt) finishSpeechAttempt(attempt.lastError || 'stopped');
    };
    recognition.start();
  }

  async function startSpeechAttempt() {
    const item = currentStudyItem();
    if (!item) return;
    if (speechAttempt.active) {
      stopSpeechAttempt();
      return;
    }
    if (speechAttempt.audioUrl) {
      try { URL.revokeObjectURL(speechAttempt.audioUrl); } catch (_) {}
    }
    const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
    const attempt = {
      active: true, stopping: false, finished: false, cancelled: false,
      startedAt: Date.now(), transcript: '', interim: '', item, itemKey: item.key,
      runId: randomId('speech-run'), recorderStarted: false, mediaReady: false,
      recognitionStarted: false, noRecognition: false, audioUrl: '', audioBlobSize: 0
    };
    speechAttempt = attempt;
    render();
    try {
      await beginMediaRecording(attempt);
    } catch (error) {
      attempt.mediaError = error && error.message ? error.message : 'media-error';
    }
    if (SpeechRecognitionClass) {
      try {
        attachRecognition(attempt, SpeechRecognitionClass);
      } catch (_) {
        attempt.noRecognition = true;
      }
    } else {
      attempt.noRecognition = true;
    }
    if (!attempt.recorderStarted && !attempt.recognitionStarted) {
      clearSpeechTimers(attempt);
      releaseMediaCapture();
      speechAttempt = { active: false, stopping: false, finished: true, cancelled: true, startedAt: 0, transcript: '', interim: '' };
      recognition = null;
      showToast('麦克风暂时无法开始，请允许麦克风权限后再试。', 'error');
      render();
      return;
    }
    render();
    const maxDuration = Math.max(7000, speechTokens(item.en).length * 1300);
    attempt.autoStopTimer = setTimeout(() => stopSpeechAttempt(), maxDuration);
    attempt.hardTimer = setTimeout(() => finishSpeechAttempt('timeout'), maxDuration + 3500);
  }

  function renderStudy() {
    const queue = studyQueue();
    const item = currentStudyItem();
    if (!item) return '<div class="view"><section class="card empty-state">暂时没有可学习的句子。</section></div>';
    const tasks = enabledStudyTasks();
    if (!tasks.length) {
      state.preferences.tasks.meaning = true;
      return renderStudy();
    }
    if (!state.preferences.tasks[studyTask]) studyTask = tasks[0].key;
    const annotation = getAnnotation(item.key);
    const savedTask = state.studyResume.task;
    if (savedTask && state.preferences.tasks[savedTask] && String(state.studyResume.itemId) === item.key) studyTask = savedTask;
    state.studyResume.itemId = item.key;
    state.studyResume.task = studyTask;
    queueSave();
    return `
      <div class="view study-focus-view">
        <div class="study-focus-top">
          <div class="button-row">
            <button class="text-action" type="button" data-action="go-home">返回首页</button>
            <button class="text-action" type="button" data-action="study-prev">上一句</button>
          </div>
          <span>${studyProgressLabel(queue, item)}</span>
          <div class="button-row">
            <button class="text-action ${studyLookupMode ? 'active' : ''}" type="button" data-action="toggle-study-lookup">${studyLookupMode ? '查词中' : '查词'}</button>
            <button class="text-action ${annotation.favorite ? 'active' : ''}" type="button" data-action="study-favorite">${annotation.favorite ? '已收藏' : '收藏'}</button>
          </div>
        </div>
        <section class="card study-card study-focus-card ${state.studyResume.revealed ? 'revealed' : ''}">
          <div class="study-main-sentence" role="button" tabindex="0" data-action="study-play-sentence" title="点句子播放整句；点带下划线的单词查看释义">
            ${sentenceTextHTML(item.en, studyLookupMode ? 'lookup-word' : 'study-play-sentence')}
            <span class="sentence-play-hint">${studyPlayBlocked ? '▶ 点一下播放整句' : '▶ 点句子重新播放'}</span>
          </div>
          ${state.studyResume.revealed ? `
            <div class="study-answer-reveal">
              <p class="eyebrow">中文意思</p>
              <h3>${escapeHTML(item.zh)}</h3>
              ${annotation.note ? `<div class="review-note"><strong>上次笔记</strong>${escapeHTML(annotation.note)}</div>` : ''}
            </div>
            <div class="study-mastery-grid">
              <button type="button" data-action="rate-study-card" data-rating="unknown"><strong>陌生</strong><small>稍后再看</small></button>
              <button type="button" data-action="rate-study-card" data-rating="fuzzy"><strong>模糊</strong><small>明天再练</small></button>
              <button type="button" data-action="rate-study-card" data-rating="familiar"><strong>熟练</strong><small>3 天后</small></button>
              <button type="button" data-action="rate-study-card" data-rating="mastered"><strong>掌握</strong><small>14 天后</small></button>
            </div>` : `
            <div class="study-reveal-area">
              <p>先听英文，在心里或口头想中文。</p>
              <button class="btn btn-wide" type="button" data-action="study-reveal">看中文</button>
            </div>`}
          <button class="more-practice-toggle" type="button" data-action="toggle-study-more">${studyMoreOpen ? '收起更多练习' : '更多练习：翻译、听写、跟读、笔记'}</button>
          ${studyMoreOpen ? `
            <div class="study-more-drawer">
              <div class="task-chip-row">${tasks.filter(task => task.key !== 'meaning').map(task => `<button class="task-chip ${studyTask === task.key ? 'active' : ''}" type="button" data-action="set-study-task" data-task="${task.key}">${task.label}</button>`).join('')}</div>
              ${studyTask === 'meaning' ? '<p class="section-description">选择翻译、听写、听力、跟读或查看下方笔记。</p>' : renderStudyPanel(item)}
              <section class="study-notes-inner">
                <label class="inline-select">难度
                  <select class="select-input" data-study-difficulty>
                    <option value="easy" ${annotation.difficulty === 'easy' ? 'selected' : ''}>简单</option>
                    <option value="medium" ${annotation.difficulty === 'medium' ? 'selected' : ''}>中等</option>
                    <option value="hard" ${annotation.difficulty === 'hard' ? 'selected' : ''}>困难</option>
                  </select>
                </label>
                <textarea class="text-area" id="studyNote" data-study-note placeholder="语法点、易错提醒、自己的记忆方法">${escapeHTML(annotation.note || '')}</textarea>
                <label class="field-label">标签（用逗号分开）<input class="text-input" id="studyTags" data-study-tags value="${escapeHTML((annotation.tags || []).join(', '))}"></label>
                <button class="btn btn-small btn-secondary" type="button" data-action="study-save-note">保存笔记</button>
              </section>
            </div>` : ''}
        </section>
      </div>`;
  }

  function prepareReviewView() {
    reviewSessionKeys = dueReviewCards().map(card => card.key);
    activeReviewKey = '';
    reviewFlipped = false;
  }

  function renderReview() {
    if (!activeReviewKey && reviewSessionKeys.length) activeReviewKey = reviewSessionKeys[0];
    if (!activeReviewKey && !reviewSessionKeys.length) {
      return `
        <div class="view">
          ${pageHeader('Review · 间隔复习', '今天没有到期卡片', '在学习页把句子加入复习，选择陌生、模糊、熟练或掌握后，会按间隔再次出现。')}
          <section class="card empty-state"><span class="empty-icon">✓</span><strong>复习已经清空</strong><p>可以去学习页收藏新句子，或继续每日十句。</p><button class="btn" type="button" data-action="open-task" data-target="study">去学习</button></section>
        </div>`;
    }
    const card = state.reviewCards[activeReviewKey];
    const item = card ? findUnifiedSentence(card.itemId) : null;
    if (!card || !item) {
      reviewSessionKeys = reviewSessionKeys.filter(key => key !== activeReviewKey);
      activeReviewKey = '';
      return renderReview();
    }
    const annotation = getAnnotation(item.key);
    const skillLabel = { meaning: '理解', translation: '翻译', listening: '听力', dictation: '听写', speaking: '跟读' }[card.skill] || '理解';
    return `
      <div class="view">
        ${pageHeader('Review · 间隔复习', '翻卡回忆，再决定掌握程度', '每张卡只更新这一项能力的下一次复习时间。', '<button class="btn btn-small btn-secondary" type="button" data-action="export-review-list">复制今日清单</button>')}
        <div class="review-progress"><span>剩余 ${reviewSessionKeys.length} 张</span><span>${skillLabel}</span></div>
        <article class="review-card ${reviewFlipped ? 'flipped' : ''}">
          <div class="review-card-front">
            <p class="eyebrow">${escapeHTML(skillLabel)} · 回忆一下</p>
            <h2>${sentenceTextHTML(item.en)}</h2>
            <button class="btn" type="button" data-action="flip-review">翻面看答案</button>
          </div>
          <div class="review-card-back">
            <p class="eyebrow">答案与说明</p>
            <h3>${escapeHTML(item.zh)}</h3>
            ${annotation.note ? `<div class="review-note"><strong>我的笔记</strong>${escapeHTML(annotation.note)}</div>` : ''}
            <p class="section-description">上次状态：${escapeHTML(({ new: '新加入', unknown: '陌生', fuzzy: '模糊', familiar: '熟练', mastered: '掌握' })[card.level] || '新加入')}</p>
            <div class="review-rating-grid">
              <button type="button" data-action="rate-review" data-rating="unknown">陌生<small>今天稍后再看</small></button>
              <button type="button" data-action="rate-review" data-rating="fuzzy">模糊<small>明天再看</small></button>
              <button type="button" data-action="rate-review" data-rating="familiar">熟练<small>3 天后</small></button>
              <button type="button" data-action="rate-review" data-rating="mastered">掌握<small>14 天后</small></button>
            </div>
          </div>
        </article>
      </div>`;
  }

  function readingSentences(text) {
    return String(text || '').split(/(?<=[.!?])\s+|\n+/).map(part => part.trim()).filter(Boolean);
  }

  function renderReading() {
    const reading = activeReadingId ? state.readings[activeReadingId] : null;
    if (reading) {
      const sentences = reading.sentences || readingSentences(reading.text);
      return `
        <div class="view">
          ${pageHeader('Reading · 阅读', reading.title || '阅读文章', '点文中任意英文单词查词；可以标记难句，并保存整篇笔记。', '<button class="btn btn-small btn-secondary" type="button" data-action="close-reading">返回文章列表</button>')}
          <article class="card reading-article">
            <div class="reading-sentence-list">${sentences.map((sentence, index) => {
              const key = 'reading:' + reading.id + ':' + index;
              const annotation = getAnnotation(key);
              return `<div class="reading-sentence"><p>${sentenceTextHTML(sentence)}</p><button class="text-action ${annotation.favorite ? 'active' : ''}" type="button" data-action="mark-reading-hard" data-reading="${escapeHTML(reading.id)}" data-index="${index}">${annotation.favorite ? '已标记难句' : '标记难句'}</button></div>`;
            }).join('')}</div>
            <label class="field-label">阅读笔记<textarea class="text-area" id="readingNote" data-reading-note style="min-height:140px" placeholder="主题、长难句、可以复用的表达">${escapeHTML(reading.note || '')}</textarea></label>
            <div class="button-row"><button class="btn btn-secondary" type="button" data-action="save-reading-note">保存笔记</button><button class="btn" type="button" data-action="complete-reading">标记读完了</button></div>
            ${reading.completedAt ? '<div class="notice success"><span>✓</span><div><strong>已经完成</strong>完成日期：' + escapeHTML(reading.completedAt.slice(0, 10)) + '</div></div>' : ''}
          </article>
        </div>`;
    }
    const list = Object.values(state.readings).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return `
      <div class="view">
        ${pageHeader('Reading · 阅读', '导入短文，点词就能查', '粘贴一篇英语短文，自动拆成句子。旧记录不会因为新导入而改变。')}
        <section class="card card-body reading-import">
          <label class="field-label">标题<input class="text-input" id="readingTitle" placeholder="例如：My first week at university"></label>
          <label class="field-label">英语短文<textarea class="text-area" id="readingText" style="min-height:180px" placeholder="粘贴或输入英语文章"></textarea></label>
          <button class="btn" type="button" data-action="import-reading">导入并开始阅读</button>
        </section>
        <section class="section">
          <h3 class="section-heading">我的文章</h3>
          <div class="card-list">${list.length ? list.map(item => `
            <button class="card article-row" type="button" data-action="open-reading" data-id="${escapeHTML(item.id)}">
              <strong>${escapeHTML(item.title || '未命名文章')}</strong>
              <span>${(item.sentences || []).length} 句 · ${item.completedAt ? '已完成' : '待阅读'}</span>
            </button>`).join('') : '<section class="card empty-state"><strong>还没有导入文章</strong><p>可以先从一段短文开始，不需要凑成长篇文章。</p></section>'}</div>
        </section>
      </div>`;
  }

  function allPhrases() {
    const map = new Map();
    DATA.levels.forEach(level => level.units.forEach(unit => unit.items.forEach(item => {
      if (item.kind === 'chunk' || (item.kind === 'word' && item.en.includes(' '))) {
        const key = normalizeWord(item.en);
        if (key && !map.has(key)) map.set(key, { id: key, en: item.en, zh: item.zh, scene: unit.title, source: 'course' });
      }
    })));
    Object.values(state.phrases.custom).forEach(item => map.set(item.id, item));
    return Array.from(map.values());
  }

  function vocabularyDisplayEntries() {
    const entries = (VOCABULARY.items || []).map(entry => {
      const key = wordLookupKey(entry.normalized || entry.word);
      const progress = state.wordbook[key] || {};
      return {
        word: entry.word, key, meaning: entry.meaning, group: entry.group,
        order: entry.order, audio: entry.audio, custom: false,
        status: progress.status || 'unstarted', note: progress.note || ''
      };
    });
    Object.values(state.wordbook).forEach(item => {
      const key = wordLookupKey(item.word);
      if (key && !entries.some(entry => entry.key === key)) {
        entries.push({
          word: item.word, key, meaning: item.note || '', group: 'custom', order: 99999,
          audio: '', custom: true, status: item.status || 'seen', note: item.note || ''
        });
      }
    });
    return entries;
  }

  function renderMoreWordbook() {
    const query = moreSearch.trim().toLowerCase();
    const allEntries = vocabularyDisplayEntries();
    const entries = allEntries.filter(item => {
      const text = [item.word, item.meaning, item.note].join(' ').toLowerCase();
      const matchesQuery = !query || text.includes(query);
      const matchesDeck = vocabularyDeckFilter === 'all'
        || item.group === vocabularyDeckFilter
        || item.status === vocabularyDeckFilter;
      return matchesQuery && matchesDeck;
    });
    const labels = { reviewing: '复习中', upcoming: '即将学习', custom: '我添加的词', unstarted: '未开始', seen: '查过', learning: '正在学', known: '已认识', favorite: '收藏' };
    const readyWordAudio = (VOCABULARY.items || []).filter(item => audioManifest.files.includes(item.audio)).length;
    return `
      <div class="view">
        ${pageHeader('Wordbook · 词库', '你的 3323 个词都在这里', `复习中 ${VOCABULARY.groups && VOCABULARY.groups[0] ? VOCABULARY.groups[0].count : 0} 词 · 即将学习 ${VOCABULARY.groups && VOCABULARY.groups[1] ? VOCABULARY.groups[1].count : 0} 词。点击单词立即查看释义并播放。`, '<button class="btn btn-small btn-secondary" type="button" data-action="more-home">返回更多</button>')}
        <div class="filter-chips">
          ${[['all','全部'],['reviewing','复习中'],['upcoming','即将学习'],['learning','正在学'],['known','已认识']].map(item => `<button type="button" class="${vocabularyDeckFilter === item[0] ? 'active' : ''}" data-action="filter-vocabulary" data-filter="${item[0]}">${item[1]}</button>`).join('')}
        </div>
        <div class="notice ${readyWordAudio === VOCABULARY.total ? 'success' : ''}"><span>♪</span><div><strong>离线声音包：${readyWordAudio}/${VOCABULARY.total} 个单词已下载</strong>${readyWordAudio === VOCABULARY.total ? '全部单词都可离线发音。' : '未下载的词会自动使用在线词典发音；所有词都可以立即点击。'}</div></div>
        <section class="card card-body">
          <label class="field-label">补充导入其他单词<textarea class="text-area" id="wordbookImport" style="min-height:90px" placeholder="每行一个单词；也可以粘贴：单词, 释义"></textarea></label>
          <button class="btn" type="button" data-action="import-wordbook">导入单词</button>
        </section>
        <div class="toolbar" style="margin-top:16px">
          <input class="text-input" id="moreSearchInput" style="max-width:320px" value="${escapeHTML(moreSearch)}" placeholder="搜索单词或笔记">
          <button class="btn btn-small btn-secondary" type="button" data-action="search-more">筛选</button>
          <span class="section-description">当前 ${entries.length} 个词</span>
        </div>
        <div class="wordbook-grid">${entries.slice(0, 240).map(item => `
          <button class="card wordbook-row" type="button" data-action="lookup-word" data-word="${escapeHTML(item.word)}">
            <strong>${escapeHTML(item.word)}</strong><span>${escapeHTML(labels[item.status] || '未开始')} · ${escapeHTML(item.group === 'reviewing' ? '复习中' : item.group === 'upcoming' ? '即将学习' : '补充词')}</span>
            <small>${escapeHTML(String(item.meaning || '').slice(0, 70))}</small>
          </button>`).join('') || '<section class="card empty-state"><strong>这个筛选下没有单词</strong><p>换一个分组或清空搜索。</p></section>'}</div>
      </div>`;
  }

  function renderMorePhrases() {
    const phrases = allPhrases();
    return `
      <div class="view">
        ${pageHeader('Phrases · 短语库', '保住固定搭配', '自动整理课程短语，支持批量导入和导出。', '<button class="btn btn-small btn-secondary" type="button" data-action="more-home">返回更多</button>')}
        <section class="card card-body">
          <label class="field-label">粘贴短语<textarea class="text-area" id="phraseImport" style="min-height:110px" placeholder="每行一个：take part, 参加"></textarea></label>
          <div class="button-row">
            <button class="btn" type="button" data-action="import-phrases">导入短语</button>
            <button class="btn btn-secondary" type="button" data-action="export-phrases-json">导出 JSON</button>
            <button class="btn btn-secondary" type="button" data-action="export-phrases-csv">导出 CSV</button>
          </div>
        </section>
        <div class="phrase-list" style="margin-top:16px">${phrases.slice(0, 400).map(item => `
          <article class="card phrase-row"><div><strong>${sentenceTextHTML(item.en)}</strong><span>${escapeHTML(item.zh)}</span></div><small>${escapeHTML(item.scene || '我的收藏')}</small></article>`).join('')}</div>
      </div>`;
  }

  function renderMoreSearch() {
    const query = moreSearch.trim().toLowerCase();
    const words = vocabularyDisplayEntries().filter(item => !query || item.word.toLowerCase().includes(query) || String(item.meaning || '').toLowerCase().includes(query));
    const sentences = unifiedSentences().filter(item => {
      const annotation = state.annotations[item.key] || {};
      const text = [item.en, item.zh, annotation.note || '', ...(annotation.tags || [])].join(' ').toLowerCase();
      const matchesQuery = !query || text.includes(query);
      const matchesFilter = !searchFilter
        || (searchFilter === 'favorite' && annotation.favorite)
        || (searchFilter === 'hard' && annotation.difficulty === 'hard')
        || (searchFilter === 'due' && dueReviewCards().some(card => card.itemId === item.key));
      return matchesQuery && matchesFilter;
    }).slice(0, 80);
    return `
      <div class="view">
        ${pageHeader('Search · 搜索', '按单词、标签和难度找句子', '收藏、笔记、待复习和错题都能从统一入口找到。', '<button class="btn btn-small btn-secondary" type="button" data-action="more-home">返回更多</button>')}
        <div class="toolbar">
          <input class="text-input" id="moreSearchInput" style="max-width:460px" value="${escapeHTML(moreSearch)}" placeholder="输入单词、中文、标签或笔记">
          <button class="btn" type="button" data-action="search-more">搜索</button>
        </div>
        <div class="filter-chips"><button type="button" data-action="quick-filter" data-filter="favorite">只看收藏</button><button type="button" data-action="quick-filter" data-filter="hard">只看困难</button><button type="button" data-action="quick-filter" data-filter="due">只看待复习</button></div>
        <div class="search-results">
          <h3>单词 ${words.length}</h3>
          <div class="button-row">${words.slice(0, 30).map(item => `<button class="result-chip" type="button" data-action="lookup-word" data-word="${escapeHTML(item.word)}">${escapeHTML(item.word)}</button>`).join('')}</div>
          <h3>句子 ${sentences.length}</h3>
          ${sentences.map(item => `<button class="card search-result-row" type="button" data-action="open-study-item" data-item="${escapeHTML(item.key)}"><strong>${escapeHTML(item.en)}</strong><span>${escapeHTML(item.zh)}</span></button>`).join('') || '<p class="section-description">输入关键词后查看结果。</p>'}
        </div>
      </div>`;
  }

  function renderPlayerPage() {
    const items = playerState.items || [];
    const item = items[playerState.index] || items[0] || null;
    const sources = [['all', '全部句子'], ['errors', '错题'], ['favorites', '收藏'], ['review', '到期复习'], ['speaking', '跟读句子']];
    return `
      <div class="view">
        ${pageHeader('Player · 独立播放器', '中文一遍，英文三遍', '第三遍显示中英文；错题、收藏和复习使用各自队列。', '<button class="btn btn-small btn-secondary" type="button" data-action="more-home">返回更多</button>')}
        <div class="filter-chips">${sources.map(source => `<button type="button" class="${playerState.source === source[0] ? 'active' : ''}" data-action="player-source" data-source="${source[0]}">${source[1]}</button>`).join('')}</div>
        <section class="card player-card">
          ${item ? `
            <p class="eyebrow">${playerState.source === 'errors' ? '错题播放' : playerState.source === 'favorites' ? '收藏播放' : playerState.source === 'review' ? '复习播放' : '课程播放'} · ${playerState.index + 1}/${items.length}</p>
            <div class="player-text">
              ${!playerState.hideEn ? `<p class="answer-en">${sentenceTextHTML(item.en)}</p>` : ''}
              ${!playerState.hideZh && (playerState.pass === 0 || playerState.pass === 3) ? `<p class="answer-zh">${escapeHTML(item.zh)}</p>` : ''}
            </div>
            <div class="player-controls">
              <button class="btn" type="button" data-action="player-play">${playerState.playing ? '正在播放' : '开始播放'}</button>
              <button class="btn btn-secondary" type="button" data-action="player-stop">停止</button>
              <button class="btn btn-secondary" type="button" data-action="player-prev">上一句</button>
              <button class="btn btn-secondary" type="button" data-action="player-next">下一句</button>
              <button class="btn btn-secondary" type="button" data-action="player-loop">${playerState.loop ? '关闭单句循环' : '单句循环'}</button>
              <button class="btn btn-secondary" type="button" data-action="player-toggle-zh">${playerState.hideZh ? '显示中文' : '隐藏中文'}</button>
              <button class="btn btn-secondary" type="button" data-action="player-toggle-en">${playerState.hideEn ? '显示英文' : '隐藏英文'}</button>
            </div>
            <div class="audio-controls">${[0.75, 0.9, 1, 1.25].map(rate => `<button class="rate-button ${Math.abs(playerState.rate - rate) < 0.01 ? 'active' : ''}" type="button" data-action="player-rate" data-rate="${rate}">${rate}×</button>`).join('')}</div>
          ` : '<div class="empty-state"><span class="empty-icon">♪</span><strong>这个队列暂时没有句子</strong><p>换一个来源，或从学习页收藏句子。</p></div>'}
        </section>
      </div>`;
  }

  function renderMore() {
    if (activeMoreView === 'wordbook') return renderMoreWordbook();
    if (activeMoreView === 'phrases') return renderMorePhrases();
    if (activeMoreView === 'search') return renderMoreSearch();
    if (activeMoreView === 'player') return renderPlayerPage();
    const cards = [
      ['wordbook', '词库', '导入不背词表、查过的单词和个人笔记'],
      ['player', '独立播放器', '中文一遍，英文三遍；错题、收藏和复习分开播放'],
      ['search', '搜索筛选', '按标签、难度、收藏和待复习查找'],
      ['phrases', '短语库', '场景分类、去重和批量导入导出']
    ];
    return `
      <div class="view">
        ${pageHeader('More · 更多', '工具都在这里', '词库、播放器、错题、短语、统计和设置各归其位。')}
        <div class="more-grid">
          ${cards.map(card => `<button class="card more-card" type="button" data-action="open-more" data-more="${card[0]}"><strong>${card[1]}</strong><span>${card[2]}</span></button>`).join('')}
          <button class="card more-card" type="button" data-action="open-task" data-target="errors"><strong>错题本</strong><span>听力、句子、翻译和听写错误分类复习</span></button>
          <button class="card more-card" type="button" data-action="open-task" data-target="records"><strong>统计与记录</strong><span>近七日学习、连续学习和周报</span></button>
          <button class="card more-card" type="button" data-action="open-task" data-target="sentences"><strong>每日十句</strong><span>看英文先想中文，至少十句</span></button>
          <button class="card more-card" type="button" data-action="open-task" data-target="listening"><strong>课程听力</strong><span>按固定等级完成听力和逐词听写</span></button>
          <button class="card more-card" type="button" data-action="open-task" data-target="settings"><strong>设置</strong><span>任务开关、主题、字体、备份和数据</span></button>
        </div>
      </div>`;
  }

  function saveStudyResume(patch) {
    Object.assign(state.studyResume, patch, { itemId: currentStudyItem() ? currentStudyItem().key : state.studyResume.itemId });
    queueSave();
  }

  function moveStudy(direction) {
    const queue = studyQueue();
    const current = currentStudyItem();
    const index = Math.max(0, queue.findIndex(item => current && item.key === current.key));
    const requeueKeys = Array.isArray(state.studyResume.requeueKeys) ? state.studyResume.requeueKeys.slice() : [];
    let nextIndex = clamp(index + direction, 0, queue.length - 1);
    let nextItemId = queue[nextIndex] ? queue[nextIndex].key : '';
    if (direction > 0 && index >= queue.length - 1 && requeueKeys.length) {
      const requeuedId = requeueKeys.shift();
      const requeuedIndex = queue.findIndex(item => item.key === requeuedId);
      if (requeuedIndex >= 0) {
        nextIndex = requeuedIndex;
        nextItemId = requeuedId;
      }
    }
    studyTask = state.studyResume.task || studyTask;
    state.studyResume = {
      itemId: nextItemId, task: studyTask, index: nextIndex,
      draft: '', revealed: false, hideZh: false, hideEn: false, wordInputs: [], meaningScore: null, requeueKeys
    };
    activeReviewKey = '';
    cancelSpeechAttempt();
    studyMoreOpen = false;
    studyLookupMode = false;
    cancelSpeech();
    queueSave();
    render();
    scheduleStudyAutoplay();
  }

  function rateStudyCard(rating) {
    const item = currentStudyItem();
    if (!item) return;
    const card = ensureReviewCard(item, 'meaning', item.source);
    rateReviewCard(card.key, rating);
    saveAnnotation(item.key, { lastMastery: rating });
    const requeueKeys = Array.isArray(state.studyResume.requeueKeys) ? state.studyResume.requeueKeys.slice() : [];
    if (rating === 'unknown' && !requeueKeys.includes(item.key)) requeueKeys.push(item.key);
    if (rating !== 'unknown') {
      const index = requeueKeys.indexOf(item.key);
      if (index >= 0) requeueKeys.splice(index, 1);
    }
    state.studyResume.requeueKeys = requeueKeys;
    reviewSessionKeys.push(card.key);
    state.studyResume.revealed = false;
    state.studyResume.draft = '';
    state.studyResume.meaningScore = null;
    moveStudy(1);
    showToast(rating === 'unknown' ? '已标记陌生，稍后会再次复习。' : '掌握程度已保存，继续下一句。', 'success');
  }

  function scheduleStudyAutoplay() {
    clearTimeout(studyAutoTimer);
    if (activeView !== 'study') return;
    const item = currentStudyItem();
    if (!item || item.source !== 'course' || !item.audioId) return;
    const queue = studyQueue();
    const currentIndex = queue.findIndex(candidate => candidate.key === item.key);
    const nextItem = currentIndex >= 0 ? queue[currentIndex + 1] : null;
    if (nextItem && nextItem.source === 'course' && nextItem.audioId) {
      const nextAudio = new Audio();
      nextAudio.preload = 'auto';
      nextAudio.src = audioPathFor(nextItem.audioId);
    }
    studyAutoTimer = setTimeout(() => playStudyFull(false), 160);
  }

  async function playStudyFull(userInitiated = true) {
    const item = currentStudyItem();
    if (!item) return;
    if (item.source !== 'course' || !item.audioId) {
      showToast('这条每日句子的标准声音还没有准备好，可以先做理解或听写。', 'error');
      return;
    }
    try {
      do {
        const rate = studyTask === 'speaking'
          ? Number(state.preferences.speechRate) || 0.8
          : Number(state.settings.defaultRate) || 0.9;
        await playAudioFiles([audioPathFor(item.audioId)], rate);
      } while (studyLoop && currentStudyItem() && currentStudyItem().key === item.key);
      if (userInitiated) {
        audioUnlocked = true;
        studyPlayBlocked = false;
        render();
      }
    } catch (error) {
      if (error && (error.name === 'NotAllowedError' || /not allowed|interact/i.test(error.message || ''))) {
        studyPlayBlocked = true;
        render();
        return;
      }
      showToast(error && error.message ? error.message : '这条声音暂时无法播放。', 'error');
    }
  }

  async function playStudyChunk(groupIndex) {
    const item = currentStudyItem();
    if (!item || item.source !== 'course') return;
    const group = listeningChunkGroups(item)[groupIndex];
    if (!group) return;
    try {
      await playAudioFiles(group.indexes.map(index => audioPathFor(item.audioId, index)), Number(state.settings.defaultRate) || 0.9, 120);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function startStudyDictation() {
    const item = currentStudyItem();
    if (!item) return;
    activeSession = {
      mode: 'review', level: item.level || '句子', items: [item], index: 0, results: [],
      rate: Number(state.settings.defaultRate) || 0.9, phase: 'dictation', replays: 0,
      options: [], choiceAnswered: false, choiceCorrect: null, selectedOption: null,
      dictationInput: '', dictationResult: null, revealed: false, selfRating: '',
      completed: false, startedAt: Date.now(), returnView: 'study'
    };
    prepareSessionItem();
    activeView = 'listening';
    render();
  }

  function playerQueueItems(source) {
    if (source === 'errors') {
      const seen = new Set();
      return Object.values(state.errors).map(error => getItem(error.itemId)).filter(item => item && item.kind === 'sentence' && !seen.has(item.id) && seen.add(item.id));
    }
    if (source === 'favorites') {
      return unifiedSentences().filter(item => item.source === 'course' && (state.annotations[item.key] || {}).favorite);
    }
    if (source === 'review') {
      return dueReviewCards().map(card => findUnifiedSentence(card.itemId)).filter(item => item && item.source === 'course');
    }
    if (source === 'speaking') {
      return courseSentenceItems().filter(item => state.preferences.tasks.speaking || Boolean(state.annotations[item.id] && state.annotations[item.id].favorite));
    }
    return courseSentenceItems();
  }

  function stopPlayer() {
    playerState.playing = false;
    playerState.runToken += 1;
    cancelSpeech();
    if (activeView === 'more' && activeMoreView === 'player') render();
  }

  async function playPlayerQueue() {
    if (playerState.playing) {
      stopPlayer();
      return;
    }
    if (!playerState.items.length) playerState.items = playerQueueItems(playerState.source);
    if (!playerState.items.length) {
      showToast('这个播放队列里暂时没有句子。', 'error');
      return;
    }
    const token = ++playerState.runToken;
    playerState.playing = true;
    render();
    try {
      while (token === playerState.runToken) {
        const item = playerState.items[playerState.index];
        if (!item || item.source !== 'course') break;
        for (let pass = 0; pass < 4; pass += 1) {
          if (token !== playerState.runToken) return;
          playerState.pass = pass;
          if (activeView === 'more' && activeMoreView === 'player') render();
          if (pass === 0) {
            const zhPath = `audio/${String(item.id).toLowerCase()}-zh.mp3`;
            if (audioManifest.files.includes(zhPath)) await playAudioFiles([zhPath], playerState.rate);
            else await new Promise(resolve => setTimeout(resolve, 1100));
          } else {
            await playAudioFiles([audioPathFor(item.id)], playerState.rate);
          }
        }
        if (playerState.loop) continue;
        playerState.index += 1;
        if (playerState.index >= playerState.items.length) break;
      }
    } catch (error) {
      showToast(error.message || '播放暂时中断。', 'error');
    } finally {
      if (token === playerState.runToken) {
        playerState.playing = false;
        if (activeView === 'more' && activeMoreView === 'player') render();
      }
    }
  }

  function renderSettings() {
    const speechConfig = getOnlineSpeechConfig();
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
            <h3>学习内容与显示</h3>
            <p>选择单句学习卡默认出现哪些任务，也可以随时临时跳过。</p>
            <div class="preference-checks">
              ${[['meaning', '理解'], ['translation', '翻译'], ['listening', '听力'], ['dictation', '听写'], ['speaking', '跟读']].map(task => `<label><input type="checkbox" data-task-preference="${task[0]}" ${state.preferences.tasks[task[0]] ? 'checked' : ''}> ${task[1]}</label>`).join('')}
            </div>
            <label class="field-label">页面颜色
              <select class="select-input" data-preference="theme">
                <option value="light" ${state.preferences.theme === 'light' ? 'selected' : ''}>纸张墨绿</option>
                <option value="dark" ${state.preferences.theme === 'dark' ? 'selected' : ''}>深色夜读</option>
              </select>
            </label>
            <label class="field-label">字体大小
              <select class="select-input" data-preference="fontScale">
                ${[[0.9, '小'], [1, '标准'], [1.1, '大'], [1.2, '更大'], [1.3, '超大']].map(item => `<option value="${item[0]}" ${Math.abs(Number(state.preferences.fontScale) - item[0]) < 0.01 ? 'selected' : ''}>${item[1]}</option>`).join('')}
              </select>
            </label>
            <label class="field-label">按钮大小
              <select class="select-input" data-preference="buttonScale">
                ${[[0.95, '紧凑'], [1, '标准'], [1.1, '大按钮'], [1.2, '超大按钮']].map(item => `<option value="${item[0]}" ${Math.abs(Number(state.preferences.buttonScale) - item[0]) < 0.01 ? 'selected' : ''}>${item[1]}</option>`).join('')}
              </select>
            </label>
            <label class="field-label">跟读练习语速
              <select class="select-input" data-preference="speechRate">
                ${[0.65, 0.75, 0.8, 0.9, 1].map(rate => `<option value="${rate}" ${Math.abs(Number(state.preferences.speechRate) - rate) < 0.01 ? 'selected' : ''}>${rate}×</option>`).join('')}
              </select>
            </label>
          </section>
          <section class="card setting-group">
            <h3>现场评分设置向导</h3>
            <p>录音先保存在本机；只有你点击评分时，当前录音才发送到 Microsoft Azure 并返回分数。</p>
            <ol class="setup-steps">
              <li><strong>登录微软账号</strong><br>打开 <a href="https://portal.azure.com/" target="_blank" rel="noopener">Azure 门户</a>。已有微软账号直接登录；没有账号按页面提示注册。</li>
              <li><strong>创建语音服务</strong><br>打开 <a href="https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices" target="_blank" rel="noopener">创建语音服务</a>，创建资源组，区域选 <code>eastasia</code>；有免费 F0 档就选 F0，并设置费用提醒。</li>
              <li><strong>复制两项信息</strong><br>部署完成后进入资源页面，打开“密钥和终结点”，复制“密钥1”；区域填 <code>eastasia</code>，不要填完整网址。</li>
              <li><strong>保存并测试</strong><br>把密钥和区域填到下面，点击“保存并测试”。测试成功后再开始评分。</li>
            </ol>
            <div class="voice-status ${speechConfig.key && speechConfig.region && speechConfig.tested ? 'ok' : 'bad'}">
              <strong>${!speechConfig.key || !speechConfig.region ? '尚未配置现场评分' : speechConfig.tested ? '现场评分测试成功' : '已配置但尚未测试'}</strong><br>
              ${speechConfig.tested ? '录音结束后会立即请求在线评分。' : speechConfig.lastError ? escapeHTML(speechConfig.lastError) : '先保存配置，再点击“保存并测试”确认真实可用。'}
            </div>
            <label class="field-label">评分密钥<input class="text-input" id="speechScoreKey" type="password" autocomplete="off" value="${escapeHTML(speechConfig.key)}"></label>
            <label class="field-label">服务区域<input class="text-input" id="speechScoreRegion" autocomplete="off" placeholder="例如 eastasia" value="${escapeHTML(speechConfig.region)}"></label>
            <div class="button-row">
              <button class="btn btn-small" type="button" data-action="save-speech-config">保存配置</button>
              <button class="btn btn-small btn-secondary" type="button" data-action="test-speech-config">保存并测试</button>
            </div>
          </section>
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
                ${[0.9, 0.75, 1, 1.25].map(rate => `<option value="${rate}" ${Math.abs(Number(state.settings.defaultRate) - rate) < 0.01 ? 'selected' : ''}>${rate}×${rate === 0.9 ? ' 默认' : ''}</option>`).join('')}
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
    if (activeSession.phase === 'dictation') meta.textContent = `已重播 ${activeSession.replays} 次。空格会跳到下一格，下一次只重写红色的词。`;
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
      if (activeSession && activeSession.phase === 'listen') {
        if (activeSession.listenStep === 'blind') activeSession.blindHeard = true;
        if (activeSession.listenStep === 'text') activeSession.textHeard = true;
        render();
      }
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

  async function playListeningChunkGroup(groupIndex) {
    if (!activeSession) return;
    const item = currentSessionItem();
    const group = item ? listeningChunkGroups(item)[groupIndex] : null;
    if (!group) return;
    if (isSpeechPlaying) cancelSpeech();
    activeSession.replays += 1;
    try {
      await playAudioFiles(group.indexes.map(index => audioPathFor(item.id, index)), activeSession.rate, 120);
      if (activeSession && currentSessionItem() === item) {
        activeSession.chunksHeard = true;
        if (activeSession.phase === 'listen' && activeSession.listenStep === 'chunks') render();
      }
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function playListeningChunks() {
    if (!activeSession || activeSession.phase !== 'listen' || activeSession.listenStep !== 'chunks') return;
    if (isSpeechPlaying) {
      cancelSpeech();
      return;
    }
    const item = currentSessionItem();
    if (!item) return;
    const groups = listeningChunkGroups(item);
    activeSession.replays += 1;
    try {
      for (let index = 0; index < groups.length; index += 1) {
        if (!activeSession || activeSession.index !== activeSession.items.indexOf(item)) return;
        const paths = groups[index].indexes.map(chunkIndex => audioPathFor(item.id, chunkIndex));
        await playAudioFiles(paths, activeSession.rate, 120);
        if (index < groups.length - 1) await new Promise(resolve => setTimeout(resolve, 400));
      }
      if (activeSession && currentSessionItem() === item) {
        activeSession.chunksHeard = true;
        render();
      }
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
    record.meaningInput = value;
    record.updatedAt = new Date().toISOString();
    queueSave();
  }

  function scoreSentenceMeaning(item, answer) {
    const keywords = Array.isArray(item.keywords) && item.keywords.length
      ? item.keywords
      : [String(item.zh || '').replace(/[，。！？、；：\s]/g, '')].filter(Boolean);
    const normalized = String(answer || '').replace(/[，。！？、；：,.!?;:\s]/g, '');
    const hits = keywords.filter(keyword => normalized.includes(String(keyword).replace(/[，。！？、；：,.!?;:\s]/g, ''))).length;
    return {
      hits,
      total: keywords.length,
      score: keywords.length ? Math.round(hits / keywords.length * 100) : 0
    };
  }

  function submitSentenceScore(event) {
    event.preventDefault();
    const item = currentSentenceItem();
    if (!item) return;
    const input = $('#sentenceMeaningInput');
    const answer = input ? input.value.trim() : '';
    const record = getSentenceRecord(item.id, dateKey());
    const result = scoreSentenceMeaning(item, answer);
    record.meaningInput = answer;
    record.meaningHits = result.hits;
    record.meaningTotal = result.total;
    record.meaningScore = result.score;
    record.meaningCheckedAt = new Date().toISOString();
    record.updatedAt = record.meaningCheckedAt;
    queueSave();
    render();
  }

  function revealSentenceReference() {
    const item = currentSentenceItem();
    if (!item) return;
    const today = dateKey();
    const plan = ensureSentencePlan(today);
    const record = getSentenceRecord(item.id, today);
    if (!plan.startedAt) plan.startedAt = new Date().toISOString();
    record.referenceShown = true;
    record.updatedAt = new Date().toISOString();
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
    record.referenceShown = true;
    if (rating === 'clear') {
      promoteSentenceReview(item);
      if (reviewing) {
        activeSentenceReviewId = '';
        queueSave();
        setView('errors');
        showToast('这句已重做通过，下次复习日期已经更新。', 'success');
        return;
      }
    } else {
      addOrUpdateSentenceError(item, rating, record);
      if (reviewing) {
        activeSentenceReviewId = '';
        queueSave();
        setView('errors');
        showToast('这句已经放回错题，下次还会再出现。', 'success');
        return;
      }
    }
    const completed = finishSentenceTaskIfComplete(today);
    const nextIndex = plan.ids.findIndex((id, index) => {
      if (index <= activeSentenceIndex) return false;
      const candidate = plan.items[id];
      return !(candidate && candidate.selfRating);
    });
    activeSentenceIndex = nextIndex >= 0 ? nextIndex : plan.ids.length;
    queueSave();
    render();
    if (completed) showToast('今日十句完成，对应的句子任务也已经记下。', 'success');
  }

  function focusNextWordInput(index) {
    const inputs = $$('[data-word-input]');
    const next = inputs.find((input, candidateIndex) => candidateIndex > index && !input.readOnly);
    if (next) {
      next.focus();
      next.select();
    }
  }

  function updateWordInput(input) {
    if (!activeSession) return;
    const index = Number(input.dataset.wordIndex);
    const item = currentSessionItem();
    const token = item ? wordTokens(item)[index] : null;
    if (!token) return;
    const value = input.value;
    activeSession.wordInputs[index] = value;
    const overLimit = value.length > token.target.length;
    activeSession.wordOverLimit[index] = overLimit;
    input.classList.toggle('over-limit', overLimit);
    const mirror = input.parentElement ? input.parentElement.querySelector('.word-mirror') : null;
    if (mirror) {
      mirror.children[0].textContent = value.slice(0, token.target.length);
      mirror.children[1].textContent = value.slice(token.target.length);
    }
    if (value && normalizeWord(value) === token.target) setTimeout(() => focusNextWordInput(index), 0);
  }

  function handleWordKeydown(event) {
    if (!event.target.matches('[data-word-input]') || event.key !== ' ') return;
    event.preventDefault();
    const index = Number(event.target.dataset.wordIndex);
    updateWordInput(event.target);
    focusNextWordInput(index);
  }

  function submitDictation(event) {
    event.preventDefault();
    if (!activeSession || activeSession.phase !== 'dictation' || activeSession.wordPassed) return;
    const session = activeSession;
    const item = currentSessionItem();
    const tokens = wordTokens(item);
    session.wordInputs = tokens.map((token, index) => {
      const input = $('[data-word-input][data-word-index="' + index + '"]');
      return input ? input.value : (session.wordInputs[index] || '');
    });
    session.dictationChecks = (session.dictationChecks || 0) + 1;
    session.wordResults = tokens.map((token, index) => {
      if (session.wordResults[index] === 'correct') return 'correct';
      const value = session.wordInputs[index] || '';
      const correct = Boolean(value) && normalizeWord(value) === token.target && value.length <= token.target.length;
      recordWordCheck(item, token.target, correct);
      return correct ? 'correct' : 'wrong';
    });
    session.wordOverLimit = tokens.map((token, index) => String(session.wordInputs[index] || '').length > token.target.length);
    session.wrongWords = tokens.filter((token, index) => session.wordResults[index] === 'wrong').map(token => token.target);
    const allCorrect = session.wordResults.every(result => result === 'correct');
    const userText = session.wordInputs.join(' ').trim();
    recordWordDictationAttempt(item, allCorrect, userText, session.replays);
    if (allCorrect) {
      session.wordPassed = true;
      pushCurrentResult('clear');
      queueSave();
      render();
      setTimeout(() => {
        if (activeSession === session && session.index === session.items.indexOf(item)) nextItem();
      }, 900);
      return;
    }
    queueSave();
    render();
    const wrongCount = session.wordResults.filter(result => result === 'wrong').length;
    showToast('还有 ' + wrongCount + ' 个词要重写，绿色的已经锁定。', 'error');
    setTimeout(() => {
      const firstWrong = $('.word-input.wrong:not([readonly])');
      if (firstWrong) {
        firstWrong.focus();
        firstWrong.select();
      }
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
    const dictationCorrect = activeSession.mode === 'placement'
      ? true
      : Boolean(activeSession.wordResults && activeSession.wordResults.length && activeSession.wordResults.every(result => result === 'correct'));
    const choiceCorrect = activeSession.mode === 'placement' ? Boolean(activeSession.choiceCorrect) : true;
    const correct = activeSession.mode === 'placement' ? choiceCorrect : dictationCorrect;
    const result = {
      itemId: item.id,
      level: item.level,
      unitId: item.unitId,
      choiceCorrect,
      dictationCorrect,
      correct,
      replays: activeSession.replays,
      selfRating,
      userAnswer: (activeSession.wordInputs || []).join(' ').trim() || activeSession.dictationInput || ''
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

  function openEditError(source, id) {
    const error = source === 'word' ? state.wordErrors[id]
      : source === 'sentence' ? state.sentenceErrors[id]
        : state.errors[id];
    if (!error) return;
    const isWord = source === 'word';
    const body = isWord
      ? `
        <div class="card-body" style="padding:0">
          <label class="field-label">单词<input class="text-input" id="editErrorWord" value="${escapeHTML(error.word || '')}"></label>
          <label class="field-label">来自哪句话<textarea class="text-area" id="editErrorContext" style="min-height:90px">${escapeHTML(error.context || '')}</textarea></label>
          <label class="field-label">中文提示<input class="text-input" id="editErrorZh" value="${escapeHTML(error.zh || '')}"></label>
        </div>`
      : `
        <div class="card-body" style="padding:0">
          <label class="field-label">英文<textarea class="text-area" id="editErrorEn" style="min-height:100px">${escapeHTML(error.en || '')}</textarea></label>
          <label class="field-label">中文<input class="text-input" id="editErrorZh" value="${escapeHTML(error.zh || '')}"></label>
        </div>`;
    openModal('编辑错题', body,
      `<button class="btn btn-secondary" type="button" data-action="close-modal">取消</button><button class="btn" type="button" data-action="save-edit-error" data-source="${source}" data-id="${escapeHTML(id)}">保存修改</button>`);
  }

  function saveEditedError(source, id) {
    const isWord = source === 'word';
    const error = isWord ? state.wordErrors[id]
      : source === 'sentence' ? state.sentenceErrors[id]
        : state.errors[id];
    if (!error) return;
    if (isWord) {
      const wordInput = $('#editErrorWord');
      const contextInput = $('#editErrorContext');
      const zhInput = $('#editErrorZh');
      if (wordInput && wordInput.value.trim()) {
        error.word = wordInput.value.trim();
        error.en = error.word;
      }
      if (contextInput) error.context = contextInput.value.trim();
      if (zhInput) error.zh = zhInput.value.trim();
    } else {
      const enInput = $('#editErrorEn');
      const zhInput = $('#editErrorZh');
      if (enInput) error.en = enInput.value.trim();
      if (zhInput) error.zh = zhInput.value.trim();
    }
    error.lastEdited = new Date().toISOString();
    if (isWord) {
      const newKey = normalizeWord(error.word);
      if (newKey && newKey !== id) {
        state.wordErrors[newKey] = Object.assign({}, state.wordErrors[newKey] || {}, error, { id: newKey });
        delete state.wordErrors[id];
      }
    }
    queueSave();
    closeModal();
    render();
    showToast('错题内容已修改。', 'success');
  }

  function importWordbookText(text) {
    const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    let added = 0;
    let merged = 0;
    lines.forEach(line => {
      const match = line.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/);
      if (!match) return;
      const raw = match[0].replace(/[’]/g, "'");
      const key = wordLookupKey(raw);
      const rest = line.replace(match[0], '').replace(/^[,，\t;；:\s]+/, '').trim();
      if (state.wordbook[key]) {
        merged += 1;
        if (!state.wordbook[key].note && rest) state.wordbook[key].note = '导入释义：' + rest;
      } else {
        state.wordbook[key] = {
          word: raw, status: 'learning', note: rest ? '导入释义：' + rest : '',
          source: 'wordbook-import', firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString()
        };
        added += 1;
      }
    });
    queueSave();
    return { added, merged };
  }

  function saveStudyNote() {
    const item = currentStudyItem();
    if (!item) return;
    const note = $('#studyNote');
    const tags = $('#studyTags');
    saveAnnotation(item.key, {
      note: note ? note.value.trim() : '',
      tags: tags ? tags.value.split(/[,，]/).map(value => value.trim()).filter(Boolean) : []
    });
    showToast('句子笔记已经保存。', 'success');
  }

  function importPhrasesFromText(text) {
    let count = 0;
    const trimmed = String(text || '').trim();
    if (trimmed.startsWith('[')) {
      try {
        const items = JSON.parse(trimmed);
        items.forEach(item => {
          const phrase = String(item.en || item.phrase || '').trim();
          const key = normalizeWord(phrase);
          if (!key) return;
          state.phrases.custom[key] = {
            id: key, en: phrase, zh: String(item.zh || item.translation || ''),
            scene: String(item.scene || '导入短语'), source: 'custom', createdAt: new Date().toISOString()
          };
          count += 1;
        });
        queueSave();
        return count;
      } catch (_) {}
    }
    String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).forEach(line => {
      const parts = line.split(/[,，\t;；]/).map(value => value.trim());
      const phrase = parts.shift() || '';
      const key = normalizeWord(phrase);
      if (!key) return;
      state.phrases.custom[key] = {
        id: key, en: phrase, zh: parts.join('，'), scene: '我的短语',
        source: 'custom', createdAt: new Date().toISOString()
      };
      count += 1;
    });
    queueSave();
    return count;
  }

  function exportPhrases(format) {
    const phrases = allPhrases();
    if (format === 'csv') {
      const csv = ['English,Chinese,Scene', ...phrases.map(item => [item.en, item.zh, item.scene || ''].map(value => '"' + String(value || '').replace(/"/g, '""') + '"').join(','))].join('\n');
      downloadBlob('英语短语库.csv', csv, 'text/csv');
    } else {
      downloadBlob('英语短语库.json', JSON.stringify(phrases, null, 2), 'application/json');
    }
  }

  async function handleAction(action, target, event) {
    if (!action) return;
    if (action === 'close-modal') {
      if (target.classList.contains('modal-backdrop') && event.target.closest('[data-modal-panel]') && !event.target.closest('.modal-close')) return;
      closeModal();
      return;
    }
    if (action === 'toggle-task') { toggleTask(target.dataset.date, target.dataset.task); return; }
    if (action === 'home-continue') { setView('study'); return; }
    if (action === 'go-home') {
      cancelSpeech();
      if (history.state && history.state.app && history.state.view !== 'today') history.back();
      else setView('today', { replace: true });
      return;
    }
    if (action === 'open-task') { closeModal(); setView(target.dataset.target || 'today'); return; }
    if (action === 'lookup-word') { await openWordCard(target.dataset.word || ''); return; }
    if (action === 'play-word-audio') { await playWordAudio(target.dataset.word || '', target.dataset.url || ''); return; }
    if (action === 'play-example-audio') {
      const item = getItem(target.dataset.item || '');
      if (item) {
        try { await playAudioFiles([audioPathFor(item.id)], Number(state.settings.defaultRate) || 0.9); } catch (error) { showToast(error.message, 'error'); }
      }
      return;
    }
    if (action === 'save-word-status') {
      const key = wordLookupKey(target.dataset.word || '');
      if (key) {
        const note = target.dataset.noteId ? $('#' + target.dataset.noteId) : null;
        state.wordbook[key] = Object.assign({}, state.wordbook[key] || { word: target.dataset.word, source: 'lookup' }, {
          word: target.dataset.word, status: target.dataset.status,
          note: note ? note.value.trim() : (state.wordbook[key] && state.wordbook[key].note) || '',
          lastSeen: new Date().toISOString()
        });
        queueSave();
        showToast('单词状态已经保存。', 'success');
        closeModal();
      }
      return;
    }
    if (action === 'open-more') {
      activeMoreView = target.dataset.more || 'home';
      if (activeMoreView === 'player') {
        playerState.source = state.playerSaved.source || 'all';
        playerState.rate = Number(state.playerSaved.rate) || 0.9;
        playerState.loop = Boolean(state.playerSaved.loop);
        playerState.hideZh = Boolean(state.playerSaved.hideZh);
        playerState.hideEn = Boolean(state.playerSaved.hideEn);
        playerState.items = playerQueueItems(playerState.source);
        playerState.index = 0;
      }
      setView('more');
      return;
    }
    if (action === 'more-home') {
      if (history.state && history.state.app && history.state.more && history.state.more !== 'home') history.back();
      else { activeMoreView = 'home'; render(); }
      return;
    }
    if (action === 'import-wordbook') {
      const input = $('#wordbookImport');
      const result = importWordbookText(input ? input.value : '');
      render();
      showToast(`新增 ${result.added} 个词，合并 ${result.merged} 个重复词。`, 'success');
      return;
    }
    if (action === 'search-more') {
      const input = $('#moreSearchInput');
      moreSearch = input ? input.value.trim() : moreSearch;
      render();
      return;
    }
    if (action === 'filter-vocabulary') { vocabularyDeckFilter = target.dataset.filter || 'all'; render(); return; }
    if (action === 'quick-filter') { searchFilter = target.dataset.filter || ''; render(); return; }
    if (action === 'open-study-item') {
      state.studyResume.itemId = target.dataset.item || '';
      state.studyResume.draft = '';
      state.studyResume.revealed = false;
      activeView = 'study';
      setView('study');
      return;
    }
    if (action === 'import-phrases') {
      const input = $('#phraseImport');
      const count = importPhrasesFromText(input ? input.value : '');
      render();
      showToast(`已导入 ${count} 条短语。`, 'success');
      return;
    }
    if (action === 'export-phrases-json') { exportPhrases('json'); return; }
    if (action === 'export-phrases-csv') { exportPhrases('csv'); return; }
    if (action === 'player-source') {
      stopPlayer();
      playerState.source = target.dataset.source || 'all';
      playerState.items = playerQueueItems(playerState.source);
      playerState.index = 0;
      playerState.pass = 0;
      state.playerSaved.source = playerState.source;
      queueSave();
      render();
      return;
    }
    if (action === 'player-play') { playPlayerQueue(); return; }
    if (action === 'player-stop') { stopPlayer(); return; }
    if (action === 'player-prev') { stopPlayer(); playerState.index = Math.max(0, playerState.index - 1); render(); return; }
    if (action === 'player-next') { stopPlayer(); playerState.index = Math.min(Math.max(0, playerState.items.length - 1), playerState.index + 1); render(); return; }
    if (action === 'player-loop') { playerState.loop = !playerState.loop; state.playerSaved.loop = playerState.loop; queueSave(); render(); return; }
    if (action === 'player-toggle-zh') { playerState.hideZh = !playerState.hideZh; state.playerSaved.hideZh = playerState.hideZh; queueSave(); render(); return; }
    if (action === 'player-toggle-en') { playerState.hideEn = !playerState.hideEn; state.playerSaved.hideEn = playerState.hideEn; queueSave(); render(); return; }
    if (action === 'player-rate') { playerState.rate = Number(target.dataset.rate) || 0.9; state.playerSaved.rate = playerState.rate; queueSave(); render(); return; }
    if (action === 'set-study-task') {
      studyTask = target.dataset.task || 'meaning';
      state.studyResume.task = studyTask;
      state.studyResume.draft = '';
      state.studyResume.revealed = false;
      queueSave();
      render();
      return;
    }
    if (action === 'toggle-study-more') { studyMoreOpen = !studyMoreOpen; render(); return; }
    if (action === 'toggle-study-lookup') { studyLookupMode = !studyLookupMode; render(); return; }
    if (action === 'rate-study-card') { rateStudyCard(target.dataset.rating || 'unknown'); return; }
    if (action === 'study-reveal') {
      saveStudyResume({ revealed: !state.studyResume.revealed });
      render();
      return;
    }
    if (action === 'study-score-meaning') {
      const item = currentStudyItem();
      const input = $('#studyDraft');
      if (item && input) {
        const result = scoreSentenceMeaning(item, input.value);
        saveStudyResume({ draft: input.value, meaningScore: result.score });
        render();
      }
      return;
    }
    if (action === 'study-play-full') { playStudyFull(); return; }
    if (action === 'study-play-sentence') {
      audioUnlocked = true;
      studyPlayBlocked = false;
      playStudyFull(true);
      return;
    }
    if (action === 'study-toggle-loop') { studyLoop = !studyLoop; render(); return; }
    if (action === 'study-toggle-en') { saveStudyResume({ hideEn: !state.studyResume.hideEn }); render(); return; }
    if (action === 'study-toggle-zh') { saveStudyResume({ hideZh: !state.studyResume.hideZh }); render(); return; }
    if (action === 'study-play-chunk') { playStudyChunk(Number(target.dataset.group)); return; }
    if (action === 'start-study-dictation') { startStudyDictation(); return; }
    if (action === 'speech-toggle') { startSpeechAttempt(); return; }
    if (action === 'retry-online-score') { startOnlineSpeechAssessment(speechAttempt); return; }
    if (action === 'save-speech-config' || action === 'test-speech-config') {
      const keyInput = $('#speechScoreKey');
      const regionInput = $('#speechScoreRegion');
      const key = keyInput ? keyInput.value.trim() : '';
      const region = regionInput ? regionInput.value.trim().toLowerCase() : '';
      if (!key || !/^[a-z0-9-]+$/.test(region)) {
        showToast('请填写评分密钥和正确的服务区域。', 'error');
        return;
      }
      if (action === 'save-speech-config') {
        saveOnlineSpeechConfig(key, region, { tested: false, lastError: '' });
        render();
        showToast('配置已保存。请再点击“保存并测试”确认真实可用。', 'success');
        return;
      }
      saveOnlineSpeechConfig(key, region, { tested: false, lastError: '' });
      showToast('正在连接评分服务进行测试…', '');
      try {
        await probeOnlineSpeechConfig({ key, region });
        saveOnlineSpeechConfig(key, region, { tested: true, lastTest: new Date().toISOString(), lastError: '' });
        showToast('评分服务测试成功，现场评分已经可用。', 'success');
      } catch (error) {
        saveOnlineSpeechConfig(key, region, { tested: false, lastError: error.message || '评分服务测试失败。' });
        showToast(error.message || '评分服务测试失败。', 'error');
      }
      render();
      return;
    }
    if (action === 'set-speech-rate') { state.preferences.speechRate = Number(target.dataset.rate) || 0.8; queueSave(); render(); return; }
    if (action === 'study-prev') { moveStudy(-1); return; }
    if (action === 'study-next') { moveStudy(1); return; }
    if (action === 'study-favorite') {
      const item = currentStudyItem();
      if (item) saveAnnotation(item.key, { favorite: !getAnnotation(item.key).favorite });
      render();
      return;
    }
    if (action === 'add-study-review') {
      const item = currentStudyItem();
      if (item) {
        ensureReviewCard(item, studyTask, item.source);
        queueSave();
        showToast('已经加入“' + (enabledStudyTasks().find(task => task.key === studyTask) || { label: '理解' }).label + '”复习。', 'success');
      }
      return;
    }
    if (action === 'study-save-note') { saveStudyNote(); render(); return; }
    if (action === 'flip-review') { reviewFlipped = true; render(); return; }
    if (action === 'export-review-list') {
      const lines = ['# 今天要复习的句子', ''];
      dueReviewCards().forEach((card, index) => {
        const item = findUnifiedSentence(card.itemId);
        if (item) lines.push(`${index + 1}. ${item.en}`, `   提示：${item.zh}`, '');
      });
      copyText(lines.join('\n'), '今日复习清单已复制，可以离线查看。');
      return;
    }
    if (action === 'rate-review') {
      const rating = target.dataset.rating || 'unknown';
      if (activeReviewKey) {
        rateReviewCard(activeReviewKey, rating);
        reviewSessionKeys = reviewSessionKeys.filter(key => key !== activeReviewKey);
        if (rating === 'unknown') reviewSessionKeys.push(activeReviewKey);
        activeReviewKey = '';
        reviewFlipped = false;
        render();
      }
      return;
    }
    if (action === 'import-reading') {
      const titleInput = $('#readingTitle');
      const textInput = $('#readingText');
      const text = textInput ? textInput.value.trim() : '';
      if (!text) { showToast('先粘贴一篇英语短文。', 'error'); return; }
      const id = randomId('reading');
      const sentences = readingSentences(text);
      state.readings[id] = { id, title: titleInput && titleInput.value.trim() || '未命名文章', text, sentences, note: '', createdAt: new Date().toISOString(), completedAt: '' };
      activeReadingId = id;
      queueSave();
      render();
      if (window.history) history.pushState({ app: true, view: 'reading', more: activeMoreView, reading: id }, '');
      return;
    }
    if (action === 'open-reading') {
      activeReadingId = target.dataset.id || '';
      render();
      if (window.history) history.pushState({ app: true, view: 'reading', more: activeMoreView, reading: activeReadingId }, '');
      return;
    }
    if (action === 'close-reading') {
      if (history.state && history.state.app && history.state.reading) history.back();
      else { activeReadingId = ''; render(); }
      return;
    }
    if (action === 'mark-reading-hard') {
      const key = 'reading:' + target.dataset.reading + ':' + target.dataset.index;
      saveAnnotation(key, { favorite: !getAnnotation(key).favorite, difficulty: getAnnotation(key).favorite ? 'medium' : 'hard' });
      render();
      return;
    }
    if (action === 'save-reading-note') {
      const reading = activeReadingId ? state.readings[activeReadingId] : null;
      const input = $('#readingNote');
      if (reading && input) { reading.note = input.value.trim(); reading.updatedAt = new Date().toISOString(); queueSave(); showToast('阅读笔记已经保存。', 'success'); }
      return;
    }
    if (action === 'complete-reading') {
      const reading = activeReadingId ? state.readings[activeReadingId] : null;
      if (reading) { reading.completedAt = new Date().toISOString(); queueSave(); render(); showToast('这篇文章已经标记完成。', 'success'); }
      return;
    }
    if (action === 'toggle-plan') { planExpanded = !planExpanded; render(); return; }
    if (action === 'select-level') { activeLevel = target.dataset.level; render(); return; }
    if (action === 'start-placement') { startPlacementSession(); return; }
    if (action === 'start-unit') { startSession(target.dataset.unit, 'unit'); return; }
    if (action === 'start-due-review') { startReviewSession(); return; }
    if (action === 'play-level-example') {
      const level = getLevel(activeLevel);
      if (level) {
        try { await playAudioFiles([audioPathFor(level.units[0].items[0].id)], Number(state.settings.defaultRate) || 0.9); } catch (error) { showToast(error.message, 'error'); }
      }
      return;
    }
    if (action === 'play-current') { playCurrentItem(); return; }
    if (action === 'stop-speech' || action === 'play-error') { if (action === 'stop-speech') { cancelSpeech(); return; } if (isSpeechPlaying) { cancelSpeech(); return; } playItemById(target.dataset.item); return; }
    if (action === 'play-chunk') { playSingleChunk(Number(target.dataset.chunk)); return; }
    if (action === 'play-listening-chunk') { playListeningChunkGroup(Number(target.dataset.group)); return; }
    if (action === 'play-listening-chunks') { playListeningChunks(); return; }
    if (action === 'set-rate') {
      if (!activeSession) return;
      const rate = Number(target.dataset.rate) || 0.9;
      cancelSpeech();
      activeSession.rate = rate;
      state.settings.defaultRate = rate;
      queueSave();
      render();
      return;
    }
    if (action === 'set-display') { if (!activeSession) return; activeSession.displayMode = target.dataset.display || 'both'; render(); return; }
    if (action === 'answer-choice') { answerChoice(Number(target.dataset.option)); return; }
    if (action === 'show-sentence-reference') { revealSentenceReference(); return; }
    if (action === 'rate-sentence') { rateSentence(target.dataset.rating || 'fuzzy'); return; }
    if (action === 'extend-sentence-plan') {
      appendSentenceInstances(dateKey(), 5);
      prepareSentenceView();
      queueSave();
      render();
      return;
    }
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
    if (action === 'to-listen-text') {
      if (!activeSession || !activeSession.blindHeard) return;
      activeSession.listenStep = 'text';
      activeSession.textHeard = false;
      render();
      playCurrentItem();
      return;
    }
    if (action === 'to-listen-chunks') {
      if (!activeSession || !activeSession.textHeard) return;
      activeSession.listenStep = 'chunks';
      activeSession.chunksHeard = false;
      render();
      playListeningChunks();
      return;
    }
    if (action === 'to-dictation') {
      if (!activeSession) return;
      if (activeSession.phase === 'listen' && !activeSession.chunksHeard) {
        showToast('先听一遍词块，再开始听写。', 'error');
        return;
      }
      activeSession.phase = 'dictation';
      render();
      setTimeout(() => {
        const first = $('[data-word-input]');
        if (first) first.focus();
      }, 0);
      return;
    }
    if (action === 'reveal-current') { revealCurrentAnswer(); return; }
    if (action === 'to-shadow') { if (!activeSession) return; activeSession.phase = 'shadow'; activeSession.revealed = true; render(); return; }
    if (action === 'self-rate') { selfRateCurrent(target.dataset.rating); return; }
    if (action === 'next-item') { pushCurrentResult(''); nextItem(); return; }
    if (action === 'exit-session') {
      cancelSpeech();
      const returnView = activeSession && activeSession.returnView ? activeSession.returnView : 'listening';
      activeSession = null;
      if (state.placement.pending) state.placement.pending = null;
      queueSave();
      setView(returnView);
      return;
    }
    if (action === 'return-listening') {
      const returnView = activeSession && activeSession.returnView ? activeSession.returnView : 'listening';
      activeSession = null;
      setView(returnView);
      return;
    }
    if (action === 'retry-unit') { activeSession = null; startSession(target.dataset.unit, 'unit'); return; }
    if (action === 'filter-errors') { errorFilter = target.dataset.filter; render(); return; }
    if (action === 'edit-error') { openEditError(target.dataset.source, target.dataset.id); return; }
    if (action === 'save-edit-error') { saveEditedError(target.dataset.source, target.dataset.id); return; }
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
        activeSession.phase = 'dictation';
        const tokens = wordTokens(item);
        activeSession.wordInputs = tokens.map(token => token.target);
        activeSession.wordResults = tokens.map(() => 'correct');
        recordWordDictationAttempt(item, true, item.en, 0);
        pushCurrentResult('clear');
        activeSession.index += 1;
        if (activeSession.index >= activeSession.items.length) finishSession();
        else prepareSessionItem();
      }
      assert(state.unitProgress['L1-U1'] && state.unitProgress['L1-U1'].passed, '单元未标记为通过');
      assert(state.sessions.length >= 1, '未写入 session');
      return `准确率 ${state.unitProgress['L1-U1'].bestAccuracy}% · ${unit.items.length} 项`;
    });

    await record('听力按裸听、看文本、逐词块、听写固定顺序进行', async () => {
      startSession('L1-U1', 'unit');
      const item = currentSessionItem();
      assert(activeSession.phase === 'listen' && activeSession.listenStep === 'blind', '没有先裸听');
      let html = renderExercise();
      assert(html.includes('第 1 步 · 先听整句'), '缺少裸听步骤');
      activeSession.blindHeard = true;
      activeSession.listenStep = 'text';
      html = renderExercise();
      assert(html.includes('第 2 步 · 看着英文再听一遍'), '缺少看文本听');
      activeSession.textHeard = true;
      activeSession.listenStep = 'chunks';
      html = renderExercise();
      assert(html.includes('第 3 步 · 逐词块听'), '缺少逐词块听');
      assert(!html.includes('data-action="to-dictation" disabled'), '词块后的下一步仍被禁用');
      activeSession.chunksHeard = true;
      activeSession.phase = 'dictation';
      activeSession.wordInputs = wordTokens(item).map(() => '');
      activeSession.wordResults = wordTokens(item).map(() => null);
      html = renderExercise();
      assert(html.includes('第 4 步 · 每词听写'), '缺少逐词听写');
      assert((html.match(/data-word-input/g) || []).length === wordTokens(item).length, '听写格数量不对');
      return `${item.id} · 四步顺序正确`;
    });

    await record('听力默认 0.9 倍并记住上次语速', async () => {
      state.settings.defaultRate = 0.9;
      startSession('L1-U1', 'unit');
      assert(Math.abs(activeSession.rate - 0.9) < 0.01, `默认语速为 ${activeSession.rate}`);
      await handleAction('set-rate', { dataset: { rate: '1.25' } }, {});
      assert(Math.abs(state.settings.defaultRate - 1.25) < 0.01, '语速选择没有保存');
      activeSession = null;
      startSession('L1-U1', 'unit');
      assert(Math.abs(activeSession.rate - 1.25) < 0.01, '重新进入后没有沿用上次语速');
      return '默认 0.9 · 切到 1.25 后记住';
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

    await record('每日至少十句从易到难且固定不变', async () => {
      state.sentenceDays = {};
      state.sentenceAdaptive = { level: 1, lastPlanDate: '', lastAccuracy: null, lastAdjustment: '' };
      const key = '2030-01-08';
      const first = ensureSentencePlan(key);
      const ids = first.ids.slice();
      assert(ids.length === 10, `句子数量 ${ids.length}`);
      assert(new Set(ids).size === 10, '当日十句存在重复');
      const stages = ids.map(id => resolveSentenceItem(id).stage);
      assert(stages.every((stage, index) => index === 0 || stage >= stages[index - 1]), '句子没有从易到难排列');
      const second = ensureSentencePlan(key);
      assert(second.ids.join(',') === ids.join(','), '重复打开后题目发生变化');
      appendSentenceInstances(key, 5, second);
      assert(second.ids.length === 15, '超过十句后不能继续增加');
      const item = resolveSentenceItem(ids[0]);
      const record = { meaningInput: '我只想到一部分' };
      addOrUpdateSentenceError(item, 'unclear', record);
      const errorKey = sentenceErrorKey(item);
      assert(state.sentenceErrors[errorKey], '句子问题未进入统一错题');
      assert(state.sentenceErrors[errorKey].nextDue === addDays(dateKey(), 1), '句子问题未排到次日');
      assert(getSentenceErrors(addDays(dateKey(), 1)).some(error => error.id === errorKey), '到期句子问题没有出现');
      promoteSentenceReview(item);
      assert(state.sentenceErrors[errorKey].nextDue === addDays(dateKey(), 3), '句子重做通过后未推进复习');
      return `${ids.length} 句 → ${second.ids.length} 句 · 难度 ${stages.join(',')}`;
    });

    await record('十句全部练完后完成对应任务并保留已有用时', async () => {
      const key = '2030-01-08';
      const plan = ensureSentencePlan(key);
      plan.ids.forEach(id => {
        plan.items[id] = Object.assign({}, plan.items[id] || {}, { selfRating: 'clear' });
      });
      plan.completedAt = '';
      const day = getTaskDay(key);
      const sentenceTask = tasksForMode(getModeForDate(key)).find(task => task.action === 'sentences');
      day.tasks[sentenceTask.id] = { done: false, actualMinutes: 23 };
      const completed = finishSentenceTaskIfComplete(key);
      assert(completed, '十句完成后未返回完成状态');
      assert(day.tasks[sentenceTask.id].done, '对应句子任务未标记完成');
      assert(day.tasks[sentenceTask.id].actualMinutes === 23, '已有实际用时被覆盖');
      const progress = sentencePlanProgress(key);
      assert(progress.done === 15 && progress.total === 10, `超过十句的计数异常：${progress.done}/${progress.total}`);
      return `完成 ${progress.done}/${progress.total} · 保留 23 分钟`;
    });

    await record('每日句子先隐藏中文并可计算关键词命中率', async () => {
      const today = dateKey();
      state.sentenceDays = {};
      state.sentenceAdaptive = { level: 1, lastPlanDate: '', lastAccuracy: null, lastAdjustment: '先从短句开始。' };
      const plan = ensureSentencePlan(today);
      activeSentenceReviewId = '';
      activeSentenceIndex = 0;
      const item = resolveSentenceItem(plan.ids[0]);
      let html = renderSentences();
      assert(html.includes(item.en), '没有显示英文句子');
      assert(!html.includes(item.zh), '点开中文前就暴露了中文答案');
      assert(html.includes('看中文'), '缺少看中文按钮');
      const meaning = scoreSentenceMeaning(item, item.zh);
      assert(meaning.score === 100, `关键词命中率异常：${meaning.score}`);
      getSentenceRecord(item.id).referenceShown = true;
      html = renderSentences();
      assert(html.includes(item.zh), '点开中文后没有显示对照');
      return `${item.en} → 关键词 ${meaning.hits}/${meaning.total}`;
    });

    await record('每日句子按最近表现升半档或降一档', async () => {
      const makeDay = (rating) => ({
        ids: Array.from({ length: 10 }, (_, index) => 'mock-' + index),
        items: Object.fromEntries(Array.from({ length: 10 }, (_, index) => ['mock-' + index, { selfRating: rating }]))
      });
      state.sentenceDays = { '2031-01-06': makeDay('clear') };
      state.sentenceAdaptive = { level: 1, lastPlanDate: '', lastAccuracy: null, lastAdjustment: '' };
      let adaptive = ensureSentenceAdaptive('2031-01-07');
      assert(adaptive.level === 1.5, `高正确率没有升半档：${adaptive.level}`);
      assert(adaptive.lastAdjustment.includes('往上调了半档'), '升级说明不清楚');
      state.sentenceDays = { '2031-01-07': makeDay('fuzzy') };
      state.sentenceAdaptive = { level: 3, lastPlanDate: '', lastAccuracy: null, lastAdjustment: '' };
      adaptive = ensureSentenceAdaptive('2031-01-08');
      assert(adaptive.level === 2, `低正确率没有降一档：${adaptive.level}`);
      assert(adaptive.lastAdjustment.includes('降一档'), '降级说明不清楚');
      return '80% 以上升半档 · 60% 以下降一档';
    });

    await record('听写错词两次仍错才进入复习且两次写对移出', async () => {
      state.wordErrors = {};
      const item = getItem('L1-U1-01');
      recordWordCheck(item, 'travel', false);
      assert(state.wordErrors.travel && state.wordErrors.travel.misses === 1, '第一次错词没有留在错词表');
      assert(!state.wordErrors.travel.inNotebook, '第一次写错就过早进入错题本');
      recordWordCheck(item, 'travel', false);
      assert(state.wordErrors.travel.inNotebook, '第二次仍错没有进入错题本');
      assert(state.wordErrors.travel.nextDue === addDays(dateKey(), 1), '错词没有排到次日复习');
      recordWordCheck(item, 'travel', true);
      assert(state.wordErrors.travel && state.wordErrors.travel.correctStreak === 1, '第一次写对不应立刻移出');
      recordWordCheck(item, 'travel', true);
      assert(!state.wordErrors.travel, '连续两次写对后没有移出错词表');
      return '错一次留在错词表 · 连续错两次进复习 · 连续对两次移出';
    });

    await record('每词一格、正确锁定、错误保留并显示正确拼写', async () => {
      state.wordErrors = {};
      startSession('L3-U1', 'unit');
      const item = currentSessionItem();
      const tokens = wordTokens(item);
      activeSession.phase = 'dictation';
      activeSession.wordInputs = tokens.map((token, index) => index === 0 ? token.target : (index === 1 ? 'wrong' : token.target + 'x'));
      activeSession.wordResults = tokens.map((result, index) => index === 0 ? 'correct' : 'wrong');
      activeSession.wordOverLimit = tokens.map((token, index) => index > 1);
      const html = renderExercise();
      assert((html.match(/data-word-input/g) || []).length === tokens.length, '单词格数量与句子不一致');
      assert(html.includes('readonly'), '正确单词没有锁定');
      assert(html.includes('word-correction') && html.includes(tokens[1].target), '错误格下没有显示正确拼写');
      assert(html.includes('over-limit') && html.includes('word-overflow'), '超长字符没有立即标红');
      return `${tokens.length} 个独立词格 · 绿格锁定 · 红格保留`;
    });

    await record('空格跳格、超长标红、二次只改红格并自动通过', async () => {
      state.wordErrors = {};
      startSession('L3-U1', 'unit');
      const item = currentSessionItem();
      const tokens = wordTokens(item);
      activeSession.phase = 'dictation';
      render();
      const firstInput = $('[data-word-input][data-word-index="0"]');
      firstInput.value = tokens[0].target + 'x';
      updateWordInput(firstInput);
      assert(firstInput.classList.contains('over-limit'), '超长输入没有立即变红');
      assert(firstInput.parentElement.querySelector('.word-overflow').textContent === 'x', '多余字符没有单独标红');
      focusNextWordInput(0);
      assert(document.activeElement && document.activeElement.dataset.wordIndex === '1', '没有跳到下一格');
      tokens.forEach((token, index) => {
        const input = $('[data-word-input][data-word-index="' + index + '"]');
        input.value = index === 0 ? 'wrong' : token.target;
      });
      submitDictation({ preventDefault() {} });
      assert(activeSession.wordResults[0] === 'wrong', '错词没有标红');
      assert(activeSession.wordResults.slice(1).every(result => result === 'correct'), '正确词没有标绿');
      assert($('[data-word-input][data-word-index="1"]').readOnly, '正确词没有锁定');
      assert($('[data-word-input][data-word-index="0"]').value === 'wrong', '错词内容没有保留');
      assert($('[data-word-input][data-word-index="0"]').parentElement.querySelector('.word-correction').textContent === tokens[0].target, '没有显示正确拼写');
      const wrongInput = $('[data-word-input][data-word-index="0"]');
      wrongInput.value = tokens[0].target;
      updateWordInput(wrongInput);
      submitDictation({ preventDefault() {} });
      assert(activeSession.wordPassed, '全部写对后没有显示本句通过');
      assert(document.body.textContent.includes('本句通过'), '页面没有显示本句通过');
      const passedSession = activeSession;
      await new Promise(resolve => setTimeout(resolve, 1050));
      assert(activeSession === passedSession && passedSession.index === 1, '本句通过后没有自动进入下一句');
      activeSession = null;
      state.wordErrors = {};
      return '空格跳格 · 超长标红 · 绿格锁定 · 红格覆盖 · 自动通过';
    });

    await record('错题和错词内容可以手动编辑', async () => {
      state.wordErrors.editword = {
        id: 'editword', source: 'word', word: 'editword', en: 'editword',
        zh: '', context: 'Old context', misses: 1, correctStreak: 0,
        inNotebook: false, status: 'wrong', firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString()
      };
      openEditError('word', 'editword');
      $('#editErrorWord').value = 'corrected';
      $('#editErrorContext').value = 'A new sentence.';
      $('#editErrorZh').value = '一个新的句子。';
      saveEditedError('word', 'editword');
      assert(state.wordErrors.corrected.word === 'corrected', '错词内容没有修改');
      assert(state.wordErrors.corrected.context === 'A new sentence.', '错词原句没有修改');
      delete state.wordErrors.editword;
      delete state.wordErrors.corrected;
      return '单词、原句和中文提示均可编辑';
    });

    await record('单句任务开关可以自由组合并跳过未开启任务', async () => {
      state.preferences.tasks = { meaning: true, translation: false, listening: true, dictation: false, speaking: false };
      const enabled = enabledStudyTasks().map(task => task.key).join(',');
      assert(enabled === 'meaning,listening', `任务开关异常：${enabled}`);
      studyTask = 'meaning';
      studyMoreOpen = false;
      state.studyResume.itemId = '';
      state.studyResume.revealed = false;
      const html = renderStudy();
      assert(html.includes('看中文') && html.includes('study-play-sentence'), '核心卡片没有自动播放或看中文入口');
      assert(html.includes('data-action="go-home"'), '学习卡没有返回首页按钮');
      assert(html.includes('data-action="toggle-study-lookup"'), '学习卡没有查词开关');
      assert(!html.includes('data-action="lookup-word"'), '默认点词错误地拦截了整句播放');
      assert(!html.includes('id="studyNote"') && !html.includes('data-word-input'), '默认卡片加载了多余练习');
      studyLookupMode = true;
      const lookupHtml = renderStudy();
      assert(lookupHtml.includes('data-action="lookup-word"'), '打开查词模式后单词仍不能查详情');
      studyLookupMode = false;
      studyMoreOpen = true;
      const drawer = renderStudy();
      assert(!drawer.includes('data-task="translation"'), '关闭的翻译任务仍然出现');
      assert(drawer.includes('data-task="listening"'), '开启的听力练习没有进入更多抽屉');
      studyMoreOpen = false;
      return '默认只有听力与中文，更多练习按需展开';
    });

    await record('核心卡片看中文后显示四档自评并保存下一句', async () => {
      activeView = 'review';
      state.reviewCards = {};
      state.studyResume.itemId = '';
      state.studyResume.revealed = false;
      state.studyResume.draft = '';
      state.studyResume.requeueKeys = [];
      let html = renderStudy();
      assert(html.includes('看中文'), '卡片正面没有看中文');
      state.studyResume.revealed = true;
      html = renderStudy();
      assert(html.includes('陌生') && html.includes('模糊') && html.includes('熟练') && html.includes('掌握'), '背面缺少四档自评');
      const first = currentStudyItem();
      rateStudyCard('familiar');
      assert(Object.keys(state.reviewCards).length === 1, '掌握程度没有保存到复习');
      assert(currentStudyItem().key !== first.key, '选择掌握后没有直接进入下一句');
      assert(state.studyResume.revealed === false, '下一句没有重新隐藏中文');
      return `${first.key} → 下一句，3 天后复习`;
    });

    await record('退出检查点能立即恢复原句、原任务和输入', async () => {
      state.studyResume = {
        itemId: courseSentenceItems()[3].id, task: 'translation', index: 3,
        draft: 'my draft before exit', revealed: true, wordInputs: ['wa', 'ke'], requeueKeys: []
      };
      activeView = 'study';
      studyTask = 'translation';
      saveCheckpoint();
      state.studyResume = { itemId: '', task: 'meaning', index: 0, draft: '', revealed: false, wordInputs: [], requeueKeys: [] };
      const checkpoint = restoreCheckpoint();
      assert(checkpoint && checkpoint.activeView === 'study', '没有恢复当前页面');
      assert(state.studyResume.itemId === courseSentenceItems()[3].id, '没有恢复当前句子');
      assert(state.studyResume.task === 'translation', '没有恢复当前任务');
      assert(state.studyResume.draft === 'my draft before exit', '没有恢复草稿');
      return '页面 / 句子 / 任务 / 草稿全部恢复';
    });

    await record('系统返回一次只退一层且词卡返回不离开当前句', async () => {
      activeView = 'today';
      activeMoreView = 'home';
      history.replaceState({ app: true, view: 'today', more: 'home', reading: '' }, '');
      setView('study');
      assert(history.state.view === 'study', '进入学习没有写一条历史');
      openModal('词卡测试', '<p>词义</p>', '');
      handlePopState({ state: { app: true, view: 'today', more: 'home', reading: '' } });
      assert(activeView === 'study', '关闭词卡时错误离开了当前句');
      assert(!$('#modalRoot').innerHTML, '返回没有关闭词卡');
      assert(history.state.view === 'study', '关闭词卡后没有保住当前页面历史');
      await new Promise(resolve => setTimeout(resolve, 10));
      handlePopState({ state: { app: true, view: 'today', more: 'home', reading: '' } });
      assert(activeView === 'today', '第二次返回没有只退到首页');
      return '词卡返回留在原句 · 下一次返回才到首页';
    });

    await record('评分配置错误能区分密钥、权限、额度和网络', async () => {
      const originalFetch = window.fetch;
      const cases = [
        [401, '密钥无效'], [403, '没有语音服务权限'], [429, '额度']
      ];
      try {
        for (const item of cases) {
          window.fetch = async () => ({ ok: false, status: item[0], json: async () => ({}) });
          let message = '';
          try { await probeOnlineSpeechConfig({ key: 'test-key', region: 'eastasia' }); } catch (error) { message = error.message; }
          assert(message.includes(item[1]), `${item[0]} 错误提示不正确：${message}`);
        }
        window.fetch = async () => { throw new TypeError('network'); };
        let networkMessage = '';
        try { await probeOnlineSpeechConfig({ key: 'test-key', region: 'eastasia' }); } catch (error) { networkMessage = error.message; }
        assert(networkMessage.includes('无法连接'), '断网提示不正确');
        return '401 / 403 / 429 / 断网均有明确说明';
      } finally {
        window.fetch = originalFetch;
      }
    });

    await record('任意句子单词可查看词卡并包含课程释义', async () => {
      const word = 'usually';
      const html = wordCardHTML(word, false);
      assert(html.includes(word), '词卡没有单词');
      assert(html.includes('听读音'), '词卡没有发音按钮');
      assert(html.includes('通常'), '课程单词释义缺失');
      assert(html.includes('带声音的例句') && html.includes('play-example-audio'), '没有带播放按钮的课程例句');
      assert(wordOccurrences(word).length > 0, '没有找到课程出现位置');
      return `${word} · ${wordOccurrences(word).length} 个课程例句`;
    });

    await record('3323 词静态词库完整且可按词形查询', async () => {
      assert(VOCABULARY.total === 3323, `词库总数异常：${VOCABULARY.total}`);
      assert(VOCABULARY.groups[0].count === 2063 && VOCABULARY.groups[1].count === 1260, '词库分组数量异常');
      const unique = new Set(VOCABULARY.items.map(item => wordLookupKey(item.normalized || item.word)));
      assert(unique.size === 3323, `去重后数量异常：${unique.size}`);
      const slice = lookupVocabulary('slices');
      assert(slice && slice.entry.word === 'slice', '词形 slices 没有回到 slice');
      assert(slice.entry.audio.endsWith('.mp3'), '词库条目没有音频路径');
      const originalFiles = audioManifest.files;
      audioManifest.files = audioManifest.files.concat([slice.entry.audio]);
      const card = wordCardHTML('slice', false);
      audioManifest.files = originalFiles;
      assert(card.includes(slice.entry.meaning), '本地词卡没有显示 PDF 释义');
      assert(card.includes('听读音'), '声音已准备时词卡没有开放播放');
      assert(!card.includes('近义词') && !card.includes('dictionary-sense'), '精简词卡仍包含近义词或联网英文解释');
      const onlineFallbackCard = wordCardHTML('slice', false);
      assert(onlineFallbackCard.includes('听读音') && !onlineFallbackCard.includes('读音准备中'), '离线包未下载时仍卡在读音准备中');
      assert(wordAudioState('slice').source === 'online-dictionary' || wordAudioState('slice').source !== 'preparing', '没有在线发音回退');
      return '复习中 2063 · 即将学习 1260 · slices → slice';
    });

    await record('四档复习按陌生、模糊、熟练、掌握安排日期', async () => {
      state.reviewCards = {};
      const item = courseSentenceItems()[0];
      const unknown = ensureReviewCard(item, 'listening');
      rateReviewCard(unknown.key, 'unknown');
      assert(unknown.due === addDays(dateKey(), 1), '陌生没有排到次日');
      const familiar = ensureReviewCard(item, 'meaning');
      rateReviewCard(familiar.key, 'familiar');
      assert(familiar.due === addDays(dateKey(), 3), '熟练没有排到 3 天后');
      const mastered = ensureReviewCard(item, 'speaking');
      rateReviewCard(mastered.key, 'mastered');
      assert(mastered.due === addDays(dateKey(), 14), '掌握没有排到 14 天后');
      return '陌生 1 天 · 熟练 3 天 · 掌握 14 天';
    });

    await record('阅读导入后可以点词并保存难句', async () => {
      const id = 'reading-test';
      const sentences = readingSentences('I like tea. She is ready. We need help.');
      assert(sentences.length === 3, `拆句数量异常：${sentences.length}`);
      state.readings[id] = { id, title: '测试文章', text: sentences.join(' '), sentences, note: '', createdAt: new Date().toISOString(), completedAt: '' };
      activeReadingId = id;
      const html = renderReading();
      assert(html.includes('data-action="lookup-word"'), '文章中的单词不能点击查词');
      assert(html.includes('标记难句'), '没有难句标记入口');
      const key = 'reading:' + id + ':0';
      saveAnnotation(key, { favorite: true, difficulty: 'hard' });
      assert(state.annotations[key].favorite, '难句没有保存');
      activeReadingId = '';
      delete state.readings[id];
      return '3 句 · 文中点词 · 难句保存';
    });

    await record('浏览器语音识别结果可计算分数与真实说明', async () => {
      const item = courseSentenceItems()[0];
      const exact = scoreSpeechAttempt(item, item.en, 2600);
      assert(exact.score >= 95, `朗读完全匹配时分数过低：${exact.score}`);
      assert(exact.feedback.some(note => note.includes('可能需要留意')), '缺少不夸大音素判断的提醒');
      const partial = scoreSpeechAttempt(item, speechTokens(item.en).slice(0, 2).join(' '), 2600);
      assert(partial.score < exact.score, '漏词时分数没有下降');
      assert(partial.feedback.some(note => note.includes('没有识别到')), '没有指出漏词');
      return `完整 ${exact.score} 分 · 漏词 ${partial.score} 分`;
    });

    await record('录音停止事件不回调时仍会自动结束评分', async () => {
      activeView = 'review';
      const item = courseSentenceItems()[0];
      state.speechAttempts = [];
      const attempt = {
        active: true, stopping: false, finished: false, cancelled: false,
        startedAt: Date.now(), transcript: item.en, interim: '', item, itemKey: item.key, runId: 'stop-test',
        recorderStarted: true, mediaReady: false, recognitionStarted: true
      };
      speechAttempt = attempt;
      mediaRecorder = { state: 'recording', stop() {} };
      recognition = { stop() {}, abort() {} };
      stopSpeechAttempt();
      assert(speechAttempt.stopping, '点击停止后没有进入收尾状态');
      await new Promise(resolve => setTimeout(resolve, 1400));
      assert(!speechAttempt.active && speechAttempt.finished, '浏览器未回调结束时页面仍卡在录音状态');
      assert(state.speechAttempts.length === 1, '自动收尾后没有保存评分');
      return `自动收尾并保存 ${state.speechAttempts[0].score} 分`;
    });

    await record('浏览器真实生成录音 Blob 和回放地址', async () => {
      activeView = 'review';
      const item = courseSentenceItems()[0];
      const originalMediaRecorder = window.MediaRecorder;
      const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
      let trackStopped = false;
      class ProbeMediaRecorder {
        static isTypeSupported() { return true; }
        constructor(stream, options) {
          this.stream = stream;
          this.mimeType = options && options.mimeType || 'audio/webm';
          this.state = 'inactive';
        }
        start() {
          this.state = 'recording';
          setTimeout(() => {
            if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(4096)], { type: this.mimeType }) });
          }, 40);
        }
        stop() {
          if (this.state === 'inactive') return;
          this.state = 'inactive';
          setTimeout(() => { if (this.onstop) this.onstop(); }, 40);
        }
      }
      window.MediaRecorder = ProbeMediaRecorder;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop() { trackStopped = true; } }] }) }
      });
      const attempt = {
        active: true, stopping: false, finished: false, cancelled: false,
        startedAt: Date.now(), transcript: '', interim: '', item, itemKey: item.key,
        recorderStarted: false, mediaReady: false, recognitionStarted: false,
        noRecognition: true, audioUrl: '', audioBlobSize: 0
      };
      speechAttempt = attempt;
      try {
        await beginMediaRecording(attempt);
        await new Promise(resolve => setTimeout(resolve, 70));
        stopSpeechAttempt();
        await new Promise(resolve => setTimeout(resolve, 120));
        assert(attempt.audioBlobSize === 4096, `录音字节数异常：${attempt.audioBlobSize}`);
        assert(String(attempt.audioUrl).startsWith('blob:'), '没有生成可回放的地址');
        assert(attempt.finished && !speechAttempt.active, '录音结束后状态没有复位');
        assert(trackStopped, '录音结束后麦克风轨道没有关闭');
        return `录到 ${attempt.audioBlobSize} 字节，回放地址 ${attempt.audioUrl.slice(0, 18)}…`;
      } finally {
        window.MediaRecorder = originalMediaRecorder;
        if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
        try { if (attempt.audioUrl) URL.revokeObjectURL(attempt.audioUrl); } catch (_) {}
      }
    });

    await record('在线评分结果能转成现场分数和逐词反馈', async () => {
      const originalFetch = window.fetch;
      window.fetch = async () => ({
        ok: true,
        json: async () => ({
          DisplayText: 'I usually wake up at seven in the morning.',
          NBest: [{
            Display: 'I usually wake up at seven in the morning.',
            PronunciationAssessment: { PronScore: 86, AccuracyScore: 88, FluencyScore: 82, CompletenessScore: 90, ProsodyScore: 79 },
            Words: [
              { Word: 'usually', PronunciationAssessment: { AccuracyScore: 58, ErrorType: 'Mispronunciation' }, Phonemes: [{ Phoneme: 'zh', PronunciationAssessment: { AccuracyScore: 52 } }] },
              { Word: 'morning', PronunciationAssessment: { AccuracyScore: 92, ErrorType: 'None' }, Phonemes: [] }
            ]
          }]
        })
      });
      try {
        const result = await requestOnlinePronunciationScore(courseSentenceItems()[0], new Blob(['x']), { key: 'test', region: 'eastasia' });
        assert(result.score === 86, `总分解析异常：${result.score}`);
        assert(result.wordResults[0].correct === false && result.wordResults[1].correct === true, '逐词结果异常');
        assert(result.feedback.some(note => note.includes('usually')), '反馈没有指出低分词');
        return `现场评分 ${result.score} 分 · 低分词 usually`;
      } finally {
        window.fetch = originalFetch;
      }
    });

    await record('短语可批量导入、去重并进入独立播放队列', async () => {
      state.phrases.custom = {};
      const count = importPhrasesFromText('take part, 参加\nlook for, 寻找');
      const jsonCount = importPhrasesFromText('[{"en":"on time","zh":"准时"}]');
      assert(count >= 2 && jsonCount === 1, '短语导入失败');
      const phrases = allPhrases();
      assert(phrases.some(item => item.en === 'take part'), '导入短语没有进入短语库');
      const item = courseSentenceItems()[0];
      saveAnnotation(item.id, { favorite: true });
      const favorites = playerQueueItems('favorites');
      assert(favorites.some(entry => entry.id === item.id), '收藏句子没有进入播放队列');
      return `短语 ${phrases.length} 条 · 收藏队列 ${favorites.length} 条`;
    });

    await record('周报和错题包同时包含句子训练', async () => {
      const report = generateWeeklyReport(7);
      const pack = generateErrorPack();
      assert(report.includes('## 每日句子（看英文想中文）'), '周报缺少每日句子');
      assert(report.includes('## 当前错题与句子问题'), '周报缺少句子错题');
      assert(pack.includes('## 看英文想中文的问题'), '错题包缺少句子问题');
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
      assert(migrated.sentenceDays && migrated.sentenceErrors && migrated.wordErrors, '新字段未补齐');
      assert(migrated.settings.defaultRate === 0.9, '默认语速没有更新为 0.9');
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

    $$('.nav-button').forEach(button => button.addEventListener('click', () => {
      if (button.dataset.view === 'more') activeMoreView = 'home';
      setView(button.dataset.view);
    }));
    $('#viewRoot').addEventListener('submit', event => {
      if (event.target.matches('[data-form="dictation"]')) submitDictation(event);
      if (event.target.matches('[data-form="sentence-score"]')) submitSentenceScore(event);
    });
    $('#viewRoot').addEventListener('input', event => {
      const target = event.target;
      if (target.matches('[data-minutes-input]')) updateTaskMinutes(target.dataset.date, target.dataset.task, target.value);
      if (target.id === 'dictationInput' && activeSession) activeSession.dictationInput = target.value;
      if (target.matches('[data-meaning-input]')) updateSentenceDraft(target.value);
      if (target.matches('[data-word-input]')) updateWordInput(target);
      if (target.matches('[data-study-draft]')) {
        state.studyResume.draft = target.value;
        queueSave();
      }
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
      if (target.matches('[data-task-preference]')) {
        state.preferences.tasks[target.dataset.taskPreference] = target.checked;
        queueSave();
      }
      if (target.matches('[data-preference]')) {
        const key = target.dataset.preference;
        state.preferences[key] = ['fontScale', 'buttonScale', 'speechRate'].includes(key) ? Number(target.value) : target.value;
        queueSave();
        applyPreferences();
      }
      if (target.matches('[data-study-difficulty]')) {
        const item = currentStudyItem();
        if (item) saveAnnotation(item.key, { difficulty: target.value });
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeModal();
      handleWordKeydown(event);
    });
    window.addEventListener('popstate', handlePopState);
    document.addEventListener('focusin', event => {
      if (event.target.matches('[data-word-input]') && !event.target.readOnly) setTimeout(() => event.target.select(), 0);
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
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (speechAttempt.active) stopSpeechAttempt();
        forceSaveProgress();
      }
    });
    window.addEventListener('pagehide', forceSaveProgress);
    window.addEventListener('beforeunload', () => {
      forceSaveProgress();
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
    const checkpoint = restoreCheckpoint();
    const requestedView = params.get('view');
    if (['today', 'study', 'review', 'reading', 'more', 'listening', 'sentences', 'errors', 'records', 'settings'].includes(requestedView)) activeView = requestedView;
    else if (checkpoint && ['today', 'study', 'review', 'reading', 'more', 'listening', 'sentences'].includes(checkpoint.activeView)) activeView = checkpoint.activeView;
    else if (window.location.hash === '#listening') activeView = 'listening';
    else if (window.location.hash === '#settings') activeView = 'settings';
    if (activeView === 'sentences') prepareSentenceView();
    if (activeView === 'review') prepareReviewView();
    const initialNavView = activeView === 'listening' || activeView === 'sentences' ? 'study'
      : ['errors', 'records', 'settings'].includes(activeView) ? 'more' : activeView;
    $$('.nav-button').forEach(button => button.classList.toggle('active', button.dataset.view === initialNavView));
    if (window.history) {
      history.replaceState({ app: true, view: 'today', more: 'home', reading: '' }, '');
      if (activeView !== 'today' || activeMoreView !== 'home' || activeReadingId) {
        history.pushState({ app: true, view: activeView, more: activeMoreView, reading: activeReadingId }, '');
      }
    }
    render();
    if (activeView === 'study') scheduleStudyAutoplay();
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
      if ((params.get('dictation') === '1' || params.get('dictation') === 'checked') && activeSession) {
        activeSession.phase = 'dictation';
        if (params.get('dictation') === 'checked') {
          const tokens = wordTokens(currentSessionItem());
          activeSession.wordInputs = tokens.map((token, index) => index === 0 ? 'wrong' : token.target);
          activeSession.wordResults = tokens.map((result, index) => index === 0 ? 'wrong' : 'correct');
        }
        render();
      }
    } else if (params.get('speechtest') === '1' || params.get('speechtest') === 'media') {
      state.preferences.tasks.speaking = true;
      studyTask = 'speaking';
      studyMoreOpen = true;
      activeView = 'study';
      render();
      if (params.get('speechtest') === 'media') {
        const hold = document.createElement('img');
        hold.src = '/delay.png';
        hold.style.display = 'none';
        document.body.appendChild(hold);
        setTimeout(async () => {
          const item = currentStudyItem();
          const attempt = {
            active: true, stopping: false, finished: false, cancelled: false,
            startedAt: Date.now(), transcript: '', interim: '', item, itemKey: item.key,
            recorderStarted: false, mediaReady: false, recognitionStarted: false,
            noRecognition: true, audioUrl: '', audioBlobSize: 0
          };
          speechAttempt = attempt;
          try {
            await beginMediaRecording(attempt);
            render();
            setTimeout(() => stopSpeechAttempt(), 1200);
          } catch (_) {
            speechAttempt = { active: false, stopping: false, finished: true, cancelled: true, startedAt: 0, transcript: '', interim: '', itemKey: item.key, audioUrl: '', audioBlobSize: 0 };
            render();
          }
        }, 250);
      } else {
        setTimeout(() => startSpeechAttempt(), 250);
      }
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
