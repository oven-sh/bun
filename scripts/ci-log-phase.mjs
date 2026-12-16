// The header shapes runner.node.ts writes into a CI job log, shared by the
// per-file timing parsers (scripts/ci-slowest-tests.ts and
// scripts/update-test-durations.mjs). Plain .mjs so the durations script keeps
// running under node.
//
// Per-file cost is the gap between the APC timestamps Buildkite injects into
// consecutive `[N/M] <path>` headers (ESC `_bk;t=<ms>` BEL). The runner emits
// several header shapes that must each close the open span:
//   - serial test start: `--- [N/M] <path>` (startGroup)
//   - retry/error label: `--- [N/M] <path> - <error>` (not a path)
//   - parallel-bucket phase: `--- [A-B/M] K files in parallel`, then after the
//     single `bun test --parallel` run a summary `[N/M] <path> (X.XXs)` per file
//   - parallel-safe phase: `--- Running N parallel-safe tests`, then a bare
//     `[N/M] <path>` per concurrent dispatch (no recoverable wall clock)
//   - compiled-programs phase: `--- Running N programs compiled ahead of time`,
//     then `[N/M] <path> (compile X ms, run Y ms)` per program once its build
//     and both its runs are through (not a path, so no span opens)
//   - phase of the long files that build many executables: `--- Running N files that
//     build many executables`, then `[N/M] <path> (X.XXs)` per file once it has passed,
//     `[N/M] <path> - <error>` where a try fails and `[N/M] <path> [attempt #K]` where the
//     next begins (neither is a path, and neither opens a group). A further try that
//     passes says `[N/M] <path> [attempt #K] (X.XXs)`. A file's first try begins with
//     `started <path>`, which is no header: it opens no span, and the timing parsers pass
//     over it. It is there for the log of a job that stops in the middle: the files that
//     were started and not ended are the ones that ran. What a failed try printed comes
//     behind its label, indented and with a line feed at its end: no line of it begins like
//     one of these, and the next of these begins a line
//   - other startGroup phases: `--- napi prebuild: ...`, `--- Disk and memory pressure`, `--- End`
// A parser that only recognises the first shape folds the entire following
// phase into whichever serial test happened to precede it.
//
// pipeTestStdout sanitises `--- ` in streamed test output, but a chunk boundary
// mid-token or one of the raw-write paths (coordinator stdout, retry
// stdoutPreview) can still deliver a line that starts `--- ` without being a
// group header (unified-diff `--- a/<file>`, `--- ps ---`). The boundary check
// is therefore an allowlist of the phase headers the runner actually emits,
// not any `--- `. When runner.node.ts grows a new phase between the serial
// tests and the next `[N/M]` header, add it here.

/**
 * @param {string} body one log line with its APC timestamp and SGR codes removed
 * @returns {boolean}
 */
export const isPhaseGroupHeader = body =>
  /^--- (?:\[\d+-\d+\/\d+\]|napi prebuild:|Running \d+ (?:parallel-safe|programs compiled|files that build)|Disk and memory pressure\b|End\b|Summary\b|Received \w+, exiting)/.test(
    body,
  );

/**
 * What runner.node.ts prints when a file of the phase that builds many executables starts.
 * Until the file has ended nothing else names it, and a job that stops in the middle never
 * says that it has.
 * @param {string} path
 */
export const startedLine = path => `started ${path}`;

/**
 * What a failed try of that phase printed, as runner.node.ts writes it behind the label of the
 * try. It is indented: a line of a test's output could read like a title of the phase, or like
 * the header of a group. It ends with a line feed: a try that is ended at its time limit stops
 * in the middle of a line, and the next title has to begin one.
 * @param {string} printed
 */
export const outputOfFailedTry = printed => printed.replace(/^(?=.)/gm, "  ").replace(/[^\n]$/, "$&\n");
