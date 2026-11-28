const dialog = document.getElementById('keyword-trend');
const chart = document.getElementById('trend-chart');
const status = document.getElementById('trend-status');
const caption = document.getElementById('trend-caption');
const controls = [...dialog.querySelectorAll('[data-metric]')];
const periodControls = [...dialog.querySelectorAll('[data-period]')];
const navigator = document.getElementById('trend-navigator');
const track = document.getElementById('trend-track');
const windowSlider = document.getElementById('trend-window');
const startHandle = track.querySelector('[data-range="start"]');
const endHandle = track.querySelector('[data-range="end"]');
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const day = 86400000;
const defaultSizes = { day: 30, week: 12, month: 12 };
const svgNamespace = 'http://www.w3.org/2000/svg';
let session;
let drag;

function svg(tag, attributes, text) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function dateString(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function monthStart(time, offset = 0) {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1);
}

function periodsFor(end, earliest, period) {
  const endTime = Date.parse(end);
  const firstDay = Date.parse(earliest);
  const durations = { day: 1, week: 7 };
  const duration = durations[period];
  const monday = firstDay - (new Date(firstDay).getUTCDay() + 6) % 7 * day;
  const first = { day: firstDay, week: monday, month: monthStart(firstDay) }[period];
  const nextPeriod = time => duration ? time + duration * day : monthStart(time, 1);
  const buckets = [];
  for (let time = first; time <= endTime; time = nextPeriod(time)) {
    const last = nextPeriod(time) - day;
    const calendarStart = dateString(time);
    buckets.push({
      start: dateString(Math.max(time, firstDay)),
      end: dateString(Math.min(last, endTime)),
      label: period === 'month' ? calendarStart.slice(0, 7) : calendarStart.slice(5),
      expectedDays: (last - time) / day + 1,
    });
  }
  return buckets;
}

function draw(buckets, label) {
  const width = Math.max(220, chart.clientWidth);
  const height = Math.max(120, chart.clientHeight);
  const left = 60, right = width - 26, top = 20, bottom = height - 38;
  const lastIndex = buckets.length - 1;
  const x = index => lastIndex ? left + (right - left) * index / lastIndex : (left + right) / 2;
  const peak = Math.max(0, ...buckets.map(bucket => bucket.value ?? 0));
  const power = 10 ** Math.floor(Math.log10((peak || 4) / 4));
  const step = ([1, 2, 5, 10].find(value => value * power >= (peak || 4) / 4) ?? 10) * power;
  const y = value => bottom - (bottom - top) * value / (step * 4);
  chart.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  chart.setAttribute('aria-label', label + '趋势图，使用左右方向键查看各时间段数值');
  chart.replaceChildren();
  for (let index = 0; index <= 4; index += 1) {
    const value = index * step;
    const position = y(value);
    chart.append(
      svg('line', { x1: left, x2: right, y1: position, y2: position, class: 'trend-grid' }),
      svg('text', { x: left - 7, y: position + 4, 'text-anchor': 'end' },
        value >= 10000 ? number.format(value / 10000) + '万' : number.format(value)),
    );
  }
  const intervals = Math.min(lastIndex, Math.max(2, Math.floor((right - left) / 108)));
  for (let index = 0; index <= intervals; index += 1) {
    const offset = intervals ? Math.round(lastIndex * index / intervals) : 0;
    chart.append(svg('text', { x: x(offset), y: bottom + 21, 'text-anchor': 'middle' }, buckets[offset].label));
  }
  const samples = buckets.flatMap((bucket, offset) => bucket.count ?
    [{ ...bucket, offset, x: x(offset), y: y(bucket.value) }] : []);
  const segments = [];
  for (const sample of samples) {
    let last = segments.at(-1);
    if (!last || sample.offset - last.at(-1).offset !== 1) {
      last = [];
      segments.push(last);
    }
    last.push(sample);
  }
  for (const segment of segments) {
    if (segment.length < 2) continue;
    const coordinates = segment.map(point => point.x + ',' + point.y).join(' ');
    chart.append(
      svg('polygon', { points: segment[0].x + ',' + bottom + ' ' + coordinates + ' ' + segment.at(-1).x + ',' + bottom,
        fill: '#5377ef', opacity: '0.09' }),
      svg('polyline', { points: coordinates, class: 'trend-line' }),
    );
  }
  for (const point of samples) {
    const dot = svg('circle', { cx: point.x, cy: point.y, r: 3, class: 'trend-dot' });
    if (point.count < point.expectedDays) dot.setAttribute('data-partial', '');
    chart.append(dot);
  }
  const cursor = svg('line', { y1: top, y2: bottom, class: 'trend-cursor' });
  const marker = svg('circle', { r: 5, class: 'trend-active-dot' });
  chart.append(cursor, marker);
  let active;
  function highlight(index) {
    active = index;
    const point = samples[index];
    cursor.setAttribute('x1', point.x);
    cursor.setAttribute('x2', point.x);
    marker.setAttribute('cx', point.x);
    marker.setAttribute('cy', point.y);
    const dates = point.start === point.end ? point.start : point.start + ' 至 ' + point.end;
    const coverage = point.count < point.expectedDays ? '（' + point.count + '/' + point.expectedDays + ' 天有数据）' : '';
    caption.textContent = dates + ' · ' + label + ' ' + number.format(point.value) + coverage;
  }
  chart.onpointermove = event => {
    const box = chart.getBoundingClientRect();
    const position = (event.clientX - box.left) / box.width * width;
    const closest = samples.reduce((best, point, i) =>
      Math.abs(point.x - position) < Math.abs(samples[best].x - position) ? i : best, 0);
    if (closest !== active) highlight(closest);
  };
  chart.onkeydown = event => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    highlight(Math.min(samples.length - 1, Math.max(0, active + direction)));
  };
  highlight(samples.length - 1);
}

function updateControls() {
  const { metric, period } = session;
  for (const button of controls) button.setAttribute('aria-pressed', String(button === metric));
  for (const button of periodControls) button.setAttribute('aria-pressed', String(button.dataset.period === period));
}

function showChart(visible, message = '') {
  chart.toggleAttribute('hidden', !visible);
  caption.hidden = !visible;
  status.hidden = visible;
  status.textContent = message;
}

function sliderValue(element, min, max, value, text) {
  element.setAttribute('aria-valuemin', min);
  element.setAttribute('aria-valuemax', max);
  element.setAttribute('aria-valuenow', value);
  element.setAttribute('aria-valuetext', text);
}

function renderWindow() {
  const { buckets, view, category, metric, period } = session;
  const { start, end } = view;
  const size = end - start;
  const total = buckets.length;
  const dates = buckets[start].start + ' 至 ' + buckets[end - 1].end;
  document.getElementById('trend-context').textContent = '一级类目 ' + category + ' · ' + dates +
    (period === 'day' ? '' : ' · 日指数合计');
  track.style.setProperty('--start', start / total * 100 + '%');
  track.style.setProperty('--end', (total - end) / total * 100 + '%');
  sliderValue(windowSlider, 0, total - size, start, dates);
  sliderValue(startHandle, 0, end - 1, start, buckets[start].start);
  sliderValue(endHandle, start + 1, total, end, buckets[end - 1].end);
  const visible = buckets.slice(start, end);
  const hasData = visible.some(bucket => bucket.count);
  showChart(hasData, '这段时间暂无趋势数据');
  if (hasData) draw(visible, metric.textContent);
}

function setBuckets() {
  const { metric, end, minDate, period, cache, views } = session;
  const points = cache.get(metric);
  if (!points?.length) {
    session.buckets = null;
    navigator.hidden = true;
    showChart(false, points ? '暂无趋势数据' : '趋势暂时无法加载，请重试');
    return;
  }
  const values = new Map(points.map(point => [point.date, point.value]));
  const buckets = periodsFor(end, minDate, period);
  for (const bucket of buckets) {
    bucket.count = 0;
    bucket.value = 0;
    for (let date = Date.parse(bucket.start); date <= Date.parse(bucket.end); date += day) {
      const value = values.get(dateString(date));
      if (value === undefined) continue;
      bucket.count += 1;
      bucket.value += value;
    }
  }
  if (!views.has(period)) views.set(period, { start: Math.max(0, buckets.length - defaultSizes[period]), end: buckets.length });
  session.view = views.get(period);
  session.buckets = buckets;
  navigator.hidden = buckets.length < 2;
  renderWindow();
}

async function load() {
  const current = session;
  const { keyword, category, end, minDate, metric, cache } = current;
  current.request?.abort();
  updateControls();
  if (cache.has(metric)) {
    setBuckets();
    return;
  }
  const request = new AbortController();
  current.request = request;
  current.buckets = null;
  navigator.hidden = true;
  document.getElementById('trend-context').textContent = '一级类目 ' + category;
  showChart(false, '正在加载趋势…');
  const ranges = [];
  // The trend endpoint accepts at most 366 calendar days per request.
  for (let first = Date.parse(minDate); first <= Date.parse(end); first += 366 * day) {
    const last = Math.min(first + 365 * day, Date.parse(end));
    const params = new URLSearchParams({
      keyword, category, start: dateString(first), end: dateString(last), metric: metric.dataset.metric,
    });
    ranges.push(current.readJSON('keyword-trend', params, request.signal));
  }
  const results = await Promise.all(ranges);
  if (request.signal.aborted) return;
  if (results.every(result => Array.isArray(result?.points))) cache.set(metric, results.flatMap(result => result.points));
  setBuckets();
}

export function openKeywordTrend(keyword, category, end, minDate, readJSON) {
  session = { keyword, category, end, minDate, readJSON, metric: controls[0], period: 'day', cache: new Map(), views: new Map() };
  document.getElementById('trend-title').textContent = keyword + ' · 趋势';
  document.getElementById('trend-earliest').textContent = minDate;
  document.getElementById('trend-latest').textContent = end;
  dialog.showModal();
  void load();
}

for (const control of controls) control.addEventListener('click', () => {
  session.metric = control;
  void load();
});
for (const control of periodControls) control.addEventListener('click', () => {
  session.period = control.dataset.period;
  updateControls();
  if (session.cache.has(session.metric)) setBuckets();
});

function moveWindow(type, offset, start, end) {
  const total = session.buckets.length;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  if (type === 'start') start = clamp(start + offset, 0, end - 1);
  else if (type === 'end') end = clamp(end + offset, start + 1, total);
  else {
    const size = end - start;
    start = clamp(start + offset, 0, total - size);
    end = start + size;
  }
  const view = session.view;
  if (view.start === start && view.end === end) return;
  Object.assign(view, { start, end });
  renderWindow();
}

track.addEventListener('pointerdown', event => {
  if (!session?.buckets || event.button !== 0 || drag) return;
  const type = event.target.dataset.range ?? 'pan';
  const total = session.buckets.length;
  const bounds = track.getBoundingClientRect();
  if (event.target === track) {
    const center = (event.clientX - bounds.left) / bounds.width * total;
    const { start, end } = session.view;
    moveWindow('pan', Math.round(center - (start + end) / 2), start, end);
  }
  drag = { id: event.pointerId, x: event.clientX, width: bounds.width, type, ...session.view };
  track.setPointerCapture(event.pointerId);
});
track.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId || !session?.buckets) return;
  const offset = Math.round((event.clientX - drag.x) / drag.width * session.buckets.length);
  moveWindow(drag.type, offset, drag.start, drag.end);
});
track.addEventListener('lostpointercapture', () => { drag = undefined; });
track.addEventListener('keydown', event => {
  if (!session?.buckets) return;
  const offset = { ArrowLeft: -1, ArrowRight: 1, Home: -session.buckets.length, End: session.buckets.length }[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  moveWindow(event.target.dataset.range ?? 'pan', offset, session.view.start, session.view.end);
});
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  session?.request?.abort();
  session = undefined;
  drag = undefined;
});
new ResizeObserver(() => {
  if (dialog.open && session?.buckets && !chart.hasAttribute('hidden')) renderWindow();
}).observe(chart);
