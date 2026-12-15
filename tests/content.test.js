const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const content = require('../data/lessons.json');
const readings = require('../data/readings.json');

const OPERATORS = {
  come: /\b(?:come|comes|came|coming)\b/i,
  get: /\b(?:get|gets|got|getting)\b/i,
  give: /\b(?:give|gives|gave|given|giving)\b/i,
  go: /\b(?:go|goes|went|gone|going)\b/i,
  keep: /\b(?:keep|keeps|kept|keeping)\b/i,
  let: /\b(?:let|lets|letting)\b/i,
  make: /\b(?:make|makes|made|making)\b/i,
  put: /\b(?:put|puts|putting)\b/i,
  seem: /\b(?:seem|seems|seemed|seeming)\b/i,
  take: /\b(?:take|takes|took|taken|taking)\b/i,
  be: /\b(?:be|am|is|are|was|were|been|being)\b/i,
  do: /\b(?:do|does|did|done|doing)\b/i,
  have: /\b(?:have|has|had|having)\b/i,
  say: /\b(?:say|says|said|saying)\b/i,
  see: /\b(?:see|sees|saw|seen|seeing)\b/i,
  send: /\b(?:send|sends|sent|sending)\b/i,
  may: /\bmay\b/i,
  will: /\bwill\b/i
};

test('course covers Days 1–80 in order and has the current content version', () => {
  assert.equal(content.contentVersion, '2026.12.15');
  assert.deepEqual(content.lessons.map(l => l.day), Array.from({length:80}, (_,i)=>i+1));
});

test('Days 11–80 contain three work sentences and one life sentence', () => {
  for (const lesson of content.lessons.filter(item => item.day >= 11)) {
    assert.equal(lesson.sections.length, 2, `Day ${lesson.day} section count`);
    const sentences = lesson.sections.flatMap(section => section.sentences);
    assert.equal(sentences.length, 4, `Day ${lesson.day} sentence count`);
    assert.equal(sentences.filter(sentence => sentence.context === 'Work').length, 3, `Day ${lesson.day} work count`);
    assert.equal(sentences.filter(sentence => sentence.context === 'Life').length, 1, `Day ${lesson.day} life count`);
    assert.deepEqual(sentences.map(sentence => sentence.id), ['S1', 'S2', 'S3', 'S4'], `Day ${lesson.day} sentence IDs`);
    assert.equal(lesson.sentencePatterns.length, 4, `Day ${lesson.day} pattern count`);
  }
});

test('every Basic English sentence in Days 11–18 uses at least one operator', () => {
  for (const lesson of content.lessons.filter(item => item.day >= 11 && item.day <= 18)) {
    for (const sentence of lesson.sections.flatMap(section => section.sentences)) {
      assert.ok(Object.values(OPERATORS).some(pattern => pattern.test(sentence.text)), `Day ${lesson.day} ${sentence.id}: ${sentence.text}`);
    }
  }
});

test('Days 11–80 cover all 18 Basic English operators', () => {
  const revisedText = content.lessons
    .filter(item => item.day >= 11)
    .flatMap(item => item.sections.flatMap(section => section.sentences.map(sentence => sentence.text)))
    .join(' ');
  const missing = Object.entries(OPERATORS)
    .filter(([, pattern]) => !pattern.test(revisedText))
    .map(([operator]) => operator);
  assert.deepEqual(missing, []);
});

test('Days 19–41 retain all 12 Golden Sentence frames with explicit parts', () => {
  const frameCounts = new Map();
  for (const lesson of content.lessons.filter(item => item.day >= 19 && item.day <= 41)) {
    const sentences = lesson.sections.flatMap(section => section.sentences);
    sentences.forEach((sentence, index) => {
      const expectedFrame = ((lesson.day - 19) * 4 + index) % 12 + 1;
      const grammar = sentence.deconstruction;
      assert.equal(grammar.frame, expectedFrame, `Day ${lesson.day} ${sentence.id} frame`);
      assert.ok(grammar.model && grammar.skeleton && grammar.name, `Day ${lesson.day} ${sentence.id} grammar metadata`);
      assert.equal(grammar.segments.map(segment => segment.text).join(''), sentence.text, `Day ${lesson.day} ${sentence.id} segments`);
      assert.ok(grammar.segments.some(segment => segment.kind === 'fixed'), `Day ${lesson.day} ${sentence.id} fixed grammar`);
      assert.ok(grammar.segments.some(segment => segment.kind === 'slot' && segment.label), `Day ${lesson.day} ${sentence.id} replaceable slot`);
      assert.equal(sentence.examples.length, 2, `Day ${lesson.day} ${sentence.id} alternatives`);
      assert.equal(new Set([sentence.text, ...sentence.examples]).size, 3, `Day ${lesson.day} ${sentence.id} alternatives must be distinct`);
      frameCounts.set(grammar.frame, (frameCounts.get(grammar.frame) || 0) + 1);
    });
  }
  assert.deepEqual([...frameCounts.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.ok([...frameCounts.values()].every(count => count >= 7), 'each Golden Sentence frame should repeat at least seven times');
});

test('Days 42–80 have two-round dialogues and two reusable answers in every scene', () => {
  const lessons = content.lessons.filter(item => item.day >= 42);
  assert.equal(lessons.length, 39);
  const patterns = new Map();
  for (const lesson of lessons) for (const sentence of lesson.sections.flatMap(section => section.sentences)) {
    const dialogue = sentence.dialogue;
    assert.ok(dialogue.scene && dialogue.role && dialogue.partner);
    assert.deepEqual(dialogue.turns.map(turn=>turn.speaker), ['Q1','A1','Q2','A2']);
    assert.equal(sentence.context, sentence.id === 'S4' ? 'Life' : 'Work');
    for (const turn of dialogue.turns) {
      if (turn.speaker.startsWith('Q')) { assert.ok(turn.text.endsWith('?')); continue; }
      const reuse = turn.reuse;
      assert.ok(reuse.template && reuse.purpose && reuse.guidance);
      assert.equal(reuse.segments.map(s=>s.text).join(''), turn.text);
      assert.ok(reuse.segments.some(s=>s.kind === 'fixed'));
      assert.ok(reuse.segments.some(s=>s.kind === 'slot' && s.label));
      let index=0;const slots=reuse.segments.filter(s=>s.kind==='slot');
      assert.equal(reuse.template.replace(/\[[^\]]+\]/g,()=>slots[index++].text),turn.text);
      assert.equal(reuse.examples.length,2);
      assert.equal(new Set([turn.text,...reuse.examples]).size,3,`${lesson.day} ${sentence.id} ${turn.speaker} unique examples`);
      assert.ok(!/[\[\]~|]/.test(turn.text));
      patterns.set(reuse.patternId,(patterns.get(reuse.patternId)||0)+1);
    }
    assert.equal(sentence.text,dialogue.turns[1].text);
    assert.deepEqual(sentence.examples,dialogue.turns[1].reuse.examples);
  }
  assert.ok([...patterns.values()].filter(count=>count>1).length >= 25, 'Frames repeat across scenes');
});

test('Days 61–80 teach 80 distinct lead lines and deliberately revisit everyday frames', () => {
  const frames = new Map();
  const leadLines = [];
  require('../scripts/everyday_frames.cjs')(id => frames.set(id, new Set()));
  for (const lesson of content.lessons.slice(60)) {
    for (const s of lesson.sections.flatMap(section => section.sentences)) {
      leadLines.push(s.text);
      for (const turn of s.dialogue.turns) frames.get(turn.reuse?.patternId)?.add(lesson.day);
    }
  }
  assert.equal(new Set(leadLines).size, 80);
  for (const [id, days] of frames) assert.ok(days.size >= 2, id + ' should recur on different days');
});

test('every core sentence, dialogue turn, and reuse example has a generated audio file', () => {
  const expected = [];
  for (const lesson of content.lessons) {
    for (const sentence of lesson.sections.flatMap(section => section.sentences)) {
      const prefix = `day-${String(lesson.day).padStart(2, '0')}-${sentence.id.toLowerCase()}`;
      expected.push(`${prefix}.mp3`);
      sentence.examples.forEach((example, index) => expected.push(`${prefix}-e${index + 1}.mp3`));
      for (const turn of sentence.dialogue?.turns || []) {
        expected.push(`${prefix}-${turn.speaker.toLowerCase()}.mp3`);
        if (turn.speaker === 'A2') turn.reuse.examples.forEach((_,index)=>expected.push(`${prefix}-a2-e${index+1}.mp3`));
      }
    }
  }

  const audioDirectory = path.join(__dirname, '..', 'assets', 'audio');
  const actual = fs.readdirSync(audioDirectory).filter(file => file.endsWith('.mp3')).sort();
  assert.deepEqual(actual, expected.sort());
  for (const filename of actual) {
    assert.ok(fs.statSync(path.join(audioDirectory, filename)).size > 1_000, `${filename} is unexpectedly small`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(audioDirectory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.voice, 'en-US-AriaNeural');
  assert.equal(manifest.contentVersion, content.contentVersion);
  assert.equal(manifest.clips, expected.length);
});

test('reading library has 10 sourced public-domain excerpts with useful glossaries', () => {
  assert.equal(readings.contentVersion, '2026.10.16');
  assert.equal(readings.readings.length, 10);
  assert.equal(new Set(readings.readings.map(item => item.id)).size, 10);
  for (const reading of readings.readings) {
    assert.ok(reading.title && reading.author && reading.summary, `${reading.id} metadata`);
    assert.ok(reading.text.split(/\s+/).length >= 25, `${reading.id} excerpt is too short`);
    assert.ok(/^https:\/\/www\.gutenberg\.org\//.test(reading.sourceUrl), `${reading.id} source`);
    assert.ok(Object.keys(reading.glossary).length >= 8, `${reading.id} glossary is too small`);
    for (const word of Object.keys(reading.glossary)) {
      assert.match(reading.text.toLowerCase().replace(/’/g, "'"), new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `${reading.id}: ${word}`);
    }
  }
});

test('HTML, JavaScript and service-worker cache use one release version', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const serviceWorker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = packageJson.version;
  assert.ok(serviceWorker.includes(`'./data/lessons.json?v=${version}'`), 'offline lesson data must match the release');

  assert.match(app, new RegExp(`APP_VERSION = '${version.replaceAll('.', '\\.')}'`));
  assert.match(serviceWorker, new RegExp(`CACHE_VERSION = 'ba-speak-v${version.replaceAll('.', '\\.')}'`));
  for (const asset of ['styles.css', 'logic.js', 'app.js']) {
    assert.match(index, new RegExp(`${asset.replace('.', '\\.')}\\?v=${version.replaceAll('.', '\\.')}`), `${asset} HTML version`);
    assert.ok(serviceWorker.includes(`'./${asset}?v=${version}'`), `${asset} service-worker version`);
  }
});
