const dialog = document.getElementById('keyword-trend');
const chart = document.getElementById('trend-chart');
const status = document.getElementById('trend-status');
const caption = document.getElementById('trend-caption');
const controls = [...dialog.querySelectorAll('[data-metric]')];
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

function draw(points, start, end, label) {
  const width = Math.max(290, chart.parentElement.clientWidth - 16);
  const height = 280;
  const left = 52, right = width - 22, top = 18, bottom = height - 34;
  const startTime = Date.parse(start);
  const days = Math.round((Date.parse(end) - startTime) / day);
  const x = offset => days ? left + (right - left) * offset / days : (left + right) / 2;
  const peak = Math.max(0, ...points.map(point => point.value));
  const power = 10 ** Math.floor(Math.log10((peak || 4) / 4));
  const step = ([1, 2, 5, 10].find(value => value * power >= (peak || 4) / 4) ?? 10) * power;
  const y = value => bottom - (bottom - top) * value / (step * 4);
  chart.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  chart.setAttribute('aria-label', label + '趋势图，使用左右方向键查看每日数值');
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
  const intervals = Math.min(days, width < 520 ? 3 : 6);
  for (let index = 0; index <= intervals; index += 1) {
    const offset = intervals ? Math.round(days * index / intervals) : 0;
    const date = new Date(startTime + offset * day).toISOString().slice(5, 10);
    chart.append(svg('text', { x: x(offset), y: bottom + 21, 'text-anchor': 'middle' }, date));
  }
  const samples = points.map(point => {
    const offset = Math.round((Date.parse(point.date) - startTime) / day);
    return { ...point, offset, x: x(offset), y: y(point.value) };
  });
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
  for (const point of samples) chart.append(svg('circle', { cx: point.x, cy: point.y, r: 3, class: 'trend-dot' }));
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
    caption.textContent = point.date + ' · ' + label + ' ' + number.format(point.value);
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

async function load(control) {
  const current = session;
  current.request?.abort();
  const request = new AbortController();
  current.request = request;
  current.plot = null;
  for (const button of controls) button.setAttribute('aria-pressed', String(button === control));
  chart.setAttribute('hidden', '');
  caption.hidden = true;
  status.hidden = false;
  status.textContent = '正在加载趋势…';
  const { keyword, category, start, end } = current;
  const params = new URLSearchParams({ keyword, category, start, end, metric: control.dataset.metric });
  const data = await current.readJSON('keyword-trend', params, request.signal);
  if (request.signal.aborted) return;
  if (!data?.points?.length) {
    status.textContent = data ? '暂无趋势数据' : '趋势暂时无法加载，请重试';
    return;
  }
  current.plot = () => draw(data.points, start, end, control.textContent);
  status.hidden = true;
  chart.removeAttribute('hidden');
  caption.hidden = false;
  current.plot();
}

export function openKeywordTrend(keyword, category, end, minDate, readJSON) {
  const start = new Date(Date.parse(end) - 29 * day).toISOString().slice(0, 10);
  session = { keyword, category, end, start: start < minDate ? minDate : start, readJSON };
  document.getElementById('trend-title').textContent = keyword + ' · 趋势';
  document.getElementById('trend-context').textContent = '一级类目 ' + category + ' · ' + session.start + ' 至 ' + end;
  dialog.showModal();
  void load(controls[0]);
}

for (const control of controls) control.addEventListener('click', () => void load(control));
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  session?.request?.abort();
  session = undefined;
});
new ResizeObserver(() => {
  if (dialog.open) session?.plot?.();
}).observe(dialog);
