const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseBuildfile: parse, compare, report } = require('./bootgraph.js');
const examples = require('./examples.js');
const script = text => `[+script] .startup = {\n${text}\n}\n`;

test('extracts only inline scripts, preserving cross-block sequence and physical source lines', () => {
  const result = parse(examples.baseline);
  assert.deepEqual(result.summary, { scripts: 2, commands: 9, background: 3, waits: 3, unresolved: 0 });
  assert.equal(result.coverage, 'supported-subset');
  assert.equal(result.nodes[0].line, 9);
  assert.equal(result.nodes[3].line, 12);
  assert.equal(result.nodes.at(-1).line, 20);
  assert.equal(result.nodes.some(n => n.command === 'startup-x86'), false);
  assert.deepEqual(result.edges.at(-1), { from: 'n8', to: 'n9', kind: 'source-order' });
  assert.match(result.limitation, /not inferred/);
});

test('quoted spaces, hashes and ampersands are not comments or background markers', () => {
  const result = parse(script('    # ignored comment\n display_msg "Keep # and & inside" # ignore tail\n driver "two words" & # background\n display_msg "&"\n display_msg name#part'));
  assert.equal(result.nodes.length, 4);
  assert.deepEqual(result.nodes[0].args, ['Keep # and & inside']);
  assert.deepEqual(result.nodes[1].args, ['two words']);
  assert.equal(result.nodes[1].background, true);
  assert.equal(result.nodes[2].background, false);
  assert.deepEqual(result.nodes[3].args, ['name#part']);
  assert.equal(result.nodes[1].line, 4);
});

test('trailing comments preserve command semantics, wait context, source lines and comparison', () => {
  const before = parse(script('driver &\nwaitfor /dev/ready 3.0'));
  const semantics = ({ raw, ...node }) => node;
  for (const comment of [
    '# starts driver (background)',
    '# driver\'s startup | output > log; `example` & "unfinished',
    String.raw`# path \\example (reference only)`,
  ]) {
    const after = parse(script(`driver & ${comment}\nwaitfor /dev/ready 3.0`));
    assert.deepEqual(after.summary, { scripts: 1, commands: 2, background: 1, waits: 1, unresolved: 0 }, comment);
    assert.equal(after.coverage, 'supported-subset', comment);
    assert.deepEqual(after.diagnostics, [], comment);
    assert.deepEqual(after.nodes.map(semantics), before.nodes.map(semantics), comment);
    assert.deepEqual(after.edges, before.edges, comment);
    assert.equal(after.nodes[0].raw, `driver & ${comment}`);
    assert.equal(after.nodes[1].line, 3);
    const diff = compare(before, after);
    assert.equal(diff.added, 0, comment);
    assert.equal(diff.removed, 0, comment);
    assert.deepEqual(diff.changes.map(c => c.type), ['unchanged', 'unchanged']);
  }
});

test('comment boundaries preserve quoted and embedded hashes without hiding unsupported syntax', () => {
  const before = parse(script('[cpu=1]\ndisplay_msg "Keep # (literal) &" name#part\nwaitfor /dev/ready 3.0'));
  const after = parse(script('[cpu=1] # CPU binding (persistent)\ndisplay_msg "Keep # (literal) &" name#part # driver\'s note\nwaitfor /dev/ready 3.0 # wait (maximum)'));
  assert.deepEqual(after.nodes[1].args, ['Keep # (literal) &', 'name#part']);
  assert.deepEqual(after.nodes[2].modifiers, { cpu: '1' });
  assert.equal(after.nodes[2].wait.seconds, 3);
  assert.deepEqual(after.diagnostics, []);
  const diff = compare(before, after);
  assert.equal(diff.added + diff.removed, 0);
  for (const line of ['driver (subshell) # note', 'driver name#part|other # note']) {
    const invalid = parse(script(line));
    assert.equal(invalid.coverage, 'partial', line);
    assert.equal(invalid.nodes[0].kind, 'unresolved', line);
  }
});

test('inline escapes happen before script parsing, with original line locations retained', () => {
  const result = parse(script(String.raw`display_msg "literal \{pair\}"
display_msg first\
display_msg second`));
  assert.equal(result.nodes.length, 3);
  assert.deepEqual(result.nodes[0].args, ['literal {pair}']);
  assert.equal(result.nodes[2].line, 4);
  assert.equal(result.nodes[2].command, 'display_msg');
});

test('a closing brace inside quotes or comments still closes mkifs inline data', () => {
  const quoted = parse(script('display_msg "unescaped }"\nwaitfor /hidden'));
  assert.equal(quoted.coverage, 'partial');
  assert.equal(quoted.summary.waits, 0);
  const comment = parse(script('# not an inline boundary escape }\nwaitfor /hidden'));
  assert.equal(comment.summary.waits, 0);
  assert.ok(comment.diagnostics.some(d => /closing brace/.test(d.message)));
});

test('non-script inline data cannot inject a script block', () => {
  const result = parse('/data = {\n[+script] fake = \\{\nwaitfor /fake\n\\}\n}\n' + script('waitfor /real'));
  assert.deepEqual(result.nodes.map(n => n.wait.path), ['/real']);
});

test('persistent buildfile script attribute and local negative override', () => {
  const result = parse('[+script]\n"first script" = {\nwaitfor /first\n}\n[-script] /data = {\nwaitfor /ignored\n}\nsecond = {\nwaitfor /second\n}\n');
  assert.equal(result.summary.scripts, 2);
  assert.deepEqual(result.nodes.map(n => n.wait.path), ['/first', '/second']);
});

test('waitfor and reopen carry explicit or documented default bounds, not duration estimates', () => {
  const result = parse(script('waitfor /dev/a\nwaitfor "/dev/a b" 2.5\nreopen\nreopen /dev/c 0.0'));
  assert.deepEqual(result.nodes.map(n => [n.wait.path, n.wait.seconds, n.wait.defaultTimeout]),
    [['/dev/a', 5, true], ['/dev/a b', 2.5, false], ['/dev/console', 5, true], ['/dev/c', 0, false]]);
  assert.ok(result.nodes.every(n => n.wait.condition.includes('or configured wait expires')));
  assert.equal(Object.hasOwn(result, 'bootTime'), false);
});

test('external modifiers persist across blocks but local overrides do not', () => {
  const result = parse(script('[+external]\nwaitfor /external 2 0.1\n[-external] waitfor /internal\nwaitfor /external-again') + script('waitfor /still-external\n[-external]\nwaitfor /internal-again\n/bin/waitfor /path-qualified'));
  const commands = result.nodes.filter(n => n.kind === 'command');
  assert.deepEqual(commands.map(n => Boolean(n.wait)), [false, true, false, false, true, false]);
  assert.equal(commands[2].modifiers.external, true);
});

test('effective explicit environment and modifiers respect global versus command-local scope', () => {
  const result = parse(script('TERM=qansi\n[cpu=1 pri=20f]\n[+session] PATH=/proc/boot worker &\nother'));
  const [a, b] = result.nodes.filter(n => n.kind === 'command');
  assert.deepEqual(a.environment, { TERM: 'qansi', PATH: '/proc/boot' });
  assert.deepEqual(b.environment, { TERM: 'qansi' });
  assert.deepEqual(a.modifiers, { cpu: '1', pri: '20f', session: true });
  assert.deepEqual(b.modifiers, { cpu: '1', pri: '20f' });
});

test('unsupported scripts, includes and substitutions remain visible and break inherited certainty', () => {
  const result = parse('[+script] .external = external.sh\n' + script('waitfor /maybe'));
  assert.equal(result.coverage, 'partial');
  assert.equal(result.nodes[0].kind, 'unresolved');
  assert.equal(result.nodes[1].contextKnown, false);
  assert.equal(result.nodes[1].wait, null);
  const included = parse('[include=other.build]\n' + script('waitfor /unknown'));
  assert.equal(included.summary.waits, 0);
  const substitution = parse(script('waitfor ${DEVICE}\ndisplay_msg later'));
  assert.equal(substitution.summary.commands, 0);
  assert.ok(substitution.diagnostics.some(d => /substitution/.test(d.message)));
});

test('unsupported shell syntax, bad quoting and incomplete blocks are not claimed as validated', () => {
  for (const text of ["display_msg 'single quotes'", 'a | b', 'display_msg "unfinished', '[unknown] command']) {
    const result = parse(script(text));
    assert.equal(result.coverage, 'partial', text);
    assert.equal(result.nodes[0].kind, 'unresolved', text);
  }
  assert.equal(parse('[+script] .s = {\nwaitfor /a').summary.waits, 0);
  assert.equal(parse(script('waitfor /a unknown')).nodes[0].wait, null);
  assert.equal(parse('only-file').coverage, 'partial');
});

test('comparison detects timeout changes, removed waits and changed background mode', () => {
  const before = parse(examples.baseline, 'before'), after = parse(examples.candidate, 'after');
  const diff = compare(before, after);
  assert.equal(diff.added, 3);
  assert.equal(diff.removed, 3);
  const removed = diff.changes.filter(c => c.type === 'removed').map(c => c.before);
  const added = diff.changes.filter(c => c.type === 'added').map(c => c.after);
  assert.ok(removed.some(n => n.wait?.path === '/dev/slog'));
  assert.ok(added.some(n => n.wait?.seconds === 1));
  assert.ok(removed.some(n => n.command === 'slogger2' && n.background));
  assert.ok(added.some(n => n.command === 'slogger2' && !n.background));
});

test('diff handles duplicates, moves, comment-only edits and inherited-context edits', () => {
  const duplicate = compare(parse(script('a\na\nb')), parse(script('a\nb')));
  assert.equal(duplicate.removed, 1);
  assert.equal(duplicate.added, 0);
  const move = compare(parse(script('a\nb')), parse(script('b\na')));
  assert.equal(move.added, 1); assert.equal(move.removed, 1);
  const comments = compare(parse(script('a x')), parse(script('# comment\n  a   x # tail')));
  assert.equal(comments.added + comments.removed, 0);
  const context = compare(parse(script('[+external]\nwaitfor /a')), parse(script('[-external]\nwaitfor /a')));
  assert.equal(context.added, 2); assert.equal(context.removed, 2);
});

test('JSON export contains reproducible source, provenance, limits and comparison locations', () => {
  const a = parse(examples.baseline, 'baseline.build'), b = parse(examples.candidate, 'revision.build');
  const exported = JSON.parse(report(a, compare(a, b)));
  assert.equal(exported.source, examples.baseline);
  assert.equal(exported.comparison.after, 'revision.build');
  assert.ok(exported.comparison.changes.some(c => c.before?.line === 12));
  assert.match(exported.limitation, /No QNX target/);
});
