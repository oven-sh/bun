// Bun.YAML and Bun.JSONL.

/** As in static_tier_utilities.rs. */
const [ERROR, CONSTANT, SCALAR, ALIAS, SEQUENCE] = [0, 1, 2, 3, 4];
const define = (o, key, value) =>
  Object.defineProperty(o, key, { value, writable: true, enumerable: true, configurable: true });
function fromTokens(tokens) {
  const [made, pending] = [[], []];
  let at = 0;
  function next() {
    const [token, operand] = [tokens[at++], tokens[at++]];
    if (token === ERROR) throw new SyntaxError(`YAML Parse error: ${operand}`);
    if (token <= ALIAS) return token === SCALAR ? operand : (token === CONSTANT ? [false, true, null] : made)[operand];
    const o = made[made.push(token === SEQUENCE ? [] : {}) - 1];
    // A key that is a collection may not be complete yet.
    for (let n = 0, waits; n < operand; n++) {
      const key = next();
      if (token === SEQUENCE) o.push(key);
      else (waits ||= $isObject(key)) ? pending.push([o, key, next()]) : define(o, key, next());
    }
    return o;
  }
  const root = next();
  for (const [o, key, value] of pending) define(o, `${key}`, value);
  return root;
}

/** In blocks, of plain data that needs no anchors. Otherwise undefined. */
function toYAML(root, step) {
  const seen = new Set();
  let isPlain = true;
  const isKept = x => x !== undefined && typeof x !== "function" && typeof x !== "symbol";
  function write(x, indent, isValue) {
    const gap = isValue ? " " : "";
    if (typeof x === "string") {
      isPlain &&= !/[\0-\x07\v\x0e-\x1f\x7f-\xa0\u2028\u2029\ufeff\ufffe\uffff]/.test(x) && x.isWellFormed();
      return gap + ($sys.yamlNeedsQuotes(x) ? JSON.stringify(x) : x);
    }
    if (x === null || typeof x === "boolean" || (Number.isFinite(x) && !Object.is(x, -0))) return gap + x;
    const isList = Array.isArray(x);
    if (!(isPlain &&= (isList || x?.constructor === Object) && !seen.has(x))) return "";
    seen.add(x);
    const lines = isList
      ? x.filter(isKept).map(item => `- ${write(item, `${indent}  `)}`)
      : Object.entries(x).flatMap(([key, value]) =>
          isKept(value) ? `${write(key)}:${write(value, indent + step, true)}` : [],
        );
    return lines.length ? (isValue ? indent : "") + lines.join(indent) : gap + (isList ? "[]" : "{}");
  }
  const text = write(root, "\n");
  if (isPlain) return text;
}
$provide("Bun.YAML", {
  parse(input) {
    const source = typeof input === "string" ? input : $typedArrayOf(input);
    const tokens = source !== undefined && $sys.yamlTokens(source);
    return tokens ? fromTokens(tokens) : $leaveToEngine("Bun.YAML.parse", input);
  },
  stringify(value, replacer, space) {
    const isOurs = replacer == null && Number.isInteger(space) && space >= 1 && space <= 10;
    return (
      (isOurs ? toYAML(value, " ".repeat(space)) : undefined) ??
      $prelude.engine("read", $inEngine("Bun.YAML.stringify"), undefined, value, replacer, space)
    );
  },
});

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
  parseChunk: (input, start, end) =>
    parseLines(input, start, end) ?? $leaveToEngine("Bun.JSONL.parseChunk", input, start, end),
  [Symbol.toStringTag]: "JSONL",
});
