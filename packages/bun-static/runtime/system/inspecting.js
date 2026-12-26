// What internal/util/inspect needs of native code.

const [isMapIterator, isSetIterator] = [$prelude.isMapIterator, $prelude.isSetIterator];
const getter = (o, key) => {
  const { get } = Object.getOwnPropertyDescriptor(o, key);
  return x => get.call(x);
};
const CUSTOM = Symbol.for("nodejs.util.inspect.custom");

$provide("NodeUtilTypesModule.cpp:jsFunctionIsMapIterator", isMapIterator);
$provide("NodeUtilTypesModule.cpp:jsFunctionIsSetIterator", isSetIterator);
$provide("node_util_binding.bind.ts:extractedSplitNewLinesFastPathStringsOnly", text => text.split(/(?<=\n)/));
/** Without a key for each element. */
function fewKeys(o) {
  const kind = $prelude.kindToPrint(o);
  if (kind !== "Array" && (kind !== "View" || $prelude.wordsOf(o))) return Reflect.ownKeys(o);
  const keys = $prelude.addedKeys(o).sort((a, b) => (typeof a === "symbol") - (typeof b === "symbol"));
  return kind === "Array" ? ["length", ...keys.filter(key => key !== "length")] : keys;
}
$provide("UtilInspect.cpp:jsFunctionGetOwnNonIndexProperties", (o, isListedOnly) =>
  (Array.isArray(o) && o.length < 16 ? Reflect.ownKeys(o) : fewKeys(o)).filter(
    key =>
      (typeof key === "symbol" || `${key >>> 0}` !== key || key === "4294967295") &&
      (!isListedOnly || Object.prototype.propertyIsEnumerable.call(o, key)),
  ),
);
$provideLazily("node:util.inspect", () => require("internal/util/inspect").inspect);
$provideLazily("node:util.format", () => require("internal/util/inspect").format);
$provideLazily("node:util.formatWithOptions", () => require("internal/util/inspect").formatWithOptions);
$provide("node:util.stripVTControlCharacters", function stripVTControlCharacters(text) {
  if (typeof text === "string" && !text.includes("\x1b") && !text.includes("\x9b")) return text;
  return require("internal/util/inspect").stripVTControlCharacters(text);
});

// prettier-ignore
const BARE_CLASSES = ["AbortController", "AbortSignal", "Blob", "CloseEvent", "Cookie", "CustomEvent", "ErrorEvent", "Event", "EventTarget", "FormData", "Headers",
  "Immediate", "MessageEvent", "Request", "Response", "TextDecoder", "TextEncoder", "Timeout"];
/** Whether it has the same own properties as it would in the engine. */
const showsNothingNative = o =>
  $prelude.pathOf(o)
    ? o === Object.prototype
    : !$prelude.crossed(o) &&
      (BARE_CLASSES.includes(Object.getPrototypeOf(o)?.[Symbol.toStringTag]) || $isSecureContext?.(o));

module.exports = {
  SafeMap: Map,
  SafeSet: Set,
  MapPrototypeGetSize: getter(Map.prototype, "size"),
  SetPrototypeGetSize: getter(Set.prototype, "size"),
  TypedArrayPrototypeGetLength: x => Reflect.get(Int8Array.prototype, "length", x),
  TypedArrayPrototypeGetSymbolToStringTag: x =>
    $prelude.wordsOf(x) ? x[Symbol.toStringTag] : Reflect.get(Int8Array.prototype, Symbol.toStringTag, x),
  ...{
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
  },
  proxyDetails(o, withHandler) {
    const [target, handler] = $prelude.partsOfProxy(o) ?? [];
    if (target === undefined && handler === undefined) return;
    return withHandler ? [handler && target, handler] : handler && target;
  },
  /** Only the engine can look into it. */
  isForeign: (x, { showHidden }) =>
    $prelude.isHost(x) ||
    (typeof x === "object" &&
      x !== null &&
      (isMapIterator(x) ||
        isSetIterator(x) ||
        ($prelude.isNative(x) && !(x instanceof Error) && !x[CUSTOM] && (showHidden || !showsNothingNative(x))))),
  formatInEngine(context, x, level) {
    const options = {};
    for (const key in require("internal/util/inspect").inspect.defaultOptions) options[key] = context[key];
    if (context.depth !== null) options.depth -= level;
    options.breakLength -= context.indentationLvl;
    const text = $prelude.engine("read", $inEngine("node:util.inspect"), undefined, x, options);
    return text.replaceAll("\n", `\n${" ".repeat(context.indentationLvl)}`);
  },
};
