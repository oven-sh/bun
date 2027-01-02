// The process, its output, and node:util.

/** As in `sys_fact`. */
const Fact = { PID: 0, PPID: 1, UID: 2, GID: 3, COLUMNS: 4, ROWS: 5 };
let exitCode, execPath;
/** Bun reads `process.nextTick` when it makes a standard stream, so no later tick is the first. */
function noteStream() {
  $runtimeOnly();
  // A preload starts the engine before handOver could tell it of this.
  if (__mentions.preloads && engineLeads && !hasTicked) {
    ((hasTicked = true), engine("prepareTicks"));
    if (__mentions.emitterOfProcess) engine("get", process, "stdout");
  }
  hasTicked = true;
}
function standardStream(fd) {
  const size = fact => (noteStream(), $c_sys_fact(fact, fd) < 0 ? undefined : $c_sys_fact(fact, fd));
  return __host({
    fd,
    get isTTY() {
      return (noteStream(), $c_sys_is_terminal(fd) || undefined);
    },
    get columns() {
      return size(Fact.COLUMNS);
    },
    get rows() {
      return size(Fact.ROWS);
    },
    write: writeFast,
  });
}
/** A stream emits its error after the turn, which ends the program unless something listens. That takes the engine, as waiting for "drain" does. */
let [failedStream, errorOfWrite] = [0, 0];
function noteWrite(fd, result) {
  if (result && !failedStream) ((failedStream = fd), (errorOfWrite = result));
  return !__mixed || !result;
}
function reportFailedWrite() {
  "use shared";
  "use rare";
  const meaning = FILE_ERRORS[-errorOfWrite] || "UNKNOWN: unknown error";
  if (engineLeads) engine("failWrite", failedStream, errorOfWrite, meaning);
  else ($c_sys_write(2, `error: ${meaning}, write\n`), $c_sys_exit(1));
}
/** The input of a child process has the same function. */
function writeFast(text, encoding, callback) {
  const fd = (noteStream(), $is(this, "host") ? 0 : this === standardOutput ? 1 : this === standardError ? 2 : 0);
  if (fd && typeof text === "string" && encoding === undefined && callback === undefined && !engineLeads)
    return noteWrite(fd, $c_sys_write_text(fd, text));
  const isUsual = typeof text === "string" ? isUTF8(encoding) : isBytes(text) && encoding === undefined;
  if (fd && isUsual && callback === undefined && !engineLeads)
    return noteWrite(fd, $c_sys_write_bytes(fd, bytesOf(text, encoding)));
  return __mixed ? !!forward(writeFast, this, text, encoding, callback) : $c_sys_trap("writing bytes");
}
const [standardOutput, standardError] = [standardStream(1), standardStream(2)];
const nanoseconds = () => Math.floor($c_sys_clock(1) * 1e6);
addMembers("process", {
  stdout: standardOutput,
  stderr: standardError,
  get pid() {
    return $c_sys_fact(Fact.PID, 0);
  },
  get ppid() {
    return $c_sys_fact(Fact.PPID, 0);
  },
  get execPath() {
    return (execPath ??= $c_sys_link("/proc/self/exe")?.replace(" (deleted)", "") ?? $c_sys_arg(0));
  },
  getuid: () => $c_sys_fact(Fact.UID, 0),
  getgid: () => $c_sys_fact(Fact.GID, 0),
  uptime: () => $c_sys_clock(1) / 1e3,
  cwd: () => $c_sys_directory() ?? askModule("node:process", "cwd"),
  get exitCode() {
    const code = ($runtimeOnly(), engineLeads ? engine("get", process, "exitCode") : exitCode);
    return typeof code === "number" ? code : undefined;
  },
  set exitCode(code) {
    if (($runtimeOnly(), engineLeads)) engine("set", process, "exitCode", code);
    else if (code != null) exitCode = isUpTo(code, 255) ? numberOnly(code) : +ask("this exit code", code);
  },
  exit(code) {
    if (($runtimeOnly(), engineLeads || hasOwnExit())) forward(process.exit, process, code);
    else if (__mixed && code != null && !Number.isInteger(code)) ask("this exit code", code);
    if (!__open || !engineLeads) $c_sys_exit((code ?? exitCode ?? +hasFailed) | 0);
  },
  getBuiltinModule: function getBuiltinModule(name) {
    return (
      $fold(builtinModule, name) ??
      spelledModule(name) ??
      (__mixed ? forward(getBuiltinModule, process, name) : $unsupported("this require"))
    );
  },
});
provide("process", {
  hrtime(since) {
    if (since !== undefined && !(isArray(since) && since.length === 2)) refuseTime(since);
    const time = nanoseconds() - (since === undefined ? 0 : since[0] * 1e9 + +since[1]);
    return [Math.floor(time / 1e9), time - Math.floor(time / 1e9) * 1e9];
  },
  "hrtime.bigint": () => bigintOfInteger(nanoseconds()),
});
Object.defineProperty(HOST.process, "exitCode", { configurable: false });
function refuseTime(time) {
  "use rare";
  if (!isArray(time)) refuse("node:process", "hrtime", time);
  const message = `The value of "time" is out of range. It must be 2. Received ${numberOnly(time.length)}`;
  throw new CodedRangeError(message, "ERR_OUT_OF_RANGE");
}
HOST.Bun = {
  get env() {
    return readEnvironment();
  },
  nanoseconds,
  sleep: function sleep(delay) {
    return typeof delay === "number" && delay >= (__inParts ? 0 : 1) && delay < 2 ** 31
      ? later(delay | 0)
      : fallBack(sleep, undefined, delay);
  },
};
function homeOfUser() {
  "use shared";
  for (const line of ($c_sys_read("/etc/passwd") ?? "").split("\n"))
    if (line.split(":")[2] === `${$c_sys_fact(Fact.UID, 0)}`) return line.split(":")[5];
}
provide("node:os", {
  platform: () => "linux",
  type: () => "Linux",
  arch: () => __arch,
  endianness: () => "LE",
  release: () => $c_sys_read("/proc/sys/kernel/osrelease")?.trim() ?? askModule("node:os", "release"),
  hostname: () => $c_sys_hostname() ?? askModule("node:os", "hostname"),
  homedir: () => ($runtimeOnly(), process.env.HOME || homeOfUser() || askModule("node:os", "homedir")),
  tmpdir() {
    const path = ($runtimeOnly(), `${process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp"}`);
    return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  },
});
HOST["node:worker_threads"] = { isMainThread: true, parentPort: null, workerData: null, threadId: 0 };
HOST["node:tty"] = { isatty: fd => isUpTo(fd, 2 ** 31) && $c_sys_is_terminal(numberOnly(fd) | 0) };

// The console

function printable(x) {
  if ($is(x, "object")) return __mixed ? "" : $c_sys_trap("console.log of an object");
  return typeof x === "string" ? x : printedPrimitive(x);
}
function printedPrimitive(x) {
  "use shared";
  return Object.is(x, -0) ? "-0" : typeof x === "bigint" ? `${x}n` : String(x);
}
function isPlainName(key) {
  for (let i = 0; i < key.length; i++) {
    const c = $c_str_code(key, i);
    if (c !== 36 && c !== 95 && !(digitValue(c) < 36 && (i || c > 57))) return false;
  }
  return !!key;
}
const isOrdinaryData = o => !$is(o, "host") && !$is(o, "shared");
/** Undefined for an accessor, or a property that is not enumerable. Otherwise the value in an array. */
function plainOwnValue(o, key) {
  if (!(flagsOf(o, key) & (UNLISTED | ACCESSOR)) && !($raw("peek", o, key) instanceof Accessor))
    return [$raw("ownValue", o, key)];
}
/** Lays out plain data as src/jsc/ConsoleObject.rs does, which goes by an estimate of the line's width. A method is false if it gave up. */
class Printer {
  constructor() {
    "use shared";
    this.text = "";
    this.width = this.depth = this.unseen = 0;
  }
  add(text, width) {
    "use shared";
    this.text += text;
    this.width += width;
    return true;
  }
  breakLine() {
    "use shared";
    this.add(`\n${"  ".repeat(this.depth)}`, 0);
  }
  isFull() {
    "use shared";
    return this.width > 80 && ((this.width = 2 * this.depth), true);
  }
  quoted(text, width, isKey) {
    "use shared";
    if (!isWellFormed(text)) return false;
    // A piece of a wide string is wide too, unless it is very short.
    let isWide = !isKey && text.length > 2 && $c_str_is_wide(text);
    for (let i = 0; i < text.length; i++) {
      const c = $c_str_code(text, i);
      if (c > 255) isWide = true;
      if ((c > 126 && (isKey || c < 160 || c >> 1 === 0x1014 || c === 0xfeff)) || (c < 32 && c !== 9 && c !== 10))
        return false;
    }
    const start = $c_text_begin();
    const quoted = $c_text_end(start, $c_text_quote(start, text)) ?? throwTooLong();
    // Bun counts UTF-16 twice.
    return this.add(quoted, isWide ? width + quoted.length : width);
  }
  argument(x, position, count) {
    "use shared";
    this.add(position ? " " : "", 0);
    // Bun counts the bytes of what might be a format.
    return typeof x === "string" && position < count - 1 ? this.add(x, $c_str_utf8_size(x)) : this.value(x);
  }
  value(x) {
    "use shared";
    if (typeof x === "string") return this.depth ? this.quoted(x, x.length) : this.add(x, x.length);
    if (!$is(x, "object"))
      return typeof x !== "symbol" && this.add(printable(x), printable(x).length - +(typeof x === "bigint"));
    if (
      typeof x === "function" ||
      $is(x, "typed") ||
      $is(x, "host") ||
      $is(x, "shared") ||
      (this.depth > 2 && (this.depth > 12 || this.unseen++ > 5000)) ||
      !isOrdinaryData(x)
    )
      return false;
    if (x instanceof Date)
      return (
        $prototypeOf(x) === Date.prototype &&
        (syncDate(x, false), x.$$time >= 0) &&
        !ownKeys(x).length &&
        this.date(+x.$$time)
      );
    const [text, width] = [this.depth === 3 ? this.text : "", this.width];
    if (this.depth === 3) this.text = "";
    const name =
      x instanceof Map
        ? $prototypeOf(x) === Map.prototype && isMap(x) && this.table(x, "Map") && "Map"
        : x instanceof Set
          ? $prototypeOf(x) === Set.prototype && isSet(x) && this.table(x, "Set") && "Set"
          : $is(x, "array")
            ? !$isSparse(x) && x.length <= 100 && $prototypeOf(x) === Array.prototype && this.list(x) && "Array"
            : !$is(x, "indexed") &&
              !$hasOwn(x, "constructor") &&
              (__open || $raw("peek", x, "constructor") === Object) &&
              x.constructor === Object &&
              $prototypeOf(x) === Object.prototype &&
              this.record(x) &&
              "Object";
    return !!name && (this.depth !== 3 || this.abridge(name, text, width));
  }
  /** What is this deep was only printed to know that it is no cycle. */
  abridge(name, text, width) {
    "use shared";
    const whole = this.text;
    this.text = text;
    if (whole === "[]" || whole === `${name} {}`) return this.add(whole, 0);
    this.width = width;
    return name === "Object"
      ? (this.isFull(), this.add("[Object ...]", 0))
      : this.add(`[${name} ...]`, name.length + 6);
  }
  date(time) {
    "use shared";
    const text = textOfDate(time, true);
    return this.add(text, text.length + 2);
  }
  table(x, name) {
    "use shared";
    if (ownKeys(x).length) return false;
    if (!x.size) return this.add(`${name} {}`, 0);
    (this.depth++, this.add(`${name}(${x.size}) {`, 0));
    for (const key of x.keys()) {
      this.breakLine();
      if (!this.value(key) || (x instanceof Map && !(this.add(": ", 0) && this.value(x.get(key))))) return false;
      this.add(",", 1);
    }
    (this.depth--, this.breakLine());
    return this.add("}", 0);
  }
  list(x) {
    "use shared";
    if (ownKeys(x).length !== x.length + 1) return false;
    if (!x.length) return this.add("[]", 2);
    (this.depth++, this.add("[", 2));
    let isBroken = x.length > 10 || $is(x[0], "object") || this.isFull();
    isBroken ? (this.breakLine(), (this.width = 2 * this.depth + 1)) : this.add(" ", 2);
    for (let i = 0; i < x.length; i++) {
      if (i) this.add(",", 1) && this.isFull() ? (this.breakLine(), (isBroken = true)) : this.add(" ", 1);
      if (!$present(x, i) || !this.value($at(x, i))) return false;
    }
    (this.isFull(), this.depth--);
    if (!isBroken && !this.isFull()) return this.add(" ]", 2);
    (this.breakLine(), (this.width = 2 * this.depth));
    return this.add("]", 1);
  }
  record(x) {
    "use shared";
    const keys = ownKeys(x);
    this.isFull();
    if (!keys.length) return this.add("{}", 0);
    this.width = 2 * this.depth++ + 1;
    this.add("{", 0);
    for (let i = 0; i < keys.length; i++) {
      const key = textOnly(keys[i]);
      const found = key && key !== "__proto__" && !key.endsWith("$typeof") && plainOwnValue(x, key);
      if (i) this.width = 2 * this.depth;
      this.breakLine();
      if (!found || !(isPlainName(key) ? this.add(key, key.length + 1) : this.quoted(key, key.length + 2, true)))
        return false;
      if (!(this.add(": ", 0) && this.value(found[0]) && this.add(",", 1))) return false;
    }
    (this.depth--, this.breakLine());
    return this.add("}", 1);
  }
}
function mayHaveColors(fd) {
  "use shared";
  for (let i = 0, entry; (entry = $c_sys_environment(i)) !== undefined; i++)
    if (entry.startsWith("FORCE_COLOR=")) return true;
  return $c_sys_is_terminal(fd);
}
/** The console takes any string but the last for a format. */
function hasFormats(items, from) {
  for (let i = from; i < items.length - 1; i++) if (nextSpecifier(textOnly(items[i]), 0) >= 0) return true;
  return false;
}
function nextSpecifier(text, from) {
  "use shared";
  let at = text.indexOf("%", from);
  while (at >= 0 && !"sdifoOjc%".includes(text[at + 1] ?? " ")) at = text.indexOf("%", at + 1);
  return at;
}
function fitsSpecifier(letter, x) {
  "use shared";
  return typeof x === "string"
    ? letter === "s"
    : (letter === "s" || letter === "d") && Number.isSafeInteger(x) && !Object.is(x, -0);
}
/** Undefined unless each specifier has a primitive that needs no conversion. Each call of the console has a copy of this. */
function formatted(items) {
  const first = items[0];
  let [out, from, next] = ["", 0, 0];
  if (typeof first === "string" && items.length > 1) {
    next = 1;
    for (let at; (at = nextSpecifier(first, from)) >= 0; from = at + 2) {
      const x = items[next++];
      if ($is(x, "object") || !fitsSpecifier(first[at + 1], x)) return;
      out += $c_str_slice(first, from, at) + printedPrimitive(x);
    }
    out += $c_str_slice(first, from, first.length);
  }
  if (__mixed && hasFormats(items, next)) return;
  for (; next < items.length; next++) out += (next ? " " : "") + printable(items[next]);
  return out;
}
function printObjects(fd, items) {
  const printer = new Printer();
  let isPlain = !__mentions.groups && items.length < 256 && !hasFormats(items, 0);
  isPlain &&= engineLeads ? !__open && $c_host_prints_plainly(fd) : !mayHaveColors(fd);
  for (let i = 0; isPlain && i < items.length; i++) isPlain = printer.argument(items[i], i, items.length);
  isPlain ? $c_sys_write(fd, `${printer.text}\n`) : showTo(fd === 1 ? console.log : console.error, console, ...items);
}
/** That of open/printing.js also takes the name of the method. */
function print(fd, items) {
  if (__mixed && __mentions.groups && !items.length) return printObjects(fd, items);
  for (const item of items) if (__mixed && (__mentions.groups || $is(item, "object"))) return printObjects(fd, items);
  const text = formatted(items);
  if (text !== undefined) $c_sys_write(fd, `${text}\n`);
  else ask("a format string in console.log", fd, ...items.map(x => (typeof x === "symbol" ? x.toString() : x)));
}
HOST.console = {
  log: (...items) => print(1, items, "log"),
  info: (...items) => print(1, items, "info"),
  debug: (...items) => print(1, items, "debug"),
  error: (...items) => print(2, items, "error"),
  warn: (...items) => print(2, items, "warn"),
};

// node:util

HOST["node:util.format"] = function format(...items) {
  $runtimeOnly();
  for (const item of items) if (__mixed && $is(item, "object")) return textOnly(showTo(format, undefined, ...items));
  return (
    formatted(items) ?? askModule("node:util", "format", ...items.map(x => (typeof x === "symbol" ? x.toString() : x)))
  );
};
for (const [name, test] of Object.entries({
  isArrayBufferView: x => ArrayBuffer.isView(x),
  isUint8Array: x => isBytes(x),
  isArrayBuffer: x => $hasOwn(x, "$$bytes"),
  isAnyArrayBuffer: x => $hasOwn(x, "$$bytes"),
  isSharedArrayBuffer: () => false,
  isDataView: x => $hasOwn(x, "$$view"),
  isDate: x => $hasOwn(x, "$$time"),
  isRegExp: x => $hasOwn(x, "$$pattern"),
  isPromise: x => $hasOwn(x, "$$handled"),
  isNativeError: x => isRealError(x),
  isBoxedPrimitive: x => $hasOwn(x, "$$primitive"),
})) {
  const f = (HOST["node:util.types"][name] = x => __types[name](x));
  __native(f, x => ($is(x, "host") ? !!forward(f, undefined, x) : $is(x, "object") && test(x)));
}
