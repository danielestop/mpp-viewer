// Gantt beside the task table: Frappe Gantt (global Gantt, inlined by the build) plus our layer on top.
// Frappe is used as is: summaries, milestones, selection and the start position are adjusted after each draw.
import { GANTT_SCALES, ganttScale, ganttTasks } from './gantt-data.js';
import { getDateFormat } from './display.js';

// Row and header sizes shared with the table (style.css: --gantt-row, --gantt-header).
const GANTT_ROW = 36;
const GANTT_BAR = 22;
const GANTT_UPPER = 26;
const GANTT_LOWER = 26; // Frappe header = upper + lower + 10
const SUMMARY_BAR = 8;
const MIN_TABLE = 240;
const MIN_GANTT = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';
const GANTT_KEY = 'mpp-reader.gantt';
const NARROW = window.matchMedia('(max-width: 900px)');

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Week columns: "2–8 Nov", or "Nov 2–8" with the month/day/year date format.
function weekLabel(date) {
  const end = new Date(date);
  end.setDate(date.getDate() + 6);
  const sameMonth = end.getMonth() === date.getMonth();
  const a = MONTH_SHORT[date.getMonth()];
  const b = MONTH_SHORT[end.getMonth()];
  if (getDateFormat() === 'mdy') return sameMonth ? `${a} ${date.getDate()}–${end.getDate()}` : `${a} ${date.getDate()} – ${b} ${end.getDate()}`;
  return sameMonth ? `${date.getDate()}–${end.getDate()} ${a}` : `${date.getDate()} ${a} – ${end.getDate()} ${b}`;
}

const monthChanged = (date, prev) => !prev || date.getMonth() !== prev.getMonth() || date.getFullYear() !== prev.getFullYear();
const yearChanged = (date, prev) => !prev || date.getFullYear() !== prev.getFullYear();
const decade = date => date.getFullYear() - (date.getFullYear() % 10);

// Same steps as Frappe's own modes, with labels that don't depend on its date formatting.
const VIEW_MODES = [
  {
    name: 'Day', padding: '7d', step: '1d', date_format: 'YYYY-MM-DD',
    lower_text: date => String(date.getDate()),
    upper_text: (date, prev) => (monthChanged(date, prev) ? `${MONTH_LONG[date.getMonth()]} ${date.getFullYear()}` : ''),
    thick_line: date => date.getDay() === 1,
  },
  {
    name: 'Week', padding: '1m', step: '7d', date_format: 'YYYY-MM-DD', column_width: 110,
    lower_text: date => weekLabel(date),
    upper_text: (date, prev) => (monthChanged(date, prev) ? `${MONTH_LONG[date.getMonth()]} ${date.getFullYear()}` : ''),
    thick_line: date => date.getDate() <= 7,
    upper_text_frequency: 4,
  },
  {
    name: 'Month', padding: '2m', step: '1m', date_format: 'YYYY-MM', column_width: 90,
    lower_text: date => MONTH_SHORT[date.getMonth()],
    upper_text: (date, prev) => (yearChanged(date, prev) ? String(date.getFullYear()) : ''),
    thick_line: date => date.getMonth() % 3 === 0,
  },
  {
    name: 'Year', padding: '2y', step: '1y', date_format: 'YYYY', column_width: 80,
    lower_text: date => String(date.getFullYear()),
    upper_text: (date, prev) => (!prev || decade(date) !== decade(prev) ? `${decade(date)}s` : ''),
  },
];

const gantt = {
  chart: null,
  enabled: true,
  scale: 'Day',
  rows: [],
  selected: null,
  pendingStart: false, // scroll to the project start once the panel is visible
  split: null, // table share of the width (0-1), null = default
  onSelect: () => {},
  els: null,
};

function loadGanttSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(GANTT_KEY) ?? '{}');
    if (typeof saved?.enabled === 'boolean') gantt.enabled = saved.enabled;
    if (typeof saved?.split === 'number' && saved.split > 0 && saved.split < 1) gantt.split = saved.split;
  } catch {
    // storage unavailable or bad content: defaults
  }
}

function saveGanttSettings() {
  try {
    localStorage.setItem(GANTT_KEY, JSON.stringify({ enabled: gantt.enabled, split: gantt.split }));
  } catch {
    // storage unavailable: the choice lasts until the page is closed
  }
}

const ganttVisible = () => gantt.enabled && !NARROW.matches && ganttTasks(gantt.rows).length > 0;

// --- drawing ---

function drawChart(tasks) {
  const { host } = gantt.els;
  if (!gantt.chart) {
    host.replaceChildren();
    gantt.chart = new Gantt(host, tasks, {
      view_mode: gantt.scale,
      view_modes: VIEW_MODES,
      bar_height: GANTT_BAR,
      padding: GANTT_ROW - GANTT_BAR,
      upper_header_height: GANTT_UPPER,
      lower_header_height: GANTT_LOWER,
      readonly: true,
      popup: false,
      today_button: false,
      view_mode_select: false,
      infinite_padding: false,
      scroll_to: 'start',
      language: 'en',
      on_click: task => gantt.onSelect(Number(task.id)),
    });
    bindScrollSync(gantt.els.table, gantt.chart.$container);
  } else {
    // refresh() redraws with options.view_mode: setting it first avoids a second full draw
    gantt.chart.options.view_mode = gantt.scale;
    gantt.chart.refresh(tasks);
  }
}

// Redraws with the visible rows. resetView: new file → initial scale and position on the project start.
export function updateGantt(rows, selected, resetView = false) {
  gantt.rows = rows;
  gantt.selected = selected;
  if (resetView) {
    gantt.scale = ganttScale(rows);
    gantt.pendingStart = true;
  }
  const show = ganttVisible();
  const { view, toggle } = gantt.els;
  view.classList.toggle('with-gantt', show);
  toggle.setAttribute('aria-pressed', String(gantt.enabled));
  toggle.disabled = NARROW.matches;
  toggle.title = NARROW.matches ? 'Widen the window to show the Gantt' : '';
  gantt.els.scales.hidden = !show;
  if (!show) return;
  applySplit();
  const left = gantt.chart?.$container.scrollLeft ?? 0;
  drawChart(ganttTasks(rows));
  decorate();
  markScale();
  if (gantt.pendingStart) scrollToStart();
  else gantt.chart.$container.scrollLeft = left;
  gantt.chart.$container.scrollTop = gantt.els.table.scrollTop;
}

// Thin summaries, milestone diamonds, % labels beside the bar, selection.
function decorate() {
  const svg = gantt.chart.$svg;
  for (const group of svg.querySelectorAll('.bar-wrapper.summary .bar')) {
    group.setAttribute('y', Number(group.getAttribute('y')) + (GANTT_BAR - SUMMARY_BAR) / 2);
    group.setAttribute('height', SUMMARY_BAR);
  }
  for (const bar of svg.querySelectorAll('.bar-wrapper.milestone .bar')) {
    const x = Number(bar.getAttribute('x'));
    const y = Number(bar.getAttribute('y')) + GANTT_BAR / 2;
    const r = GANTT_BAR / 2 - 2;
    const diamond = document.createElementNS(SVG_NS, 'path');
    diamond.setAttribute('class', 'diamond');
    diamond.setAttribute('d', `M${x} ${y - r}l${r} ${r}l${-r} ${r}l${-r} ${-r}z`);
    bar.parentNode.append(diamond);
  }
  // Frappe keeps moving its own label (on draw and on scroll): ours sits beside the bar, Frappe's is hidden by CSS.
  for (const label of svg.querySelectorAll('.bar-wrapper.task .bar-label')) {
    const bar = label.parentNode.querySelector('.bar');
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('class', 'percent');
    text.setAttribute('x', Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) + 6);
    text.setAttribute('y', Number(bar.getAttribute('y')) + GANTT_BAR / 2);
    text.textContent = label.textContent;
    label.parentNode.append(text);
  }
  markGanttSelected(gantt.selected);
}

export function markGanttSelected(uid) {
  gantt.selected = uid;
  const svg = gantt.chart?.$svg;
  if (!svg) return;
  svg.querySelector('.bar-wrapper.selected')?.classList.remove('selected');
  if (uid !== null) svg.querySelector(`.bar-wrapper[data-id="${uid}"]`)?.classList.add('selected');
}

// Left edge of the first bar, with some margin; only works while the panel is shown.
function scrollToStart() {
  const container = gantt.chart.$container;
  if (!container.clientWidth) return;
  const xs = [...gantt.chart.$svg.querySelectorAll('.bar-wrapper:not(.no-bar) .bar')].map(b => Number(b.getAttribute('x')));
  container.scrollLeft = xs.length ? Math.max(0, Math.min(...xs) - 24) : 0;
  gantt.pendingStart = false;
}

// Called when the Tasks tab becomes visible.
export function ganttShown() {
  if (!gantt.chart || !ganttVisible()) return;
  applySplit();
  if (gantt.pendingStart) scrollToStart();
}

// --- scrolling and split ---

// The table and the Gantt scroll vertically together; both reserve a horizontal scrollbar (style.css).
function bindScrollSync(table, chart) {
  const follow = (from, to) => from.addEventListener('scroll', () => {
    if (Math.abs(to.scrollTop - from.scrollTop) > 0.5) to.scrollTop = from.scrollTop;
  }, { passive: true });
  follow(table, chart);
  follow(chart, table);
}

// Re-applied whenever the available width changes (details opened, window resized): see setupGantt.
function applySplit() {
  const { view, table, handle } = gantt.els;
  const width = view.clientWidth;
  if (!width) return;
  table.style.flexBasis = gantt.split === null ? '' : `${clampTable(gantt.split * width)}px`;
  handle.setAttribute('aria-valuenow', String(Math.round((table.offsetWidth / width) * 100)));
}

function clampTable(px) {
  const max = gantt.els.view.clientWidth - MIN_GANTT - gantt.els.handle.offsetWidth;
  return Math.round(Math.max(MIN_TABLE, Math.min(px, max)));
}

function setTableWidth(px, save) {
  const { view, table, handle } = gantt.els;
  const width = clampTable(px);
  table.style.flexBasis = `${width}px`;
  gantt.split = width / view.clientWidth;
  handle.setAttribute('aria-valuenow', String(Math.round(gantt.split * 100)));
  if (save) saveGanttSettings();
}

function bindSplitter() {
  const { handle, table } = gantt.els;
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = table.offsetWidth;
    const move = ev => setTableWidth(w0 + ev.clientX - x0, false);
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      saveGanttSettings();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
  handle.addEventListener('keydown', e => {
    const step = e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0;
    if (!step) return;
    e.preventDefault();
    setTableWidth(table.offsetWidth + step, true);
  });
  handle.addEventListener('dblclick', () => {
    gantt.split = null;
    applySplit();
    saveGanttSettings();
  });
}

// --- controls ---

function markScale() {
  for (const button of gantt.els.scales.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.scale === gantt.scale));
  }
}

export function setupGantt({ onSelect }) {
  gantt.onSelect = onSelect;
  gantt.els = {
    view: document.getElementById('tasks-view'),
    table: document.getElementById('tasks-table'),
    handle: document.getElementById('gantt-handle'),
    host: document.getElementById('gantt'),
    toggle: document.getElementById('gantt-toggle'),
    scales: document.getElementById('gantt-scales'),
  };
  loadGanttSettings();
  gantt.els.toggle.addEventListener('click', () => {
    gantt.enabled = !gantt.enabled;
    saveGanttSettings();
    if (gantt.enabled) gantt.pendingStart = true;
    updateGantt(gantt.rows, gantt.selected);
  });
  for (const scale of GANTT_SCALES) {
    const button = gantt.els.scales.querySelector(`[data-scale="${scale}"]`);
    button.addEventListener('click', () => {
      if (gantt.scale === scale) return;
      gantt.scale = scale;
      gantt.pendingStart = true;
      updateGantt(gantt.rows, gantt.selected);
    });
  }
  bindSplitter();
  new ResizeObserver(() => {
    if (gantt.els.view.classList.contains('with-gantt')) applySplit();
  }).observe(gantt.els.view);
  NARROW.addEventListener('change', () => updateGantt(gantt.rows, gantt.selected));
}
