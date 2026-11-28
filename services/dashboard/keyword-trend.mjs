const dialog = document.getElementById('keyword-trend');
const chart = document.getElementById('trend-chart');
const status = document.getElementById('trend-status');
const caption = document.getElementById('trend-caption');
const controls = [...dialog.querySelectorAll('[data-metric]')];
const periodControls = [...dialog.querySelectorAll('[data-period]')];
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const day = 86400000;
const svgNamespace = 'http://www.w3.org/2000/svg';
let session;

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
  const monday = endTime - (new Date(endTime).getUTCDay() + 6) % 7 * day;
  const first = { day: endTime - 29 * day, week: monday - 11 * 7 * day, month: monthStart(endTime, -11) }[period];
  const nextPeriod = time => duration ? time + duration * day : monthStart(time, 1);
  const buckets = [];
  for (let time = first; time <= endTime; time = nextPeriod(time)) {
    const last = nextPeriod(time) - day;
    if (last < firstDay) continue;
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
  const width = Math.max(290, chart.parentElement.clientWidth - 16);
  const height = 280;
  const left = 52, right = width - 22, top = 18, bottom = height - 34;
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
  const intervals = Math.min(lastIndex, width < 520 ? 3 : 6);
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

async function load() {
  const current = session;
  current.request?.abort();
  const request = new AbortController();
  current.request = request;
  current.plot = null;
  const { keyword, category, end, minDate, metric, period } = current;
  for (const button of controls) button.setAttribute('aria-pressed', String(button === metric));
  for (const button of periodControls) button.setAttribute('aria-pressed', String(button.dataset.period === period));
  const buckets = periodsFor(end, minDate, period);
  const start = buckets[0].start;
  document.getElementById('trend-context').textContent = '一级类目 ' + category + ' · ' + start + ' 至 ' + end +
    (period === 'day' ? '' : ' · 日指数合计');
  chart.setAttribute('hidden', '');
  caption.hidden = true;
  status.hidden = false;
  status.textContent = '正在加载趋势…';
  const params = new URLSearchParams({ keyword, category, start, end, metric: metric.dataset.metric });
  const data = await current.readJSON('keyword-trend', params, request.signal);
  if (request.signal.aborted) return;
  if (!data?.points?.length) {
    status.textContent = data ? '暂无趋势数据' : '趋势暂时无法加载，请重试';
    return;
  }
  for (const bucket of buckets) {
    const points = data.points.filter(point => point.date >= bucket.start && point.date <= bucket.end);
    bucket.count = points.length;
    bucket.value = points.reduce((sum, point) => sum + point.value, 0);
  }
  current.plot = () => draw(buckets, metric.textContent);
  status.hidden = true;
  chart.removeAttribute('hidden');
  caption.hidden = false;
  current.plot();
}

export function openKeywordTrend(keyword, category, end, minDate, readJSON) {
  session = { keyword, category, end, minDate, readJSON, metric: controls[0], period: 'day' };
  document.getElementById('trend-title').textContent = keyword + ' · 趋势';
  dialog.showModal();
  void load();
}

for (const control of controls) control.addEventListener('click', () => {
  session.metric = control;
  void load();
});
for (const control of periodControls) control.addEventListener('click', () => {
  session.period = control.dataset.period;
  void load();
});
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  session?.request?.abort();
  session = undefined;
});
new ResizeObserver(() => {
  if (dialog.open) session?.plot?.();
}).observe(dialog);
