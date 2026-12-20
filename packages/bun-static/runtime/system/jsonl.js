// Bun.JSONL.
// Spelled: \bJSONL\b

const isBlank = c => c === 32 || c === 10 || c === 13 || c === 9;
// A scalar, a mark, a string and its end, or as much of anything else as JavaScriptCore reads before it gives up.
const STRING = String.raw`"(?:[^"\\\0-\x1f]+|\\["\\/bfnrt]|\\u[\da-fA-F]{4})*`;
const TOKEN = String.raw`[ \t\r\n]*(?:(true|false|null|-?(?:0|[1-9]\d*(?!\d))(?:\.\d+(?!\d)|(?!\.))(?:[eE][+-]?\d+)?)|([[\]{},:])|(${STRING})("|\\$)?|-?\d+\.|[a-zA-Z_$][\w$]*|[-.()=;]|)`;
/** Where the value at the start of a text ends. If there is none, the complement of how far reading got. "linesOf" gives whole lines from the start. */
function endOfValue(size, linesOf) {
  const [token, closers] = [new RegExp(TOKEN, "y"), []];
  for (let text = linesOf(0), wants = "value", mayClose = false; ;) {
    const [, scalar, mark, , quote] = token.exec(text);
    // That was only blanks.
    if (token.lastIndex === text.length && text.length < size) {
      text = linesOf(4 * text.length);
      continue;
    }
    const closes = mayClose && mark === closers.at(-1);
    mayClose = false;
    if (closes || (wants === "value" && (scalar || quote === '"'))) {
      if ((closes && closers.pop(), !closers.length)) return token.lastIndex;
      [wants, mayClose] = [",", true];
    } else if (wants === "key" && quote === '"') wants = ":";
    else if (mark === wants) wants = mark === "," && closers.at(-1) === "}" ? "key" : "value";
    else if (wants !== "value" || (mark !== "[" && mark !== "{")) return ~token.lastIndex;
    else (closers.push(mark === "[" ? "]" : "}"), ([wants, mayClose] = [mark === "[" ? "value" : "key", true]));
  }
}
/** Undefined for what is left to the engine. */
function parseLines(input, start, end) {
  const isText = typeof input === "string";
  const view = isText || input instanceof DataView || !ArrayBuffer.isView(input) ? undefined : $typedArrayOf(input);
  if (!isText && (!view || view.buffer.detached)) return;
  const size = isText ? input.length : view.byteLength;
  const to = typeof end === "number" && end >= 0 ? Math.floor(Math.min(end, size)) || 0 : size;
  // No search goes past the end.
  const source = !isText ? Buffer.from(view.buffer, view.byteOffset, to) : to < size ? input.slice(0, to) : input;
  let at = typeof start === "number" && start > 0 ? Math.floor(Math.min(start, to)) : 0;
  if (!isText && !at && source[0] === 0xef) return;
  const result = { values: [], read: at, done: true, error: null };
  const textTo = (last, encoding) => (isText ? source.slice(at, last) : source.toString(encoding, at, last));
  const fail = isCut => ({ ...result, done: false, error: isCut ? null : new SyntaxError("Failed to parse JSONL") });
  for (let isNewLine = true; at < to;) {
    const next = Math.min(source.indexOf(isText ? "\n" : 10, at) + 1 || to, to);
    let last = next;
    while (last > at && isBlank(isText ? source.charCodeAt(last - 1) : source[last - 1])) last--;
    if (last === at) {
      [at, isNewLine] = [next, true];
      continue;
    }
    if (!isNewLine) return fail(false);
    const value = isText ? undefined : $prelude.parseBytes(source, at, last);
    if (value !== undefined) {
      result.values.push(value);
      result.read = last;
      at = next;
      continue;
    }
    try {
      result.values.push(JSON.parse(textTo(last)));
    } catch {
      const length = endOfValue(to - at, least =>
        textTo(Math.min(source.indexOf(isText ? "\n" : 10, at + least) + 1 || to, to), "latin1"),
      );
      if (length < 0) return fail(at + ~length === to);
      result.values.push(JSON.parse(textTo((last = at + length))));
    }
    if (!isText && !$sys.bytesAreText(source.subarray(at, last))) return;
    [result.read, at, isNewLine] = [last, last, false];
  }
  return result;
}
$provide("Bun.JSONL", {
  parse(input) {
    const result = parseLines(input);
    return result && !result.error ? result.values : $leaveToEngine("Bun.JSONL.parse", input);
  },
  parseChunk: (input, start = undefined, end = undefined) =>
    parseLines(input, start, end) ?? $leaveToEngine("Bun.JSONL.parseChunk", input, start, end),
  [Symbol.toStringTag]: "JSONL",
});
