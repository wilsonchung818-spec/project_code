(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BAUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_VERSION = 3;
  const COMPLETION_SCORE = 70;

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function dateFromKey(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function addDays(key, amount) {
    const date = dateFromKey(key);
    date.setDate(date.getDate() + amount);
    return localDateKey(date);
  }

  function speakingPoints(seconds) {
    const value = Number(seconds) || 0;
    if (value >= 60) return 30;
    if (value >= 45) return 20;
    if (value >= 30) return 10;
    return value > 0 ? 5 : 0;
  }

  function sentencePoints(practicedCount, totalCount) {
    if (!totalCount) return 0;
    return Math.round(Math.min(practicedCount, totalCount) / totalCount * 30);
  }

  function realWorkPoints(hits) {
    return hits >= 2 ? 20 : hits === 1 ? 10 : 0;
  }

  function calculateScore(input) {
    const sentence = sentencePoints(input.practicedCount || 0, input.totalSentences || 0);
    const speaking = speakingPoints(input.speakingSeconds || 0);
    const review = Math.max(0, Math.min(20, Number(input.reviewPoints) || 0));
    const realWork = realWorkPoints(Number(input.realWorkHits) || 0);
    return { sentence, speaking, review, realWork, total: sentence + speaking + review + realWork };
  }

  function calculateStreak(progress, todayKey = localDateKey()) {
    const completedDates = [...new Set(Object.values(progress || {})
      .filter(item => item && item.score >= COMPLETION_SCORE && item.completedDate)
      .map(item => item.completedDate))]
      .sort().reverse();
    if (!completedDates.length) return 0;
    if (completedDates[0] !== todayKey && completedDates[0] !== addDays(todayKey, -1)) return 0;
    let streak = 1;
    for (let index = 1; index < completedDates.length; index += 1) {
      if (completedDates[index] === addDays(completedDates[index - 1], -1)) streak += 1;
      else break;
    }
    return streak;
  }

  function longestStreak(progress) {
    const dates = [...new Set(Object.values(progress || {})
      .filter(item => item && item.score >= COMPLETION_SCORE && item.completedDate)
      .map(item => item.completedDate))]
      .sort();
    let longest = 0;
    let run = 0;
    let previous = null;
    dates.forEach(date => {
      run = previous && date === addDays(previous, 1) ? run + 1 : 1;
      longest = Math.max(longest, run);
      previous = date;
    });
    return longest;
  }

  function trainingSecondsForDate(trainingByDate, dateKey = localDateKey()) {
    return Math.max(0, Number(trainingByDate?.[dateKey]) || 0);
  }

  function weeklyTrainingSeconds(trainingByDate, todayKey = localDateKey()) {
    const today = dateFromKey(todayKey);
    const mondayOffset = (today.getDay() + 6) % 7;
    const mondayKey = addDays(todayKey, -mondayOffset);
    return Object.entries(trainingByDate || {}).reduce((sum, [dateKey, seconds]) => {
      return dateKey >= mondayKey && dateKey <= todayKey
        ? sum + Math.max(0, Number(seconds) || 0)
        : sum;
    }, 0);
  }

  function normalizeWord(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/^[^a-z]+|[^a-z'-]+$/g, '');
  }

  // Keep every word, apostrophe and internal punctuation significant. Be forgiving
  // about mobile typography, case, whitespace and the final sentence stop only.
  function normalizeSpelling(value) {
    return String(value || '').normalize('NFKC')
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .toLowerCase().replace(/\s+/g, ' ').trim()
      .replace(/[.!?。？！]+$/u, '').trim();
  }

  function spellingFeedback(value, target) {
    const typed = normalizeSpelling(value);
    const expected = normalizeSpelling(target);
    let matched = 0;
    while (matched < typed.length && typed[matched] === expected[matched]) matched += 1;
    return {
      complete: expected.length > 0 && typed === expected,
      matched,
      total: expected.length,
      hasError: matched < typed.length
    };
  }

  function spellingTargets(sentence) {
    return sentence.dialogue?.turns?.length
      ? sentence.dialogue.turns.map(turn => ({ id: turn.speaker, text: turn.text }))
      : [{ id: 'sentence', text: sentence.text }];
  }

  function spellingKey(day, sentenceId, targetId) {
    return `${day}:${sentenceId}:${targetId}`;
  }

  function spellingRecordMatches(record, target) {
    return Boolean(record && record.target === normalizeSpelling(target));
  }

  function spellingComplete(record, target) {
    return spellingRecordMatches(record, target) && Boolean(record.completedAt)
      && spellingFeedback(record.draft, target).complete;
  }

  function sentenceSpellingComplete(spelling, day, sentence) {
    return spellingTargets(sentence).every(target => spellingComplete(
      spelling?.[spellingKey(day, sentence.id, target.id)], target.text
    ));
  }

  function isWordDue(item, todayKey = localDateKey()) {
    return !item?.dueDate || item.dueDate <= todayKey;
  }

  function reviewWord(item, result, todayKey = localDateKey()) {
    const previousInterval = Math.max(0, Number(item?.intervalDays) || 0);
    const intervalDays = result === 'again'
      ? 0
      : previousInterval === 0 ? 1 : previousInterval < 3 ? 3 : Math.min(30, previousInterval * 2);
    return {
      ...item,
      intervalDays,
      dueDate: addDays(todayKey, intervalDays),
      reviewCount: Math.max(0, Number(item?.reviewCount) || 0) + 1,
      lastReviewed: todayKey
    };
  }

  // Intervals are counted in reading-course days, independently of the speaking course.
  function readingDrill(course, reading, records = {}) {
    const due = new Set(reading.review);
    const weak = new Set();
    for (const prior of course.readings.filter(r => r.day < reading.day)) {
      if (course.intervals.includes(reading.day - prior.day)) {
        Object.keys(prior.glossary).forEach(w => due.add(w));
      }
      const earlier = records[prior.id] || {};
      for (const w of Array.isArray(earlier.again) ? earlier.again : []) weak.add(w);
      for (const w of Array.isArray(earlier.known) ? earlier.known : []) weak.delete(w);
    }
    const allowed = new Set(course.readings.filter(r => r.day <= reading.day).flatMap(r => Object.keys(r.glossary)));
    const words = [...new Set([...weak, ...due, ...Object.keys(reading.glossary)])].filter(w => allowed.has(w));
    const entry = records[reading.id] || {};
    const known = new Set(Array.isArray(entry.known) ? entry.known : []);
    const todo = words.filter(w => !known.has(w));
    const again = [...new Set(Array.isArray(entry.again) ? entry.again : [])].filter(w => todo.includes(w));
    return { total: words.length, remaining: todo.length, next: todo.find(w => !again.includes(w)) || again[0] };
  }

  function defaultState() {
    return {
      version: STORAGE_VERSION,
      createdAt: new Date().toISOString(),
      progress: {},
      spelling: {},
      stats: { totalTrainingSeconds: 0, trainingByDate: {} },
      wordBank: [],
      stories: [],
      dialogues: [],
      reading: { completed: [], lastBookId: null },
      settings: { sound: false, reducedData: false }
    };
  }

  function migrateState(value) {
    const clean = defaultState();
    if (!value || typeof value !== 'object') return clean;
    clean.createdAt = typeof value.createdAt === 'string' ? value.createdAt : clean.createdAt;
    clean.progress = value.progress && typeof value.progress === 'object' ? value.progress : {};
    clean.spelling = value.spelling && typeof value.spelling === 'object' && !Array.isArray(value.spelling)
      ? value.spelling : {};
    clean.stats = { ...clean.stats, ...(value.stats || {}) };
    clean.stats.trainingByDate = clean.stats.trainingByDate && typeof clean.stats.trainingByDate === 'object'
      ? clean.stats.trainingByDate
      : {};
    if (!Object.keys(clean.stats.trainingByDate).length) {
      Object.values(clean.progress).forEach(item => {
        if (!item?.lastAttemptDate) return;
        clean.stats.trainingByDate[item.lastAttemptDate] = (clean.stats.trainingByDate[item.lastAttemptDate] || 0)
          + Math.max(0, Number(item.trainingSeconds) || 0);
      });
    }
    clean.settings = { ...clean.settings, ...(value.settings || {}) };
    clean.wordBank = Array.isArray(value.wordBank) ? value.wordBank : [];
    clean.stories = Array.isArray(value.stories) ? value.stories : [];
    clean.dialogues = Array.isArray(value.dialogues) ? value.dialogues : [];
    clean.reading = { ...clean.reading, ...(value.reading || {}) };
    clean.reading.completed = Array.isArray(clean.reading.completed) ? clean.reading.completed : [];
    if (!clean.reading.drills || typeof clean.reading.drills !== 'object' || Array.isArray(clean.reading.drills)) delete clean.reading.drills;
    return clean;
  }

  return {
    STORAGE_VERSION,
    COMPLETION_SCORE,
    localDateKey,
    addDays,
    speakingPoints,
    sentencePoints,
    realWorkPoints,
    calculateScore,
    calculateStreak,
    longestStreak,
    trainingSecondsForDate,
    weeklyTrainingSeconds,
    normalizeWord,
    normalizeSpelling,
    spellingFeedback,
    spellingTargets,
    spellingKey,
    spellingRecordMatches,
    spellingComplete,
    sentenceSpellingComplete,
    isWordDue,
    reviewWord,
    readingDrill,
    defaultState,
    migrateState
  };
});
