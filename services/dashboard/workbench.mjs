import './pane-layout.mjs';
import { openKeywordTrend } from './keyword-trend.mjs';

const $ = id => document.getElementById(id);
const api = '/api/v1/demand/';
const groupBar = $('groups');
const categoryTrigger = $('category-trigger');
const menu = $('category-menu');
const search = $('category-search');
const columns = [1, 2, 3].map(level => $('level-' + level));
const pageSize = 20;
const storageKey = 'market-insights.category-favorites.v1';
const catalog = new Map();
const presetNames = ['昨日', '前天', '本周', '本月', '今年'];
const dateInputs = [$('start'), $('end')];
const tables = new Map([['keywords', { page: 1 }], ['products', { page: 1 }]]);
const productModes = [...$('product-modes').querySelectorAll('[data-product-mode]')];
const productGallery = $('product-gallery-view');
const gallerySentinel = $('product-gallery-sentinel');
const productFields = [
  ['store', '店铺'], ['sales', '成交额'], ['quantity', '成交量'], ['price', '件单价'],
  ['statDate', '统计日期'], ['salesChange', '成交额环比'],
  ['quantityChange', '成交量环比'], ['priceChange', '单价环比'],
];
let productMode = 'list';
let galleryQuery;
const galleryObserver = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting)) void loadGalleryBatch();
}, { root: productGallery, rootMargin: '0px 0px 240px' });
const termFilters = new Map(['roots', 'keywords'].map(kind => [kind, {
  search: $(kind + '-search'), clear: $(kind + '-clear'), selected: new Set(),
}]));
const rootTerms = termFilters.get('roots').selected;
const keywordTerms = termFilters.get('keywords').selected;
let bounds, path = [], lists = [[], [], []], group = 'all', page = 1;
let menuRevision = 0;
let resultsRequest;
let showingFavorites = false;
let draft;
let favorites = readFavorites();

function readFavorites() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(data) ? data.filter(item => Array.isArray(item) && item.length > 0 &&
      item.length <= 3 && item.every(name => typeof name === 'string' && name.length <= 150)).slice(0, 30) : [];
  } catch {
    return [];
  }
}

function pathKey(value) {
  return JSON.stringify(value);
}

function favoriteIndex(value) {
  return favorites.findIndex(item => pathKey(item) === pathKey(value));
}

function button(label, className, onClick) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = className;
  item.textContent = label;
  item.addEventListener('click', onClick);
  return item;
}

function range() {
  const [start, end] = dateInputs.map(input => input.value);
  if (!start || !end || start > end || dateInputs.some(input => !input.validity.valid)) return null;
  return { start, end };
}

function parameters(dates, selection) {
  const params = new URLSearchParams(dates);
  for (const category of selection) params.append('category', category);
  return params;
}

async function readJSON(route, params, signal) {
  try {
    const response = await fetch(api + route + (params ? '?' + params : ''), { signal, cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function getCategories(dates, parent) {
  const params = parameters(dates, parent);
  const key = params.toString();
  if (!catalog.has(key)) {
    const request = readJSON('categories', params).then(data => {
      if (!Array.isArray(data?.items)) {
        if (catalog.get(key) === request) catalog.delete(key);
        return [];
      }
      return data.items;
    });
    catalog.set(key, request);
  }
  return catalog.get(key);
}

function renderSelection() {
  const label = path.join(' › ');
  $('category-label').textContent = label || '全部类目';
  categoryTrigger.title = label;
  const saved = favoriteIndex(path) !== -1;
  $('favorite-toggle').hidden = !path.length;
  $('favorite-toggle').setAttribute('aria-pressed', String(saved));
  $('favorite-toggle').setAttribute('aria-label', saved ? '取消收藏当前类目' : '收藏当前类目');
  $('favorite-toggle').textContent = saved ? '★' : '☆';
  groupBar.hidden = !path.length || !range();
}

function normalize(value) {
  return value.normalize('NFKC').toLocaleLowerCase('zh-CN').trim();
}

function closeMenu(restoreFocus = false) {
  draft = undefined;
  menu.hidden = true;
  categoryTrigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) categoryTrigger.focus();
}

function confirmCategory() {
  if (!draft?.path.length || draft.checking) return;
  const selection = draft.path;
  const selectedLists = draft.lists;
  closeMenu(true);
  if (pathKey(path) === pathKey(selection)) return;
  lists = selectedLists;
  path = selection;
  refreshResults();
  void refreshCatalog();
}

async function browsePath(selection, verify = false) {
  const preview = draft;
  const dates = range();
  if (!preview || !dates) return;
  const revision = ++preview.revision;
  const current = () => draft === preview && preview.revision === revision;
  preview.lists = preview.lists.map((items, level) =>
    pathKey(preview.path.slice(0, level)) === pathKey(selection.slice(0, level)) ? items : []);
  preview.path = selection;
  preview.checking = verify;
  renderMenu();

  if (verify) {
    for (let level = 0; level < preview.path.length; level += 1) {
      const candidates = await getCategories(dates, preview.path.slice(0, level));
      if (!current()) return;
      preview.lists[level] = candidates;
      if (!candidates.includes(preview.path[level])) {
        preview.path = preview.path.slice(0, level);
        preview.lists = preview.lists.map((items, depth) => depth <= level ? items : []);
      }
    }
    preview.checking = false;
    renderMenu();
  }
  const depth = preview.path.length;
  if (depth < 3) {
    const children = await getCategories(dates, preview.path);
    if (!current()) return;
    preview.lists[depth] = children;
    renderMenu();
  }
}

function renderMenu() {
  if (menu.hidden || !draft) return;
  const term = normalize(search.value);
  const choice = draft.path.join(' › ');
  $('category-choice').textContent = choice || '请选择类目';
  $('category-choice').title = choice;
  $('confirm-category').disabled = !draft.path.length || draft.checking || pathKey(draft.path) === pathKey(path);
  $('all-categories').setAttribute('aria-pressed', String(!showingFavorites));
  $('show-favorites').setAttribute('aria-pressed', String(showingFavorites));
  $('show-favorites').textContent = favorites.length ? '我的收藏（' + favorites.length + '）' : '我的收藏';
  $('columns').hidden = showingFavorites;
  $('favorites').hidden = !showingFavorites;
  if (showingFavorites) {
    const items = favorites.filter(item => normalize(item.join(' › ')).includes(term));
    const view = $('favorites');
    const entries = items.map(item => {
      const option = button(item.join(' › '), 'option', () => { void browsePath(item.slice(), true); });
      option.setAttribute('aria-pressed', String(pathKey(item) === pathKey(draft.path)));
      return option;
    });
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'favorite-empty';
      empty.textContent = term ? '没有匹配的收藏' : '暂无收藏';
      entries.push(empty);
    }
    view.replaceChildren(...entries);
    return;
  }

  for (const [level, column] of columns.entries()) {
    const focus = document.activeElement;
    const focusedName = column.contains(focus) ? focus.dataset.category : null;
    const scroll = column.scrollTop;
    let refocus;
    const items = draft.lists[level].filter(name => !term || normalize(name).includes(term) || draft.path[level] === name);
    column.replaceChildren(...items.map(name => {
      const item = button(name, 'option', () => {
        if (term) search.value = '';
        void browsePath([...draft.path.slice(0, level), name]);
      });
      item.dataset.category = name;
      item.setAttribute('aria-pressed', String(draft.path[level] === name));
      if (level < 2) {
        const arrow = document.createElement('span');
        arrow.className = 'arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '›';
        item.append(arrow);
      }
      if (name === focusedName) refocus = item;
      return item;
    }));
    column.scrollTop = scroll;
    refocus?.focus({ preventScroll: true });
  }
}

async function refreshCatalog() {
  const revision = ++menuRevision;
  const dates = range();
  if (!dates) return;
  const root = await getCategories(dates, []);
  if (revision !== menuRevision) return;
  lists[0] = root;
  categoryTrigger.disabled = !root.length;
  const selected = path.slice();
  if (!root.includes(selected[0])) {
    const defaultRoot = root.includes('3C数码配件') ? '3C数码配件' : root[0];
    selected.splice(0, selected.length, ...(defaultRoot ? [defaultRoot] : []));
  }
  for (let level = 1; level < 3; level += 1) {
    if (selected.length < level) {
      lists[level] = [];
      continue;
    }
    const children = await getCategories(dates, selected.slice(0, level));
    if (revision !== menuRevision) return;
    lists[level] = children;
    if (selected[level] && !children.includes(selected[level])) selected.splice(level);
    renderMenu();
  }
  if (pathKey(selected) !== pathKey(path)) {
    path = selected;
    refreshResults();
  }
  renderSelection();
  if (!root.length) closeMenu();
  renderMenu();
}

function hideResults() {
  $('results').hidden = true;
  $('scope').hidden = true;
}

function cell(row, value, className = '') {
  const element = row.insertCell();
  element.className = className;
  element.textContent = value === '' || value == null ? '—' : value;
  return element;
}

function updateClear(kind) {
  const { clear, search, selected } = termFilters.get(kind);
  clear.disabled = !search.value && !selected.size;
  clear.textContent = selected.size ? '清除筛选（' + selected.size + '）' : '清除筛选';
}

function selectionChanged(kind) {
  if (kind === 'roots') {
    if (rootTerms.size) {
      const roots = [...rootTerms].map(normalize);
      for (const word of keywordTerms) {
        if (!roots.some(root => normalize(word).includes(root))) keywordTerms.delete(word);
      }
    }
    updateClear('keywords');
    tables.get('keywords').page = 1;
    void queryTable('keywords');
  }
  tables.get('products').page = 1;
  void queryTable('products');
}

function termCell(row, value, kind) {
  const target = cell(row, value, 'term');
  if (!value) return;
  const { selected } = termFilters.get(kind);
  function mark() {
    const pressed = String(selected.has(value));
    row.dataset.selected = pressed;
    control.setAttribute('aria-pressed', pressed);
  }
  const control = button(value, 'term-choice', () => {
    if (selected.has(value)) selected.delete(value);
    else {
      if (selected.size >= 50) return;
      selected.add(value);
    }
    mark();
    updateClear(kind);
    selectionChanged(kind);
  });
  row.classList.add('term-row');
  row.addEventListener('click', event => {
    if (event.target !== control) control.click();
  });
  mark();
  target.replaceChildren(control);
}

function renderRows(data, dates, selection) {
  const max = Math.max(0, ...data.rows.map(row => Number(row.indexValue) || 0));
  const tbody = $('ranking-rows');
  tbody.replaceChildren(...data.rows.map((row, i) => {
    const entry = document.createElement('tr');
    cell(entry, (data.page - 1) * data.pageSize + i + 1, 'rank');
    termCell(entry, row.word, 'roots');
    const metric = entry.insertCell();
    metric.className = 'num';
    const figure = document.createElement('div'), track = document.createElement('span');
    const bar = document.createElement('span'), value = document.createElement('span');
    figure.className = 'index';
    track.className = 'track';
    track.setAttribute('aria-hidden', 'true');
    bar.className = 'bar';
    const proportion = max ? Math.max(0, Math.min(100, (Number(row.indexValue) || 0) / max * 100)) : 0;
    bar.style.width = proportion + '%';
    track.append(bar);
    value.textContent = row.searchIndex ?? '—';
    figure.append(track, value);
    metric.append(figure);
    const change = Number.parseFloat(row.change);
    cell(entry, row.change, 'num change' + (change > 0 ? ' up' : change < 0 ? ' down' : ''));
    return entry;
  }));

  renderPaging('', data);
  const date = dates.start === dates.end ? dates.start : dates.start + ' 至 ' + dates.end;
  $('scope').textContent = selection.join(' › ') + ' · ' + date;
  $('scope').hidden = false;
  $('results').hidden = false;
}

function renderPaging(prefix, data) {
  const hasTotal = Number.isInteger(data.total);
  const last = hasTotal ? Math.max(1, Math.ceil(data.total / data.pageSize)) : null;
  $(prefix + 'result-count').textContent = hasTotal ? '共 ' + data.total.toLocaleString('zh-CN') + ' 条' : '';
  $(prefix + 'page-label').textContent = last ? data.page + ' / ' + last : '第 ' + data.page + ' 页';
  $(prefix + 'previous').disabled = data.page <= 1;
  const next = $(prefix + 'next');
  next.disabled = last ? data.page >= last : data.rows.length < data.pageSize;
  $(prefix + 'paging').hidden = data.page === 1 && next.disabled;
}

function productImage(row, className, lazy = true) {
  const image = document.createElement('img');
  image.className = className;
  image.alt = '';
  if (lazy) image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => { image.hidden = true; });
  image.src = row.imageUrl;
  return image;
}

function productPicture(row, lazy) {
  const picture = document.createElement('span');
  picture.className = 'product-picture';
  const fallback = document.createElement('span');
  fallback.className = 'product-picture-fallback';
  fallback.textContent = '暂无图片';
  fallback.setAttribute('aria-hidden', 'true');
  picture.append(fallback);
  if (row.imageUrl) {
    const image = productImage(row, '', lazy);
    image.addEventListener('load', () => { picture.dataset.loaded = ''; }, { once: true });
    picture.append(image);
  }
  return picture;
}

function openProductDetail(row) {
  const detail = $('product-detail');
  $('product-detail-name').textContent = row.name || '未命名商品';
  $('product-detail-picture').replaceChildren(productPicture(row, false));
  const fields = [['productId', '商品 ID'], ['brand', '品牌'], ...productFields];
  $('product-detail-data').replaceChildren(...fields.map(([key, label]) => {
    const field = document.createElement('div');
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    value.textContent = row[key] || '—';
    field.append(term, value);
    return field;
  }));
  const link = $('product-detail-link');
  link.hidden = !row.productUrl;
  if (row.productUrl) link.href = row.productUrl;
  else link.removeAttribute('href');
  detail.showModal();
}

function renderProduct(entry, row) {
  const product = entry.insertCell();
  product.className = 'product-cell';
  const line = document.createElement('div');
  line.className = 'product-name';
  if (row.imageUrl) line.append(productImage(row, 'product-image'));
  const text = document.createElement('div');
  const title = document.createElement(row.productUrl ? 'a' : 'strong');
  title.textContent = row.name || '—';
  if (row.productUrl) {
    title.href = row.productUrl;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
  }
  text.append(title);
  if (row.productId) {
    const id = document.createElement('span');
    id.className = 'product-id';
    id.textContent = row.productId;
    text.append(id);
  }
  line.append(text);
  product.append(line);
  for (const [key] of productFields) {
    cell(entry, row[key], key === 'store' || key === 'statDate' ? '' : 'num');
  }
}

function galleryCard(row) {
  const card = button('', 'product-card', () => openProductDetail(row));
  const title = document.createElement('span');
  title.className = 'product-card-title';
  title.textContent = row.name || '未命名商品';
  card.append(productPicture(row), title);
  return card;
}

async function loadGalleryBatch() {
  const current = galleryQuery;
  if (!current || current.loading || current.done) return;
  current.loading = true;
  galleryObserver.disconnect();
  const status = $('product-gallery-status');
  const retry = $('product-gallery-retry');
  retry.hidden = true;
  status.textContent = '正在加载商品…';
  current.params.set('page', current.page);
  const data = await readJSON('products', current.params, current.request.signal);
  if (galleryQuery !== current || current.request.signal.aborted) return;
  current.loading = false;
  status.textContent = '';
  if (!data) {
    if (current.page > 1) {
      status.textContent = '商品暂时无法加载';
      retry.hidden = false;
    }
    return;
  }
  if (!data.fetchedAt) {
    current.done = true;
    $('products-results').hidden = true;
    productGallery.replaceChildren(gallerySentinel);
    return;
  }
  if (current.page === 1 && !data.rows.length) {
    current.done = true;
    $('products-empty').hidden = !current.filtered;
    return;
  }
  gallerySentinel.before(...data.rows.map(galleryCard));
  const hasTotal = Number.isInteger(data.total);
  $('products-result-count').textContent = hasTotal ? '共 ' + data.total.toLocaleString('zh-CN') + ' 条' : '';
  $('products-results').hidden = false;
  if (current.page === 1) productGallery.scrollTop = 0;
  current.done = !data.rows.length || (hasTotal ? data.page * data.pageSize >= data.total : data.rows.length < data.pageSize);
  gallerySentinel.hidden = current.done;
  if (current.done) return;
  current.page = data.page + 1;
  galleryObserver.observe(gallerySentinel);
}

function renderTable(kind, data) {
  if (kind === 'products') {
    $('products-rows').replaceChildren(...data.rows.map(row => {
      const entry = document.createElement('tr');
      renderProduct(entry, row);
      return entry;
    }));
    $(kind + '-results').hidden = false;
    $('product-list-view').scrollTop = 0;
  } else {
    $(kind + '-rows').replaceChildren(...data.rows.map(row => {
      const entry = document.createElement('tr');
      termCell(entry, row.keyword, 'keywords');
      const trend = entry.insertCell();
      if (row.keyword) {
        const control = button('趋势', 'pill trend-button', event => {
          event.stopPropagation();
          const dates = range();
          if (dates && path.length) openKeywordTrend(row.keyword, path[0], dates.end, bounds.minDate, readJSON);
        });
        control.setAttribute('aria-label', '查看「' + row.keyword + '」趋势');
        trend.append(control);
      }
      for (const key of ['searchIndex', 'clickIndex', 'paymentIndex', 'clickRate', 'paymentRate',
        'searchChange', 'clickChange', 'paymentChange']) cell(entry, row[key], 'num');
      return entry;
    }));
    $(kind + '-results').hidden = false;
  }
  renderPaging(kind + '-', data);
}

for (const control of productModes) {
  control.addEventListener('click', () => {
    if (productMode === control.dataset.productMode) return;
    productMode = control.dataset.productMode;
    for (const mode of productModes) mode.setAttribute('aria-pressed', String(mode === control));
    void queryTable('products');
  });
}
$('product-gallery-retry').addEventListener('click', () => void loadGalleryBatch());

async function queryTable(kind) {
  const state = tables.get(kind);
  state.request?.abort();
  if (kind === 'products') {
    galleryObserver.disconnect();
    galleryQuery = undefined;
    const showGallery = productMode === 'gallery';
    productGallery.hidden = !showGallery;
    productGallery.replaceChildren(gallerySentinel);
    $('product-list-view').hidden = showGallery;
    $('products-paging').hidden = showGallery;
  }
  $(kind + '-results').hidden = true;
  $(kind + '-empty').hidden = true;
  const dates = range();
  if (!dates || !path.length) return;
  const request = new AbortController();
  state.request = request;
  const params = parameters(dates, path);
  params.set('page', state.page);
  params.set('pageSize', pageSize);
  const terms = kind === 'products' && keywordTerms.size ? keywordTerms : rootTerms;
  for (const term of terms) params.append('term', term);
  const searchText = kind === 'keywords' ? termFilters.get(kind).search.value.trim() : '';
  if (searchText) params.set('search', searchText);
  if (kind === 'products' && productMode === 'gallery') {
    gallerySentinel.hidden = false;
    galleryQuery = { params, request, page: 1, filtered: terms.size > 0 };
    await loadGalleryBatch();
    return;
  }
  const data = await readJSON(kind, params, request.signal);
  if (state.request !== request || request.signal.aborted || !data?.fetchedAt) return;
  if (data.rows.length) renderTable(kind, data);
  else if (terms.size || searchText) $(kind + '-empty').hidden = false;
}

function refreshResults() {
  for (const [kind, { search, selected, timer }] of termFilters) {
    clearTimeout(timer);
    search.value = '';
    selected.clear();
    updateClear(kind);
    $(kind + '-tools').hidden = !path.length || !range();
  }
  page = 1;
  void queryRoots();
  for (const [kind, state] of tables) {
    state.page = 1;
    void queryTable(kind);
  }
}

async function queryRoots() {
  resultsRequest?.abort();
  const dates = range();
  const selection = path.slice();
  renderSelection();
  hideResults();
  $('roots-empty').hidden = true;
  if (!dates || !selection.length) return;
  const request = new AbortController();
  resultsRequest = request;
  const params = parameters(dates, selection);
  params.set('group', group);
  params.set('page', page);
  params.set('pageSize', pageSize);
  const searchText = termFilters.get('roots').search.value.trim();
  if (searchText) params.set('search', searchText);
  const data = await readJSON('word-roots', params, request.signal);
  if (resultsRequest !== request || request.signal.aborted || !data?.fetchedAt) return;
  if (data.rows.length) renderRows(data, dates, selection);
  else if (searchText) $('roots-empty').hidden = false;
}

function datesChanged() {
  closeMenu();
  menuRevision += 1;
  catalog.clear();
  lists = [[], [], []];
  renderMenu();
  categoryTrigger.disabled = true;
  refreshResults();
  void refreshCatalog();
}

function shift(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function recentDates() {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const yesterday = shift(today, -1);
  const preceding = shift(today, -2);
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  const week = shift(today, -((weekday + 6) % 7));
  return [[yesterday, yesterday], [preceding, preceding], [week, yesterday],
    [today.slice(0, 7) + '-01', yesterday], [today.slice(0, 4) + '-01-01', yesterday]];
}

function addPresets() {
  for (const [i, [initialStart, initialEnd]] of recentDates().entries()) {
    const start = i > 1 && initialStart < bounds.minDate ? bounds.minDate : initialStart;
    const end = i > 1 && initialEnd > bounds.maxDate ? bounds.maxDate : initialEnd;
    const item = button(presetNames[i], 'pill', () => {
      for (const [index, input] of dateInputs.entries()) input.value = index ? end : start;
      setActivePreset();
      datesChanged();
    });
    item.dataset.start = start;
    item.dataset.end = end;
    item.disabled = start < bounds.minDate || end > bounds.maxDate || start > end;
    $('presets').append(item);
  }
  setActivePreset();
}

function setActivePreset() {
  const dates = range();
  for (const item of $('presets').children) {
    item.setAttribute('aria-pressed', String(!item.disabled && dates?.start === item.dataset.start && dates?.end === item.dataset.end));
  }
}

for (const [index, input] of dateInputs.entries()) {
  input.addEventListener('change', () => {
    const [start, end] = dateInputs;
    if (start.value && end.value && start.value > end.value) dateInputs[1 - index].value = input.value;
    setActivePreset();
    datesChanged();
  });
}

categoryTrigger.addEventListener('click', () => {
  if (!menu.hidden) return closeMenu();
  draft = { path: path.slice(), lists: lists.slice(), revision: 0, checking: false };
  menu.hidden = false;
  showingFavorites = false;
  search.value = '';
  categoryTrigger.setAttribute('aria-expanded', 'true');
  renderMenu();
  if (draft.path.length < 3 && !draft.lists[draft.path.length].length) void browsePath(draft.path);
  search.focus();
});
$('confirm-category').addEventListener('click', confirmCategory);
$('cancel-category').addEventListener('click', () => closeMenu(true));
search.addEventListener('input', renderMenu);
$('all-categories').addEventListener('click', () => { showingFavorites = false; renderMenu(); });
$('show-favorites').addEventListener('click', () => { showingFavorites = true; renderMenu(); });
$('favorite-toggle').addEventListener('click', () => {
  if (!path.length) return;
  const index = favoriteIndex(path);
  if (index < 0) favorites = [path.slice(), ...favorites].slice(0, 30);
  else favorites.splice(index, 1);
  try { localStorage.setItem(storageKey, JSON.stringify(favorites)); } catch {}
  renderSelection();
  renderMenu();
});
document.addEventListener('pointerdown', event => {
  if (!menu.hidden && !menu.contains(event.target) && !$('category-field').contains(event.target)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (!menu.hidden && event.key === 'Escape') {
    event.preventDefault();
    closeMenu(true);
  }
});
$('previous').addEventListener('click', () => { page -= 1; void queryRoots(); });
$('next').addEventListener('click', () => { page += 1; void queryRoots(); });
for (const [kind, filter] of termFilters) {
  const { search, clear, selected } = filter;
  function queryList() {
    if (kind === 'roots') {
      page = 1;
      void queryRoots();
    } else {
      tables.get(kind).page = 1;
      void queryTable(kind);
    }
  }
  search.addEventListener('input', () => {
    updateClear(kind);
    clearTimeout(filter.timer);
    filter.timer = setTimeout(queryList, 250);
  });
  clear.addEventListener('click', () => {
    const hadSelection = selected.size > 0;
    clearTimeout(filter.timer);
    search.value = '';
    selected.clear();
    updateClear(kind);
    queryList();
    if (hadSelection) selectionChanged(kind);
  });
}
for (const [kind, state] of tables) {
  $(kind + '-previous').addEventListener('click', () => { state.page -= 1; void queryTable(kind); });
  $(kind + '-next').addEventListener('click', () => { state.page += 1; void queryTable(kind); });
}

const options = await readJSON('options');
for (const item of options?.groups ?? []) {
  const control = button(item.label, 'pill', () => {
    if (group === item.id) return;
    group = item.id;
    page = 1;
    for (const sibling of groupBar.children) sibling.setAttribute('aria-pressed', String(sibling.dataset.group === group));
    void queryRoots();
  });
  control.dataset.group = item.id;
  control.setAttribute('aria-pressed', String(item.id === group));
  groupBar.append(control);
}
if (options?.minDate && options?.maxDate) {
  bounds = options;
  for (const input of dateInputs) {
    input.min = bounds.minDate;
    input.max = bounds.maxDate;
    input.value = bounds.maxDate;
  }
  addPresets();
  await refreshCatalog();
}
