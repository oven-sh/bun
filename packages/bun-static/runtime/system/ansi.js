// Text for terminals.

const optionsIn = x => ($isObject(x) ? x : undefined);
function changed(result, text) {
  if (result === false) throw new RangeError("Out of memory");
  return result ?? text;
}
function stringWidth(input, options) {
  const text = input === undefined ? "" : `${input}`;
  if (!text || !$isObject(options)) return text ? $sys.textWidth(text) : 0;
  const { countAnsiEscapeCodes, ambiguousIsNarrow, perCodePoint } = $optionsIn(options);
  return $sys.textWidth(
    text,
    !!countAnsiEscapeCodes && !$prelude.isAddition(options, "countAnsiEscapeCodes"),
    !(ambiguousIsNarrow ?? true) && ambiguousIsNarrow !== "" && !$prelude.isAddition(options, "ambiguousIsNarrow"),
    !!perCodePoint && !$prelude.isAddition(options, "perCodePoint"),
  );
}
$provide("Bun.stringWidth", stringWidth);
$provide("stringWidth.cpp:jsFunctionBunStringWidth", stringWidth);
$provide("Bun.stripANSI", function stripANSI(input) {
  const text = `${input}`;
  return text && changed($sys.textStrip(text), text);
});
$provide("Bun.wrapAnsi", function wrapAnsi(input, given, options) {
  const text = `${input}`;
  if (!text) return text;
  const wanted = +given;
  const columns = wanted > 0 && wanted < Infinity ? Math.min(wanted, 2 ** 31) : 0;
  const { hard, wordWrap, trim, ambiguousIsNarrow = true } = optionsIn(options) ?? {};
  return changed($sys.textWrap(text, columns, !!hard, wordWrap !== false, trim !== false, !!ambiguousIsNarrow));
});
$provide("Bun.sliceAnsi", function sliceAnsi(input, start, end, options, isNarrow) {
  const text = `${input}`;
  if (!text) return text;
  const [from, to] = [Math.trunc(start) || 0, end === undefined ? Infinity : Math.trunc(end) || 0];
  const { ellipsis, ambiguousIsNarrow = true } = optionsIn(options) ?? {
    ellipsis: options,
    ambiguousIsNarrow: (options === undefined || typeof options === "string" ? isNarrow : options) !== false,
  };
  return changed(
    $sys.textSlice(text, from, to, typeof ellipsis === "string" ? ellipsis : "", !ambiguousIsNarrow),
    text,
  );
});
