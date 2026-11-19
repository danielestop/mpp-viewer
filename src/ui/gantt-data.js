// Turns the visible task rows into Frappe Gantt input (pure functions, no DOM, tested in test/gantt-data.test.js).
// Frappe drops tasks without dates, so every row gets an entry to keep the rows aligned with the table.

const GANTT_DAY_MS = 86400000;
// Frappe refuses bars longer than ten years.
const MAX_BAR_MS = 10 * 365 * GANTT_DAY_MS;

export const GANTT_SCALES = ['Day', 'Week', 'Month', 'Year'];

// Frappe writes the bar label as HTML.
export function escapeGanttText(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// File dates are local times without zone ("2026-11-19T08:00").
const toMs = value => Date.parse(`${value}:00Z`);
const frappeDate = value => value.replace('T', ' ');

function hasBar(task) {
  if (task.null || !task.start || !task.finish) return false;
  const span = toMs(task.finish) - toMs(task.start);
  return span >= 0 && span <= MAX_BAR_MS;
}

// First start and last finish among the rows that get a bar; null when none has dates.
export function ganttRange(rows) {
  let start = null;
  let finish = null;
  for (const task of rows) {
    if (!hasBar(task)) continue;
    if (start === null || task.start < start) start = task.start;
    if (finish === null || task.finish > finish) finish = task.finish;
  }
  return start === null ? null : { start, finish };
}

// Initial scale from the project length: up to 30 days Day, up to 182 Week, up to 3 years Month, then Year.
export function ganttScale(rows) {
  const range = ganttRange(rows);
  if (!range) return 'Day';
  const days = (toMs(range.finish) - toMs(range.start)) / GANTT_DAY_MS;
  if (days <= 30) return 'Day';
  if (days <= 182) return 'Week';
  if (days <= 3 * 365) return 'Month';
  return 'Year';
}

// One Frappe task per row. Rows without a bar get the range start and the "no-bar" class (hidden by CSS).
// custom_class must be a single class name: Frappe passes it to classList.add.
export function ganttTasks(rows) {
  const range = ganttRange(rows);
  if (!range) return [];
  const anchor = frappeDate(range.start);
  const withBar = new Set(rows.filter(hasBar).map(t => t.uid));
  return rows.map(task => {
    const id = String(task.uid);
    if (!withBar.has(task.uid)) {
      return { id, name: '', start: anchor, end: anchor, progress: 0, dependencies: '', custom_class: 'no-bar' };
    }
    const kind = task.milestone ? 'milestone' : task.summary ? 'summary' : 'task';
    const percent = kind === 'task' ? Math.max(0, Math.min(100, task.percentComplete ?? 0)) : 0;
    return {
      id,
      name: kind === 'task' ? escapeGanttText(`${Math.round(percent)}%`) : '',
      start: frappeDate(task.start),
      end: frappeDate(kind === 'milestone' ? task.start : task.finish),
      progress: percent,
      dependencies: (task.predecessors ?? [])
        .map(p => p.uid)
        .filter(uid => uid !== task.uid && withBar.has(uid))
        .join(','),
      custom_class: kind,
    };
  });
}
