import './pane-layout.mjs';
import { openKeywordTrend } from './keyword-trend.mjs';

const $ = id => document.getElementById(id);
const api = '/api/v1/demand/';
const categoryTrigger = $('category-trigger');
const menu = $('category-menu');
const search = $('category-search');
const columns = [1, 2, 3].map(level => $('level-' + level));
const listPageSize = 50;
const galleryPageSize = 100;
const storageKey = 'market-insights.category-favorites.v1';
const catalog = new Map();
const presetNames = ['昨日', '前天', '本周', '本月', '今年'];
const dateInputs = [$('start'), $('end')];
const productTable = { page: 1, galleryPage: 1 };
const tables = new Map([['keywords', { page: 1 }], ['products', productTable]]);
const productModes = [...$('product-modes').querySelectorAll('[data-product-mode]')];
const productGallery = $('product-gallery-view');
const productSearch = $('products-search');
const productFields = [
  ['store', '店铺'], ['sales', '成交额'], ['quantity', '成交量'], ['price', '件单价'],
  ['statDate', '统计日期'], ['salesChange', '成交额环比'],
  ['quantityChange', '成交量环比'], ['priceChange', '单价环比'],
];
let productMode = 'list';
let productSearchTimer;
const termFilters = new Map(['roots', 'keywords'].map(kind => [kind, {
  search: $(kind + '-search'), clear: $(kind + '-clear'), selected: new Set(),
}]));
const rootTerms = termFilters.get('roots').selected;
const keywordTerms = termFilters.get('keywords').selected;
let bounds, path = [], lists = [[], [], []], page = 1;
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
  productTable.page = productTable.galleryPage = 1;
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
  mark();
  if (kind === 'roots') {
    row.classList.add('term-row');
    row.addEventListener('click', event => {
      if (event.target !== control) control.click();
    });
    target.replaceChildren(control);
    return;
  }
  control.title = value;
  const actions = document.createElement('div');
  actions.className = 'keyword-actions';
  actions.append(control, keywordTrendButton(value));
  target.replaceChildren(actions);
}

function keywordTrendButton(keyword) {
  const control = button('', 'pill trend-button', () => {
    const dates = range();
    if (dates && path.length) openKeywordTrend(keyword, path[0], dates.end, bounds.minDate, readJSON);
  });
  control.title = '查看趋势';
  control.setAttribute('aria-label', '查看「' + keyword + '」趋势');
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(namespace, 'polyline');
  line.setAttribute('points', '2,12 6,8 9,10 14,4');
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'currentColor');
  line.setAttribute('stroke-width', '1.6');
  line.setAttribute('stroke-linecap', 'round');
  line.setAttribute('stroke-linejoin', 'round');
  icon.append(line);
  control.append(icon);
  return control;
}

function renderRows(data) {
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

async function copyText(text, control) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // The fallback also supports the dashboard when served over HTTP.
    }
  }
  const input = document.createElement('textarea');
  input.className = 'clipboard-input';
  input.value = text;
  input.readOnly = true;
  const focused = document.activeElement;
  (control.closest('dialog') ?? document.body).append(input);
  try {
    input.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    input.remove();
    focused?.focus({ preventScroll: true });
  }
}

const agentGuide = $('agent-guide');
const agentGuideStatus = $('agent-guide-status');
const promptButtons = [...agentGuide.querySelectorAll('[data-copy-prompt]')];
$('agent-install-prompt').textContent = `请安装 @lumyne/market-demand 和当前 Agent 的配套 Skill，将需求分析服务地址设为 ${location.origin}，并验证查询。`;
for (const control of promptButtons) {
  control.prepend($('copy-link-icon').content.cloneNode(true));
  control.addEventListener('click', async () => {
    const copied = await copyText($(control.dataset.copyPrompt).textContent, control);
    for (const other of promptButtons) delete other.dataset.copyState;
    control.dataset.copyState = copied ? 'success' : 'error';
    agentGuideStatus.textContent = copied ? `已${control.textContent.trim()}` : '复制失败，可选中提示词手动复制。';
  });
}
$('agent-connect').addEventListener('click', () => {
  for (const control of promptButtons) delete control.dataset.copyState;
  agentGuideStatus.textContent = '';
  agentGuide.showModal();
});

function productCopyButton(url) {
  const control = button('', 'pill copy-product-link', async () => {
    const copied = await copyText(url, control);
    control.dataset.copyState = copied ? 'success' : 'error';
    control.title = copied ? '已复制商品链接' : '复制失败，点击重试';
    control.setAttribute('aria-label', control.title);
  });
  control.title = '复制商品链接';
  control.setAttribute('aria-label', control.title);
  control.append($('copy-link-icon').content.cloneNode(true));
  return control;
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
  $('product-detail-copy').replaceChildren(...(row.productUrl ? [productCopyButton(row.productUrl)] : []));
  detail.showModal();
}

function renderProduct(entry, row) {
  const product = entry.insertCell();
  product.className = 'product-cell';
  const line = document.createElement('div');
  line.className = 'product-name';
  if (row.imageUrl) line.append(productImage(row, 'product-image'));
  const text = document.createElement('div');
  text.className = 'product-name-copy';
  const title = document.createElement(row.productUrl ? 'a' : 'strong');
  title.className = 'product-title';
  title.textContent = row.name || '—';
  if (row.name) title.title = row.name;
  if (row.productUrl) {
    title.href = row.productUrl;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
  }
  text.append(title);
  const meta = document.createElement('div');
  meta.className = 'product-meta';
  if (row.productId) {
    const id = document.createElement('span');
    id.className = 'product-id';
    id.textContent = row.productId;
    meta.append(id);
  }
  if (row.productUrl) meta.append(productCopyButton(row.productUrl));
  if (meta.childElementCount) text.append(meta);
  line.append(text);
  product.append(line);
  for (const [key] of productFields) {
    cell(entry, row[key], key === 'store' || key === 'statDate' ? '' : 'num');
  }
}

function galleryCard(row) {
  const card = button('', 'product-card', () => openProductDetail(row));
  card.setAttribute('aria-label', row.name ? '查看商品详情：' + row.name : '查看商品详情');
  card.append(productPicture(row));
  return card;
}

function tablePageKey(kind) {
  return kind === 'products' && productMode === 'gallery' ? 'galleryPage' : 'page';
}

function renderTable(kind, data) {
  if (tablePageKey(kind) === 'galleryPage') {
    productGallery.replaceChildren(...data.rows.map(galleryCard));
    $('products-results').hidden = false;
    productGallery.scrollTop = 0;
  } else if (kind === 'products') {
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
$('product-gallery-retry').addEventListener('click', () => void queryTable('products'));

function searchProducts() {
  clearTimeout(productSearchTimer);
  void queryTable('products');
}

productSearch.addEventListener('input', event => {
  clearTimeout(productSearchTimer);
  if (event.isComposing) return;
  productTable.page = productTable.galleryPage = 1;
  productSearchTimer = setTimeout(searchProducts, 250);
});
productSearch.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) searchProducts();
});

async function queryTable(kind) {
  const state = tables.get(kind);
  state.request?.abort();
  const pageKey = tablePageKey(kind);
  const showGallery = pageKey === 'galleryPage';
  if (kind === 'products') {
    clearTimeout(productSearchTimer);
    productGallery.hidden = !showGallery;
    productGallery.replaceChildren();
    $('product-list-view').hidden = showGallery;
    $('product-gallery-failed').hidden = true;
  }
  $(kind + '-results').hidden = true;
  $(kind + '-empty').hidden = true;
  const dates = range();
  if (kind === 'products') $('products-tools').hidden = !dates || !path.length;
  if (!dates || !path.length) return;
  const request = new AbortController();
  state.request = request;
  const params = parameters(dates, path);
  params.set('page', state[pageKey]);
  params.set('pageSize', showGallery ? galleryPageSize : listPageSize);
  const terms = kind === 'products' && keywordTerms.size ? keywordTerms : rootTerms;
  for (const term of terms) params.append('term', term);
  const searchText = (kind === 'products' ? productSearch : termFilters.get(kind).search).value.trim();
  if (searchText) params.set('search', searchText);
  const data = await readJSON(kind, params, request.signal);
  if (state.request !== request || request.signal.aborted) return;
  if (!data?.fetchedAt) {
    if (showGallery && !data && state.galleryPage > 1) $('product-gallery-failed').hidden = false;
    return;
  }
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
  productTable.galleryPage = 1;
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
  $('results').hidden = true;
  $('roots-empty').hidden = true;
  if (!dates || !selection.length) return;
  const request = new AbortController();
  resultsRequest = request;
  const params = parameters(dates, selection);
  params.set('page', page);
  params.set('pageSize', listPageSize);
  const searchText = termFilters.get('roots').search.value.trim();
  if (searchText) params.set('search', searchText);
  const data = await readJSON('word-roots', params, request.signal);
  if (resultsRequest !== request || request.signal.aborted) return;
  if (data?.fetchedAt && data.rows.length) {
    renderRows(data);
    return;
  }
  const status = $('roots-empty');
  if (data?.sourceStatus === 'login_required') {
    status.textContent = '词根数据源需要重新登录。';
  } else if (!data?.fetchedAt) {
    status.textContent = '词根暂时无法加载，请稍后重试。';
  } else {
    status.textContent = searchText ? '没有匹配的词根。' : '当前类目和统计日期暂无词根数据。';
  }
  status.hidden = false;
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
  $(kind + '-previous').addEventListener('click', () => { state[tablePageKey(kind)] -= 1; void queryTable(kind); });
  $(kind + '-next').addEventListener('click', () => { state[tablePageKey(kind)] += 1; void queryTable(kind); });
}

const options = await readJSON('options');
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
