# QNX BootGraph

QNX BootGraph is an offline Linux host development tool for reviewing **QNX 8.0 mkifs startup scripts**. It extracts inline `+script` files, shows their source order, distinguishes foreground and background commands, locates explicit waits, compares two versions, and exports a source-linked JSON report.

Built for the **Developer Tooling & Host Tools** category of the QNX Global Hackathon.

![A buildfile and its source-linked startup trace](docs/startup-trace.png)

## Run

No build step, package download, SDK, account or server is required. Keep `index.html`, `style.css`, `bootgraph.js`, `examples.js` and `app.js` together and open `index.html` in a modern desktop browser on Linux:

```sh
xdg-open index.html
```

Direct `file://` loading is supported. The app uses classic scripts and local file inputs, with no network libraries or telemetry. File contents stay in the browser tab. No HTTP service is supplied.

1. Select **Load example**, or **Open buildfile** to import your own text file.
2. Select **Wait points only**, then a command to highlight its original source line. The original example has 2 script blocks, 9 commands, 3 background launches and 3 waits (including `reopen`).
3. Select **Compare example revision**, or **Import comparison**. The example shortens a wait from 3.0 to 1.0 seconds, removes `/dev/slog`'s explicit wait, changes `slogger2` from background to foreground, and adds a diagnostic message. These appear as 3 removals and 3 additions.
4. Open an Old/New source link, then select **Analysis report → Download JSON report**. The report preserves the original source, comparison source, statement locations, effective explicit context, source-order edges and unresolved diagnostics.

Examples in `examples.js` and `examples/*.build` are **original demonstration inputs written for this prototype**, not QNX vendor BSPs or complete bootable images. The example loader passes these strings through the same parser used for imported files; no trace or diff is precomputed.

## Supported QNX 8.0 functionality

| Syntax / feature | What the tool does |
| --- | --- |
| `[+script] name = {` with body and closing brace on separate lines | Extracts inline scripts; skips bootstrap and ordinary inline files |
| Arbitrary script names, including double-quoted names with spaces | Keeps block name and original line range |
| Attribute-only `+script` / `-script` and per-file overrides | Applies the documented file-attribute scope |
| Multiple inline script blocks | Concatenates their statements in source order, retaining block identity |
| Double-quoted tokens, whitespace-separated `#` comments, blank lines | Preserves quoted spaces, hashes and ampersands; ignores comments |
| Inline escaped braces/backslashes | Processes the inline escape layer before script tokenization; escaped newlines remain line breaks |
| Single trailing unquoted `&` | Marks background launch; no completion or overlap duration is inferred |
| `waitfor pathname [wait_time]` | Shows the pathname and configured maximum wait; default 5.0 seconds |
| `reopen [device_path [wait_time]]` | Shows redirection and wait; defaults `/dev/console` and 5.0 seconds |
| `external`, `session`, `critical`, `cpu`, `pri`, `argv0` modifiers | Preserves explicit local/inherited settings; modifier-only lines persist across script blocks |
| `+external` or a path-qualified executable such as `/bin/waitfor` | Does not assign internal wait semantics |
| Standalone and command-local environment assignments | Preserves explicitly observed script settings; bootstrap/host environment is not modeled |
| Version comparison | Compares parsed statements plus effective explicit context; duplicate commands are preserved; moves/edits are remove + add |

The implementation is `parseBuildfile()` and `compare()` in `bootgraph.js`. All documentation is for **QNX SDP 8.0**; the tool runs in a browser on the Linux host and does not build a target executable.

## Boundaries

- Source-order edges mean “listed next,” not “finishes before.” A foreground process that does not exit may prevent later statements from running. The tool does not infer which process creates a pathname, whether a `stat()` succeeds, boot success, worst-case execution time, safety or real-time guarantees.
- External script files, included buildfiles, host `${VARIABLE}` substitution, multiline buildfile headers, single-quote syntax, remaining script escape sequences and shell control operators are outside the supported subset. They produce visible partial-analysis diagnostics. After unresolved script content, inherited script context is unknown and internal wait semantics are withheld.
- Inline boundary processing follows mkifs rather than shell quoting: an unescaped `}` closes inline content even inside quotes or comments. Unsupported or incomplete inline script bodies are retained as unresolved ranges instead of partially guessed.
- This is a source inspector, **not a complete mkifs syntax validator**. It does not load binary images, resolve file dependencies, check command availability, expand the host environment or execute commands. For include-heavy inputs, provide an explicitly expanded buildfile and review the remaining diagnostics.
- Diff ignores comments/whitespace alone; raw input is included in the report. The sequence comparison uses quadratic time/memory and is intended for small startup buildfiles.
- **No QNX target system was used. No QNX SDK was installed or invoked.** `mkifs` and `qcc` were absent from PATH. Tests establish host behavior against documented syntax and original fixtures, not equivalence with a proprietary compiler or successful hardware boot.

## Tests and real browser demo

Node 18+ is sufficient for the core suite, with no npm dependencies:

```sh
npm test
# Equivalent: node --test bootgraph.test.cjs
```

The concentrated test file covers extraction, quotes/comments, escaped inline content, background mode, explicit waits, physical line references, modifier/environment inheritance, unsupported content, duplicate/reordered statements and real semantic differences.

The browser check uses Python 3, Playwright and an installed Google Chrome/Chromium:

```sh
python3 verify-browser.py
```

It opens the actual `file://` app, exercises both file inputs, selects source lines, downloads JSON, checks a narrow viewport and closes its browser. It does not mock the parser or replace the page with prebuilt output.

The test suite covers 16 cases. The browser check also writes screenshots and example output to `evidence/` on your machine.

## QNX references

- [mkifs utility reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkifs.html)
- [Buildfile syntax](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.building/topic/buildfiles/buildfile_syntax.html)
- [The script file](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.building/topic/buildfiles/nto_script.html)
- [Environment variables](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.building/topic/buildfiles/nto_buildfile_envars.html)
- [OS Image Buildfiles](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.building/topic/buildfiles/buildfile.html)

## AI contribution

OpenAI Codex authored the parser, interface, examples, tests, browser verification, demo storyboard and documentation. It also helped read the official QNX documentation and ran the checks. The screenshots and demonstration show actual browser interactions. The app runs offline with no model dependency.

## License

[MIT](LICENSE)
