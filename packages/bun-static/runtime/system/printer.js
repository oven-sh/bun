// Lays out values as the Formatter of src/jsc/ConsoleObject.rs does, for the console and for Bun.inspect.
//
// The program may print between a match and its RegExp.$1, or while it has replaced the methods of arrays. So this uses neither.

const {
  MAX_NESTING,
  NEEDS_ENGINE,
  classNameOf,
  eachAddedProperty,
  eachProperty,
  eachPropertyInOrder,
  elementFinder,
  interfaceOf,
  nameOf,
  ownData,
} = require("./printedMembers");

const CUSTOM = Symbol.for("nodejs.util.inspect.custom");
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const MAGENTA = "\x1b[35m";
const CYAN = "\x1b[36m";
const CONSTRUCTORS = $data.printedConstructors;
const MAX_WIDTH = 80;
const MAX_DEPTH = 65535;
const MAX_ITEMS = 100;
const MAX_NUMBERS = 513;
/** About the memory that the engine would take to print a value. */
const LONG_TEXT = 512;

/** Whether JavaScriptCore would have it in UTF-16. */
function isWide(text) {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 255) return true;
  return false;
}
function isIdentifier(key) {
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    if (!(((c | 32) >= 97 && (c | 32) <= 122) || c === 36 || c === 95 || (i && c >= 48 && c <= 57))) return false;
  }
  return key !== "";
}
/** As JSON, but with the digits of escapes in upper case. */
function quote(text) {
  const json = $prelude.stringify(text);
  let out = "";
  let from = 0;
  for (let at = json.indexOf("\\"); at >= 0; at = json.indexOf("\\", at + 2))
    if (json[at + 1] === "u") out += json.slice(from, at + 2) + json.slice(at + 2, (from = at + 6)).toUpperCase();
  return from ? out + json.slice(from) : json;
}
function isElement(o) {
  const type = $prelude.flagsOf(o, "$$typeof") >= 0 && o["$$typeof"];
  const name = typeof type === "symbol" && Symbol.keyFor(type);
  return name === "react.element" || name === "react.transitional.element" || name === "react.fragment";
}
/** A stand-in does not tell whether the function is a class, but only constructors begin in upper case. */
function kindOfBuiltin(f) {
  const name = nameOf(f);
  if (!(name[0] >= "A" && name[0] <= "Z")) return "Function";
  const text = $prelude.pathOf(f) === `["${name}"]` && ownData(CONSTRUCTORS, name);
  return !text ? "" : text.startsWith("[class") ? "Class" : "Function";
}
/** The type of a primitive, the kind of an object, or the function that inspects it. */
function tagOf(x, ignoresCustom) {
  if (!$isObject(x)) return x === null ? "null" : typeof x;
  const kind = $prelude.kindToPrint(x);
  if (!kind || kind === "Proxy" || kind === "Global") return kind;
  const custom = ignoresCustom || $optionOf(x, CUSTOM);
  if (typeof custom === "function" && !(kind === "Native" && interfaceOf(x) === "URLSearchParams")) return custom;
  if ($printedAsJSON?.has($prelude.prototypeOf(x))) return "toJSON";
  if (kind === "Object") return isElement(x) ? "Element" : kind;
  if (kind === "Builtin") return kindOfBuiltin(x);
  if (kind !== "Wrapper") return kind;
  const type = typeof $prelude.primitiveIn(x);
  return type === "string" ? "String" : type === "number" ? "Number" : type === "boolean" ? "Boolean" : "Object";
}
const isText = x => typeof x === "string" || (typeof x === "object" && typeof $prelude.primitiveIn(x) === "string");
const isTextTag = tag => tag === "string" || tag === "String" || tag === "RegExp";

class Printer {
  text = "";
  /** For long strings. */
  room = Infinity;
  /** Bun's estimate of how long the line is. */
  width = 0;
  indent = 0;
  depth = 0;
  /** That of the causes of an error, while its properties have a lower one. */
  outerMaxDepth = undefined;
  quotesStrings = false;
  quotesKeys = false;
  isCompact = false;
  isSorted = false;
  ignoresCustom = false;
  showsBytesAsText = false;
  /** "error", "warn" or another method of the console. It decides how errors begin. */
  level = "error";
  /** The process is about to end, so what only the engine could print is left out. */
  isReport = false;
  isInError = false;
  /** The objects that are being printed, as a linked list. */
  open = undefined;
  iterators = [];

  constructor(hasColors, maxDepth) {
    this.hasColors = hasColors;
    this.maxDepth = maxDepth;
  }

  add(text, width = 0) {
    if (text.length > LONG_TEXT && (this.room -= text.length) < 0) throw NEEDS_ENGINE;
    this.text += text;
    this.width += width;
  }
  style(codes) {
    if (this.hasColors) this.text += codes;
  }
  styled(codes, text, width) {
    this.add(this.hasColors ? codes + text + RESET : text, width);
  }
  colored(color, text, width) {
    this.add(this.hasColors ? RESET + color + text + RESET : text, width);
  }
  comma() {
    this.colored(DIM, ",", 1);
  }
  margin() {
    if (this.indent) this.text += "  ".repeat(this.indent);
  }
  newLine() {
    this.text += "\n";
    this.margin();
  }
  resetWidth() {
    this.width = 2 * this.indent;
  }
  isFull() {
    return this.width > MAX_WIDTH && (this.resetWidth(), true);
  }
  /** Returns what "leave" needs. */
  enter() {
    const { quotesStrings } = this;
    (this.indent++, this.depth++, (this.quotesStrings = true));
    return quotesStrings;
  }
  leave(quotesStrings) {
    (this.indent--, this.depth--, (this.quotesStrings = quotesStrings));
  }
  isOpen(o) {
    for (let entry = this.open, count = 0; entry; entry = entry.outer) {
      if (entry.object === o) return true;
      if (++count > MAX_NESTING) throw NEEDS_ENGINE;
    }
    return false;
  }
  abridged(name) {
    this.colored(CYAN, `[${name} ...]`, name.length + 6);
  }

  /** One that is not inside of another. */
  whole(x, tag = tagOf(x, false)) {
    this.value(x, tag === "Global" ? "" : tag);
  }
  value(x, tag = tagOf(x, this.ignoresCustom)) {
    switch (tag) {
      case "string":
      case "String":
      case "RegExp":
        return this.string(x, tag);
      case "number":
      case "boolean":
      case "null": {
        const text = x === 0 && 1 / x < 0 ? "-0" : `${x}`;
        return this.colored(YELLOW, text, text.length);
      }
      case "undefined":
        return this.colored(DIM, tag, tag.length);
      case "bigint": {
        const digits = `${x}`;
        return this.colored(YELLOW, `${digits}n`, digits.length);
      }
      case "symbol": {
        const { description = "" } = x;
        return this.colored(BLUE, `Symbol(${description})`, description ? description.length + 8 : 6);
      }
      case "Accessor":
        return void (x.text && this.styled(CYAN, x.text));
      case "Error":
        return require("./printedErrors").printError(this, x);
      case "Proxy":
        return this.proxy(x);
    }
    if (typeof tag === "function") return this.custom(x, tag);
    if (this.isOpen(x)) return this.colored(CYAN, "[Circular]");
    const outer = this.open;
    this.open = { object: x, outer };
    this.object(x, tag);
    this.open = outer;
  }
  object(o, kind) {
    switch (kind) {
      case "Object":
      case "WeakRef":
      case "Array Iterator":
      case "RegExp String Iterator":
      case "Iterator Helper":
        return this.record(o);
      case "Array":
      case "Arguments":
        return this.array(o, kind === "Array");
      case "Function":
        return this.function(o);
      case "Class":
        return this.class(o);
      case "Map":
      case "Set":
      case "WeakMap":
      case "WeakSet":
        return this.collection(o, kind);
      case "Map keys":
      case "Map values":
      case "Map entries":
        return this.iterator(o, "MapIterator");
      case "Set keys":
      case "Set values":
      case "Set entries":
        return this.iterator(o, "SetIterator");
      case "Date":
        return this.date(o);
      case "Generator":
      case "AsyncGenerator":
      case "String Iterator":
        return this.json(o);
      case "Number":
      case "Boolean":
        return this.wrapper(o, kind);
      case "View":
        return this.view(o);
      case "ArrayBuffer":
      case "SharedArrayBuffer": {
        const size = $prelude.sizeOfBuffer(o);
        return this.numbers(kind, size, size && new Uint8Array(o));
      }
      case "Promise":
        return this.promise(o);
      case "Timer":
        return this.timer(o);
      case "Global":
        return this.styled(CYAN, "[Global Object]", 15);
      case "toJSON":
        return this.withQuotedKeys(o.toJSON());
      case "Native":
        if (require("./printedInterfaces").printInterface(this, o)) return;
    }
    if (!this.isReport) throw NEEDS_ENGINE;
    this.abridged("Object");
  }

  /** "%s" passes any value. */
  string(x, kind) {
    const text = `${x}`;
    this.width += text.length;
    if (kind === "RegExp") return this.colored(RED, text);
    if (!this.quotesStrings && kind !== "String") return this.add(text);
    if (this.quotesStrings && !text) return this.add('""');
    this.style(RESET + GREEN);
    if (!this.quotesStrings) this.add("[String: ");
    // A piece of a wide string is wide too, unless it is so short that JavaScriptCore copies it.
    (text.length > 2 ? $prelude.isStoredWide(text) : isWide(text)) ? this.json(x) : this.add(quote(text));
    if (!this.quotesStrings) this.add("]");
    this.style(RESET);
  }
  withQuotedKeys(json) {
    const { quotesKeys } = this;
    this.quotesKeys = true;
    this.value(json);
    this.quotesKeys = quotesKeys;
  }
  json(x) {
    const text = $prelude.stringify(x, null, this.indent) ?? "";
    this.add(text, text.length);
  }
  date(date) {
    const json = $prelude.stringify(date, null, this.indent) ?? "";
    const text = json.length > 2 ? json.slice(0, 36).slice(1, -1) : json;
    this.colored(MAGENTA, json === "null" ? "Invalid Date" : text, json.length);
  }
  wrapper(o, kind) {
    const name = classNameOf(o, kind);
    const text = name === kind ? `[${kind}: ${o}]` : `[${kind} (${name}): ${o}]`;
    this.colored(YELLOW, text, kind === "Number" && name !== kind ? text.length - 1 : text.length);
  }
  function(f) {
    const name = nameOf(f);
    const kind = nameOf($prelude.prototypeOf(f));
    this.styled(CYAN, `[${kind || "Function"}${name && name !== kind ? `: ${name}` : ""}]`);
  }
  class(C) {
    const name = nameOf(C);
    if ($prelude.pathOf(C)) {
      const text = CONSTRUCTORS[name];
      return this.styled(
        CYAN,
        text,
        text.length - (text.includes(" extends ") ? "[class  extends ]" : "[class ]").length,
      );
    }
    const parent = $prelude.prototypeOf(C);
    const kind = typeof parent === "function" && tagOf(parent, true);
    if (kind === "" || kind === "Proxy") throw NEEDS_ENGINE;
    const base = kind === "Class" ? nameOf(parent) : "";
    this.styled(CYAN, `[class ${name || "(anonymous)"}${base && ` extends ${base}`}]`, name.length + base.length);
  }
  proxy(proxy) {
    let target = proxy;
    while (target && $prelude.kindToPrint(target) === "Proxy") target = $prelude.targetOf(target);
    target ? this.whole(target) : this.colored(CYAN, "<Revoked Proxy>", 15);
  }
  custom(o, inspect) {
    const depth = this.maxDepth > this.depth ? this.maxDepth - this.depth : 0;
    const result = require("./printedCustom").callCustom(inspect, o, depth, this);
    if (isText(result)) this.add(`${result}`);
    else this.whole(result, tagOf(result, result === o));
  }
  promise(promise) {
    if (!this.isCompact && this.isFull()) this.newLine();
    this.add("Promise { ");
    this.colored(CYAN, ["<pending>", "<resolved>", "<rejected>"][$prelude.stateOfPromise(promise)[0]]);
    this.add(" }");
  }
  timer(timer) {
    const { 0: name, 1: number, 2: repeats } = $prelude.factsOfTimer(timer);
    const digits = `${number}`;
    this.colored(BLUE, name, name.length + 5 + digits.length + (repeats ? 8 + digits.length : 0));
    (this.add(" "), this.style(DIM), this.add("(#"));
    (this.styled(YELLOW, digits), this.styled(DIM, repeats ? ", repeats)" : ")"));
  }

  view(view) {
    const { 0: name, 1: length, 2: numbers = view } = $prelude.factsOfView(view);
    if (name === "Uint8Array" && this.showsBytesAsText && $sys.bytesAreText(view, false))
      return this.colored(GREEN, quote(Buffer.prototype.toString.call(view)));
    this.numbers(
      name === "Uint8Array" && $prelude.prototypeOf(view) === Buffer.prototype ? "Buffer" : name,
      length,
      numbers,
    );
  }
  numbers(name, length, numbers) {
    if (!length) return this.add(`${name}(0) []`);
    this.add(`${name}(${length}) [ `);
    const suffix = typeof numbers[0] === "bigint" ? "n" : "";
    for (let i = 0; i < length && i < MAX_NUMBERS; i++) {
      if (i) (this.comma(), this.add(" ", 1));
      this.colored(YELLOW, `${numbers[i]}${suffix}`);
    }
    if (length > MAX_NUMBERS) this.colored(DIM, `${suffix}, ... ${length - MAX_NUMBERS} more`);
    this.add(" ]");
  }

  array(list, hasProperties) {
    const { length } = list;
    if (length >>> 0 !== length) throw NEEDS_ENGINE;
    if (!length) return this.add("[]", 2);
    if (this.depth > this.maxDepth) return this.abridged("Array");
    const quotesStrings = this.enter();
    const hasFirst = $prelude.flagsOf(list, 0) >= 0;
    const first = hasFirst ? list[0] : undefined;
    const tag = tagOf(first, this.ignoresCustom);
    const isPrimitive = !$isObject(first) || isTextTag(tag) || tag === "Number" || tag === "Boolean";
    this.add("[", 2);
    let isBroken = length > 10 || !isPrimitive || this.isFull();
    if (this.isCompact || !(this.isSorted || isBroken)) this.add(" ", 2);
    else (this.resetWidth(), this.newLine(), this.width++);
    if (hasFirst) this.item(first, tag);

    /** Those before it have been printed. */
    let done = hasFirst ? 1 : 0;
    const find = elementFinder(list, length);
    for (let i = find(1), count = 1; i < length; i = find(done), count++) {
      if (count === MAX_ITEMS) {
        this.comma();
        this.isCompact ? this.add(" ", 1) : (this.newLine(), (this.width = 0));
        this.colored(DIM, `... ${length - i} more items`, 16);
        if (done === i) done = length;
        break;
      }
      if (done < i && this.holes(done, i)) isBroken = true;
      if (this.nextItem()) isBroken = true;
      this.item(list[i]);
      done = i + 1;
    }
    if (done < length && this.holes(done, length)) isBroken = true;
    if (hasProperties) eachAddedProperty(list, new Properties(this, list, false));

    this.leave(quotesStrings);
    if (this.isCompact || !(this.isSorted || isBroken || this.isFull())) return this.add(" ]", 2);
    (this.resetWidth(), this.newLine(), this.add("]", 1));
  }
  item(x, tag) {
    this.value(x, tag);
    if (this.hasColors && isText(x)) this.add(RESET);
  }
  /** These two return whether they have begun a line. */
  nextItem() {
    this.comma();
    const breaks = !this.isCompact && (this.isSorted || this.isFull());
    return (breaks ? this.newLine() : this.add(" ", 1), breaks);
  }
  holes(from, to) {
    const breaks = from > 0 && this.nextItem();
    const text = to - from === 1 ? "empty item" : `${to - from} x empty items`;
    return (this.colored(DIM, text, text.length), breaks);
  }

  collection(o, name) {
    const size = $optionOf(o, "size") ?? 0;
    if (typeof size !== "number" || (size | 0) !== size) throw NEEDS_ENGINE;
    if (!size) return this.add(`${name} {}`);
    if (this.depth > this.maxDepth) return this.abridged(name);
    this.add(`${name}(${size}) {${this.isCompact ? " " : "\n"}`);
    const quotesStrings = this.enter();
    let count = 0;
    for (const entry of o) {
      if (!this.isCompact) this.margin();
      else if (count++) (this.comma(), this.add(" "));
      if (name === "Set" || name === "WeakSet") this.value(entry);
      else if (!$isObject(entry)) throw NEEDS_ENGINE;
      else (this.value(entry[0]), this.add(": "), this.value(entry[1]));
      if (!this.isCompact) (this.comma(), this.add("\n"));
    }
    this.leave(quotesStrings);
    if (!this.isCompact) this.margin();
    this.add(count ? " }" : "}");
  }
  /** Bun uses up the iterators that it prints. That has to wait until the engine is known not to need them. */
  finish() {
    for (let i = 0; i < this.iterators.length; i++) for (const _ of this.iterators[i]);
  }
  iterator(iterator, name) {
    if (this.depth > this.maxDepth) return this.abridged(name);
    const rest = this.iterators.includes(iterator) ? [] : $prelude.restOf(iterator);
    this.iterators.push(iterator);
    this.add(`${name} { `);
    const quotesStrings = this.enter();
    for (let i = 0; i < rest.length; i++) {
      if (!this.isCompact) this.newLine();
      else if (i) (this.comma(), this.add(" "));
      this.value(rest[i]);
      if (!this.isCompact) this.comma();
    }
    this.leave(quotesStrings);
    if (rest.length) this.add(!this.isCompact ? "\n" : name === "MapIterator" ? " " : "");
    if (!this.isCompact) this.margin();
    this.add("}");
  }

  record(o) {
    const properties = new Properties(this, o, true);
    if (this.depth > this.maxDepth) {
      if (!this.isCompact && this.isFull()) this.newLine();
      return this.colored(CYAN, `[${nameOf(o) || "Object"} ...]`);
    }
    const { quotesStrings } = this;
    this.quotesStrings = true;
    (this.isSorted ? eachPropertyInOrder : eachProperty)(o, properties);
    properties.end();
    this.quotesStrings = quotesStrings;
  }
  key(key) {
    if (typeof key === "symbol") {
      const { description = "" } = key;
      this.colored(DIM, "[");
      (this.styled(BLUE, `Symbol(${description})`, description.length + 12), this.styled(DIM, "]:"));
    } else if (!this.quotesKeys && isIdentifier(key)) {
      (this.style(RESET), this.add(key, key.length + 1), this.styled(DIM, ":"));
    } else (this.colored(GREEN, isWide(key) ? `"${key}"` : quote(key), key.length + 2), this.styled(DIM, ":"));
    this.add(" ");
  }
}

/** The properties of an object, or those that follow the elements of an array. */
class Properties {
  constructor(printer, object, isEmpty) {
    this.printer = printer;
    this.object = object;
    this.isEmpty = isEmpty;
    this.isBroken = !printer.isCompact && printer.isFull();
  }
  label() {
    const name = classNameOf(this.object, "Object");
    return name !== "Object" ? `${name} ` : $prelude.prototypeOf(this.object) ? "" : "[Object: null prototype] ";
  }
  add(key, value, tag = tagOf(value, this.printer.ignoresCustom)) {
    const { printer } = this;
    if (this.isEmpty) {
      printer.add(`${this.label()}{`);
      printer.width = 2 * printer.indent++ + 1;
      printer.depth++;
      this.isEmpty = false;
      (this.isBroken = !printer.isCompact) ? printer.newLine() : printer.add(" ");
    } else {
      printer.comma();
      if (printer.isCompact || !(this.isBroken || printer.isFull())) printer.add(" ", 1);
      else (printer.newLine(), printer.resetWidth());
    }
    printer.key(key);
    if (printer.hasColors && isText(value)) printer.add(RESET + GREEN);
    printer.item(value, tag);
  }
  addAccessor(key, get, set) {
    this.add(key, { text: get && set ? "[Getter/Setter]" : get ? "[Getter]" : set ? "[Setter]" : "" }, "Accessor");
  }
  end() {
    const { printer } = this;
    if (this.isEmpty) return printer.add(`${this.label()}{}`);
    printer.depth--;
    if (!this.isBroken) return printer.add(" }", 2);
    (printer.indent--, printer.comma(), printer.newLine(), printer.add("}", 1));
  }
}

module.exports = {
  ...{ Printer, Properties, NEEDS_ENGINE, MAX_DEPTH, CUSTOM, tagOf, isText, isTextTag, isWide, quote },
  ...{ RESET, BOLD, DIM, RED, GREEN, YELLOW, BLUE, CYAN },
};
