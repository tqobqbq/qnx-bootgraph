/* QNX BootGraph: a deliberately bounded mkifs source inspector. */
(function (root) {
  'use strict';

  const LIMITATION = 'Static source analysis only. Order is textual; background completion, resource producers, boot success and real-time behavior are not inferred. No QNX target or SDK validation.';
  const INTERNAL = new Set(['waitfor', 'reopen', 'display_msg', 'procmgr_symlink']);
  const MODIFIERS = new Set(['external', 'session', 'critical', 'cpu', 'pri', 'argv0']);

  function tokens(text) {
    const result = [];
    let end = text.length;
    let word = '', quoted = false, active = false, inQuote = false;
    const flush = () => {
      if (active) result.push({ value: word, quoted });
      word = ''; quoted = false; active = false;
    };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') { inQuote = !inQuote; quoted = true; active = true; }
      else if (inQuote) { word += c; active = true; }
      else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) { end = i; break; }
      else if (/\s/.test(c)) flush();
      else if (c === '&') { flush(); result.push({ value: '&', quoted: false }); }
      else { word += c; active = true; }
    }
    flush();
    return { items: result, code: text.slice(0, end), error: inQuote ? 'Unclosed double quote.' : null };
  }

  function attributes(text) {
    const trimmed = text.trimStart();
    if (!trimmed.startsWith('[')) return { values: {}, rest: trimmed, error: null };
    let quote = false, end = -1;
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === '"') quote = !quote;
      if (trimmed[i] === ']' && !quote) { end = i; break; }
    }
    if (end < 0) return { values: {}, rest: '', error: 'Unclosed attribute/modifier group.' };
    const parsed = tokens(trimmed.slice(1, end));
    const values = {};
    for (const { value } of parsed.items) {
      if (/^[+-]/.test(value)) values[value.slice(1)] = value[0] === '+';
      else {
        const equal = value.indexOf('=');
        if (equal < 1) return { values, rest: '', error: `Unsupported attribute: ${value}` };
        values[value.slice(0, equal)] = value.slice(equal + 1);
      }
    }
    const rest = trimmed.slice(end + 1).trim();
    return { values, rest, error: parsed.error || (rest.startsWith('[') ? 'Combine attributes in one bracket group.' : null) };
  }

  // mkifs reads inline bytes before interpreting script syntax. Quotes and comments
  // do not hide an unescaped closing brace at this stage.
  function inlineBody(lines, start) {
    const body = [], issues = [];
    for (let i = start + 1; i < lines.length; i++) {
      let decoded = '';
      for (let j = 0; j < lines[i].length; j++) {
        const c = lines[i][j];
        if (c === '\\') {
          if (j + 1 < lines[i].length) decoded += lines[i][++j];
          // Escaped inline newlines remain newlines (not shell continuations).
        } else if (c === '$' && lines[i][j + 1] === '{') {
          const end = lines[i].indexOf('}', j + 2);
          if (end >= 0) { decoded += lines[i].slice(j, end + 1); j = end; }
          else decoded += c;
          issues.push({ line: i + 1, message: 'Host variable substitution is outside the supported subset.' });
        } else if (c === '}') {
          if (decoded.trim() || !/^\s*(#.*)?$/.test(lines[i].slice(j + 1))) {
            issues.push({ line: i + 1, message: 'Inline content must be on separate lines from its closing brace; escape literal braces.' });
          }
          return { body, end: i, issues, closed: true };
        } else {
          if (c === '{') issues.push({ line: i + 1, message: 'Escape literal opening braces in inline content.' });
          decoded += c;
        }
      }
      body.push({ text: decoded, line: i + 1 });
    }
    issues.push({ line: start + 1, message: 'Inline file has no closing brace.' });
    return { body, end: lines.length - 1, issues, closed: false };
  }

  function parseBuildfile(source, name = 'input.build') {
    const lines = source.replace(/\r\n?/g, '\n').split('\n');
    const blocks = [], nodes = [], diagnostics = [];
    let fileDefaults = {}, scriptModifiers = {}, scriptEnvironment = {}, contextKnown = true;
    const diagnose = (line, message) => diagnostics.push({ line, message });
    const add = (data) => {
      const node = { id: `n${nodes.length + 1}`, order: nodes.length + 1, ...data };
      nodes.push(node);
      return node;
    };
    function unresolved(line, raw, message, block = null) {
      diagnose(line, message);
      add({ kind: 'unresolved', line, endLine: line, raw, block, message });
      contextKnown = false;
    }
    function scriptLine(entry, block) {
      const { text, line } = entry;
      if (!text.trim() || text.trimStart().startsWith('#')) return;
      const group = attributes(text);
      const parsed = tokens(group.rest);
      const outsideQuotes = parsed.code.replace(/"[^"]*"/g, '');
      const unknownModifier = Object.keys(group.values).find(key => !MODIFIERS.has(key));
      const syntaxError = group.error || parsed.error ||
        (unknownModifier && `Unsupported script modifier: ${unknownModifier}`) ||
        ((/[\x27|;<>`()]/.test(outsideQuotes) || parsed.code.includes('\\')) && 'Single quotes, remaining escapes and shell operators are outside the supported subset.');
      if (syntaxError) { unresolved(line, lines[line - 1], syntaxError, block); return; }
      const items = [...parsed.items];
      const background = items.at(-1)?.value === '&' && !items.at(-1).quoted;
      if (background) items.pop();
      if (items.some(t => t.value === '&' && !t.quoted)) {
        unresolved(line, lines[line - 1], 'Only a single trailing background ampersand is supported.', block); return;
      }
      const localEnvironment = {};
      while (items.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(items[0].value)) {
        const value = items.shift().value, equal = value.indexOf('=');
        localEnvironment[value.slice(0, equal)] = value.slice(equal + 1);
      }
      const base = { line, endLine: line, raw: lines[line - 1], block, contextKnown };
      if (!items.length) {
        if (Object.keys(localEnvironment).length) {
          scriptEnvironment = { ...scriptEnvironment, ...localEnvironment };
          add({ ...base, kind: 'environment', values: localEnvironment });
        } else if (Object.keys(group.values).length) {
          scriptModifiers = { ...scriptModifiers, ...group.values };
          add({ ...base, kind: 'modifiers', values: group.values });
        }
        return;
      }
      const [command, ...args] = items.map(t => t.value);
      const modifiers = { ...scriptModifiers, ...group.values };
      const node = add({ ...base, kind: 'command', command, args, background,
        modifiers, environment: { ...scriptEnvironment, ...localEnvironment },
        internal: contextKnown && INTERNAL.has(command) && modifiers.external !== true, wait: null });
      if (!contextKnown) diagnose(line, 'Inherited script context is unknown after unresolved content; internal-command semantics are not assigned.');
      if (node.internal && (command === 'waitfor' || command === 'reopen')) {
        const path = args[0] ?? (command === 'reopen' ? '/dev/console' : null);
        const timeout = args[1] ?? '5.0';
        if (!path || args.length > 2 || !/^\d+(\.\d)?$/.test(timeout) || background) {
          diagnose(line, 'Wait syntax outside supported subset; no wait semantics assigned.');
        } else {
          node.wait = { path, seconds: Number(timeout), defaultTimeout: args[1] === undefined,
            condition: 'stat(path) succeeds or configured wait expires', effect: command === 'reopen' ? 'redirect standard streams and wait' : 'wait' };
        }
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
      const group = attributes(raw);
      if (group.error || /\\\s*$/.test(raw)) {
        unresolved(i + 1, raw, group.error || 'Multiline buildfile headers are outside the supported subset.'); continue;
      }
      const effective = { ...fileDefaults, ...group.values };
      if (Object.hasOwn(group.values, 'include')) {
        unresolved(i + 1, raw, 'Included buildfiles are not loaded; expand includes before inspection.');
      }
      const rest = group.rest;
      if (!rest || rest.startsWith('#')) { fileDefaults = effective; continue; }
      const match = rest.match(/^("[^"]+"|[^\s=]+)\s*=\s*\{\s*(?:#.*)?$/);
      if (match) {
        const start = i, data = inlineBody(lines, i);
        i = data.end;
        if (effective.script !== true) continue;
        const block = { id: `s${blocks.length + 1}`, name: match[1].replace(/^"|"$/g, ''), line: start + 1, endLine: i + 1 };
        blocks.push(block);
        if (data.issues.length) {
          for (const issue of data.issues) diagnose(issue.line, issue.message);
          add({ kind: 'unresolved', line: start + 1, endLine: i + 1, raw, block: block.id, message: 'Inline script contains unsupported or incomplete syntax.' });
          contextKnown = false;
        } else {
          for (const entry of data.body) scriptLine(entry, block.id);
        }
      } else if (effective.script === true) {
        unresolved(i + 1, raw, 'External script or unsupported inline header: only multiline inline script bodies are loaded.');
      } else if (/=\s*\{/.test(rest)) {
        unresolved(i + 1, raw, 'Unsupported inline file header.');
      }
    }
    if (!blocks.length) diagnose(1, 'No supported inline +script block found.');
    const commands = nodes.filter(n => n.kind === 'command');
    return { schema: 'qnx-bootgraph/1', name, source: lines.join('\n'), blocks, nodes,
      edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id, kind: 'source-order' })),
      diagnostics, coverage: diagnostics.length ? 'partial' : 'supported-subset',
      summary: { scripts: blocks.length, commands: commands.length, background: commands.filter(n => n.background).length,
        waits: commands.filter(n => n.wait).length, unresolved: nodes.filter(n => n.kind === 'unresolved').length },
      limitation: LIMITATION };
  }

  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  function signature(n) {
    return canonical(n.kind === 'command' ? { kind: n.kind, command: n.command, args: n.args, background: n.background,
      modifiers: n.modifiers, environment: n.environment, contextKnown: n.contextKnown, wait: n.wait }
      : { kind: n.kind, values: n.values, raw: n.kind === 'unresolved' ? n.raw.trim() : undefined });
  }
  function compare(before, after) {
    const a = before.nodes, b = after.nodes, sa = a.map(signature), sb = b.map(signature);
    // LCS keeps duplicate commands and reordered statements visible; moves are remove + add.
    const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = sa[i] === sb[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
    const changes = [];
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && sa[i] === sb[j]) changes.push({ type: 'unchanged', before: a[i++], after: b[j++] });
      else if (i < a.length && (j === b.length || table[i + 1][j] >= table[i][j + 1])) changes.push({ type: 'removed', before: a[i++] });
      else changes.push({ type: 'added', after: b[j++] });
    }
    return { before: before.name, after: after.name, afterSource: after.source,
      coverage: { before: before.coverage, after: after.coverage },
      diagnostics: { before: before.diagnostics, after: after.diagnostics }, changes,
      added: changes.filter(c => c.type === 'added').length, removed: changes.filter(c => c.type === 'removed').length,
      note: 'Compares parsed statements and explicit inherited context. Moves and edits appear as removal + addition. Comments and whitespace alone do not count; raw source remains available.' };
  }

  function report(analysis, comparison = null) {
    return JSON.stringify({ tool: 'QNX BootGraph', ...analysis, comparison }, null, 2) + '\n';
  }
  const api = { parseBuildfile, compare, report, LIMITATION };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BootGraph = api;
})(globalThis);
