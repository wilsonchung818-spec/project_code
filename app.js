(function () {
  'use strict';

  const APP_VERSION = '1.10.0';
  const STORAGE_KEY = 'ba-speaking-trainer:v1';
  const view = document.querySelector('#app-view');
  const toast = document.querySelector('#toast');
  const importInput = document.querySelector('#import-input');
  const installButton = document.querySelector('#install-button');
  const offlinePill = document.querySelector('#offline-pill');
  const utils = window.BAUtils;

  let lessonData = null;
  let readingData = null;
  let state = loadState();
  let currentView = new URLSearchParams(location.search).get('view') || 'today';
  let selectedLessonDay = null;
  let deferredInstallPrompt = null;
  let session = null;
  let tickHandle = null;
  let lastTick = 0;
  let audioRunId = 0;
  let audioPauseHandle = null;
  let audioSafetyHandle = null;
  let activeAudioButton = null;
  let activeAudio = null;
  let createMode = 'sentence';
  let reviewWordId = null;
  let reviewRevealed = false;
  let selectedReadingId = null;
  let dialoguePromptIndex = 0;
  let storyPromptIndex = 0;
  let hadServiceWorkerController = Boolean(navigator.serviceWorker?.controller);
  let reloadingForUpdate = false;

  const DIALOGUE_SCENARIOS = [
    { title: 'Daily stand-up', place: 'Work · Teams call', partner: 'Your teammate', opening: 'What changed since yesterday, and what do you need from me?', task: 'Give a short update, name one risk, and ask for one action.' },
    { title: 'Client clarification', place: 'Work · Requirement meeting', partner: 'The product owner', opening: 'Can you explain what success should look like for the user?', task: 'Confirm the need, give one example, and check your understanding.' },
    { title: 'Coffee order', place: 'Life · Café', partner: 'The barista', opening: 'Hi! What can I get started for you today?', task: 'Order, make one change, and respond to a follow-up question.' },
    { title: 'Weekend plan', place: 'Life · With a friend', partner: 'Your friend', opening: 'What would you like to do this weekend?', task: 'Make a suggestion, give a reason, and agree on a time.' },
    { title: 'Travel problem', place: 'Life · Hotel desk', partner: 'The receptionist', opening: 'How can I help you with your room?', task: 'Explain the problem clearly and ask for a practical solution.' }
  ];

  const STORY_PROMPTS = [
    { title: 'The late message', setup: 'A message arrives five minutes before an important meeting.', turn: 'It changes what everyone thought was true.', ending: 'Show the decision you make next.' },
    { title: 'The wrong train', setup: 'You notice that you are travelling in the wrong direction.', turn: 'A stranger offers an unexpected idea.', ending: 'End with what you learn from the mistake.' },
    { title: 'One small promise', setup: 'Two people make a simple promise at work or at home.', turn: 'Keeping it becomes harder than expected.', ending: 'Show how the promise changes their relationship.' },
    { title: 'The quiet expert', setup: 'Nobody listens to the quietest person in the room.', turn: 'That person sees the real problem first.', ending: 'End with one sentence they finally say aloud.' }
  ];

  function loadState() {
    try {
      return utils.migrateState(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    } catch (error) {
      return utils.defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function getLesson(day) {
    return lessonData.lessons.find(lesson => lesson.day === Number(day));
  }

  function getSentences(lesson) {
    return lesson.sections.flatMap(section => section.sentences);
  }

  function sentenceContext(sentence) {
    return sentence.context === 'Life' ? 'Life' : 'Work';
  }

  function sentenceContextMarkup(sentence) {
    const context = sentenceContext(sentence);
    return `<span class="sentence-context${context === 'Life' ? ' is-life' : ''}">${context}</span>`;
  }

  function contextSummary(lesson) {
    const counts = getSentences(lesson).reduce((result, sentence) => {
      result[sentenceContext(sentence)] += 1;
      return result;
    }, { Work: 0, Life: 0 });
    return counts.Life ? `${counts.Work} work · ${counts.Life} life` : `${counts.Work} work`;
  }

  function speakerIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10v4h4l5 4V6l-5 4H5Z"/><path d="M17 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/></svg>';
  }

  function audioPath(day, sentenceId, exampleNumber = null) {
    const suffix = exampleNumber ? `-e${exampleNumber}` : '';
    return `./assets/audio/day-${String(day).padStart(2, '0')}-${sentenceId.toLowerCase()}${suffix}.mp3?v=${encodeURIComponent(lessonData.contentVersion)}`;
  }

  function listeningControlsMarkup(sentence, day) {
    const src = escapeHtml(audioPath(day, sentence.id));
    return `<section class="listening-drill" aria-label="Listening and connected speech practice">
      <div class="listening-heading"><span>${sentence.dialogue ? 'Full dialogue · 2 rounds' : 'Connected speech'}</span><small>AI voice · US female news style</small></div>
      <div class="listening-actions">
        <button type="button" data-action="play-audio" data-audio="${src}" data-rate="1" aria-label="Play at natural speed">${speakerIcon()}<span>Natural</span></button>
        <button type="button" data-action="play-audio" data-audio="${src}" data-rate="0.74" aria-label="Play slowly">${speakerIcon()}<span>Slow</span></button>
        <button type="button" data-action="play-audio" data-audio="${src}" data-mode="shadow" aria-label="Play three times for shadowing">${speakerIcon()}<span>Shadow ×3</span></button>
      </div>
      <p>${sentence.dialogue ? 'Listen to both rounds. Then play each question and say your own answer.' : 'Listen for linked sounds, then copy the rhythm without stopping.'}</p>
    </section>`;
  }

  function exampleMarkup(example, day, sentenceId, exampleNumber) {
    const text = escapeHtml(example);
    const src = escapeHtml(audioPath(day, sentenceId, exampleNumber));
    return `<div class="example-audio-row"><p>${text}</p><button type="button" class="example-audio-button" data-action="play-audio" data-audio="${src}" data-rate="1" aria-label="Play example sentence">${speakerIcon()}</button></div>`;
  }

  function sentenceTextMarkup(sentence, tag = 'p', className = 'sentence-text') {
    if (!sentence.deconstruction?.segments) return `<${tag} class="${className}">${escapeHtml(sentence.text)}</${tag}>`;
    const segments = sentence.deconstruction.segments.map(segment => {
      const cssClass = segment.kind === 'slot' ? 'grammar-slot' : 'grammar-fixed';
      const label = segment.label ? ` title="Replaceable: ${escapeHtml(segment.label)}"` : '';
      return `<span class="${cssClass}"${label}>${escapeHtml(segment.text)}</span>`;
    }).join('');
    return `<${tag} class="${className} is-deconstructed">${segments}</${tag}>`;
  }

  function grammarBreakdownMarkup(sentence, compact = false) {
    const grammar = sentence.deconstruction;
    if (!grammar) return `<div class="pattern-block"><span>Sentence pattern</span><p>${escapeHtml(sentence.pattern)}</p></div>`;
    const fixed = grammar.segments
      .filter(segment => segment.kind === 'fixed' && /[A-Za-z]/.test(segment.text))
      .map(segment => segment.text.trim())
      .join(' · ');
    const slots = grammar.segments.filter(segment => segment.kind === 'slot');
    return `<section class="grammar-breakdown${compact ? ' is-compact' : ''}" aria-label="Grammar skeleton and replaceable parts">
      <div class="grammar-heading"><span>Golden frame ${String(grammar.frame).padStart(2, '0')}</span><small>${escapeHtml(grammar.name)}</small></div>
      <p class="grammar-skeleton">${escapeHtml(grammar.skeleton)}</p>
      <div class="grammar-key"><span><i class="fixed-swatch"></i>Fixed: <b>${escapeHtml(fixed)}</b></span><span><i class="slot-swatch"></i>Replaceable parts</span></div>
      <div class="grammar-slot-list">${slots.map(slot => `<span><small>${escapeHtml(slot.label)}</small>${escapeHtml(slot.text)}</span>`).join('')}</div>
    </section>`;
  }

  function reuseMarkup(turn, sentence, day) {
    const reuse = turn.reuse;
    const key = `${day}-${sentence.id}-${turn.speaker}`;
    const slots = reuse.segments.filter(segment => segment.kind === 'slot');
    const prefix = turn.speaker === 'A1' ? sentence.id : `${sentence.id}-a2`;
    return `<details class="answer-reuse" data-pattern="${escapeHtml(reuse.template)}">
      <summary>${turn.speaker} · 套用这个回答 <span>${escapeHtml(reuse.purpose)}</span></summary>
      <div class="reuse-content">
        <p class="reuse-label">固定骨架 + 可替换词块</p>
        <p class="reuse-template">${escapeHtml(reuse.template)}</p>
        <p class="reuse-guide">${escapeHtml(reuse.guidance)}</p>
        <div class="swap-fields">${slots.map((slot, index) => `<label for="swap-${key}-${index}">${escapeHtml(slot.label)}<input id="swap-${key}-${index}" data-swap-input type="text" maxlength="160" value="${escapeHtml(slot.text)}" autocomplete="off"></label>`).join('')}</div>
        <p class="reuse-label">替换后，大声说出你的回答</p>
        <p class="swap-preview" aria-live="polite">${escapeHtml(turn.text)}</p>
        <p class="reuse-label">同一句型，换两个场景</p>
        ${reuse.examples.map((example,index) => exampleMarkup(example,day,prefix,index+1)).join('')}
      </div>
    </details>`;
  }

  function spellingStatus(feedback) {
    if (feedback.complete) return '✓ 拼写完成 · 可以继续，也可以再练一次';
    if (feedback.hasError) return `第 ${feedback.matched + 1} 个字符有误，请对照原句修改。`;
    return feedback.matched
      ? `已正确输入 ${feedback.matched} / ${feedback.total} 个字符，继续完成整句。`
      : '用英文 26 键逐字输入上面的完整句子。';
  }

  function spellingMarkup(sentence, day, target = utils.spellingTargets(sentence)[0]) {
    const key = utils.spellingKey(day, sentence.id, target.id);
    const record = state.spelling[key];
    const draft = utils.spellingRecordMatches(record, target.text) ? record.draft || '' : '';
    const feedback = utils.spellingFeedback(draft, target.text);
    const inputId = `spell-${day}-${sentence.id}-${target.id}`;
    return `<section class="spelling-drill${feedback.complete ? ' is-correct' : ''}" data-spelling-key="${escapeHtml(key)}" data-day="${day}" data-sentence="${escapeHtml(sentence.id)}" data-turn="${escapeHtml(target.id)}">
      <div class="spelling-heading"><label for="${inputId}">逐字拼写${target.id === 'sentence' ? '' : ` · ${escapeHtml(target.id)}`}</label><button class="spelling-reset" type="button" data-action="reset-spelling" ${draft ? '' : 'hidden'}>再练一次</button></div>
      <textarea id="${inputId}" data-spelling-input rows="3" lang="en" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" maxlength="${target.text.length * 3 + 50}" aria-describedby="${inputId}-status" aria-invalid="${feedback.hasError}" placeholder="Type the full sentence…">${escapeHtml(draft)}</textarea>
      <p id="${inputId}-status" class="spelling-status" role="status">${spellingStatus(feedback)}</p>
    </section>`;
  }

  function spellingGuideMarkup() {
    return '<p class="spelling-guide">先听、跟读，再逐字拼写。忽略大小写、连续空格和句末 . ? !；其余按原句输入。进度自动保存。</p>';
  }

  function spellingContext(block) {
    const day = Number(block.dataset.day);
    const lesson = getLesson(day);
    const sentence = lesson && getSentences(lesson).find(item => item.id === block.dataset.sentence);
    const target = sentence && utils.spellingTargets(sentence).find(item => item.id === block.dataset.turn);
    return target ? { day, sentence, target, key: utils.spellingKey(day, sentence.id, target.id) } : null;
  }

  function updateSpellingInput(input) {
    const block = input.closest('[data-spelling-key]');
    const context = spellingContext(block);
    if (!context) return;
    const { target, key } = context;
    const feedback = utils.spellingFeedback(input.value, target.text);
    const previous = state.spelling[key];
    state.spelling[key] = {
      target: utils.normalizeSpelling(target.text),
      draft: input.value,
      completedAt: feedback.complete ? previous?.completedAt || new Date().toISOString() : null
    };
    saveState();
    block.classList.toggle('is-correct', feedback.complete);
    input.setAttribute('aria-invalid', String(feedback.hasError));
    block.querySelector('.spelling-status').textContent = spellingStatus(feedback);
    block.querySelector('[data-action="reset-spelling"]').hidden = !input.value;
    updateSpellingProgress();
  }

  function spellingCount(lesson) {
    const targets = getSentences(lesson).flatMap(sentence => utils.spellingTargets(sentence).map(target => ({
      ...target, key: utils.spellingKey(lesson.day, sentence.id, target.id)
    })));
    return { total: targets.length, complete: targets.filter(target => utils.spellingComplete(state.spelling[target.key], target.text)).length };
  }

  function updateSpellingProgress() {
    const button = view.querySelector('[data-action="practice-sentence"]');
    if (button && session?.phase === 'practice') {
      const sentence = getSentences(getLesson(session.day))[session.sentenceIndex];
      const complete = utils.sentenceSpellingComplete(state.spelling, session.day, sentence);
      button.disabled = !complete;
      button.textContent = complete ? '拼写完成 · 继续练习' : sentence.dialogue ? '请先完成 Q1 / A1 / Q2 / A2 的拼写' : '请先完整输入这句话';
    }
    const summary = view.querySelector('[data-spelling-summary]');
    if (summary) {
      const { total, complete } = spellingCount(getLesson(selectedLessonDay));
      summary.textContent = complete === total ? `✓ 本轮拼写完成 · ${complete} / ${total} 句` : `本轮拼写 · ${complete} / ${total} 句完成`;
      summary.classList.toggle('is-correct', complete === total);
    }
  }

  function dialogueMarkup(sentence, day) {
    const dialogue = sentence.dialogue;
    return `<section class="dialogue-practice">
      <h3 class="dialogue-scene">${escapeHtml(dialogue.scene)}</h3>
      <p class="dialogue-roles">你：${escapeHtml(dialogue.role)} · 对方：${escapeHtml(dialogue.partner)}</p>
      ${listeningControlsMarkup(sentence,day)}
      <button class="secondary-button recall-toggle" type="button" data-action="toggle-dialogue-answers" aria-pressed="false">隐藏回答 · 听问题开口说</button>
      <ol class="dialogue-turns">${dialogue.turns.map(turn => {
        const isAnswer = Boolean(turn.reuse);
        const text = isAnswer ? turn.reuse.segments.map(segment => `<span class="${segment.kind === 'slot' ? 'grammar-slot' : 'grammar-fixed'}">${escapeHtml(segment.text)}</span>`).join('') : escapeHtml(turn.text);
        return `<li class="dialogue-turn ${isAnswer ? 'turn-answer' : 'turn-question'}">
          <div class="turn-heading"><span>${turn.speaker} · ${isAnswer ? '你来回答' : '对方提问'}</span><button type="button" class="example-audio-button turn-audio" data-action="play-audio" data-audio="${escapeHtml(audioPath(day,`${sentence.id}-${turn.speaker}`))}" aria-label="Play ${turn.speaker}">${speakerIcon()}</button></div>
          <p class="turn-copy">${text}</p>${isAnswer ? '<p class="answer-prompt">用熟悉的句型回答，再换一个词块说一遍。</p>' : ''}
          ${spellingMarkup(sentence, day, { id: turn.speaker, text: turn.text })}
          ${isAnswer ? reuseMarkup(turn,sentence,day) : ''}
        </li>`;
      }).join('')}</ol>
    </section>`;
  }

  function practiceContentMarkup(sentence, day, compact = false) {
    if (sentence.dialogue) return dialogueMarkup(sentence,day);
    const examples = sentence.examples.map((example,index)=>exampleMarkup(example,day,sentence.id,index+1)).join('');
    return `${sentenceTextMarkup(sentence,compact ? 'h3' : 'p',compact ? 'review-sentence-text' : 'sentence-text')}
      ${spellingMarkup(sentence, day)}
      ${listeningControlsMarkup(sentence,day)}${grammarBreakdownMarkup(sentence,compact)}
      ${compact ? `<details><summary>${sentence.deconstruction ? 'Show 2 natural alternatives' : 'Show examples'}</summary>${examples}</details>` : `<div class="examples-block"><span>${sentence.deconstruction ? '2 natural alternatives' : 'In context'}</span>${examples}</div>`}`;
  }

  function clearAudioState() {
    clearTimeout(audioSafetyHandle);
    audioSafetyHandle = null;
    if (activeAudioButton) {
      activeAudioButton.classList.remove('is-playing');
      activeAudioButton.removeAttribute('aria-pressed');
    }
    activeAudioButton = null;
    activeAudio = null;
  }

  function stopAudioPlayback() {
    audioRunId += 1;
    clearTimeout(audioPauseHandle);
    audioPauseHandle = null;
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    }
    clearAudioState();
  }

  function playAudio(src, rates, button) {
    stopAudioPlayback();
    const runId = audioRunId;
    let index = 0;
    activeAudioButton = button;
    button.classList.add('is-playing');
    button.setAttribute('aria-pressed', 'true');
    activeAudio = new Audio(src);
    activeAudio.preload = 'auto';
    activeAudio.preservesPitch = true;
    activeAudio.webkitPreservesPitch = true;
    audioSafetyHandle = setTimeout(() => {
      if (runId !== audioRunId) return;
      stopAudioPlayback();
      showToast('Audio took too long to load');
    }, 60000 * rates.length);

    const playNext = () => {
      if (runId !== audioRunId || !activeAudio) return;
      activeAudio.playbackRate = rates[index];
      activeAudio.currentTime = 0;
      activeAudio.play().catch(() => {
        if (runId !== audioRunId) return;
        stopAudioPlayback();
        showToast('Unable to play this audio');
      });
    };

    activeAudio.addEventListener('loadedmetadata', () => {
      if (runId !== audioRunId || !Number.isFinite(activeAudio.duration)) return;
      clearTimeout(audioSafetyHandle);
      const playbackMilliseconds = rates.reduce((total, rate) => total + activeAudio.duration / rate * 1000, 0);
      audioSafetyHandle = setTimeout(() => {
        if (runId === audioRunId) stopAudioPlayback();
      }, playbackMilliseconds + rates.length * 2500);
    }, { once: true });

    activeAudio.addEventListener('ended', () => {
      if (runId !== audioRunId) return;
      index += 1;
      if (index < rates.length) {
        audioPauseHandle = setTimeout(playNext, 650);
      } else {
        clearAudioState();
      }
    });
    activeAudio.addEventListener('error', () => {
      if (runId !== audioRunId) return;
      stopAudioPlayback();
      showToast('Unable to load this audio');
    });

    playNext();
  }

  function getProgress(day) {
    const key = String(day);
    if (!state.progress[key]) {
      state.progress[key] = {
        practiced: [],
        speakingSeconds: 0,
        reviewPoints: 0,
        realWorkHits: 0,
        trainingSeconds: 0,
        score: 0
      };
    }
    return state.progress[key];
  }

  function completedEntries() {
    return Object.entries(state.progress)
      .map(([day, item]) => ({ day: Number(day), ...item }))
      .filter(item => item.score >= utils.COMPLETION_SCORE && item.completedDate)
      .sort((a, b) => b.completedDate.localeCompare(a.completedDate) || b.day - a.day);
  }

  function lessonDayForToday() {
    const today = utils.localDateKey();
    const completedToday = completedEntries().filter(item => item.completedDate === today);
    if (completedToday.length) return Math.max(...completedToday.map(item => item.day));
    const firstIncomplete = lessonData.lessons.find(lesson => (state.progress[String(lesson.day)]?.score || 0) < utils.COMPLETION_SCORE);
    return firstIncomplete ? firstIncomplete.day : lessonData.lessons.length;
  }

  function isCompletedToday(day) {
    const item = state.progress[String(day)];
    return Boolean(item && item.score >= utils.COMPLETION_SCORE && item.completedDate === utils.localDateKey());
  }

  function formatDuration(seconds, compact = false) {
    const safe = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hours) return compact ? `${hours}h ${minutes}m` : `${hours}h ${minutes}m`;
    if (minutes) return compact ? `${minutes}m` : `${minutes}m ${String(secs).padStart(2, '0')}s`;
    return `${secs}s`;
  }

  function timerText(seconds) {
    const minutes = Math.floor(seconds / 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(showToast.timeout);
    showToast.timeout = setTimeout(() => toast.classList.remove('is-visible'), 2400);
  }

  function setView(name, options = {}) {
    stopAudioPlayback();
    stopTicking();
    if (name !== 'training') session = null;
    currentView = name;
    selectedLessonDay = options.day || null;
    if (name !== 'reading') {
      selectedReadingId = null;
    }
    syncNavigation();
    const url = new URL(location.href);
    url.searchParams.set('view', ['today', 'progress', 'library', 'create', 'reading', 'settings'].includes(name) ? name : 'today');
    history.replaceState(null, '', url);
    render();
    if (name !== 'library') window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function syncNavigation() {
    const activeView = currentView === 'review' ? 'library' : currentView === 'training' ? 'today' : currentView;
    document.querySelectorAll('.nav-item').forEach(button => {
      const active = button.dataset.nav === activeView;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  function render() {
    if (!lessonData) return;
    syncNavigation();
    const renderers = {
      today: renderToday,
      progress: renderProgress,
      library: renderLibrary,
      create: renderCreate,
      reading: renderReading,
      settings: renderSettings,
      review: renderLessonReview,
      training: renderTraining
    };
    (renderers[currentView] || renderToday)();
  }

  function logicMarkup(items) {
    return `<ul class="logic-flow">${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
  }

  function renderToday() {
    const day = lessonDayForToday();
    const lesson = getLesson(day);
    const item = state.progress[String(day)] || {};
    const streak = utils.calculateStreak(state.progress);
    const courseDone = lessonData.lessons.every(l => (state.progress[l.day]?.score || 0) >= utils.COMPLETION_SCORE);
    const doneToday = courseDone || isCompletedToday(day);
    const sentenceCount = getSentences(lesson).length;
    view.innerHTML = `
      <section class="today-intro">
        <p class="eyebrow">Day ${String(day).padStart(2, '0')} · ${escapeHtml(lesson.scenario)}</p>
        <h1 class="topic">${escapeHtml(lesson.topic)}</h1>
        <p class="scenario">${courseDone ? 'Course complete. Open Library to revisit any lesson.' : doneToday ? 'Today’s session is complete. Your next lesson opens tomorrow.' : 'A focused practice for your next meeting.'}</p>
        <p class="streak-line"><span class="flame" aria-hidden="true">◆</span> ${streak} Day Streak</p>
      </section>
      <section class="score-stage">
        <div class="score-layout">
          <div class="score-ring" style="--score:${item.score || 0}" aria-label="Today’s score ${item.score || 0} out of 100">
            <div class="score-value"><strong>${item.score || 0}</strong><span>out of 100</span></div>
          </div>
          <div class="score-copy">
            <p class="eyebrow">Today’s score</p>
            <h2>${doneToday ? 'Strong session.' : 'Ready when you are.'}</h2>
            <p>${doneToday ? `${formatDuration(item.trainingSeconds)} of focused training logged.` : `${sentenceCount} ${lesson.format === 'reusable-dialogues' ? 'dialogues' : 'expressions'} · ${lesson.speakingChallenge.targetSeconds}s speaking target`}</p>
            <button class="primary-button is-light" type="button" data-action="${doneToday ? 'show-result' : 'start-training'}">${doneToday ? 'View Result' : item.practiced?.length ? 'Continue Training' : 'Start Training'}</button>
          </div>
        </div>
      </section>
      ${doneToday ? `<button class="secondary-button button-block" type="button" data-action="review-lesson" data-day="${day}">回顾今天 · 再练拼写</button>` : ''}
      <div class="section-heading"><h2>Speaking logic</h2><span>10–15 min</span></div>
      ${logicMarkup(lesson.speakingLogic)}
      <div class="session-meta"><span>${sentenceCount} ${lesson.format === 'reusable-dialogues' ? 'dialogues · 2 rounds each' : 'core sentences'}</span><span>${contextSummary(lesson)}</span><span>${escapeHtml(lesson.level || 'Senior workplace')}</span></div>
    `;
  }

  function startTraining() {
    const day = lessonDayForToday();
    const lesson = getLesson(day);
    const progress = getProgress(day);
    const sentences = getSentences(lesson);
    const firstIncomplete = sentences.findIndex(sentence => !progress.practiced.includes(sentence.id)
      || !utils.sentenceSpellingComplete(state.spelling, day, sentence));
    session = {
      day,
      phase: firstIncomplete === -1 ? 'challenge' : 'practice',
      sentenceIndex: Math.max(0, firstIncomplete),
      active: true,
      speakingRunning: false,
      speakingSeconds: progress.speakingSeconds || 0,
      reviewPrompts: [],
      reviewAnswers: []
    };
    currentView = 'training';
    syncNavigation();
    renderTraining();
    window.scrollTo({ top: 0, behavior: 'instant' });
    startTicking();
  }

  function startTicking() {
    stopTicking();
    lastTick = Date.now();
    tickHandle = setInterval(tick, 250);
  }

  function stopTicking() {
    clearInterval(tickHandle);
    tickHandle = null;
  }

  function tick() {
    if (!session || !session.active || document.hidden) {
      lastTick = Date.now();
      return;
    }
    const now = Date.now();
    if (now - lastTick < 1000) return;
    const seconds = Math.min(2, Math.floor((now - lastTick) / 1000));
    lastTick += seconds * 1000;
    const progress = getProgress(session.day);
    const todayKey = utils.localDateKey();
    progress.trainingSeconds = (progress.trainingSeconds || 0) + seconds;
    state.stats.totalTrainingSeconds = (state.stats.totalTrainingSeconds || 0) + seconds;
    state.stats.trainingByDate[todayKey] = (state.stats.trainingByDate[todayKey] || 0) + seconds;
    if (session.speakingRunning) {
      session.speakingSeconds += seconds;
      progress.speakingSeconds = Math.max(progress.speakingSeconds || 0, session.speakingSeconds);
    }
    saveState();
    updateLiveTimers(progress);
  }

  function updateLiveTimers(progress) {
    const sessionClock = document.querySelector('#session-clock');
    if (sessionClock) sessionClock.textContent = formatDuration(progress.trainingSeconds);
    const challengeClock = document.querySelector('#challenge-clock');
    if (challengeClock) challengeClock.textContent = timerText(session.speakingSeconds);
    const orbit = document.querySelector('.challenge-orbit');
    if (orbit) orbit.style.setProperty('--timer-progress', `${Math.min(100, session.speakingSeconds / getLesson(session.day).speakingChallenge.targetSeconds * 100)}%`);
    const finishButton = document.querySelector('[data-action="stop-speaking"]');
    if (finishButton && session.speakingSeconds > 0) finishButton.disabled = false;
  }

  function renderTraining() {
    if (!session) return setView('today');
    const lesson = getLesson(session.day);
    const progress = getProgress(session.day);
    if (session.phase === 'practice') renderPractice(lesson, progress);
    if (session.phase === 'challenge') renderChallenge(lesson, progress);
    if (session.phase === 'review') renderRecallReview(lesson, progress);
    if (session.phase === 'realwork') renderRealWork(lesson, progress);
    if (session.phase === 'complete') renderCompletion(lesson, progress);
  }

  function trainingHeader(lesson, current, total, label = 'Sentence practice') {
    const percent = total ? current / total * 100 : 100;
    return `
      <header class="training-head">
        <div class="training-topline">
          <button class="back-button" type="button" data-action="exit-training">← Exit</button>
          <span id="session-clock" class="session-clock">${formatDuration(getProgress(lesson.day).trainingSeconds)}</span>
        </div>
        <div class="progress-track" aria-hidden="true"><div class="progress-fill" style="width:${percent}%"></div></div>
        <div class="progress-label"><span>${label}</span><span>${current} / ${total}</span></div>
      </header>`;
  }

  function renderPractice(lesson, progress) {
    const sentences = getSentences(lesson);
    const sentence = sentences[session.sentenceIndex];
    view.innerHTML = `
      ${trainingHeader(lesson, session.sentenceIndex + 1, sentences.length, sentence.dialogue ? 'Dialogue practice' : 'Sentence practice')}
      <article class="sentence-panel" key="${escapeHtml(sentence.id)}">
        <div class="sentence-label-row"><span class="sentence-id">${escapeHtml(sentence.id)}</span>${sentenceContextMarkup(sentence)}</div>
        ${spellingGuideMarkup()}
        ${practiceContentMarkup(sentence, lesson.day)}
        <button class="primary-button button-block" type="button" data-action="practice-sentence" disabled>请先完成拼写</button>
      </article>`;
    updateSpellingProgress();
  }

  function markSentencePracticed() {
    if (!session || session.phase !== 'practice') return;
    stopAudioPlayback();
    const lesson = getLesson(session.day);
    const sentences = getSentences(lesson);
    const progress = getProgress(session.day);
    const sentence = sentences[session.sentenceIndex];
    if (!utils.sentenceSpellingComplete(state.spelling, session.day, sentence)) {
      showToast('请先逐字完成所有句子的拼写');
      return;
    }
    if (!progress.practiced.includes(sentence.id)) progress.practiced.push(sentence.id);
    saveState();
    if (session.sentenceIndex < sentences.length - 1) session.sentenceIndex += 1;
    else session.phase = 'challenge';
    renderTraining();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderChallenge(lesson, progress) {
    const target = lesson.speakingChallenge.targetSeconds;
    const best = progress.speakingSeconds || 0;
    view.innerHTML = `
      ${trainingHeader(lesson, getSentences(lesson).length, getSentences(lesson).length, 'Speaking challenge')}
      <section class="challenge">
        <p class="eyebrow">Speaking challenge</p>
        <h1>Look up. Speak freely.</h1>
        <p class="challenge-instruction">${escapeHtml(lesson.speakingChallenge.instruction)}</p>
        ${best ? `<span class="record-chip">Current best · ${best}s</span>` : ''}
        <div class="challenge-orbit" style="--timer-progress:${Math.min(100, session.speakingSeconds / target * 100)}%">
          <div class="timer-content"><strong id="challenge-clock">${timerText(session.speakingSeconds)}</strong><span>${target} second target</span></div>
        </div>
        <div class="button-row">
          <button class="secondary-button" type="button" data-action="toggle-speaking">${session.speakingRunning ? 'Pause' : session.speakingSeconds ? 'Resume' : 'Start'}</button>
          <button class="primary-button" type="button" data-action="stop-speaking" ${session.speakingSeconds ? '' : 'disabled'}>Finish</button>
        </div>
        ${session.speakingSeconds ? '<button class="back-button" type="button" data-action="reset-speaking">Try again</button>' : ''}
      </section>`;
  }

  function toggleSpeaking() {
    session.speakingRunning = !session.speakingRunning;
    lastTick = Date.now();
    renderTraining();
  }

  function resetSpeaking() {
    session.speakingRunning = false;
    session.speakingSeconds = 0;
    renderTraining();
  }

  function buildReviewPrompts(day) {
    const priorPatterns = lessonData.lessons
      .filter(lesson => lesson.day < day && state.progress[String(lesson.day)]?.practiced?.length)
      .flatMap(lesson => getSentences(lesson).flatMap(sentence => (sentence.dialogue ? sentence.dialogue.turns.filter(turn => turn.reuse).map(turn => turn.reuse.template) : [sentence.pattern]).map(pattern => ({ day: lesson.day, topic: lesson.topic, pattern }))));
    if (!priorPatterns.length) return [];
    const offset = day % priorPatterns.length;
    return [priorPatterns[offset], priorPatterns[(offset + Math.max(1, Math.floor(priorPatterns.length / 2))) % priorPatterns.length]]
      .filter((item, index, list) => list.findIndex(other => other.pattern === item.pattern) === index)
      .slice(0, 2);
  }

  function finishSpeaking() {
    session.speakingRunning = false;
    const progress = getProgress(session.day);
    progress.speakingSeconds = Math.max(progress.speakingSeconds || 0, session.speakingSeconds);
    session.reviewPrompts = buildReviewPrompts(session.day);
    session.reviewAnswers = new Array(session.reviewPrompts.length).fill(null);
    if (!session.reviewPrompts.length) {
      progress.reviewPoints = 20;
      session.phase = 'realwork';
      showToast('First-day review credit: +20');
    } else {
      session.phase = 'review';
    }
    saveState();
    renderTraining();
  }

  function renderRecallReview(lesson, progress) {
    const prompts = session.reviewPrompts;
    const answered = session.reviewAnswers.filter(answer => answer !== null).length;
    view.innerHTML = `
      ${trainingHeader(lesson, answered, prompts.length, 'Memory check')}
      <p class="eyebrow">Quick review</p>
      <h1>Can you recall it?</h1>
      <p class="page-subtitle">Say each pattern aloud, then confirm honestly.</p>
      <div>${prompts.map((prompt, index) => `
        <article class="review-prompt">
          <span class="micro">Day ${prompt.day} · ${escapeHtml(prompt.topic)}</span>
          <p>${escapeHtml(prompt.pattern)}</p>
          <div class="binary-buttons">
            <button type="button" class="${session.reviewAnswers[index] === false ? 'is-selected' : ''}" data-action="answer-review" data-index="${index}" data-value="false">Not yet</button>
            <button type="button" class="${session.reviewAnswers[index] === true ? 'is-selected' : ''}" data-action="answer-review" data-index="${index}" data-value="true">Recalled it</button>
          </div>
        </article>`).join('')}</div>
      <button class="primary-button button-block" type="button" data-action="finish-review" ${answered === prompts.length ? '' : 'disabled'}>Continue</button>`;
  }

  function answerReview(index, value) {
    session.reviewAnswers[index] = value;
    renderTraining();
  }

  function finishReview() {
    const progress = getProgress(session.day);
    progress.reviewPoints = session.reviewAnswers.filter(Boolean).length * 10;
    session.phase = 'realwork';
    saveState();
    renderTraining();
  }

  function renderRealWork(lesson) {
    view.innerHTML = `
      ${trainingHeader(lesson, 1, 1, 'Real-world transfer')}
      <section class="challenge">
        <p class="eyebrow">Real Work Hit</p>
        <h1>Did it leave the practice room?</h1>
        <p class="challenge-instruction">Did you use today’s English in a real Teams, Zoom, or in-person meeting?</p>
        <div class="choice-stack">
          <button type="button" data-action="real-work" data-hits="0"><span>No, not yet</span><small>+0 points</small></button>
          <button type="button" data-action="real-work" data-hits="1"><span>Yes, once</span><small>+10 points</small></button>
          <button type="button" data-action="real-work" data-hits="2"><span>Yes, 2+ times</span><small>+20 points</small></button>
        </div>
      </section>`;
  }

  function completeTraining(hits) {
    if (!session) return;
    const lesson = getLesson(session.day);
    const progress = getProgress(session.day);
    const sentences = getSentences(lesson);
    const incomplete = sentences.findIndex(sentence => !progress.practiced.includes(sentence.id)
      || !utils.sentenceSpellingComplete(state.spelling, session.day, sentence));
    if (incomplete !== -1) {
      session.phase = 'practice';
      session.sentenceIndex = incomplete;
      renderTraining();
      window.scrollTo({ top: 0, behavior: 'instant' });
      showToast('完成每句拼写后，才能完成本次课程');
      return;
    }
    progress.realWorkHits = Number(hits);
    const score = utils.calculateScore({
      practicedCount: progress.practiced.length,
      totalSentences: sentences.length,
      speakingSeconds: progress.speakingSeconds,
      reviewPoints: progress.reviewPoints,
      realWorkHits: progress.realWorkHits
    });
    progress.breakdown = score;
    progress.score = score.total;
    progress.lastAttemptDate = utils.localDateKey();
    if (score.total >= utils.COMPLETION_SCORE && !progress.completedDate) {
      progress.completedDate = utils.localDateKey();
      progress.completedAt = new Date().toISOString();
    }
    saveState();
    session.phase = 'complete';
    session.active = false;
    stopTicking();
    renderTraining();
  }

  function renderCompletion(lesson, progress) {
    const passed = progress.score >= utils.COMPLETION_SCORE;
    const streak = utils.calculateStreak(state.progress);
    const total = state.stats.totalTrainingSeconds || totalTrainingSeconds();
    view.innerHTML = `
      <section class="completion">
        <div class="completion-mark" aria-hidden="true">${passed ? '✓' : '↗'}</div>
        <p class="eyebrow">${passed ? 'Training complete' : 'Session saved'}</p>
        <h1>${passed ? 'Target reached.' : 'One more push.'}</h1>
        <p class="final-score">${progress.score}<span> / 100</span></p>
        <p class="page-subtitle">${passed ? 'Clear practice. Measurable progress.' : 'Score 70 or more to complete this day.'}</p>
        <div class="completion-grid">
          <div><strong>${progress.speakingSeconds}s</strong><span>Speaking</span></div>
          <div><strong>+${progress.realWorkHits}</strong><span>Real Work Hits</span></div>
          <div><strong>${streak} ${streak === 1 ? 'day' : 'days'}</strong><span>Current streak</span></div>
          <div><strong>${formatDuration(total, true)}</strong><span>Total training</span></div>
        </div>
        <button class="primary-button button-block" type="button" data-action="finish-session">Done</button>
        <button class="secondary-button button-block" type="button" data-action="review-lesson" data-day="${lesson.day}">回顾课程 · 再练拼写</button>
        ${!passed ? '<button class="back-button" type="button" data-action="retry-session">Try this lesson again</button>' : ''}
      </section>`;
  }

  function totalTrainingSeconds() {
    return Object.values(state.progress).reduce((sum, item) => sum + (Number(item.trainingSeconds) || 0), 0);
  }

  function weeklyTrainingSeconds() {
    const ledger = state.stats.trainingByDate || {};
    if (Object.keys(ledger).length) return utils.weeklyTrainingSeconds(ledger);
    const today = new Date();
    const mondayOffset = (today.getDay() + 6) % 7;
    const mondayKey = utils.localDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset));
    return Object.values(state.progress).reduce((sum, item) => item.lastAttemptDate >= mondayKey ? sum + (Number(item.trainingSeconds) || 0) : sum, 0);
  }

  function statsSnapshot() {
    const completed = completedEntries();
    const items = Object.values(state.progress);
    const scores = completed.map(item => item.score);
    return {
      streak: utils.calculateStreak(state.progress),
      longestStreak: utils.longestStreak(state.progress),
      completed: completed.length,
      average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
      realWork: items.reduce((sum, item) => sum + (Number(item.realWorkHits) || 0), 0),
      speakingPB: Math.max(0, ...items.map(item => Number(item.speakingSeconds) || 0)),
      scorePB: Math.max(0, ...items.map(item => Number(item.score) || 0)),
      hitsPB: Math.max(0, ...items.map(item => Number(item.realWorkHits) || 0)),
      today: utils.trainingSecondsForDate(state.stats.trainingByDate),
      total: state.stats.totalTrainingSeconds || totalTrainingSeconds(),
      weekly: weeklyTrainingSeconds()
    };
  }

  function renderTrend(entries) {
    const values = entries.slice(0, 7).reverse();
    if (values.length < 2) return '<p class="micro">Complete two lessons to see your score trend.</p>';
    const width = 340;
    const height = 110;
    const points = values.map((item, index) => {
      const x = 8 + index * ((width - 16) / (values.length - 1));
      const y = height - 8 - (item.score / 100 * (height - 20));
      return { x, y, score: item.score };
    });
    const line = points.map(point => `${point.x},${point.y}`).join(' ');
    const area = `8,${height} ${line} ${width - 8},${height}`;
    return `<svg class="trend-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Recent score trend">
      <defs><linearGradient id="trendGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3155d9" stop-opacity=".22"/><stop offset="1" stop-color="#3155d9" stop-opacity="0"/></linearGradient></defs>
      <line class="guide" x1="8" x2="332" y1="35" y2="35"/><line class="guide" x1="8" x2="332" y1="76" y2="76"/>
      <polygon class="area" points="${area}"/><polyline class="line" points="${line}"/>
      ${points.map(point => `<circle cx="${point.x}" cy="${point.y}" r="4"><title>${point.score}</title></circle>`).join('')}
    </svg>`;
  }

  function renderProgress() {
    const stats = statsSnapshot();
    const history = completedEntries();
    view.innerHTML = `
      <p class="eyebrow">Your momentum</p>
      <h1 class="page-title">Progress</h1>
      <p class="page-subtitle">Small sessions, visible gains.</p>
      <section class="metric-hero">
        <p class="eyebrow">Current streak</p>
        <strong>${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}</strong>
        <p>Longest streak · ${stats.longestStreak} ${stats.longestStreak === 1 ? 'day' : 'days'}</p>
      </section>
      <div class="metric-grid">
        <div class="metric"><strong>${formatDuration(stats.total, true)}</strong><span>Total training</span></div>
        <div class="metric"><strong>${stats.completed} / ${lessonData.lessons.length}</strong><span>Lessons completed</span></div>
        <div class="metric"><strong>${stats.average}</strong><span>Average score</span></div>
        <div class="metric"><strong>${stats.realWork}</strong><span>Real Work Hits</span></div>
        <div class="metric"><strong>${stats.speakingPB}s</strong><span>Speaking PB</span></div>
        <div class="metric"><strong>${formatDuration(stats.today, true)}</strong><span>Today</span></div>
      </div>
      <div class="time-summary"><span>This week</span><strong>${formatDuration(stats.weekly, true)}</strong></div>
      <div class="section-heading"><h2>Personal best</h2><span>Your high-water marks</span></div>
      <div class="pb-list">
        <div><span>Longest speaking session</span><strong>${stats.speakingPB}s</strong></div>
        <div><span>Highest daily score</span><strong>${stats.scorePB}</strong></div>
        <div><span>Longest streak</span><strong>${stats.longestStreak} ${stats.longestStreak === 1 ? 'day' : 'days'}</strong></div>
        <div><span>Most Real Work Hits</span><strong>${stats.hitsPB}</strong></div>
      </div>
      <div class="section-heading"><h2>Score trend</h2><span>Last 7 completions</span></div>
      <div class="trend-wrap">${renderTrend(history)}</div>
      <div class="section-heading"><h2>Recent lessons</h2><span>${stats.scorePB} score PB</span></div>
      ${history.length ? `<div class="history-list">${history.slice(0, 8).map(item => `
        <button class="lesson-row" type="button" data-action="review-lesson" data-day="${item.day}">
          <span class="history-day">Day ${item.day}</span><span class="history-topic">${escapeHtml(getLesson(item.day)?.topic || '')}</span><span class="history-score ${item.score >= 70 ? 'pass' : ''}">${item.score}</span>
        </button>`).join('')}</div>` : '<div class="empty-state"><p>Your first completed lesson will appear here.</p></div>'}
    `;
  }

  function renderLibrary() {
    const current = lessonDayForToday();
    view.innerHTML = `
      <p class="eyebrow">${lessonData.lessons.length}-day programme</p>
      <h1 class="page-title">Library</h1>
      <p class="page-subtitle">已定位 Day ${current} · 所有课程都可回顾与重复拼写。</p>
      <div class="library-list">${lessonData.lessons.map(lesson => {
        const progress = state.progress[String(lesson.day)];
        const complete = progress?.score >= utils.COMPLETION_SCORE;
        const isCurrent = lesson.day === current;
        const rowClass = `${complete ? 'is-complete' : ''}${isCurrent ? ' is-current' : ''}`;
        const status = `${isCurrent ? 'Today’s lesson · ' : ''}${complete ? `✓ ${progress.score} points · Complete` : lesson.scenario}`;
        return `<button class="lesson-row ${rowClass}" type="button" data-action="review-lesson" data-day="${lesson.day}" ${isCurrent ? 'aria-current="step"' : ''}>
          <span class="day-number">${String(lesson.day).padStart(2, '0')}</span>
          <span><strong>${escapeHtml(lesson.topic)}</strong><small>${escapeHtml(status)}</small></span><span class="row-arrow">›</span>
        </button>`;
      }).join('')}</div>`;
    requestAnimationFrame(() => {
      if (currentView === 'library') view.querySelector('.library-list .is-current')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }

  function renderLessonReview() {
    const lesson = getLesson(selectedLessonDay);
    if (!lesson) return setView('library');
    const sentences = getSentences(lesson);
    view.innerHTML = `
      <section class="review-sheet">
        <button class="back-button" type="button" data-nav="library">← Library</button>
        <p class="eyebrow">Day ${String(lesson.day).padStart(2, '0')} · Review mode</p>
        <h1>${escapeHtml(lesson.topic)}</h1>
        <p class="page-subtitle">${escapeHtml(lesson.scenario)}</p>
        <section class="spelling-summary">
          <p data-spelling-summary role="status"></p>
          <p>逐句输入即可记录拼写完成；不改变原有课程分数和连续学习记录。</p>
          ${spellingGuideMarkup()}
          <button class="secondary-button" type="button" data-action="restart-lesson-spelling">重新拼写这一天</button>
        </section>
        <div class="section-heading"><h2>Speaking logic</h2><span>${sentences.length} ${lesson.format === 'reusable-dialogues' ? 'dialogues' : 'expressions'}</span></div>
        ${logicMarkup(lesson.speakingLogic)}
        <div class="section-heading"><h2>${lesson.format === 'reusable-dialogues' ? 'Dialogues & reusable answers' : 'Core sentences'}</h2><span>${lesson.format === 'reusable-dialogues' ? '2 questions · 2 answers' : 'Tap for examples'}</span></div>
        ${sentences.map(sentence => `<article class="review-sentence">
          <div class="sentence-label-row"><span class="sentence-id">${escapeHtml(sentence.id)}</span>${sentenceContextMarkup(sentence)}</div>
          ${practiceContentMarkup(sentence, lesson.day, true)}
        </article>`).join('')}
      </section>`;
    updateSpellingProgress();
  }

  function activePracticeWords(limit = 3) {
    return [...state.wordBank]
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, limit);
  }

  function createTabsMarkup() {
    const tabs = [
      ['sentence', 'Sentence'],
      ['dialogue', 'Dialogue'],
      ['story', 'Story']
    ];
    return `<div class="create-tabs" role="tablist" aria-label="Create practice type">${tabs.map(([id, label]) => `
      <button type="button" role="tab" class="${createMode === id ? 'is-active' : ''}" aria-selected="${createMode === id}" data-action="create-mode" data-mode="${id}">${label}</button>`).join('')}</div>`;
  }

  function renderCreate() {
    const dueCount = state.wordBank.filter(word => utils.isWordDue(word)).length;
    view.innerHTML = `
      <p class="eyebrow">Use what you learn</p>
      <h1 class="page-title">Create</h1>
      <p class="page-subtitle">Make a sentence. Use it in a scene. Turn it into a story.</p>
      <div class="create-summary" aria-label="Personal vocabulary summary">
        <div><strong>${state.wordBank.length}</strong><span>My words</span></div>
        <div><strong>${dueCount}</strong><span>Review now</span></div>
        <div><strong>${state.stories.length}</strong><span>Stories</span></div>
      </div>
      ${createTabsMarkup()}
      <div class="create-workspace">${createMode === 'sentence' ? sentenceCreatorMarkup() : createMode === 'dialogue' ? dialogueCreatorMarkup() : storyCreatorMarkup()}</div>`;
  }

  function sentenceCreatorMarkup() {
    const dueWords = state.wordBank.filter(word => utils.isWordDue(word));
    if (!reviewWordId || !dueWords.some(word => word.id === reviewWordId)) reviewWordId = dueWords[0]?.id || null;
    const reviewWord = dueWords.find(word => word.id === reviewWordId);
    return `
      <section class="create-section">
        <div class="section-heading"><h2>Make it yours</h2><span>New word → own sentence</span></div>
        <form id="word-form" class="create-form">
          <label><span>New word</span><input name="word" type="text" autocapitalize="none" autocomplete="off" maxlength="40" placeholder="e.g. clarify" required></label>
          <label><span>中文意思</span><input name="meaning" type="text" maxlength="80" placeholder="e.g. 澄清；说明" required></label>
          <label><span>Your sentence</span><textarea name="sentence" rows="3" maxlength="240" placeholder="I’d like to clarify the expected result." required></textarea></label>
          <button class="primary-button button-block" type="submit">Save word & sentence</button>
        </form>
      </section>
      <section class="create-section review-zone">
        <div class="section-heading"><h2>Review</h2><span>${dueWords.length} due</span></div>
        ${reviewWord ? `<article class="word-review">
          <p class="micro">Say the meaning, then make a fresh sentence.</p>
          <strong>${escapeHtml(reviewWord.word)}</strong>
          ${reviewRevealed ? `<div class="review-answer"><p>${escapeHtml(reviewWord.meaning || 'Meaning not added')}</p><q>${escapeHtml(reviewWord.sentence || 'Add your own sentence next time.')}</q></div>
            <div class="button-row"><button class="quiet-button" type="button" data-action="review-word" data-result="again">Again</button><button class="primary-button" type="button" data-action="review-word" data-result="good">Got it</button></div>`
            : '<button class="secondary-button button-block" type="button" data-action="reveal-word">Show meaning & sentence</button>'}
        </article>` : '<div class="calm-empty"><strong>You’re caught up.</strong><p>Add a word above or come back tomorrow.</p></div>'}
      </section>
      <section class="create-section">
        <div class="section-heading"><h2>My word bank</h2><span>Saved on this device</span></div>
        ${state.wordBank.length ? `<div class="word-bank">${[...state.wordBank].reverse().slice(0, 20).map(word => `
          <div class="word-row"><span><strong>${escapeHtml(word.word)}</strong><small>${escapeHtml(word.meaning || 'Add a meaning')}</small></span><button type="button" data-action="delete-word" data-id="${escapeHtml(word.id)}" aria-label="Delete ${escapeHtml(word.word)}">×</button></div>`).join('')}</div>` : '<div class="calm-empty"><p>Your saved words will appear here.</p></div>'}
      </section>`;
  }

  function dialogueCreatorMarkup() {
    const scenario = DIALOGUE_SCENARIOS[dialoguePromptIndex % DIALOGUE_SCENARIOS.length];
    const words = activePracticeWords(3);
    return `
      <section class="prompt-stage">
        <div class="prompt-topline"><span>${escapeHtml(scenario.place)}</span><button type="button" data-action="next-dialogue">New scene ↻</button></div>
        <p class="eyebrow">Real dialogue</p>
        <h2>${escapeHtml(scenario.title)}</h2>
        <p class="scene-partner">${escapeHtml(scenario.partner)} says:</p>
        <blockquote>“${escapeHtml(scenario.opening)}”</blockquote>
        <p class="scene-task">${escapeHtml(scenario.task)}</p>
        <div class="practice-words"><span>Try to use</span>${words.length ? words.map(word => `<b>${escapeHtml(word.word)}</b>`).join('') : '<b>clear</b><b>need</b><b>next</b>'}</div>
      </section>
      <form id="dialogue-form" class="create-form response-form">
        <label><span>Your reply</span><textarea name="response" rows="5" maxlength="600" placeholder="Write it first, then look up and say it aloud." required></textarea></label>
        <button class="primary-button button-block" type="submit">Save response</button>
      </form>
      <p class="saved-note">${state.dialogues.length} saved dialogue ${state.dialogues.length === 1 ? 'reply' : 'replies'}.</p>
      ${state.dialogues.length ? `<div class="saved-practice"><p class="eyebrow">Recent replies</p>${state.dialogues.slice(0, 5).map(item => `<details><summary>${escapeHtml(item.title)}<span>${escapeHtml((item.createdAt || '').slice(0, 10))}</span></summary><p>${escapeHtml(item.response)}</p></details>`).join('')}</div>` : ''}`;
  }

  function storyCreatorMarkup() {
    const prompt = STORY_PROMPTS[storyPromptIndex % STORY_PROMPTS.length];
    const words = activePracticeWords(3);
    return `
      <section class="prompt-stage story-stage">
        <div class="prompt-topline"><span>60-second story</span><button type="button" data-action="next-story">New prompt ↻</button></div>
        <p class="eyebrow">Impromptu speaking</p>
        <h2>${escapeHtml(prompt.title)}</h2>
        <ol class="story-beats"><li><span>1</span>${escapeHtml(prompt.setup)}</li><li><span>2</span>${escapeHtml(prompt.turn)}</li><li><span>3</span>${escapeHtml(prompt.ending)}</li></ol>
        <div class="practice-words"><span>Work these in</span>${words.length ? words.map(word => `<b>${escapeHtml(word.word)}</b>`).join('') : '<b>change</b><b>because</b><b>finally</b>'}</div>
      </section>
      <form id="story-form" class="create-form response-form">
        <label><span>Your story notes</span><textarea name="story" rows="6" maxlength="1200" placeholder="Use short notes, then tell the story without reading." required></textarea></label>
        <button class="primary-button button-block" type="submit">Save story</button>
      </form>
      <p class="saved-note">${state.stories.length} ${state.stories.length === 1 ? 'story' : 'stories'} saved for future retelling.</p>
      ${state.stories.length ? `<div class="saved-practice"><p class="eyebrow">Retell these</p>${state.stories.slice(0, 5).map(item => `<details><summary>${escapeHtml(item.title)}<span>${escapeHtml((item.createdAt || '').slice(0, 10))}</span></summary><p>${escapeHtml(item.text)}</p></details>`).join('')}</div>` : ''}`;
  }

  function getReading(id) {
    return readingData.readings.find(reading => reading.id === id);
  }

  function wordSource(word, day) {
    return readingData.readings.find(r => r.day <= day && Object.hasOwn(r.glossary, word));
  }

  function readingMeaning(reading, source, word) {
    return reading.contextGloss?.[word] || source.glossary[word];
  }

  function readingWordMarkup(paragraph, reading) {
    return paragraph.split(/([A-Za-z]+(?:[’'-][A-Za-z]+)*)/g).map(token => {
      const key = token.toLowerCase();
      const fresh = Object.hasOwn(reading.glossary, key);
      if (!fresh && !reading.review.includes(key)) return escapeHtml(token);
      return `<button type="button" class="reading-word${fresh ? '' : ' is-review'}" data-action="lookup-word" data-word="${escapeHtml(key)}">${escapeHtml(token)}</button>`;
    }).join('');
  }

  function renderReading() {
    if (selectedReadingId) return renderReadingDetail();
    const books = readingData.readings;
    const read = new Set(state.reading.completed);
    const published = books.reduce((sum, r) => sum + Object.keys(r.glossary).length, 0);
    view.innerHTML = `
      <p class="eyebrow">Reading · Banking IT</p>
      <h1 class="page-title">${escapeHtml(readingData.title)}</h1>
      <p class="page-subtitle">30 天阅读计划 · 已上线前 ${books.length} 天，共 ${published} 个新词。</p>
      <div class="reading-progress"><strong>${books.filter(r => read.has(r.id)).length}<span> / ${books.length}</span></strong><p>篇已读 · 词义自测单独记录</p></div>
      <div class="reading-list">${books.map(r => `
        <button type="button" class="reading-row" data-action="open-reading" data-id="${r.id}">
          <span class="reading-index">${read.has(r.id) ? '✓' : String(r.day).padStart(2,'0')}</span>
          <span><small>DAY ${r.day} · 50 个新词</small><strong>${escapeHtml(r.title)}</strong><em>${escapeHtml(r.summary)}</em></span>
          <b aria-hidden="true">›</b>
        </button>`).join('')}</div>`;
  }

  function drillMarkup(r, revealed = false) {
    const drill = utils.readingDrill(readingData, r, state.reading.drills);
    if (!drill.next) return `<p>本课 ${drill.total} 个词条已完成自测。</p><button class="secondary-button" data-action="restart-drill">再测一轮</button>`;
    const source = wordSource(drill.next, r.day);
    return `<p class="micro">本课已认出 ${drill.total - drill.remaining} / ${drill.total} · ${source.day === r.day ? '今日新词' : '复习 Day ' + source.day}</p>
      <h3 lang="en">${escapeHtml(drill.next)}</h3>
      ${revealed ? `<p>${escapeHtml(readingMeaning(r,source,drill.next))}</p><div class="reading-decisions"><button class="secondary-button" data-action="rate-word" data-rating="again">还不熟，稍后再看</button><button class="primary-button" data-action="rate-word" data-rating="known">记得词义</button></div>` : '<button class="secondary-button" data-action="reveal-definition">想好后查看释义</button>'}`;
  }

  function renderReadingDetail() {
    const r = getReading(selectedReadingId);
    if (!r) { selectedReadingId = null; return renderReading(); }
    const complete = state.reading.completed.includes(r.id);
    const due = readingData.readings.filter(p => readingData.intervals.includes(r.day-p.day)).map(p=>'Day '+p.day);
    const next = readingData.readings.find(p => p.day === r.day+1);
    view.innerHTML = `
      <article class="reader-view bank-reader">
        <button class="back-button" type="button" data-action="close-reading">← 阅读目录</button>
        <p class="eyebrow">Banking IT · Day ${r.day}</p>
        <h1 lang="en">${escapeHtml(r.title)}</h1>
        <p class="reader-summary">${escapeHtml(r.summary)}</p>
        <p class="tap-hint">实线：今日新词 · 虚线：文中复习词。点词查看本句中文义。</p>
        <div class="reader-copy" lang="en">${r.paragraphs.map(p=>`<section class="reading-paragraph"><p>${readingWordMarkup(p,r)}</p><aside lang="zh" aria-live="polite" class="inline-gloss"></aside></section>`).join('')}</div>
        <details class="reading-section"><summary>本课词表 · 50 个新词</summary><dl>${Object.entries(r.glossary).map(([w,m])=>`<dt>${escapeHtml(w)}</dt><dd>${escapeHtml(m)}</dd>`).join('')}</dl></details>
        <section class="reading-section"><h2>读懂了吗？</h2><p>先用自己的话回答，再点开核对。</p>${r.checks.map(([q,a])=>`<details><summary lang="en">${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join('')}</section>
        <details class="reading-section"><summary>词义自测 · 间隔复习</summary>
          <p>${due.length ? '本课回顾 '+due.join('、')+'，再测今日新词。' : '第 1 天先测新词，还没有到期旧词。'} 复习间隔按课程日计算：+1、+3、+7、+14、+29 天。不熟的词会再出现，进度自动保存。</p>
          <div id="reading-drill" aria-live="polite">${drillMarkup(r)}</div>
        </details>
        <div class="reader-actions"><button class="${complete ? 'secondary-button' : 'primary-button'} button-block" type="button" data-action="complete-reading">${complete ? '✓ 已读 · 撤销' : '标记本篇已读'}</button>
        ${next ? `<button class="secondary-button" data-action="open-reading" data-id="${next.id}">下一篇 · Day ${next.day} →</button>` : '<p class="micro">本期更新至 Day 5，可以回目录继续复习。</p>'}</div>
      </article>`;
  }

  function renderSettings() {
    view.innerHTML = `
      <p class="eyebrow">Local & private</p>
      <h1 class="page-title">Settings</h1>
      <p class="page-subtitle">Your learning data stays on this device unless you export it.</p>
      <section class="settings-group">
        <h2>App</h2>
        <button class="settings-row" type="button" data-action="install-app" id="settings-install">
          <span><strong>Install BA Speak</strong><small>Add it to your home screen</small></span><span class="row-action">Install</span>
        </button>
      </section>
      <section class="settings-group">
        <h2>Backup</h2>
        <button class="settings-row" type="button" data-action="export-progress"><span><strong>Export progress</strong><small>Download a JSON backup</small></span><span class="row-action">Export</span></button>
        <button class="settings-row" type="button" data-action="import-progress"><span><strong>Import progress</strong><small>Restore a previous JSON backup</small></span><span class="row-action">Import</span></button>
        <button class="settings-row danger" type="button" data-action="reset-progress"><span><strong>Reset all progress</strong><small>Permanently clear local learning data</small></span><span class="row-action">Reset</span></button>
      </section>
      <div class="version-list">App Version ${APP_VERSION}<br>Course Version ${escapeHtml(lessonData.contentVersion)}<br>Reading Version ${escapeHtml(readingData.contentVersion)}<br>Storage Version ${state.version}</div>`;
  }

  function makeId(prefix) {
    const suffix = globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}-${suffix}`;
  }

  function savePersonalWord(word, meaning, sentence, source = 'Personal') {
    const normalized = utils.normalizeWord(word);
    const existing = state.wordBank.find(item => utils.normalizeWord(item.word) === normalized);
    if (existing) {
      existing.meaning = meaning || existing.meaning;
      existing.sentence = sentence || existing.sentence;
      existing.source = source || existing.source;
      existing.dueDate = utils.localDateKey();
      return existing;
    }
    const item = {
      id: makeId('word'),
      word: String(word).trim(),
      meaning: String(meaning || '').trim(),
      sentence: String(sentence || '').trim(),
      source,
      createdAt: new Date().toISOString(),
      dueDate: utils.localDateKey(),
      intervalDays: 0,
      reviewCount: 0
    };
    state.wordBank.push(item);
    return item;
  }

  function exportProgress() {
    const payload = { product: 'BA English Speaking Trainer', exportedAt: new Date().toISOString(), appVersion: APP_VERSION, data: state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `ba-speak-backup-${utils.localDateKey()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Progress exported');
  }

  async function importProgress(file) {
    try {
      const parsed = JSON.parse(await file.text());
      const candidate = parsed.data || parsed;
      if (!candidate || typeof candidate !== 'object' || !candidate.progress) throw new Error('Invalid backup');
      state = utils.migrateState(candidate);
      state.stats.totalTrainingSeconds = totalTrainingSeconds();
      saveState();
      setView('progress');
      showToast('Progress restored');
    } catch (error) {
      showToast('That backup file is not valid');
    } finally {
      importInput.value = '';
    }
  }

  async function promptInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      installButton.hidden = true;
      return;
    }
    showToast('Use your browser menu, then choose “Add to Home Screen”');
  }

  view.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.nav) return setView(button.dataset.nav);
    const action = button.dataset.action;
    if (action === 'reset-spelling') {
      const input = button.closest('[data-spelling-key]').querySelector('[data-spelling-input]');
      input.value = '';
      updateSpellingInput(input);
      input.focus();
      return;
    }
    if (action === 'restart-lesson-spelling' && currentView === 'review') {
      const lesson = getLesson(selectedLessonDay);
      getSentences(lesson).forEach(sentence => utils.spellingTargets(sentence).forEach(target => {
        delete state.spelling[utils.spellingKey(lesson.day, sentence.id, target.id)];
      }));
      saveState();
      renderLessonReview();
      view.querySelector('[data-spelling-input]')?.focus();
      showToast('已开始新一轮拼写，原有课程成绩保持不变');
      return;
    }
    if (action === 'toggle-dialogue-answers') {
      stopAudioPlayback();
      const hidden = button.closest('.dialogue-practice').classList.toggle('answers-hidden');
      button.setAttribute('aria-pressed', String(hidden));
      button.textContent = hidden ? '显示回答 · 查看句型' : '隐藏回答 · 听问题开口说';
      return;
    }
    if (action === 'play-audio') {
      if (button === activeAudioButton) {
        stopAudioPlayback();
        return;
      }
      const rates = button.dataset.mode === 'shadow' ? [1, 0.74, 1] : [Number(button.dataset.rate) || 1];
      playAudio(button.dataset.audio, rates, button);
      return;
    }
    if (action === 'start-training') startTraining();
    if (action === 'show-result') {
      const day = lessonDayForToday();
      session = { day, phase: 'complete', active: false };
      currentView = 'training';
      renderTraining();
    }
    if (action === 'exit-training') setView('today');
    if (action === 'practice-sentence') markSentencePracticed();
    if (action === 'toggle-speaking') toggleSpeaking();
    if (action === 'reset-speaking') resetSpeaking();
    if (action === 'stop-speaking') finishSpeaking();
    if (action === 'answer-review') answerReview(Number(button.dataset.index), button.dataset.value === 'true');
    if (action === 'finish-review') finishReview();
    if (action === 'real-work') completeTraining(Number(button.dataset.hits));
    if (action === 'finish-session') setView('today');
    if (action === 'retry-session') startTraining();
    if (action === 'review-lesson') {
      setView('review', { day: Number(button.dataset.day) });
    }
    if (action === 'create-mode') {
      createMode = button.dataset.mode;
      reviewRevealed = false;
      renderCreate();
    }
    if (action === 'reveal-word') {
      reviewRevealed = true;
      renderCreate();
    }
    if (action === 'review-word') {
      const index = state.wordBank.findIndex(word => word.id === reviewWordId);
      if (index !== -1) state.wordBank[index] = utils.reviewWord(state.wordBank[index], button.dataset.result);
      reviewWordId = null;
      reviewRevealed = false;
      saveState();
      renderCreate();
      showToast(button.dataset.result === 'good' ? 'Next review scheduled' : 'Keep it in today’s review');
    }
    if (action === 'delete-word') {
      const word = state.wordBank.find(item => item.id === button.dataset.id);
      if (word && confirm(`Remove “${word.word}” from My words?`)) {
        state.wordBank = state.wordBank.filter(item => item.id !== button.dataset.id);
        if (reviewWordId === button.dataset.id) reviewWordId = null;
        saveState();
        renderCreate();
        showToast('Word removed');
      }
    }
    if (action === 'next-dialogue') {
      dialoguePromptIndex = (dialoguePromptIndex + 1) % DIALOGUE_SCENARIOS.length;
      renderCreate();
    }
    if (action === 'next-story') {
      storyPromptIndex = (storyPromptIndex + 1) % STORY_PROMPTS.length;
      renderCreate();
    }
    if (action === 'open-reading') {
      selectedReadingId = button.dataset.id;
      state.reading.lastBookId = selectedReadingId;
      saveState();
      renderReading();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (action === 'close-reading') {
      selectedReadingId = null;
      renderReading();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (action === 'lookup-word') {
      const reading = getReading(selectedReadingId);
      const word = button.dataset.word;
      const source = wordSource(word, reading.day);
      if (!source) return;
      view.querySelectorAll('.inline-gloss').forEach(el => el.replaceChildren());
      view.querySelector('.reading-word.is-selected')?.classList.remove('is-selected');
      button.classList.add('is-selected');
      const aside = button.closest('.reading-paragraph').querySelector('.inline-gloss');
      const saved = state.wordBank.some(w => utils.normalizeWord(w.word) === word);
      aside.innerHTML = `<div class="word-lookup"><div><span>Day ${source.day} · ${reading.day === source.day ? '新词' : '复习词'}</span><strong>${escapeHtml(word)}</strong><p>${escapeHtml(readingMeaning(reading,source,word))}</p></div>
        <button class="secondary-button" data-action="save-reading-word" data-word="${escapeHtml(word)}" ${saved ? 'disabled' : ''}>${saved ? '已存入 My words' : '+ My words'}</button></div>`;
      aside.scrollIntoView({block:'nearest', behavior:'instant'});
    }
    if (action === 'save-reading-word') {
      const reading = getReading(selectedReadingId);
      const word = button.dataset.word;
      const source = wordSource(word, reading.day);
      if (!source) return;
      savePersonalWord(word, readingMeaning(reading,source,word), '', 'Reading · Day ' + reading.day);
      saveState();
      button.disabled = true;
      button.textContent = '已存入 My words';
    }
    if (['reveal-definition','rate-word','restart-drill'].includes(action)) {
      const r = getReading(selectedReadingId);
      if (!r) return;
      const records = state.reading.drills ||= {};
      const entry = records[r.id] ||= {};
      const word = utils.readingDrill(readingData, r, records).next;
      if (action === 'rate-word' && word) {
        entry.again = (Array.isArray(entry.again) ? entry.again : []).filter(w => w !== word);
        if (button.dataset.rating === 'known') entry.known = [...new Set([...(Array.isArray(entry.known) ? entry.known : []), word])];
        else entry.again.push(word);
        saveState();
      }
      if (action === 'restart-drill') { delete records[r.id]; saveState(); }
      const panel = view.querySelector('#reading-drill');
      panel.innerHTML = drillMarkup(r, action === 'reveal-definition');
      panel.querySelector('button')?.focus({preventScroll:true});
    }
    if (action === 'complete-reading') {
      const completed = new Set(state.reading.completed);
      const add = !completed.has(selectedReadingId);
      if (add) completed.add(selectedReadingId); else completed.delete(selectedReadingId);
      state.reading.completed = [...completed];
      saveState();
      button.textContent = add ? '✓ 已读 · 撤销' : '标记本篇已读';
      button.classList.toggle('primary-button', !add);
      button.classList.toggle('secondary-button', add);
      showToast(add ? '已记录本篇阅读' : '已撤销已读标记');
    }
    if (action === 'export-progress') exportProgress();
    if (action === 'import-progress') importInput.click();
    if (action === 'install-app') promptInstall();
    if (action === 'reset-progress' && confirm('Reset all learning progress on this device? This cannot be undone.')) {
      state = utils.defaultState();
      saveState();
      renderSettings();
      showToast('All progress reset');
    }
  });

  view.addEventListener('input', event => {
    if (event.target.matches('[data-spelling-input]')) {
      if (!event.isComposing) updateSpellingInput(event.target);
      return;
    }
    if (!event.target.matches('[data-swap-input]')) return;
    const block = event.target.closest('.answer-reuse');
    const values = [...block.querySelectorAll('[data-swap-input]')].map(input => input.value.trim());
    let index = 0;
    block.querySelector('.swap-preview').textContent = block.dataset.pattern.replace(/\[[^\]]+\]/g, label => values[index++] || label);
  });

  view.addEventListener('compositionend', event => {
    if (event.target.matches('[data-spelling-input]')) updateSpellingInput(event.target);
  });

  // This exercise is for keyboard practice, not copying the displayed answer.
  ['paste', 'drop'].forEach(type => view.addEventListener(type, event => {
    if (!event.target.matches('[data-spelling-input]')) return;
    event.preventDefault();
    showToast('拼写练习请使用键盘逐字输入，不支持粘贴');
  }));

  view.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const formData = new FormData(form);
    if (form.id === 'word-form') {
      const word = String(formData.get('word') || '').trim();
      const meaning = String(formData.get('meaning') || '').trim();
      const sentence = String(formData.get('sentence') || '').trim();
      if (!sentence.toLowerCase().includes(word.toLowerCase())) {
        showToast('Use the new word in your sentence');
        form.elements.sentence.focus();
        return;
      }
      const saved = savePersonalWord(word, meaning, sentence);
      reviewWordId = saved.id;
      reviewRevealed = false;
      saveState();
      renderCreate();
      showToast('Saved to My words');
    }
    if (form.id === 'dialogue-form') {
      const scenario = DIALOGUE_SCENARIOS[dialoguePromptIndex % DIALOGUE_SCENARIOS.length];
      state.dialogues.unshift({ id: makeId('dialogue'), title: scenario.title, response: String(formData.get('response') || '').trim(), words: activePracticeWords(3).map(word => word.word), createdAt: new Date().toISOString() });
      state.dialogues = state.dialogues.slice(0, 100);
      saveState();
      dialoguePromptIndex = (dialoguePromptIndex + 1) % DIALOGUE_SCENARIOS.length;
      renderCreate();
      showToast('Dialogue reply saved');
    }
    if (form.id === 'story-form') {
      const prompt = STORY_PROMPTS[storyPromptIndex % STORY_PROMPTS.length];
      state.stories.unshift({ id: makeId('story'), title: prompt.title, text: String(formData.get('story') || '').trim(), words: activePracticeWords(3).map(word => word.word), createdAt: new Date().toISOString() });
      state.stories = state.stories.slice(0, 100);
      saveState();
      storyPromptIndex = (storyPromptIndex + 1) % STORY_PROMPTS.length;
      renderCreate();
      showToast('Story saved for retelling');
    }
  });

  document.querySelectorAll('[data-nav]').forEach(button => button.addEventListener('click', () => setView(button.dataset.nav)));
  importInput.addEventListener('change', () => importInput.files[0] && importProgress(importInput.files[0]));
  installButton.addEventListener('click', promptInstall);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installButton.hidden = false;
  });
  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAudioPlayback();
    if (!session) return;
    lastTick = Date.now();
    if (document.hidden && session.speakingRunning) {
      session.speakingRunning = false;
      showToast('Speaking timer paused');
    }
  });

  function updateNetworkStatus() {
    offlinePill.hidden = navigator.onLine;
  }

  async function init() {
    updateNetworkStatus();
    try {
      const [lessonResponse, readingResponse] = await Promise.all([
        fetch(`./data/lessons.json?v=${APP_VERSION}`, { cache: 'no-cache' }),
        fetch(`./data/bank-readings.json?v=${APP_VERSION}`, { cache: 'no-cache' })
      ]);
      if (!lessonResponse.ok) throw new Error(`Lessons failed: ${lessonResponse.status}`);
      if (!readingResponse.ok) throw new Error(`Readings failed: ${readingResponse.status}`);
      lessonData = await lessonResponse.json();
      readingData = await readingResponse.json();
      if (!Array.isArray(lessonData.lessons) || !lessonData.lessons.length || !lessonData.lessons.every((lesson, i) => lesson.day === i + 1)) throw new Error('Expected consecutive lessons starting at Day 1');
      if (!Array.isArray(readingData.readings) || !readingData.readings.length) throw new Error('Bank reading course is unavailable');
      state.stats.totalTrainingSeconds = totalTrainingSeconds();
      saveState();
      render();
      if ('serviceWorker' in navigator && location.protocol !== 'file:') {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadServiceWorkerController) {
            hadServiceWorkerController = true;
            return;
          }
          if (reloadingForUpdate) return;
          reloadingForUpdate = true;
          location.reload();
        });
        navigator.serviceWorker.register('./service-worker.js')
          .then(registration => registration.update())
          .catch(() => {});
      }
    } catch (error) {
      view.innerHTML = `<section class="error-state"><div><h1>Content unavailable</h1><p>Start the app through a local web server, then try again.</p><button class="primary-button" type="button" onclick="location.reload()">Reload</button></div></section>`;
      console.error(error);
    }
  }

  window.addEventListener('pagehide', stopAudioPlayback);
  init();
})();
