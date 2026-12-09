// As `util.inspect` shows values
import { stringWidth } from "../../bun/text/width.ts";
import { highlighted } from "./inspecting-regexp.ts";

const STYLES = " special 36 39 number 33 39 bigint 33 39 boolean 33 39 undefined 90 39 null 1 22 string 32 39 symbol 32 39 date 35 39 module 4 24 ";

const BARE = " AbortController AbortSignal TextEncoder TextDecoder EventTarget FormData WeakRef FinalizationRegistry Timeout Immediate StringDecoder DisposableStack AsyncDisposableStack ";
const OF_INTL = " NumberFormat DateTimeFormat Collator PluralRules ListFormat RelativeTimeFormat Segmenter DisplayNames ";

declare function $mayBeAnything(x): boolean;

export function $asRecord(fields): unknown {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>();
  $eachField(fields, (key, value) => made.$set(key, value));
  return made;
}

function takesMore(it) {
  return $isUntyped() && ($mayBeAnything(it) || $hasMember(it, "$shape") || $kindOf(it) === $Kind.Function);
}

function painted(text: string, style: string): string {
  if (($mentions("colors") || $mentions("Console")) && style === "regexp") return highlighted(text);
  check(style !== "regexp");
  const at = STYLES.indexOf(" " + style + " ");
  if (at < 0) return text;
  const codes = STYLES.slice(at + style.length + 2).split(" ");
  return "\x1b[" + codes[0] + "m" + text + "\x1b[" + codes[1] + "m";
}

export function $painter(isOn: boolean): $Painter {
  return (text, style) => (isOn ? painted(text, style) : text);
}

function withoutPaint(text: string): string {
  const parts = text.split("\x1b[");
  let out = parts[0];
  for (const part of parts.slice(1)) {
    let end = 0;
    while (end < 2 && end < part.length && (part.charCodeAt(end) ^ 48) < 10) end++;
    out += end > 0 && part.startsWith("m", end) ? part.slice(end + 1) : "\x1b[" + part;
  }
  return out;
}

function isLone(s: string, i: int): boolean {
  const c = s.charCodeAt(i) & 0xfc00;
  if (c === 0xd800) return i + 1 === s.length || (s.charCodeAt(i + 1) & 0xfc00) !== 0xdc00;
  return c === 0xdc00 && (i === 0 || (s.charCodeAt(i - 1) & 0xfc00) !== 0xd800);
}

export function $quoted(s: string): string {
  const mark = !s.includes("'") ? "'" : !s.includes('"') ? '"' : !s.includes("`") && !s.includes("${") ? "`" : "'";
  return mark + escaped(s, mark) + mark;
}

function escaped(s: string, mark: string): string {
  const out = new TextBuilder();
  let done = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), isHalf = (c & 0xf800) === 0xd800;
    if (isHalf ? !isLone(s, i) : c >= 32 && c !== 92 && (c < 127 || c > 159) && (c !== 39 || mark !== "'")) continue;
    out.addPart(s, done, i);
    done = i + 1;
    const simple = "\b\t\n\f\r'\\".indexOf(s[i]);
    out.add(simple >= 0 ? "\\" + "btnfr'\\"[simple] : isHalf ? "\\u" + c.toString(16) : "\\x" + "0123456789ABCDEF"[c >> 4] + "0123456789ABCDEF"[c & 15]);
  }
  out.addPart(s, done, s.length);
  return out.finish();
}

function isPlainKey(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (((c | 32) < 97 || (c | 32) > 122) && c !== 95 && (i === 0 || (c ^ 48) >= 10)) return false;
  }
  return s.length > 0;
}

function inThrees(digits: string): string {
  const first = digits.startsWith("-") ? 1 : 0;
  let out = "", end = digits.length;
  for (; end - first > 3; end -= 3) out = "_" + digits.slice(end - 3, end) + out;
  return digits.slice(0, end) + out;
}

function limitOf(value: unknown): number {
  const most = value === null ? Infinity : (value as number);
  check(most >= 0 && Math.floor(most) === most);
  return most;
}

function separated(x: number): string {
  const text = $str(x), dot = text.indexOf(".");
  if (!isFinite(x) || text.includes("e")) return text;
  if (dot < 0) return inThrees(text);
  let out = $str(Math.trunc(x)).includes("-") || x > 0 ? inThrees(text.slice(0, dot)) : "0", at = dot + 1;
  for (out += "."; at + 3 < text.length; at += 3) out += text.slice(at, at + 3) + "_";
  return out + text.slice(at);
}

function more(count: number, what: string): string {
  return "... " + count + " more " + what + (count > 1 ? "s" : "");
}

function inHex(bytes: Uint8Array, most: number): string {
  let out = "";
  for (let i = 0; i < bytes.length && i < most; i++) out += (i > 0 ? " " : "") + (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  return bytes.length > most ? out + " " + more(bytes.length - most, "byte") : out;
}

/** With the name of its class, if that is missing */
function improved(stack: string, name: string, made: string): string {
  if (!name.endsWith("Error") || name === made || !stack.startsWith(name) || !(stack.length === name.length || ":\n".includes(stack[name.length]))) return stack;
  return made.includes(name) ? made + stack.slice(name.length) : made + " [" + name + "]" + stack.slice(name.length);
}

export type $InspectOptions = $Placed<{
  stylize?: $Painter;
  showHidden?: boolean;
  depth?: number | null;
  colors?: boolean;
  customInspect?: boolean;
  showProxy?: boolean;
  maxArrayLength?: number | null;
  maxStringLength?: number | null;
  breakLength?: number;
  compact?: boolean | number;
  sorted?: unknown;
  getters?: unknown;
  numericSeparator?: boolean;
}>;

const enum Holds {
  Properties,
  Items,
  Numbers,
}

export class $Inspector {
  depth: number | null = 2;
  colors = false;
  showHidden = false;
  showProxy = false;
  getters: unknown = false;
  customInspect = true;
  maxArrayLength: number = 100;
  maxStringLength: number = 10000;
  breakLength: number = 80;
  compact: boolean | number = 3;
  sorted: unknown = false;
  numericSeparator = false;
  /** Without the stack of an error */
  isForDiff = false;
  private indent: int = 0;
  /** Of what has been entered last */
  private entered: int = 0;
  private readonly open: unknown[] = [];
  private readonly circles: unknown[] = [];

  set(options): this {
    $eachProperty(options, (key, value) => this.option(key, value));
    return this;
  }

  private option(key: string, value: unknown): void {
    if (key === "depth") this.depth = value === undefined ? Infinity : (value as number | null);
    else if (key === "colors") this.colors = value === true;
    else if (key === "showHidden") this.showHidden = value === true;
    else if (key === "showProxy") this.showProxy = value === true;
    else if (key === "getters") this.getters = value;
    else if (key === "customInspect") this.customInspect = value === true;
    else if (key === "numericSeparator") this.numericSeparator = value === true;
    else if (key === "maxArrayLength") this.maxArrayLength = limitOf(value);
    else if (key === "maxStringLength") this.maxStringLength = limitOf(value);
    else if (key === "breakLength") this.breakLength = value as number;
    else if (key === "compact") this.compact = value as boolean | number;
    else if (key === "sorted") this.sorted = value;
  }

  private options(): $InspectOptions {
    return { ...this.settings() };
  }

  private settings() {
    const { showHidden, colors, maxArrayLength, maxStringLength, breakLength, compact, sorted, numericSeparator, showProxy, getters } = this;
    const stylize = $painter(colors), depth = this.depth;
    return { stylize, showHidden, depth, colors, customInspect: true, showProxy, maxArrayLength, maxStringLength, breakLength, compact, sorted, getters, numericSeparator };
  }

  paint(text: string, style: string): string {
    return this.colors ? painted(text, style) : text;
  }

  number(x: number): string {
    return this.paint(this.numericSeparator ? separated(x) : Object.is(x, -0) ? "-0" : $str(x), "number");
  }

  private big(digits: string): string {
    return this.paint((this.numericSeparator ? inThrees(digits) : digits) + "n", "bigint");
  }

  private string(given: string): string {
    const s = given.length > this.maxStringLength ? given.slice(0, Math.trunc(this.maxStringLength)) : given;
    const end = s.length < given.length ? more(given.length - this.maxStringLength, "character") : "";
    if (this.compact === true || s.length <= 16 || s.length <= this.breakLength - this.indent - 4) return this.paint($quoted(s), "string") + end;
    const lines = s.split("\n").map((line, i, all) => (i + 1 < all.length ? line + "\n" : line)).filter(line => line !== "");
    return lines.map(line => this.paint($quoted(line), "string")).join(" +\n" + " ".repeat(this.indent + 2)) + end;
  }

  private fits(parts: string[], start: int, base: string): boolean {
    let total = parts.length + start;
    if (total + parts.length > this.breakLength) return false;
    for (const part of parts) if ((total += this.colors ? withoutPaint(part).length : part.length) > this.breakLength) return false;
    return !base.includes("\n");
  }

  private inColumns(parts: string[], areNumbers: boolean): string[] {
    const count = parts.length - (this.maxArrayLength < parts.length ? 1 : 0), widths = parts.slice(0, count).map((part): int => stringWidth(part, !this.colors, false));
    let total = 0, widest = 0;
    for (const width of widths) (total += width + 2), (widest = Math.max(widest, width));
    const room = widest + 2;
    if (room * 3 + this.indent >= this.breakLength || (total / room <= 5 && widest > 6)) return parts.slice();
    const biased = Math.max(room - 3 - Math.sqrt(room - total / parts.length), 1), most = (this.compact as number) * 4;
    const columns = Math.min(Math.round(Math.sqrt(2.5 * biased * count) / biased), Math.floor((this.breakLength - this.indent) / room), most, 15) as int;
    if (columns <= 1) return parts.slice();
    const rooms = Array.from({ length: columns }, (_, column): int => widths.reduce((all: int, width, i) => (i % columns === column ? Math.max(all, width) : all), 0) + 2), rows: string[] = [];
    for (let first = 0; first < count; first += columns) {
      const last = Math.min(first + columns, count) - 1;
      let row = "";
      for (let i = first; i <= last; i++) {
        const gap = " ".repeat(rooms[i - first] - widths[i] - 2), text = i < last ? parts[i] + ", " : parts[i];
        row += areNumbers ? gap + text : i < last ? text + gap : text;
      }
      rows.push(row);
    }
    if (count < parts.length) rows.push(parts[count]);
    return rows;
  }

  private joined(given: string[], base: string, begin: string, end: string, holds: Holds, level: int): string {
    const gap = "\n" + " ".repeat(this.indent), { compact } = this;
    if (compact === true) {
      const head = begin + (base === "" ? "" : " " + base);
      if (this.fits(given, 0, base)) return head + " " + given.join(", ") + " " + end;
      return head + (base === "" && begin.length === 1 ? " " : gap + "  ") + given.join("," + gap + "  ") + " " + end;
    }
    const head = (base === "" ? "" : base + " ") + begin, isCompact = typeof compact === "number" && compact >= 1;
    const parts = isCompact && holds !== Holds.Properties && given.length > 6 ? this.inColumns(given, holds === Holds.Numbers) : given.slice();
    if (isCompact && this.entered - level < compact && parts.length === given.length && this.fits(parts, parts.length + this.indent + begin.length + base.length + 10, base)) {
      const all = parts.join(", ");
      if (!all.includes("\n")) return head + " " + all + " " + end;
    }
    return head + gap + "  " + parts.join("," + gap + "  ") + gap + end;
  }

  /** With the same options */
  anew(): $Inspector {
    return new $Inspector().set(this.settings());
  }

  isTooDeep(level: int): boolean {
    return this.depth !== null && level > this.depth;
  }

  private tooDeep(name: string): string {
    return this.paint(name.startsWith("[") ? name : "[" + name + "]", "special");
  }

  private enter(it: unknown, level: int): void {
    stackGuard();
    this.open.push(it);
    this.entered = level + 1;
  }

  /** The last `keyed` have keys. */
  private leave(parts: string[], keyed: int, base: string, begin: string, end: string, holds: Holds, level: int): string {
    const it = this.open.pop(), nth = this.circles.findIndex(other => isSameWord(other, it)) + 1, mark = nth === 0 ? "" : this.paint("<ref *" + nth + ">", "special");
    const { sorted } = this, from = holds === Holds.Properties ? 0 : parts.length - keyed;
    if (sorted === true) parts.push(...parts.splice(from).sort());
    else if ($mentions("sorted") && sorted) parts.push(...parts.splice(from).sort((a, b) => $numberOf(sorted(a, b))));
    if (mark === "") return this.joined(parts, base, begin, end, holds, level + 1);
    if (this.compact === true) return this.joined(parts, base, mark + " " + begin, end, holds, level + 1);
    return this.joined(parts, base === "" ? mark : mark + " " + base, begin, end, holds, level + 1);
  }

  private circle(it: unknown): string {
    const known = this.circles.findIndex(other => isSameWord(other, it));
    return this.paint("[Circular *" + (known < 0 ? this.circles.push(it) : known + 1) + "]", "special");
  }

  private inside<T>(x: T, level: int, by: int = 2): string {
    this.indent += by;
    const text = this.value(x, level + 1);
    this.indent -= by;
    return text;
  }

  private keyed(key, text: string, by: int, isHidden: boolean): string {
    const plain = typeof key !== "string" ? this.paint(escaped(key.toString(), "'"), "symbol") : isPlainKey(key) ? key : this.paint($quoted(key), "string");
    const name = key === "__proto__" ? "['__proto__']" : isHidden ? "[" + plain + "]" : plain;
    return name + ":" + (by === 3 && this.breakLength < stringWidth(text, !this.colors, false) ? "\n" + " ".repeat(this.indent + 3) : " ") + text;
  }

  private property<T>(key, x: T, level: int, holds: Holds = Holds.Properties, isHidden: boolean = false): string {
    const by = this.compact === true && holds === Holds.Properties ? 3 : 2;
    return this.keyed(key, this.inside(x, level, by), by, isHidden);
  }

  private accessor(from, key, self: unknown, sort: int, level: int): string {
    const label = sort === 3 ? "[Getter/Setter" : sort === 1 ? "[Getter" : "[Setter", around = (text: string): string => this.paint(label + ":", "special") + " " + text + this.paint("]", "special");
    if (sort === 2 || !(this.getters === true || this.getters === (sort === 1 ? "get" : "set"))) return this.paint(label + "]", "special");
    let value: unknown;
    try {
      value = from.$ownFor(key, self);
    } catch (e) {
      return around("<Inspection threw (" + $textOf($vague(e).message) + ")>");
    }
    return typeof value === "object" && value !== null ? this.paint(label + "]", "special") + " " + this.inside(value, level) : around(this.inside(value, level));
  }

  /** Visits what has been put on `it` and, with what is hidden, what it has from classes of the program */
  private eachPut(it: unknown, visit): void {
    const put = $putOn(it, this.showHidden), seen = new Set<unknown>(["constructor"]);
    if (put === null) return;
    for (const key of put.$keysShown(this.showHidden).slice(typeof put.$inside === "string" ? $textOf(put.$inside).length : 0)) visit(put, key, false);
    let at = this.showHidden && $typeof(it) !== "function" ? put.$parent : null;
    for (let left = 3; left > 0 && at !== null && !at.$isOfLibrary; left--, at = at.$parent) {
      for (const key of at.$allKeys()) if (!put.$hasOwn(key) && seen.size < seen.add(key).size && ((at.$sortOfKey(key) & 3) !== 0 || typeof at.$ownFor(key, it) !== "function")) visit(at, key, true);
    }
  }

  private hasPut<T>(it: T): boolean {
    if (!takesMore(it)) return false;
    return this.carries(it);
  }

  private carries(it: unknown): boolean {
    let has = false;
    this.eachPut(it, (from, key, isInherited) => void (has = true));
    return has;
  }

  private held(from, key, self: unknown, level: int, holds: Holds): string {
    const sort = from.$sortOfKey(key);
    return (sort & 3) === 0 ? this.property(key, from.$ownFor(key, self), level, holds, sort === 4) : this.keyed(key, this.accessor(from, key, self, sort & 3, level), 2, sort > 4);
  }

  private addPut<T>(it: T, parts: string[], level: int, holds: Holds): void {
    if (takesMore(it)) this.addCarried(it, parts, level, holds);
  }

  private addCarried(it: unknown, parts: string[], level: int, holds: Holds): void {
    this.eachPut(it, (from, key, isInherited) => {
      const text = this.held(from, key, it, level, holds);
      parts.push(isInherited && this.colors ? "\x1b[2m" + text + "\x1b[22m" : text);
    });
  }

  private makerIn(put, self: unknown, kind: string, level: int): string | null {
    const known = put.$makerOf(self), above = put.$parent;
    if (known !== null || above === null) return known;
    if (this.isTooDeep(level)) return kind + " <Complex prototype>";
    const shallow = this.anew();
    shallow.depth = -1;
    shallow.customInspect = false;
    return kind + " <" + (this.makerIn(above, above, "Object", level + 1) ?? shallow.value(above)) + ">";
  }

  /** The class of `it`, which is a `kind`, and its tag */
  private heading<T>(it: T, kind: string, size: string, level: int): string {
    const usual = kind === "Buffer" ? kind + size + " [Uint8Array]" : kind + size;
    if (!takesMore(it)) return usual;
    return this.headingPut(it, kind, size, level) ?? usual;
  }

  private headingPut(it: unknown, kind: string, size: string, level: int): string | null {
    const put = $putOn(it, false);
    if (put === null) return null;
    const name = this.makerIn(put, it, $mentions("%files") && put.$isSpace ? "Module" : kind, level), tag = put.$tagFor(it, this.showHidden);
    return (name === null ? "[" + kind + size + ": null prototype]" : name + size) + (tag === "" || tag === (name ?? kind) ? "" : " [" + tag + "]");
  }

  private list<T>(a: T, level: int): string {
    const isTyped = $kindOf(a) === $Kind.Typed, kind = isTyped ? $classNameOf(a) : "Array", size = "(" + a.length + ")", head = this.heading(a, kind, size, level), begin = head === "Array" + size ? "[" : head + " [";
    if (isTyped) check(!this.showHidden || $hasMember(a, "byteOffset"));
    $mustNotBeSunk($kindOfItems(a), -1);
    if (a.length === 0 && !this.showHidden && !this.hasPut(a)) return begin + "]";
    if (this.isTooDeep(level)) return this.tooDeep(this.heading(a, kind, "", level));
    $mustTellHoles(a);
    const parts: string[] = [], most = Math.min(Math.max(this.maxArrayLength, 0), a.length);
    const holds = Holds.Items;
    let numbers = 0, i = 0, holes = 0, shown = 0;
    this.enter($isObject<T>() ? $identityOf(a) : undefined, level);
    for (const item of a) {
      const isShown = parts.length < most;
      if ($isHole(a, i++)) {
        holes++;
        if (isShown && (i === a.length || !$isHole(a, i))) parts.push(this.paint("<" + holes + (holes > 1 ? " empty items>" : " empty item>"), "undefined")), (shown = i);
        continue;
      }
      holes = 0;
      if ((typeof item === "number" || typeof item === "bigint") && numbers === i - 1) numbers++;
      if (isShown) parts.push(this.inside(item, level)), (shown = i);
      else if (i > most + 1 && !this.hasPut(a)) break;
    }
    if (shown < a.length) parts.push(more(a.length - shown, "item"));
    const items = parts.length;
    if (this.showHidden && isTyped) parts.push(this.property("BYTES_PER_ELEMENT", a.BYTES_PER_ELEMENT, level, holds, true));
    if (this.showHidden) parts.push(this.property("length", a.length, level, holds, true));
    if (this.showHidden && isTyped && $hasMember(a, "byteOffset")) {
      const size = this.property("byteLength", a.buffer.byteLength, level + 1, holds, true);
      parts.push(this.property("byteLength", a.byteLength, level, holds, true), this.property("byteOffset", a.byteOffset, level, holds, true), "[buffer]: " + $classNameOf(a.buffer) + " { " + size + " }");
    }
    if ("$items" in a && $hasMember(a, "index") && a.index !== undefined) parts.push(this.property("index", a.index, level, holds), this.property("input", a.input, level, holds), this.property("groups", a.groups, level, holds));
    if ("$items" in a && $hasMember(a, "indices") && a.indices !== undefined) parts.push(this.property("indices", a.indices, level, holds));
    if ("$items" in a && $hasMember(a, "groups") && !$hasMember(a, "index")) parts.push(this.property("groups", a.groups, level, holds));
    this.addPut(a, parts, level, holds);
    return this.leave(parts, parts.length - items, "", begin, "]", numbers >= parts.length ? Holds.Numbers : holds, level);
  }

  private collection<T>(all: T, level: int): string {
    const kind = $classNameOf(all), begin = this.heading(all, kind, "(" + all.size + ")", level) + " {", parts: string[] = [], most = Math.min(Math.max(this.maxArrayLength, 0), all.size);
    if (all.size === 0 && !this.hasPut(all)) return begin + "}";
    if (this.isTooDeep(level)) return this.tooDeep(this.heading(all, kind, "", level));
    this.enter($isObject<T>() ? $identityOf(all) : undefined, level);
    all.forEach((value, key) => {
      if (parts.length >= most) return;
      const text = this.inside(key, level);
      if ($kindOf(all) === $Kind.Map) parts.push(text + " => " + this.inside(value, level));
      else parts.push(text);
    });
    if (most < all.size) parts.push(more(all.size - most, "item"));
    this.addPut(all, parts, level, Holds.Properties);
    return this.leave(parts, 0, "", begin, "}", Holds.Properties, level);
  }

  object<T>(o: T, name: string, level: int): string {
    const parts: string[] = [], isTooDeep = this.isTooDeep(level), begin = name === "Object" ? "{" : name + " {";
    const put = (key, value): void => {
      if (parts.length === 0 && !isTooDeep) this.enter($isObject<T>() ? $identityOf(o) : undefined, level);
      parts.push(isTooDeep ? "" : this.property(key, value, level));
    };
    if ($hasMember(o, "$shape")) return this.withPut(o, name, "", begin, level);
    if ($kindOf(o) === $Kind.Instance) check(!this.showHidden || !$inheritedBy(o).includes(" "));
    if ($kindOf(o) === $Kind.Record) o.$each(put);
    else $eachField(o, put);
    if (parts.length === 0) return this.withPut(o, name, "", begin, level);
    if (isTooDeep) return this.tooDeep(name);
    this.addPut(o, parts, level, Holds.Properties);
    return this.leave(parts, 0, "", begin, "}", Holds.Properties, level);
  }

  /** What has nothing inside but what has been put on it */
  private withPut<T>(it: T, name: string, base: string, begin: string, level: int, style: string = ""): string {
    if (!this.hasPut(it)) return base === "" ? begin + "}" : this.paint(base, style);
    if (this.isTooDeep(level)) return style === "regexp" ? this.paint(base, style) : this.tooDeep(name);
    const parts: string[] = [];
    this.enter($isObject<T>() ? $identityOf(it) : undefined, level);
    this.addPut(it, parts, level, Holds.Properties);
    return this.leave(parts, 0, base, begin, "}", Holds.Properties, level);
  }

  /** `text`, after the class if that is not the usual one */
  private alone<T>(it: T, kind: string, text: string, level: int, style: string): string {
    const name = this.heading(it, kind, "", level);
    return this.withPut(it, name, name === kind ? text : name + " " + text, "{", level, style);
  }

  proxy(target: unknown, handler: unknown, level: int): string {
    if (this.isTooDeep(level)) return this.paint("Proxy [Array]", "special");
    return this.joined([this.inside(target, level), this.inside(handler, level)], "", "Proxy [", "]", Holds.Items, level + 1);
  }

  private stackOf(e: Error, made: string, given: string | undefined): string {
    const stack = improved(given === undefined || given === "" ? $plainText(e) : given.startsWith("Error: ") ? e.name + given.slice(5) : given, e.name, made), at = e.message === "" ? -1 : stack.indexOf(e.message);
    const all = stack.includes("\n    at", at < 1 ? 0 : at + e.message.length) ? stack : "[" + stack + "]";
    check(!this.colors || !(all.includes("node:") || all.includes("node_modules")));
    return this.indent === 0 ? all : all.$$replaceAll("\n", "\n" + " ".repeat(this.indent));
  }

  private error<T>(e: T, level: int): string {
    check(!this.showHidden);
    const name = $nameOfClass(e), base = this.stackOf(e, name, this.isForDiff && level === 0 ? undefined : e.stack), parts: string[] = [], isTooDeep = this.isTooDeep(level);
    let hasCause = false;
    const put = (key, value, isHidden): void => {
      if (parts.length === 0 && !isTooDeep) this.enter($identityOf(e), level);
      parts.push(isTooDeep ? "" : this.property(key, value, level, Holds.Properties, isHidden));
    };
    $eachProperty(e, (key, value) => {
      hasCause ||= key === "cause";
      if ((key === "name" || key === "message" || key === "stack") && typeof value === "string" && base.includes(value)) return;
      put(key, value, false);
    });
    if ($isOpened()) for (const key of e.$more.$keysShown(false)) if (typeof key === "symbol") put(key, e.$more.$ownFor(key, e), false);
    if (e.$hasCause && !hasCause) put("cause", e.cause, true);
    if (e instanceof AggregateError) put("errors", e.errors, true);
    if (parts.length === 0) return base;
    return isTooDeep ? this.tooDeep(name) : this.leave(parts, 0, base, "{", "}", Holds.Properties, level);
  }

  private likeError(e: unknown, level: int): string {
    check(!this.showHidden && !this.colors && e.stack === undefined && typeof e.name === "string" && e.name === e.constructor.name && !("cause" in e) && !("errors" in e));
    const text = $textOf(e), parts: string[] = [];
    const keys = Object.keys(e).filter(key => !((key === "name" || key === "message") && typeof e[key] === "string" && text.includes(e[key] as string)));
    if (keys.length === 0) return "[" + text + "]";
    if (this.isTooDeep(level)) return this.tooDeep(e.name as string);
    this.enter($identityOf(e), level);
    for (const key of keys) parts.push(this.property(key, e[key], level, Holds.Properties));
    return this.leave(parts, 0, "[" + text + "]", "{", "}", Holds.Properties, level);
  }

  private promise<T>(p: T, level: int): string {
    const name = this.heading(p, "Promise", "", level);
    if (this.isTooDeep(level)) return this.tooDeep(name);
    this.enter($identityOf(p), level);
    const parts = [!p.$isSettled() ? this.paint("<pending>", "special") : p.$hasFailed() ? this.paint("<rejected>", "special") + " " + this.inside(p.$reason(), level) : this.inside(p.$again(), level)];
    this.addPut(p, parts, level, Holds.Properties);
    return this.leave(parts, 0, "", name + " {", "}", Holds.Properties, level);
  }

  /** `parts` are called once it has been entered. */
  braced(name: string, level: int, parts: () => string[]): string {
    if (this.isTooDeep(level)) return this.tooDeep(name);
    this.enter(undefined, level);
    return this.leave(parts(), 0, "", name + " {", "}", Holds.Properties, level);
  }

  private bracedWithPut<T>(it: T, level: int, first: () => string[]): string {
    return this.braced(this.heading(it, $classNameOf(it), "", level), level, () => {
      const parts = first();
      this.addPut(it, parts, level, Holds.Properties);
      return parts;
    });
  }

  private ofLibrary<T>(it: T, level: int): string {
    if ("$inspected" in it) return check(!this.hasPut(it)), it.$inspected(this, level);
    if ($isPromise(it)) return this.promise(it, level);
    if ($classNameOf(it) === "Date") return this.alone(it, "Date", it.toJSON() ?? "Invalid Date", level, "date");
    if ("$pattern" in it && this.showHidden && !this.isTooDeep(level)) {
      check(!this.hasPut(it));
      this.enter($identityOf(it), level);
      return this.leave([this.property("lastIndex", it.lastIndex, level, Holds.Properties, true)], 0, it.toString(), "{", "}", Holds.Properties, level);
    }
    if ("$pattern" in it) return this.alone(it, "RegExp", it.toString(), level, "regexp");
    check(!this.showHidden);
    if ($classNameOf(it) === "WeakMap" || $classNameOf(it) === "WeakSet") return this.bracedWithPut(it, level, () => [this.paint("<items unknown>", "special")]);
    if ($classNameOf(it) === "ArrayBuffer" || $classNameOf(it) === "SharedArrayBuffer") {
      const bytes = (): string => this.paint("[Uint8Contents]", "special") + ": <" + inHex(it.$bytes, Math.max(this.maxArrayLength, 0)) + ">";
      return this.bracedWithPut(it, level, () => [bytes(), this.property("byteLength", it.byteLength, level, Holds.Items, true)]);
    }
    if ($classNameOf(it) === "DataView") {
      return this.bracedWithPut(it, level, () => [this.property("byteLength", it.byteLength, level, Holds.Items, true), this.property("byteOffset", it.byteOffset, level, Holds.Items, true), this.property("buffer", it.buffer, level, Holds.Items, true)]);
    }
    if ($hasMember(it, "$eachOwn")) {
      const own: string[] = [];
      return this.bracedWithPut(it, level, () => (it.$eachOwn((key, value) => void own.push(this.property(key, value, level))), own.slice()));
    }
    if ($hasMember(it, "isTrusted")) return this.bracedWithPut(it, level, () => ["isTrusted: " + this.paint("[Getter]", "special")]);
    const kind = $classNameOf(it).replace("$$", ""), isOfIntl = OF_INTL.includes(" " + kind + " "), tag = isOfIntl || BARE.includes(" " + kind + " ") ? "" : $$tagOf(it).slice(8, -1);
    check(tag === "" || tag.endsWith("Generator") || (tag.endsWith(" Iterator") && !tag.startsWith("Map") && !tag.startsWith("Set")) || tag === "Iterator Helper");
    const name = tag !== "" ? "Object [" + tag + "]" : isOfIntl ? kind + " [Intl." + kind + "]" : this.heading(it, kind, "", level);
    return this.withPut(it, name, "", name + " {", level);
  }

  indented(text: string): string {
    return this.indent === 0 ? text : text.$$replaceAll("\n", "\n" + " ".repeat(this.indent));
  }

  private custom<T>(it: T, level: int): string {
    return this.asSaid(it, it[Symbol.$inspect](this.depth === null ? null : this.depth - level, $hasNoTypes() ? $asRecord(this.settings()) : this.options(), $inspectAny), level);
  }

  private saidBy(it: unknown, method: unknown, level: int): string | null {
    return this.unlessItself(it, $call3(method, it, this.depth === null ? null : this.depth - level, $asRecord(this.settings()), $inspectAny), level);
  }

  private unlessItself(it: unknown, said: unknown, level: int): string | null {
    return said === it ? null : this.indented(typeof said === "string" ? said : this.value(said, level));
  }

  private methodPutOn(it: unknown): unknown {
    const key = Symbol.for("nodejs.util.inspect.custom"), own = $putOn(it, false)?.$holderOf(key)?.$ownFor(key, it);
    return typeof own !== "function" || (it instanceof $Record && it.$get("constructor")?.prototype === it) ? undefined : own;
  }

  private asSaid<T, A>(it: T, answer: A, level: int): string {
    if ($isUntyped() && $isDynamic(answer)) return this.unlessItself(it, answer, level) ?? this.plainly(it, level);
    return $asMade(answer, (said): string => {
      if (typeof said === "string") return this.indented(said);
      if (typeof said === "object" && said !== null && $isSameObject(said, it)) return this.plainly(it, level);
      return this.indented(this.value(said, level));
    });
  }

  private plainly<T>(it: T, level: int): string {
    if ($isObject<T>() && this.open.some(other => isSameWord(other, $identityOf(it)))) return this.circle($identityOf(it));
    if ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) return this.list(it, level);
    if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) return this.collection(it, level);
    if ($kindOf(it) === $Kind.Error) return $hasMember(it, "$inspected") && this.customInspect ? it.$inspected(this, level) : this.error(it, level);
    if ($kindOf(it) === $Kind.OfLibrary) return this.ofLibrary(it, level);
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return check(!this.showHidden || $sortOf(it) === "Function"), this.withPut(it, $sortOf(it), this.called(it), "{", level, "special");
    if ($kindOf(it) === $Kind.Record && $hasMember(it, "$shape")) {
      if ($poses(it)) return this.likeError(it, level);
      const called = it.$isArguments ? "[Arguments]" : this.heading(it, "Object", "", level);
      return it.$inside !== undefined ? this.wrapper(it, it.$inside, called, level) : this.withPut(it, called, "", called === "Object" ? "{" : called + " {", level);
    }
    if ($kindOf(it) === $Kind.Record) return this.object(it, it.$isHeir ? "Object <[Object: null prototype] {}>" : it.$isBare ? "[Object: null prototype]" : "Object", level);
    const name = $kindOf(it) === $Kind.Object ? "Object" : $classNameOf(it);
    if (!($hasMember(it, "@@toStringTag"))) return this.object(it, name, level);
    const tag = it[Symbol.toStringTag];
    return this.object(it, tag === "" || tag === name ? name : name + " [" + tag + "]", level);
  }

  private called<T>(it: T): string {
    if ($isUntyped() && $openIn(it) !== null) return $openIn(it)!.$inspected();
    const all = $isUntyped() && $redefined(it, "name") !== null ? $sortOf(it) + " " + $nameNow(it) : $titleOfMade(it);
    check(all.startsWith("Function ") || !all.includes("Function bound "));
    const isMethod = all.includes("GeneratorFunction ") && $asMade(it, (held): string => $sortAndName(typeof held === "function" ? held : held.f)).startsWith("0"), told = isMethod ? all.replace("Generator", "") : all;
    return "[" + (told.endsWith(" ") ? told + "(anonymous)" : told.replace(" ", ": ")) + "]" + (isMethod ? " " + all.split(" ")[0] : "");
  }

  private wrapper(it: unknown, inside: unknown, called: string, level: int): string {
    const style = $typeof(inside), kind = style === "bigint" ? "BigInt" : style[0].toUpperCase() + style.slice(1), bare = this.anew();
    bare.colors = false;
    return this.withPut(it, called, "[" + kind + (called === kind ? "" : " (" + called + ")") + ": " + bare.value(inside) + "]", "{", level, style);
  }

  private made<T>(it: T, level: int): string {
    if (typeof it === "string") return this.string(it);
    if (typeof it === "number") return this.number(it);
    if (typeof it === "bigint") return this.big($textOf(it));
    if ($kindOf(it) === $Kind.Primitive) return this.paint($stringOf(it), it === null ? "null" : typeof it);
    if ($kindOf(it) === $Kind.Function && !$isUntyped()) return check(!this.showHidden), this.paint(this.called(it), "special");
    if ($kindOf(it) === $Kind.Class) return check(false), "";
    if ($kindOf(it) === $Kind.Record && !$hasMember(it, "$shape")) check(!it.$hasOwn("constructor"));
    if (takesMore(it) && this.customInspect) {
      const own = this.methodPutOn(it);
      if (own !== undefined) return this.saidBy(it, own, level) ?? this.plainly(it, level);
    }
    if ($kindOf(it) === $Kind.Typed && $classNameOf(it) === "Buffer" && this.customInspect) return it.$shownAfter(inHex(it.$items, 50), this.showHidden);
    if ($isUntyped() && this.customInspect && $methodAside(it, "@@@inspect") !== undefined) return this.saidBy(it, $methodAside(it, "@@@inspect"), level) ?? this.plainly(it, level);
    if (!$hasMember(it, "$shape") && $hasMember(it, "@@@inspect") && this.customInspect) return this.custom(it, level);
    return this.plainly(it, level);
  }

  value<T>(x: T, level: int = 0): string {
    return $asMade(x, (it): string => {
      if ($mentions("node:util") || $mentions(".dir") || $mentions("node:assert") || $mentions("node:assert/strict")) return this.made(it, level);
      // It only words the errors of the library.
      return $isDynamic(x) && $kindOf(it) === $Kind.Instance && $hasMember(it, "$hasMore") ? (check(false), "") : this.made(it, level);
    });
  }
}

/** `Error.prototype.toString` */
export function $plainText(e: Error): string {
  return e.message === "" || e.name === "" ? e.name + e.message : e.name + ": " + e.message;
}

export const $inspectAny = (x: unknown, options?: unknown): string => new $Inspector().set(options).value(x);

export function $inspected<T>(x: T, colors: boolean = false): string {
  const made = new $Inspector();
  made.colors = colors;
  return made.value(x);
}
