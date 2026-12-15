/* Browser UI; classic scripts keep file:// loading independent of a web server. */
'use strict';
const $ = id => document.getElementById(id);
const state = { current: null, candidate: null, comparison: null, selected: null, waitsOnly: false, sourceSide: 'before' };
function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function label(node) {
  return node.kind === 'command' ? [node.command, ...node.args, ...(node.background ? ['&'] : [])].join(' ')
    : node.raw.trim();
}
function selectTab(view) {
  for (const name of ['trace', 'diff', 'report']) {
    $(`${name}-panel`).hidden = name !== view;
    $(`${name}-tab`).setAttribute('aria-pressed', String(name === view));
  }
  if (view === 'report') $('report-preview').textContent = BootGraph.report(state.current, state.comparison);
}
function showSource(analysis, node, side = 'before') {
  state.selected = node?.id || null;
  state.sourceSide = side;
  $('source-title').textContent = analysis.name;
  $('source-location').textContent = node ? `Line ${node.line}${node.endLine !== node.line ? `–${node.endLine}` : ''} · ${side === 'after' ? 'comparison' : 'original'}` : 'Original source';
  const code = $('source-code');
  code.replaceChildren();
  analysis.source.split('\n').forEach((text, index) => {
    const row = element('span', `source-line${text.trimStart().startsWith('#') ? ' comment' : ''}`);
    row.dataset.line = index + 1;
    if (node && index + 1 >= node.line && index + 1 <= node.endLine) row.classList.add('selected');
    row.append(element('span', 'line-number', index + 1), document.createTextNode(text || ' '));
    code.append(row);
  });
  const detail = $('node-detail'); detail.replaceChildren();
  if (node?.wait) {
    detail.append(element('p', '', `${node.command} → ${node.wait.path}`), element('strong', '', `Maximum wait: ${node.wait.seconds.toFixed(1)} s${node.wait.defaultTimeout ? ' (documented default)' : ' (explicit)'}. `), document.createTextNode('Waits for stat() success or timeout; this is not measured startup time.'));
  } else if (node?.kind === 'command') {
    detail.append(element('p', '', node.internal ? 'Internal process-manager command.' : node.background ? 'Background launch: later statements can be interpreted without waiting for this process to finish.' : 'Foreground command: a process that never exits can prevent later statements from executing.'));
  } else detail.textContent = node?.message || (node ? 'Script setting at this source location.' : 'Select a statement to inspect its source.');
  if (node?.kind === 'command') {
    const explicit = [Object.keys(node.modifiers).length && `Modifiers ${JSON.stringify(node.modifiers)}`, Object.keys(node.environment).length && `Script environment ${JSON.stringify(node.environment)}`].filter(Boolean);
    if (explicit.length) detail.append(element('small', '', explicit.join(' · ')));
  }
  for (const button of document.querySelectorAll('.trace-node')) button.setAttribute('aria-pressed', String(side === 'before' && button.dataset.id === node?.id));
  const selected = code.querySelector('.selected');
  if (selected) code.scrollTop = selected.offsetTop - code.offsetTop - code.clientHeight / 3;
}
function renderTrace() {
  const list = $('trace-list'); list.replaceChildren();
  const nodes = state.current.nodes.filter(n => !state.waitsOnly || n.wait);
  if (!nodes.length) list.append(element('p', 'hint', state.waitsOnly ? 'No supported internal wait points in this input.' : 'No supported script statements. See diagnostics below.'));
  for (const node of nodes) {
    const button = element('button', `trace-node ${node.wait ? 'wait' : node.background ? 'background' : node.kind}`);
    button.dataset.id = node.id;
    button.dataset.command = node.command || node.kind;
    if (node.wait) button.dataset.path = node.wait.path;
    button.setAttribute('aria-pressed', 'false');
    const text = element('span', 'node-text');
    text.append(element('strong', '', label(node)), element('small', '', `Line ${node.line} · ${node.wait ? `${node.wait.seconds.toFixed(1)} s maximum${node.wait.defaultTimeout ? ' · default' : ''}` : node.block || 'unresolved source'}`));
    button.append(element('span', 'ordinal', String(node.order).padStart(2, '0')), text,
      element('span', 'badge', node.wait ? 'WAIT' : node.kind !== 'command' ? node.kind.toUpperCase() : node.background ? 'BG &' : node.internal ? 'INTERNAL' : 'FG'));
    button.addEventListener('click', () => showSource(state.current, node));
    list.append(button);
  }
}
function renderDiagnostics() {
  const box = $('diagnostics'); box.replaceChildren();
  const analyses = [state.current, state.candidate].filter(Boolean);
  box.hidden = !analyses.some(a => a.diagnostics.length);
  if (box.hidden) return;
  box.append(element('strong', '', 'Partial analysis — unresolved input is preserved.'));
  const list = element('ul');
  for (const analysis of analyses) for (const diagnostic of analysis.diagnostics) {
    const item = element('li');
    const link = element('button', '', `${analysis.name}:${diagnostic.line}`);
    link.addEventListener('click', () => {
      selectTab('trace');
      showSource(analysis, { line: diagnostic.line, endLine: diagnostic.line, message: diagnostic.message }, analysis === state.current ? 'before' : 'after');
    });
    item.append(link, document.createTextNode(` — ${diagnostic.message}`)); list.append(item);
  }
  box.append(list);
}
function loadOriginal(source, name) {
  state.current = BootGraph.parseBuildfile(source, name);
  state.candidate = null; state.comparison = null; state.waitsOnly = false;
  $('file-name').textContent = name;
  $('load-revision').disabled = false;
  $('comparison-input').disabled = false;
  $('compare-label').setAttribute('aria-disabled', 'false');
  $('diff-tab').disabled = true;
  $('diff-count').textContent = '';
  $('diff-list').replaceChildren();
  $('report-tab').disabled = false;
  $('waits-only').disabled = false;
  $('waits-only').setAttribute('aria-pressed', 'false');
  for (const [key, id] of [['scripts','script'], ['commands','command'], ['background','background'], ['waits','wait']]) $(`${id}-count`).textContent = state.current.summary[key];
  $('coverage').textContent = state.current.coverage === 'partial' ? 'PARTIAL ANALYSIS' : 'SUPPORTED SUBSET';
  $('status').textContent = `Loaded ${name} · ${state.current.nodes.length} statements in source order.`;
  renderTrace(); renderDiagnostics(); selectTab('trace'); showSource(state.current, state.current.nodes[0]);
}
function loadComparison(source, name) {
  state.candidate = BootGraph.parseBuildfile(source, name);
  state.comparison = BootGraph.compare(state.current, state.candidate);
  const diff = state.comparison;
  $('diff-tab').disabled = false;
  $('diff-count').textContent = diff.added + diff.removed;
  $('diff-title').textContent = `${diff.before} → ${diff.after}`;
  $('diff-summary').textContent = `${diff.added} added · ${diff.removed} removed`;
  $('status').textContent = `Comparison ready · ${diff.added} added, ${diff.removed} removed. Original metrics remain above.`;
  const list = $('diff-list'); list.replaceChildren();
  for (const change of diff.changes) {
    const node = change.after || change.before;
    const side = change.after ? 'after' : 'before';
    const row = element('div', `diff-row ${change.type}`);
    const link = element('button', '', `${side === 'after' ? 'New' : 'Old'} L${node.line} ↗`);
    link.dataset.side = side;
    link.addEventListener('click', () => {
      selectTab('trace');
      showSource(side === 'after' ? state.candidate : state.current, node, side);
    });
    const body = element('div'); body.append(element('code', '', label(node)));
    if (node.kind === 'command') body.append(element('small', '', node.wait ? `${node.wait.seconds.toFixed(1)} s maximum · ${node.wait.path}` : node.background ? 'Background launch' : node.internal ? 'Internal command' : 'Foreground command'));
    row.append(element('span', 'type', change.type.toUpperCase()), link, body); list.append(row);
  }
  renderDiagnostics(); selectTab('diff');
}
for (const id of ['load-example', 'empty-example']) $(id).addEventListener('click', () => loadOriginal(BootGraphExamples.baseline, 'demo-baseline.build'));
$('load-revision').addEventListener('click', () => loadComparison(BootGraphExamples.candidate, 'demo-revision.build'));
for (const [id, loader] of [['file-input', loadOriginal], ['comparison-input', loadComparison]]) {
  $(id).addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try { loader(await file.text(), file.name); }
    catch (error) { $('status').textContent = `Could not read ${file.name}: ${error.message}`; }
    event.target.value = '';
  });
}
$('waits-only').addEventListener('click', () => {
  state.waitsOnly = !state.waitsOnly;
  $('waits-only').setAttribute('aria-pressed', String(state.waitsOnly));
  renderTrace();
});
for (const view of ['trace','diff','report']) $(`${view}-tab`).addEventListener('click', () => selectTab(view));
$('export-report').addEventListener('click', () => {
  const blob = new Blob([BootGraph.report(state.current, state.comparison)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = element('a');
  a.href = url; a.download = 'bootgraph-report.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('status').textContent = 'JSON report downloaded · includes source locations and comparison.';
});
$('help-button').addEventListener('click', () => $('help').showModal());
