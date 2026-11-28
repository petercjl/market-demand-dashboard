const board = document.getElementById('board');
const panes = [...board.querySelectorAll('.pane')];
const dividers = [...board.querySelectorAll('.divider')];
const minimums = [220, 230, 250];
const storageKey = 'market-insights.workbench-layout.v1';
const layout = loadLayout();

function loadLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved?.weights?.length === panes.length && saved?.collapsed?.length === panes.length &&
        saved.weights.every(value => Number.isFinite(value) && value > 0 && value <= 100) &&
        saved.collapsed.every(value => typeof value === 'boolean')) return saved;
  } catch {}
  return { weights: [18, 33, 49], collapsed: [false, false, false] };
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(layout));
  } catch {}
}

function activePanes() {
  return panes.map((pane, index) => index).filter(index => !layout.collapsed[index]);
}

function nextPane(index) {
  return layout.collapsed.findIndex((collapsed, other) => other > index && !collapsed);
}

function render() {
  const active = activePanes();
  const total = active.reduce((sum, index) => sum + layout.weights[index], 0);
  const columns = [];
  for (const [index, pane] of panes.entries()) {
    const collapsed = layout.collapsed[index];
    pane.dataset.collapsed = String(collapsed);
    const button = pane.querySelector('.collapse');
    const title = pane.querySelector('h2').textContent;
    document.getElementById(button.getAttribute('aria-controls')).hidden = collapsed;
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', (collapsed ? '展开' : '折叠') + title);
    button.textContent = collapsed ? '›' : '折叠';
    columns.push(collapsed ? '42px' : 'minmax(' + minimums[index] + 'px,' + layout.weights[index] + 'fr)');
    if (index === dividers.length) continue;
    const visible = !collapsed && nextPane(index) !== -1;
    dividers[index].hidden = !visible;
    if (visible) {
      columns.push('10px');
      dividers[index].setAttribute('aria-valuenow', String(Math.round(layout.weights[index] / total * 100)));
    }
  }
  board.style.gridTemplateColumns = columns.join(' ');
}

function widths() {
  return panes.map(pane => pane.getBoundingClientRect().width);
}

function resize(left, right, initial, offset) {
  const active = activePanes();
  const totalWeight = active.reduce((sum, index) => sum + layout.weights[index], 0);
  const totalWidth = active.reduce((sum, index) => sum + initial[index], 0);
  const change = Math.min(initial[right] - minimums[right], Math.max(minimums[left] - initial[left], offset));
  const next = initial.slice();
  next[left] += change;
  next[right] -= change;
  for (const index of active) layout.weights[index] = next[index] / totalWidth * totalWeight;
  render();
}

for (const [index, pane] of panes.entries()) {
  pane.querySelector('.collapse').addEventListener('click', () => {
    layout.collapsed[index] = !layout.collapsed[index];
    render();
    save();
  });
}

for (const [index, divider] of dividers.entries()) {
  let drag;
  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    const right = nextPane(index);
    if (right < 0) return;
    divider.setPointerCapture(event.pointerId);
    divider.dataset.dragging = '';
    board.classList.add('resizing');
    drag = { point: event.clientX, initial: widths(), right, pointer: event.pointerId };
  });
  divider.addEventListener('pointermove', event => {
    if (drag?.pointer === event.pointerId) resize(index, drag.right, drag.initial, event.clientX - drag.point);
  });
  divider.addEventListener('lostpointercapture', () => {
    if (!drag) return;
    drag = undefined;
    delete divider.dataset.dragging;
    board.classList.remove('resizing');
    save();
  });
  divider.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const right = nextPane(index);
    if (right < 0) return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -24 : 24;
    resize(index, right, widths(), step);
    save();
  });
}

render();
