// Bun.JSONL.
// Spelled: \bJSONL\b

const isBlank = c => c === 32 || c === 10 || c === 13 || c === 9;
function parseText(text) {
  try {
    return $prelude.parseJSON(text);
  } catch {}
}
/** Undefined for what is left to the engine. */
function parseLines(input, start, end) {
  const isText = typeof input === "string";
  const view = isText || input instanceof DataView || !ArrayBuffer.isView(input) ? undefined : $typedArrayOf(input);
  if (!isText && (!view || view.buffer.detached)) return;
  const size = isText ? input.length : $prelude.sizeOfView(view);
  const to = typeof end === "number" && end >= 0 ? Math.floor(Math.min(end, size)) || 0 : size;
  // No search goes past the end.
  const source = !isText ? Buffer.from(...$prelude.placeOfBytes(view), to) : to < size ? input.slice(0, to) : input;
  let at = typeof start === "number" && start > 0 ? Math.floor(Math.min(start, to)) : 0;
  if (!isText && !at && source[0] === 0xef) return;
  const result = { values: [], read: at, done: true, error: null };
  for (let isNewLine = true; at < to;) {
    const lineEnd = source.indexOf(isText ? "\n" : 10, at) + 1;
    const next = lineEnd || to;
    let last = next;
    while (last > at && isBlank(isText ? source.charCodeAt(last - 1) : source[last - 1])) last--;
    if (last === at) {
      at = next;
      isNewLine = true;
      continue;
    }
    if (!isNewLine) return failed(result, false);
    // A line without its end is likely to be cut, and an error takes long to make.
    const value = !isText
      ? $prelude.parseBytes(source, at, last)
      : lineEnd
        ? parseText(source.slice(at, last))
        : undefined;
    if (value !== undefined) {
      result.values.push(value);
      result.read = last;
      at = next;
      continue;
    }
    const length = $sys.jsonEndOfValue(source, at);
    if (length < 0) return failed(result, at + ~length === to);
    last = at + length;
    if (!isText && !$sys.bytesAreText(source.subarray(at, last))) return;
    result.values.push($prelude.parseJSON(isText ? source.slice(at, last) : source.toString("utf8", at, last)));
    result.read = at = last;
    isNewLine = false;
  }
  return result;
}
function failed(result, isCut) {
  if (!isCut) result.error = new SyntaxError("Failed to parse JSONL");
  return ((result.done = false), result);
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
