// The console of a program with the system library, and what system/printer.js needs to know of objects.

/** The depth of console.group. */
let consoleIndent = 0;
/** How many calls of the console wait for code of the program. */
let unfinishedPrints = 0;
const coloredOutputs = [undefined, undefined, undefined];
/** Plain data needs no library, unless it has colors. */
function print(fd, items, name) {
  "use shared";
  const isPlain = !consoleIndent && !unfinishedPrints && !engineHasGroups() && items.length > 0 && items.length < 256;
  let isColored = name === "error";
  for (let i = 0; i < items.length; i++) if (typeof items[i] !== "string") isColored = true;
  const text = isPlain && !(isColored && (coloredOutputs[fd] ??= mayHaveColors(fd))) ? plainMessage(items) : undefined;
  if (text !== undefined) $c_sys_write(fd, `${text}\n`);
  else SYSTEM_HOOKS.print(name, fd, items);
}
/** The prelude's printer knows fewer values, and is several times as fast. */
function plainMessage(items) {
  let hasObjects = false;
  for (let i = 0; i < items.length; i++) if ($is(items[i], "object")) hasObjects = true;
  if (!hasObjects) return formatted(items);
  if (engineLeads || hasFormats(items, 0)) return;
  const printer = new Printer();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    printer.add(i ? " " : "", 0);
    // Bun counts the bytes of what might be a format.
    if (typeof item === "string" && i < items.length - 1) printer.add(item, $c_str_utf8_size(item));
    else if (!printer.value(item)) return;
  }
  return printer.text;
}
/** Code that it evaluates may begin a group too. */
const engineHasGroups = () => __mentions.groups && engineLeads;

/** What decides how Bun prints an object. It is empty if only the engine knows. */
function kindToPrint(o) {
  "use shared";
  if ($is(o, "host")) return "";
  if (typeof o === "object" && !$is(o, "indexed") && isOrdinaryData(o) && !$c_dyn_has_slots(o)) return kindOf(o);
  if ($hasOwn(o, "$$primitive")) return "Wrapper";
  if ($is(o, "typed") || $hasOwn(o, "$$words") || $hasOwn(o, "$$view")) return "View";
  if (isProxy(o)) return "Proxy";
  if (typeof o === "function") return isBuiltin(o) ? "Builtin" : isClass(o) ? "Class" : "Function";
  if (isBuiltin(o)) return o.$$path === '["globalThis"]' ? "Global" : "";
  if ($hasOwn(o, "$$bytes")) return isSharedBuffer(o) ? "SharedArrayBuffer" : "ArrayBuffer";
  if ($hasOwn(o, "$$pattern")) return "RegExp";
  if ($hasOwn(o, "$$time")) return "Date";
  if ($hasOwn(o, "$$handled")) return "Promise";
  if ($hasOwn(o, "$$timerState")) return "Timer";
  return $hasOwn(o, "$$makeReal") || $hasOwn(o, "$$isCopied") ? "Native" : kindOf(o);
}
function isClass(f) {
  const flags = $c_dyn_flags(f, "prototype");
  return flags >= 0 && (flags & READ_ONLY) !== 0 && !textOnly($c_dyn_source(f)).startsWith("function");
}

Object.assign(SYSTEM, {
  consoleIndent: () => consoleIndent,
  indentConsole(depth) {
    consoleIndent = numberOnly(depth) | 0;
    tellEngine("indentConsole", undefined, "", consoleIndent);
  },
  engineHasGroups: () => engineHasGroups(),
  writeToConsole: (fd, text) => void $c_sys_write(fd === 1 ? 1 : 2, textOnly(text)),
  notePrint: difference => void (unfinishedPrints += numberOnly(difference)),
  kindToPrint: o => kindToPrint(objectOnly(o)),

  // These run none of the program's code, whatever it has replaced.
  apply: (f, self, args) => $call(f, self, ...listOnly(args)),
  stringify: JSON.stringify,
  parseJSON: JSON.parse,
  compareData: (a, b) => compareData(a, b),
  isStoredWide: text => $c_str_is_wide(textOnly(text)),
  /** Negative if it has no such property. */
  flagsOf: (o, key) => $c_dyn_flags(objectOnly(o), key),
  /** For an accessor, its two functions. */
  /** Whether it has nothing but its properties. */
  isBare: o => isOrdinaryData(o) && !$is(o, "indexed") && !$c_dyn_has_slots(objectOnly(o)),
  /** Undefined unless it is an own data property of an ordinary object. */
  dataValue: (o, key) => (isOrdinaryData(o) && !($c_dyn_flags(objectOnly(o), key) & ACCESSOR) ? o[key] : undefined),
  /** Whether no element of the array is an accessor. */
  isRegular: o => isOrdinaryData(o) && $isRegular(o),
  ownValue: (o, key) => $c_dyn_own(objectOnly(o), key),
  ownKeys: o => $c_dyn_keys(objectOnly(o), WITH_UNLISTED | WITH_NAMES | WITH_SYMBOLS),
  listedKeys: o => $c_dyn_keys(objectOnly(o), WITH_NAMES | WITH_SYMBOLS),
  /** In the order in which they were added, without those of dense elements. */
  addedKeys: o => $c_dyn_added_keys(objectOnly(o)),
  prototypeOf: o => prototypeOf(objectOnly(o)),
  /** Of an object that stands for a native one, if it has been given another since. */
  firstPrototype: o => ($hasOwn(o, "$$firstPrototype") ? o.$$firstPrototype : undefined),
  /** Or that of a URLSearchParams, whatever its prototype. */
  textOfURL: o => ($hasOwn(o, "$$href") ? hrefOf(o) : $hasOwn(o, "$$pairs") ? textOfQuery(o) : undefined),
  /** Where a built-in is, as '["Error","prototype"]'. */
  pathOf: o => (isBuiltin(o) ? o.$$path : undefined),
  /** Whether the first function is in the source, ahead of the second. */
  isWrittenBefore(f, g) {
    if (typeof f !== "function" || typeof g !== "function" || $is(f, "host")) return false;
    return $c_dyn_source_end(f) > 0 && $c_dyn_source_end(f) < $c_dyn_source_end(g);
  },
  primitiveIn: o => primitiveIn(o),
  /** Null once it is revoked. */
  targetOf: proxy => proxy.$$handler && proxy.$$target,
  /** The name of its class, and its length. */
  factsOfView: o =>
    $is(o, "typed")
      ? [o.$$kindOfArray, o.length]
      : $hasOwn(o, "$$view")
        ? ["DataView", o.$$view.length, o.$$view]
        : [o[Symbol.toStringTag], o.$$words.length / 2],
  restOf: steps => restOf(objectOnly(steps)),
  factsOfTimer: timer => [
    timer.$$delay < 0 ? "Immediate" : "Timeout",
    timer.$$number,
    timerHas(timer, TimerIs.REPEATING),
  ],
  /** That of an error which the prelude has thrown for Bun. */
  codeOf: error => ($hasOwn(error, "$$errorCode") ? error.$$errorCode : undefined),
  /** The lines to print, if it has no "stack" yet. */
  unreadFrames: error => (lacksStack(error) ? withoutTicks(framesOf(error, 0)) : undefined),
  /** Gives it "sourceURL", "line" and "column", as reading its "stack" does in Bun. */
  placeOf(error) {
    const place = $create(null);
    place.$$frames = error.$$frames;
    return (placeError(place), place);
  },
  framesAbove(f) {
    const o = $create(null);
    return (noteFrames(o, traceLimit(), f), withoutTicks(framesOf(o, 0)));
  },
});
