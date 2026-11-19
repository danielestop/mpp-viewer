import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escapeGanttText, ganttRange, ganttScale, ganttTasks } from '../src/ui/gantt-data.js';

const task = (uid, extra = {}) => ({
  uid, id: uid, name: `Task ${uid}`, outlineLevel: 1, summary: false, milestone: false, null: false,
  start: '2026-11-02T08:00', finish: '2026-11-06T17:00', percentComplete: 0, predecessors: [], ...extra,
});

test('una voce del Gantt per ogni riga, nello stesso ordine (righe allineate con la tabella)', () => {
  const rows = [task(1), task(2, { null: true, name: null, start: null, finish: null }), task(3, { start: null, finish: null }), task(4)];
  const out = ganttTasks(rows);
  assert.deepEqual(out.map(t => t.id), ['1', '2', '3', '4']);
  assert.deepEqual(out.map(t => t.custom_class), ['task', 'no-bar', 'no-bar', 'task']);
});

test('righe vuote e attività senza date: barra nascosta sulla data di inizio del progetto', () => {
  const [, empty] = ganttTasks([task(1, { start: '2026-11-03T08:00' }), task(2, { start: null, finish: '2026-11-09T17:00' })]);
  assert.equal(empty.custom_class, 'no-bar');
  assert.equal(empty.start, '2026-11-03 08:00');
  assert.equal(empty.end, '2026-11-03 08:00');
  assert.equal(empty.dependencies, '');
});

test('nessuna attività con date: nessun Gantt', () => {
  assert.deepEqual(ganttTasks([]), []);
  assert.deepEqual(ganttTasks([task(1, { start: null, finish: null }), task(2, { null: true })]), []);
  assert.equal(ganttRange([task(1, { start: null })]), null);
});

test('barre più lunghe di dieci anni o con fine prima dell\'inizio: nascoste (Frappe le scarterebbe)', () => {
  const out = ganttTasks([
    task(1),
    task(2, { start: '2000-01-03T08:00', finish: '2015-01-03T17:00' }),
    task(3, { start: '2026-11-06T08:00', finish: '2026-11-02T17:00' }),
  ]);
  assert.deepEqual(out.map(t => t.custom_class), ['task', 'no-bar', 'no-bar']);
});

test('date pianificate con le ore nel formato di Frappe', () => {
  const [t] = ganttTasks([task(1, { start: '2026-11-02T13:00', finish: '2026-11-02T17:00' })]);
  assert.equal(t.start, '2026-11-02 13:00');
  assert.equal(t.end, '2026-11-02 17:00');
});

test('cardine: rombo sulla data di inizio anche con durata', () => {
  const [m] = ganttTasks([task(1, { milestone: true, start: '2026-11-04T08:00', finish: '2026-11-05T17:00', percentComplete: 100 })]);
  assert.equal(m.custom_class, 'milestone');
  assert.equal(m.start, '2026-11-04 08:00');
  assert.equal(m.end, '2026-11-04 08:00');
  assert.equal(m.progress, 0);
  assert.equal(m.name, '');
});

test('riepilogo: barra senza percentuale', () => {
  const [s] = ganttTasks([task(1, { summary: true, percentComplete: 45 })]);
  assert.equal(s.custom_class, 'summary');
  assert.equal(s.progress, 0);
  assert.equal(s.name, '');
});

test('percentuale: etichetta e riempimento, limitati a 0-100, null come 0', () => {
  const out = ganttTasks([task(1, { percentComplete: 60 }), task(2, { percentComplete: null }), task(3, { percentComplete: 140 })]);
  assert.deepEqual(out.map(t => [t.name, t.progress]), [['60%', 60], ['0%', 0], ['100%', 100]]);
});

test('una sola classe per barra (Frappe usa classList.add)', () => {
  const rows = [task(1, { summary: true }), task(2, { milestone: true }), task(3), task(4, { null: true })];
  for (const t of ganttTasks(rows)) assert.match(t.custom_class, /^[a-z-]+$/);
});

test('frecce solo tra attività visibili con barra; collegamenti esterni e verso sé stessi ignorati', () => {
  const rows = [
    task(1),
    task(2, { predecessors: [{ uid: 1 }, { uid: 99 }, { uid: 3 }, { uid: 2 }] }),
    task(3, { start: null, finish: null }),
    task(4, { predecessors: [{ uid: 1 }, { uid: 2 }] }),
  ];
  assert.deepEqual(ganttTasks(rows).map(t => t.dependencies), ['', '1', '', '1,2']);
});

test('il nome dell\'attività non arriva mai a Frappe; le etichette sono neutralizzate', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const out = JSON.stringify(ganttTasks([task(1, { name: evil }), task(2, { name: evil, summary: true }), task(3, { name: evil, milestone: true })]));
  assert.doesNotMatch(out, /<img|onerror/);
  assert.equal(escapeGanttText(evil), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(escapeGanttText(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
});

test('scala iniziale secondo la durata del progetto', () => {
  const span = (start, finish) => ganttScale([task(1, { start, finish })]);
  assert.equal(span('2026-01-01T00:00', '2026-01-31T00:00'), 'Day'); // 30 days
  assert.equal(span('2026-01-01T00:00', '2026-01-31T00:01'), 'Week');
  assert.equal(span('2026-01-01T00:00', '2026-07-02T00:00'), 'Week'); // 182 days
  assert.equal(span('2026-01-01T00:00', '2026-07-03T00:00'), 'Month');
  assert.equal(span('2026-01-01T00:00', '2028-12-31T00:00'), 'Month'); // 1095 days
  assert.equal(span('2026-01-01T00:00', '2029-01-01T00:00'), 'Year');
  assert.equal(ganttScale([]), 'Day');
});

test('intervallo del progetto: prima data di inizio e ultima di fine tra le righe con barra', () => {
  const range = ganttRange([
    task(1, { start: '2026-11-05T08:00', finish: '2026-11-06T17:00' }),
    task(2, { start: '2026-11-02T08:00', finish: '2026-11-03T17:00' }),
    task(3, { start: '2026-11-01T08:00', finish: null }),
    task(4, { start: '2026-11-09T08:00', finish: '2026-11-20T17:00' }),
  ]);
  assert.deepEqual(range, { start: '2026-11-02T08:00', finish: '2026-11-20T17:00' });
});

test('campione pubblico mpp14baseline: riepiloghi, cardine e collegamenti come attesi', () => {
  const model = JSON.parse(readFileSync(new URL('../samples/expected/mpp14baseline.json', import.meta.url), 'utf8'));
  const rows = model.tasks.filter(t => t.uid !== 0);
  const out = ganttTasks(rows);
  assert.equal(out.length, rows.length);
  assert.equal(out.filter(t => t.custom_class === 'summary').length, rows.filter(t => t.summary).length);
  const complete = out.find(t => t.custom_class === 'milestone');
  assert.equal(complete.start, '2006-09-14 17:00');
  assert.equal(ganttScale(rows), 'Day');
});

test('2.000 attività convertite in meno di 100 ms', () => {
  const rows = [];
  for (let i = 1; i <= 2000; i++) rows.push(task(i, { predecessors: i > 1 ? [{ uid: i - 1 }] : [] }));
  const t0 = performance.now();
  const out = ganttTasks(rows);
  assert.equal(out.length, 2000);
  assert.ok(performance.now() - t0 < 100);
});
