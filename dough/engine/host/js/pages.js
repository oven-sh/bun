"use strict";
// What Bun.serve and the classes of streams leave to a script
exports.invoke = (f, a, b) => f(a, b);

exports.inspect = function (name, data, depth, options) {
  if (+depth < 0) return this;
  return `${name} ${require("internal/bun/util/inspect").inspect(data, { ...options, depth: options?.depth == null ? null : options.depth - 1 })}`;
};

exports.info = () => JSON.stringify({ bun_version: Bun.version, platform: { os: "linux", arch: process.arch, version: require("os").release() } }, null, 2) + "\n";

const CODES = ["Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "AggregateError"];
const LONGEST_LINE = 1024;

function capped(line) {
  const bytes = Buffer.from(line);
  let end = LONGEST_LINE;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.length <= LONGEST_LINE ? line : bytes.toString("utf8", 0, end) + "\u2026";
}

function exception([name, message, frames, lines, last]) {
  const made = { name, message, runtime_type: 0, code: name === "" ? 255 : Math.max(CODES.indexOf(name), 0) };
  if (frames.length === 0) return made;
  const known = n => (n > 0 ? n : -1);
  made.stack = {
    frames: frames.map(([file, line, column, function_name, scope]) => ({ function_name, file, scope, position: { line: known(line), column: known(column) } })),
    source_lines: lines.map((text, i) => ({ line: last - lines.length + 1 + i, text: capped(text.trimEnd()) })),
  };
  return made;
}

function located({ message, position: at }) {
  if (!at) return { text: message };
  const { file, namespace, lineText, line, column, offset } = at;
  return { text: message, location: { file, namespace, line_text: capped(lineText ?? ""), line, column, offset } };
}

function complaint(m) {
  const level = { __proto__: null, error: 1, warn: 2, note: 3 }[m.level] ?? 5, resolve = m.specifier ?? "";
  return { level, data: located(m), notes: (m.notes ?? []).map(located), on: { resolve, build: resolve === "" } };
}

const STYLE = `
      #bun-error { font: 15px/1.5 system-ui, sans-serif; max-width: 60em; margin: 2em auto; padding: 0 1em; color: #222 }
      #bun-error h1 { font-size: 1.2em; color: #666 }
      #bun-error h2 { font-size: 1.3em; color: #c00; white-space: pre-wrap; overflow-wrap: anywhere }
      #bun-error pre { padding: 1em; overflow: auto; background: #f4f4f4; border-radius: 6px }
      @media (prefers-color-scheme: dark) { body { background: #111 } #bun-error { color: #ddd } #bun-error pre { background: #222 } }
    `;

const RENDERER = `let shown = null;
      export function dismissError() {
        shown?.remove();
        shown = null;
      }
      export function renderFallbackError({ message, cwd, problems }) {
        dismissError();
        shown = document.body.appendChild(Object.assign(document.createElement("div"), { id: "bun-error" }));
        const add = (tag, text) => text && shown.appendChild(Object.assign(document.createElement(tag), { textContent: text }));
        const place = (file, line, column) => [file.startsWith(cwd + "/") ? file.slice(cwd.length + 1) : file, ...[line, column].filter(n => n > 0)].join(":");
        add("h1", message);
        for (const { name, message, stack } of problems.exceptions) {
          add("h2", (name || "error") + ": " + message);
          add("pre", stack?.source_lines.map(each => each.line + " | " + each.text).join("\\n"));
          add("pre", stack?.frames.map(f => "at " + (f.function_name || "anonymous") + " (" + place(f.file, f.position.line, f.position.column) + ")").join("\\n"));
        }
        for (const { text, location: at } of problems.build.msgs.flatMap(each => [each.data, ...each.notes])) {
          add("h2", text);
          add("pre", at && at.line + " | " + at.line_text + "\\nat " + place(at.file, at.line, at.column));
        }
      }
      globalThis[Symbol.for("Bun__renderFallbackError")] = renderFallbackError`;

exports.errorPage = function (message, exceptions, complaints) {
  const msgs = complaints.map(complaint), count = level => msgs.filter(each => each.level === level).length;
  const problems = { exceptions: exceptions.map(exception), build: { errors: count(1), warnings: count(2), msgs } };
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Internal Server Error</title>
  </head>
  <body>
    <script id="__bunfallback" type="application/json">${JSON.stringify({ message, cwd: binding.cwd(), problems }).replaceAll("<", "\\u003c")}</script>
    <style data-has-bun-fallback-style>${STYLE}</style>
    <script type="module">
      globalThis.__BUN_DATA__ = JSON.parse(document.getElementById("__bunfallback").textContent);
      document.getElementById("__bunfallback").remove();
      ${RENDERER};
      globalThis[Symbol.for("Bun__renderFallbackError")](globalThis.__BUN_DATA__);
    </script>
  </body>
</html>
`;
};
