const test = require('node:test');
const assert = require('node:assert/strict');
const course = require('../data/bank-readings.json');
const utils = require('../logic.js');
const fs = require('node:fs');
const path = require('node:path');
const sources = new Map();

test('five published days: 250 distinct target words in article context, old words drawn from each due cohort', () => {
  assert.deepEqual(course.readings.map(r=>r.day),[1,2,3,4,5]);
  assert.equal(course.plannedDays,30);
  assert.equal(course.plannedWords,1500);
  assert.deepEqual(course.intervals,[1,3,7,14,29]);
  for (const r of course.readings) {
    assert.equal(r.id,'bank-it-'+r.day);
    assert.ok(r.title && r.summary && r.checks.length >= 3 && r.paragraphs.length >= 3);
    assert.ok(r.checks.every(([q,a])=>q.endsWith('?') && a.length>5));
    const tokens = new Set(r.paragraphs.join(' ').toLowerCase().match(/[a-z]+(?:[’'-][a-z]+)*/g));
    const dueDays = course.readings.filter(p=>course.intervals.includes(r.day-p.day)).map(p=>p.day);
    assert.deepEqual(new Set(r.review.map(w=>sources.get(w))), new Set(dueDays));
    assert.ok(r.review.every(w=>tokens.has(w)));
    assert.equal(Object.keys(r.glossary).length,50);
    for(const [w,meaning] of Object.entries(r.glossary)) {
      assert.match(w,/^[a-z]+$/);
      assert.ok(!sources.has(w) && tokens.has(w) && /[\u4e00-\u9fff]/u.test(meaning),r.id+' '+w);
      sources.set(w,r.day);
    }
    const deck = utils.readingDrill(course,r);
    assert.equal(deck.total,50+50*dueDays.length);
  }
  assert.equal(sources.size,250);
});

test('recall: missed words rotate, carry forward and stop carrying after recall',()=>{
  const [d1,d2,d3] = course.readings;
  const records = {[d1.id]:{again:['receipt']}};
  assert.notEqual(utils.readingDrill(course,d1,records).next,'receipt');
  assert.equal(utils.readingDrill(course,d2,records).next,'receipt');
  assert.equal(utils.readingDrill(course,d3,records).total,101);
  records[d2.id]={known:['receipt']};
  assert.equal(utils.readingDrill(course,d3,records).total,100);
  records[d1.id]={known:Object.keys(d1.glossary)};
  assert.equal(utils.readingDrill(course,d1,records).remaining,0);
});

test('saved novel IDs cannot collide with new progress; backups retain reading drill records',()=>{
  const old = require('../data/readings.json').readings[0].id;
  const data = {completed:[old,'bank-it-1'],lastBookId:old,drills:{'bank-it-1':{again:['ledger']}}};
  const s=utils.migrateState({reading:JSON.parse(JSON.stringify(data))});
  assert.deepEqual(s.reading,data);
  assert.equal(course.readings.filter(r=>s.reading.completed.includes(r.id)).length,1);
});

test('bank-reader data is loaded and precached at the release URL',()=>{
  const root=path.join(__dirname,'..');
  assert.ok(fs.readFileSync(path.join(root,'service-worker.js'),'utf8').includes('./data/bank-readings.json?v='+require('../package.json').version));
  assert.ok(fs.readFileSync(path.join(root,'app.js'),'utf8').includes('./data/bank-readings.json?v=${APP_VERSION}'));
});
