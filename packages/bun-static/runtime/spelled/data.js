// Printing and comparing data: util.inspect, util.format, util.isDeepStrictEqual and node:assert.
// Spelled, without the system library: "(node:)?(util|assert(\/strict)?)"|\bBun\.deepEquals

const Kind = { OTHER: 0, RECORD: 1, LIST: 2, MAP: 3, SET: 4, DATE: 5, PATTERN: 6, BYTES: 7 };
/** It runs none of the program's code. */
function kindOf(x) {
  "use sparse";
  "use shared";
  if (typeof x !== "object" || !x || $is(x, "host") || $is(x, "shared") || !isOrdinaryData(x)) return Kind.OTHER;
  const proto = $prototypeOf(x);
  if (ownSymbols(x).length) return Kind.OTHER;
  if ($isSparse(x) && SPARSE.length(x) >= 2 ** 24) return Kind.OTHER;
  if ($is(x, "array")) return proto === Array.prototype && x.length < 2 ** 24 ? Kind.LIST : Kind.OTHER;
  if ($is(x, "indexed"))
    return isBytes(x) && (proto === Buffer.prototype || proto === Uint8Array.prototype) ? Kind.BYTES : Kind.OTHER;
  if (isMap(x)) return proto === Map.prototype ? Kind.MAP : Kind.OTHER;
  if (isSet(x)) return proto === Set.prototype ? Kind.SET : Kind.OTHER;
  if ($hasOwn(x, "$$time")) return proto === Date.prototype ? (syncDate(x, false), Kind.DATE) : Kind.OTHER;
  if ($hasOwn(x, "$$pattern")) return proto === RegExp.prototype ? Kind.PATTERN : Kind.OTHER;
  const hasSlots =
    $hasOwn(x, "$$error") ||
    $hasOwn(x, "$$primitive") ||
    $hasOwn(x, "$$handled") ||
    $hasOwn(x, "$$bytes") ||
    $hasOwn(x, "$$view") ||
    (__open && (isWeakTable(x) || $hasOwn(x, "$$frame")));
  return (!proto || proto === Object.prototype) && !hasSlots && !$hasOwn(x, "constructor") ? Kind.RECORD : Kind.OTHER;
}
/** Those of an array leave out its elements. */
function namesIn(x) {
  "use shared";
  const names = [];
  if (!$is(x, "object") || $is(x, "host") || $is(x, "shared")) return names;
  if (__open) return $is(x, "indexed") ? tail(keysOf(x, false), x.length) : keysOf(x, false);
  return ($keys(names, x, 0), names);
}
const staticOnly = x => (typeof x === "object" && x && !$is(x, "host") && !$is(x, "shared") ? x : badReceiver());

// Comparing

const hasPrivateNames = __spells(/\.#/);
/** Undefined if the engine has to decide. */
function areEqual(first, second, depth) {
  "use shared";
  if (Object.is(first, second)) return true;
  if (!$is(first, "object") || !$is(second, "object")) return false;
  if (__open && !depth && compareData(first, second) > 0) return true;
  const kind = kindOf(first);
  if (!kind || depth > 40 || kind !== kindOf(second)) return kind && kindOf(second) && depth <= 40 ? false : undefined;
  const [a, b] = [staticOnly(first), staticOnly(second)];
  if ($prototypeOf(a) !== $prototypeOf(b) || (hasPrivateNames && __open)) return;
  const names = namesIn(a);
  if (kind !== Kind.RECORD && names.length + namesIn(b).length) return;
  if (kind === Kind.BYTES) return !compareBytes(a, b);
  if (kind === Kind.DATE) return a.$$time === a.$$time ? a.$$time === b.$$time : undefined;
  if (kind === Kind.PATTERN) return (a.$$pattern === b.$$pattern && a.$$lastIndex === b.$$lastIndex) || undefined;
  let isSame = true;
  if ($is(a, "array") && $is(b, "array")) {
    if (a.length !== b.length) return false;
    for (let i = 0; isSame && i < a.length; i++)
      isSame = $present(a, i) && $present(b, i) ? areEqual($at(a, i), $at(b, i), depth + 1) : undefined;
  } else if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (const key of a) if (!b.has(key)) return $is(key, "object") ? undefined : false;
  } else if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const key of a.keys())
      isSame &&= $is(key, "object") ? undefined : b.has(key) && areEqual(a.get(key), b.get(key), depth + 1);
  } else if (!$is(a, "indexed") && !$is(b, "indexed")) {
    if (names.length !== namesIn(b).length) return false;
    for (let i = 0; isSame && i < names.length; i++) {
      const key = textOnly(names[i]);
      const [x, y] = [plainOwnValue(a, key), $hasOwn(b, key) && plainOwnValue(b, key)];
      isSame = x && y && areEqual(x[0], y[0], depth + 1);
    }
  }
  return isSame;
}
HOST["node:util.isDeepStrictEqual"] = function isDeepStrictEqual(a, b, options) {
  const isSame =
    ($runtimeOnly(), options ? undefined : (areEqual(a, b, 0) ?? (__open ? isSameData(a, b, 0) : undefined)));
  return isSame ?? !!onBytes(isDeepStrictEqual, undefined, a, b, options);
};
HOST["Bun.deepEquals"] = function deepEquals(...args) {
  return (
    $runtimeOnly(),
    (args.length > 1 && areEqual(args[0], args[1], 0)) || !!onBytes(deepEquals, undefined, ...args)
  );
};

// node:assert. A test may be false for what passes, since the engine then decides.

const isPlainPattern = x => x instanceof RegExp && kindOf(x) === Kind.PATTERN && !x.global && !x.sticky;
const arePrimitive = (a, b) => !$is(a, "object") && !$is(b, "object");
const primitiveOnly = x => ($is(x, "object") ? undefined : x);
for (const [name, test] of Object.entries({
  equal: (a, b) => a === b || (arePrimitive(a, b) && primitiveOnly(a) == primitiveOnly(b)),
  notEqual: (a, b) =>
    arePrimitive(a, b)
      ? a === a && primitiveOnly(a) != primitiveOnly(b)
      : a == null || b == null || (typeof a === typeof b && a !== b),
  deepEqual: (a, b) => areEqual(a, b, 0) ?? (__open && isSameData(a, b, 0)),
  deepStrictEqual: (a, b) => areEqual(a, b, 0) ?? (__open && isSameData(a, b, 0)),
  notDeepStrictEqual: (a, b) => areEqual(a, b, 0) === false,
  match: (text, x) => typeof text === "string" && x instanceof RegExp && isPlainPattern(x) && x.test(text),
  doesNotMatch: (text, x) => typeof text === "string" && x instanceof RegExp && isPlainPattern(x) && !x.test(text),
}))
  HOST[`node:assert.${name}`] = function check(...args) {
    if (($runtimeOnly(), args.length < 2 || !test(args[0], args[1]))) fallBack(check, undefined, ...args);
  };
const thrower = error => () => {
  throw error;
};
provide("node:assert", {
  strict: function strict(...args) {
    if (!args[0]) fallBack(strict, undefined, ...args);
  },
  "strict.ok": function ok(...args) {
    if (!args[0]) fallBack(ok, undefined, ...args);
  },
  ifError: function ifError(error) {
    if (error != null) fallBack(ifError, undefined, error);
  },
  throws: function throws(f, ...rest) {
    if (($runtimeOnly(), typeof f !== "function")) return void fallBack(throws, undefined, f, ...rest);
    const [expected] = rest;
    try {
      f();
    } catch (error) {
      const isExpected =
        typeof expected === "function"
          ? expected.prototype !== undefined && error instanceof expected
          : expected instanceof RegExp &&
            isPlainPattern(expected) &&
            error instanceof Error &&
            expected.test(`${error}`);
      return void (rest.length && !isExpected && fallBack(throws, undefined, thrower(error), ...rest));
    }
    fallBack(throws, undefined, () => {}, ...rest);
  },
  doesNotThrow: function doesNotThrow(f, ...rest) {
    if (($runtimeOnly(), typeof f !== "function")) return void fallBack(doesNotThrow, undefined, f, ...rest);
    try {
      f();
    } catch (error) {
      fallBack(doesNotThrow, undefined, thrower(error), ...rest);
    }
  },
});

// Printing, as in src/js/internal/util/inspect.js

function quoted(text) {
  "use shared";
  const mark = !text.includes("'")
    ? "'"
    : !text.includes('"')
      ? '"'
      : text.includes("`") || text.includes("$" + "{")
        ? "'"
        : "`";
  let [out, from] = [mark, 0];
  for (let i = 0; i < text.length; i++) {
    const c = $c_str_code(text, i);
    if (c > 31 && c !== 92 && (c < 127 || c > 159) && (c !== 39 || mark !== "'")) continue;
    const letter = "btnfr\\'"["\b\t\n\f\r\\'".indexOf(text.charAt(i))];
    out += `${text.slice(from, i)}\\${letter ?? `x${c.toString(16).toUpperCase().padStart(2, "0")}`}`;
    from = i + 1;
  }
  return out + text.slice(from) + mark;
}
const more = (count, what) => `... ${count} more ${what}${count > 1 ? "s" : ""}`;
class Inspector {
  constructor(depth, width) {
    "use shared";
    this.limit = depth;
    this.width = width;
    this.indent = this.latest = 0;
    this.hasGivenUp = false;
  }
  giveUp() {
    "use shared";
    return ((this.hasGivenUp = true), "");
  }
  text(text) {
    "use shared";
    if (text.length > 1e4 || !isWellFormed(text)) return this.giveUp();
    if (text.length <= 16 || text.length <= this.width - this.indent - 4) return quoted(text);
    let out = "";
    for (let from = 0, to; from < text.length; from = to) {
      to = text.indexOf("\n", from) + 1 || text.length;
      out += (from ? ` +\n${" ".repeat(this.indent + 2)}` : "") + quoted(text.slice(from, to));
    }
    return out;
  }
  value(given, above) {
    "use shared";
    if (typeof given === "string") return this.text(given);
    if (!$is(given, "object")) return printable(given);
    const kind = kindOf(given);
    if (!kind || this.hasGivenUp || above.length > 60 || above.includes(given)) return this.giveUp();
    const [x, names] = [staticOnly(given), namesIn(given)];
    if (kind !== Kind.RECORD && names.length) return this.giveUp();
    if (x instanceof Date) return (syncDate(x, false), textOfDate(+x.$$time, x.$$time === x.$$time));
    if (x instanceof RegExp) return `${x}`;
    if ($is(x, "typed")) return x instanceof Buffer ? this.bytes(x) : this.giveUp();
    const size = $is(x, "array") ? x.length : x instanceof Map || x instanceof Set ? x.size : names.length;
    const name =
      kind === Kind.LIST
        ? "Array"
        : kind === Kind.MAP
          ? "Map"
          : kind === Kind.SET
            ? "Set"
            : $prototypeOf(x)
              ? "Object"
              : "Object: null prototype";
    const start =
      kind === Kind.LIST ? "[" : name === "Object" ? "{" : kind === Kind.RECORD ? `[${name}] {` : `${name}(${size}) {`;
    const end = kind === Kind.LIST ? "]" : "}";
    if (!size) return start + end;
    if (above.length > this.limit) return `[${name}]`;
    if (size > (kind === Kind.LIST ? Infinity : 100)) return this.giveUp();
    const items = [];
    ($push(above, x), (this.latest = above.length), (this.indent += 2));
    if ($is(x, "array"))
      for (let i = 0; i < x.length && i < 100; i++)
        $push(items, $present(x, i) ? this.value($at(x, i), above) : this.giveUp());
    else if (x instanceof Set) for (const item of x) $push(items, this.value(item, above));
    else if (x instanceof Map)
      for (const key of x.keys()) $push(items, `${this.value(key, above)} => ${this.value(x.get(key), above)}`);
    else
      for (const name of names) {
        const key = textOnly(name);
        const found = key !== "__proto__" && isWellFormed(key) && plainOwnValue(x, key);
        $push(
          items,
          found
            ? `${isPlainName(key) && !key.includes("$") ? key : quoted(key)}: ${this.value(found[0], above)}`
            : this.giveUp(),
        );
      }
    ($pop(above), (this.indent -= 2));
    let isNumeric = true;
    for (let i = 0; $is(x, "array") && i < x.length && i <= 100; i++)
      isNumeric &&= typeof $at(x, i) === "number" || typeof $at(x, i) === "bigint";
    const rows = kind === Kind.LIST && size > 6 ? this.grouped(items, isNumeric, +(size > 100)) : items;
    const isUngrouped = rows.length === items.length;
    if (size > 100) $push(rows, more(size - 100, "item"));
    const line = isUngrouped && this.latest - above.length <= 3 ? rows.join(", ") : "\n";
    if (line.length + this.indent + start.length + 12 <= this.width && !line.includes("\n"))
      return `${start} ${line} ${end}`;
    stopIfLate();
    const margin = `\n${" ".repeat(this.indent)}`;
    return `${start}${margin}  ${rows.join(`,${margin}  `)}${margin}${end}`;
  }
  bytes(x) {
    "use shared";
    let out = x.length ? "<Buffer" : "<Buffer ";
    for (let i = 0; i < x.length && i < 50; i++) out += ` ${textOfBytes(x, i, i + 1, "hex")}`;
    return x.length > 50 ? `${out} ${more(x.length - 50, "byte")}>` : `${out}>`;
  }
  grouped(items, isNumeric, extra) {
    "use shared";
    const widths = items.map(
      item =>
        ($c_str_utf8(item).length === item.length ? item.length - $c_str_count(item, "\n") : this.giveUp().length) + 2,
    );
    const [total, widest] = [widths.reduce((a, b) => a + b), Math.max(...widths)];
    if (widest * 3 + this.indent >= this.width || !(total / widest > 5 || widest <= 8)) return items;
    const biased = Math.max(widest - 3 - Math.sqrt(widest - total / (items.length + extra)), 1);
    const columns =
      Math.min(
        Math.round(Math.sqrt(2.5 * biased * items.length) / biased),
        Math.floor((this.width - this.indent) / widest),
        12,
      ) | 0;
    if (columns < 2) return items;
    const [rows, rooms] = [[], new Int32Array(columns)];
    widths.forEach((width, n) => (rooms[n % columns] = Math.max(rooms[n % columns], width)));
    let row = "";
    items.forEach((item, n) => {
      const [gap, isLast] = [
        " ".repeat(rooms[n % columns] - widths[n]),
        n % columns === columns - 1 || n === items.length - 1,
      ];
      row += (isNumeric ? gap + item : item) + (isLast ? "" : isNumeric ? ", " : `, ${gap}`);
      if (isLast) ($push(rows, row), (row = ""));
    });
    return rows;
  }
}
const hasSettings = __spells(
  /inspect\d*\.(defaultOptions|replDefaults)|\.defaultOptions(\.| = \{\s*|, \{\s*)(depth|colors|max\w+Length|breakLength|compact|sorted|showHidden|numericSeparator)\b|INSPECT_MAX_BYTES|\b(Object|Array|Map|Set|Date|RegExp|Buffer)\.prototype(\[|, [\w.]*(inspect|[Cc]ustom))/,
);
/** Undefined if the engine has to do it. */
function inspected(x, depth, width) {
  if (hasSettings) return;
  const inspector = new Inspector(depth, width);
  const text = $is(x, "object") ? inspector.value(x, []) : typeof x === "string" ? inspector.text(x) : printable(x);
  return inspector.hasGivenUp ? undefined : text;
}
const isUsualOption = key => key === "depth" || key === "breakLength" || key === "colors" || key === "showHidden";
HOST["node:util.inspect"] = Object.assign(function inspect(x, ...rest) {
  const [options] = ($runtimeOnly(), rest);
  let text;
  if (!rest.length) text = inspected(x, 2, 80);
  else if (!options && !rest[2])
    text = inspected(x, rest[1] === undefined ? 2 : rest[1] === null ? Infinity : numberOnly(rest[1]), 80);
  else if (
    rest.length === 1 &&
    $is(options, "object") &&
    !$is(options, "remote") &&
    isOrdinaryData(options) &&
    namesOf(options, true).every(isUsualOption)
  ) {
    const [depth, width] = [
      "depth" in options ? (options.depth ?? Infinity) : 2,
      "breakLength" in options ? options.breakLength : 80,
    ];
    if (typeof depth === "number" && typeof width === "number" && width > 0 && !options.colors && !options.showHidden)
      text = inspected(x, depth, width);
  }
  if (
    namesCallbacks &&
    !$is(options, "remote") &&
    (isOwnCallback(options?.sorted) || isOwnCallback(options?.stylize))
  ) {
    // A spread here would mix the types of the program's own.
    const copy = hostOnly(onBytes(Object.assign, undefined, hostOnly(onBytes(Object, undefined)), options));
    if (isOwnCallback(options.sorted)) copy.sorted = callableByEngine(options.sorted);
    if (isOwnCallback(options.stylize)) copy.stylize = callableByEngine(options.stylize);
    return textOnly(onBytes(inspect, undefined, x, copy));
  }
  return text ?? textOnly(onBytes(inspect, undefined, x, ...rest));
}, HOST["node:util.inspect"]);
const namesCallbacks = !__open && __spells(/\b(sorted|stylize)\b/);
const isOwnCallback = f => typeof f === "function" && !$is(f, "host");
/** It cannot call what it is only shown. Exposing the subject too would widen all of its fields. */
const callableByEngine = f => (typeof f === "function" ? hostOnly(fallBack(Function.prototype.bind, f)) : undefined);

const printsJSON = __spells(/%j/);
function converted(letter, x) {
  if (letter === "c") return "";
  if (letter === "O" || (letter === "o" && !$is(x, "object"))) return inspected(x, 2, 80);
  if (letter === "j") {
    if (!printsJSON) return;
    try {
      return `${JSON.stringify(x)}`;
    } catch (error) {
      if (error instanceof TypeError && error.message === "JSON.stringify cannot serialize cyclic structures.")
        return "[Circular]";
      throw error;
    }
  }
  if ($is(x, "object")) {
    const isData = letter === "s" && kindOf(x) && !$is(x, "typed") && !$hasOwn(staticOnly(x), "toString");
    return isData ? inspected(x, 0, 80) : undefined;
  }
  if (letter === "s" || (typeof x === "bigint" && letter !== "f")) return printable(x);
  return typeof x === "symbol"
    ? "NaN"
    : printable(letter === "d" ? Number(x) : letter === "i" ? parseInt(x) : parseFloat(x));
}
const piece = (letter, x) =>
  converted(letter, x) ??
  ($is(x, "object")
    ? textOnly(onBytes(format, undefined, `%${letter}`, x))
    : askModule("node:util", "format", `%${letter}`, typeof x === "symbol" ? undefined : x));
function format(...items) {
  const [first] = ($runtimeOnly(), items);
  if (hasSettings) return textOnly(onBytes(format, undefined, ...items));
  let [out, from, next] = ["", 0, 0];
  if (typeof first === "string" && items.length > 1) {
    next = 1;
    for (let at = first.indexOf("%"); at >= 0; at = first.indexOf("%", at + 2)) {
      const letter = first[at + 1] ?? " ";
      if (letter !== "%" && !(next < items.length && "sdifoOjc".includes(letter))) continue;
      const x = letter === "%" ? letter : $at(items, next++);
      out +=
        first.slice(from, at) + (typeof x === "string" && (letter === "s" || letter === "%") ? x : piece(letter, x));
      from = at + 2;
    }
    out += first.slice(from);
  }
  for (; next < items.length; next++) {
    const x = $at(items, next);
    out += (next ? " " : "") + ($is(x, "object") ? piece("O", x) : printable(x));
  }
  return out;
}
HOST["node:util.format"] = format;
