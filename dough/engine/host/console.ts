"use dough";
// From jsc/ConsoleObject.rs and bindings/ConsoleObject.cpp
import { fixed, isInt32, TextBuilder, utf8Length } from "dough";
import { hasColors, pretty, RESET } from "../../bun/text/colors.ts";
import { stringify } from "../builtins/json.ts";
import { registeredSymbol } from "../builtins/symbol.ts";
import { toWellFormed } from "../builtins/string.ts";
import * as E from "../index.ts";
import { Args, JSObject, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin } from "./builtins.ts";
import { hooks, publishedFrom } from "./diagnostics.ts";
import { Level, Printer, RED, symPrintAs, Tag, webPrototypes } from "./inspect.ts";
import { formatMessage, framesOf, printErrorLike, printException, printFrames } from "./inspect-errors.ts";
import { Table } from "./inspect-more.ts";
import { expose, optionOf, typeError } from "./system.ts";
import { eachGlobal, former } from "./renewal.ts";

const enum Method {
  Log,
  Info,
  Debug,
  Warn,
  Error,
}

const DEEPEST = 65535;
const MOST_VALUES = 255;
export const consoles = { depth: 2 as number, hasPrintedFailure: false };
let indent = 0;
const CHANNELS = ["console.log", "console.info", "console.debug", "console.warn", "console.error"];

export const printing = { before: (): void => {} };

function write(fd: int, text: string): void {
  printing.before();
  if (fd === 1) process.stdout.write(text);
  else process.stderr.write(text);
}

function wholeText(v: JS): string {
  const n = v instanceof E.JSSymbol ? NaN : E.toNumber(v);
  if (!Number.isFinite(n)) return "NaN";
  let size = Math.abs(n);
  if (size >= 1e21) while (size >= 10) size /= 10;
  else if (size > 0 && size < 1e-6) while (size < 1) size *= 10;
  if (size >= 9223372036854775807) return (n < 0 ? "-" : "") + "9223372036854775807";
  const whole = E.bigFromNumber(Math.floor(size)).toString(10);
  return n < 0 && whole !== "0" ? "-" + whole : whole;
}

/** Replaces `%s` and the like, from `first` on. The number of values that are used up by then. */
function substitute(p: Printer, format: string, values: JS[], first: int): int {
  let next = first;
  let done = 0;
  p.column += utf8Length(format);
  for (let i = format.indexOf("%"); i >= 0 && i + 1 < format.length && next < values.length; i = format.indexOf("%", i + 1)) {
    const c = format[++i];
    if (!"sdifjoOc%".includes(c)) continue;
    p.out.addPart(format, done, c === "%" ? i : i - 1);
    done = i + 1;
    if (c === "%") {
      i++;
      continue;
    }
    const v = values[next++];
    if (c === "s") p.string(E.toStr(v), v);
    else if (c === "d" || c === "i") p.add(isInt32(v) ? String(v) : wholeText(v));
    else if (c === "f") p.add(String(v instanceof E.JSSymbol ? NaN : E.toNumber(v)));
    else if (c === "j") p.add(E.toStr(stringify(v, undefined, undefined) ?? ""));
    else if (c !== "c") p.value(v);
  }
  p.out.addPart(format, done, format.length);
  return next;
}

/** `format2` */
function format(p: Printer, values: JS[], isError: boolean): void {
  p.writeIndent();
  const isRed = isError && p.hasColors && (values.length > 1 || p.tagOf(values[0], false, false) === Tag.String);
  if (isRed) p.out.add(RED);
  for (let i = 0; i < values.length; ) {
    if (i > 0) p.out.add(" ");
    const v = values[i++];
    const tag = p.tagOf(v, false, false);
    if (tag === Tag.String && i < values.length) i = substitute(p, E.toStr(v), values, i);
    else p.as(tag, v);
  }
  if (isRed) p.out.add(RESET);
}

function newPrinter(method: Method, deepest: number, isColored: boolean): Printer {
  const p = new Printer(indent, deepest, false);
  p.quotesStrings = false;
  p.hasColors = isColored;
  p.level = method === Method.Error ? Level.Full : method === Method.Warn ? Level.Warn : Level.Normal;
  return p;
}

/** What there is when something throws is written too. */
function show(fd: int, p: Printer, fill: () => void): JS {
  try {
    fill();
    p.out.add("\n");
  } finally {
    write(fd, p.out.finish());
  }
  return undefined;
}

function printValues(method: Method, values: JS[], fd: 1 | 2 = method >= Method.Warn ? 2 : 1): JS {
  const p = newPrinter(method, consoles.depth, hasColors(fd));
  return show(fd, p, () => format(p, values, method === Method.Error));
}

const valuesOf = (args: Args): JS[] => args.toArray().slice(0, MOST_VALUES);

/** What is to be printed instead, or null */
function publish(method: Method, values: JS[], name: JS, callee: JS = undefined): JS[] | null {
  return hooks.size === 0 ? null : publishedFrom(CHANNELS[method], values.slice(), name, callee);
}

function print(method: Method, args: Args): JS {
  const first = args.at(0);
  const fd = method >= Method.Warn ? 2 : 1;
  if (args.length === 1 && typeof first === "string" && indent === 0 && hooks.size === 0 && !hasColors(fd)) {
    if (first.length < 8192) return void write(fd, E.concat(first, "\n"));
    write(fd, first);
    return void write(fd, "\n");
  }
  const given = valuesOf(args);
  const values = publish(method, given, undefined) ?? given;
  return values.length === 0 ? void write(1, "\n") : printValues(method, values);
}

export const logValue = (value: JS): void => void printValues(Method.Log, [value]);

export function textOfThrown(thrown: JS, isColored = false, from: E.Trace | null = null): string {
  const p = new Printer(0, 8, false);
  p.quotesStrings = false;
  p.hasColors = isColored;
  E.attempt(
    () => (from === null ? printErrorLike(p, thrown, true) : printException(p, thrown, from)),
    () => {},
  );
  return p.out.finish();
}

export function printThrown(thrown: JS, from: E.Trace | null = E.traceOfThrow(thrown)): void {
  const text = textOfThrown(thrown, hasColors(2), from);
  E.lessons.fail(text);
  write(2, text);
}

function label(v: JS): string {
  return v === undefined ? "default" : E.toStr(v);
}

function elapsed(ms: number): string {
  const text = ms >= 1500.5 ? (ms / 1000).toFixed(2) + "s" : ms.toFixed(2) + "ms";
  return hasColors(2) ? pretty("<r><d>[<b>" + text + "<r><d>]<r>", true) : "[" + text + "]";
}

const counts = new Map<string, int>();
const clocks = new Map<string, number>();
let writer: JS = undefined;
eachGlobal<JS>(it => former(writer, (writer = it)), () => undefined);

function showClock(name: string, rest: JS[]): JS {
  const since = clocks.get(name);
  if (since === undefined) return undefined;
  const ms = Math.trunc((performance.now() - since) * 1000) / 1000;
  if (hooks.size === 0 && rest.length === 0) return void write(2, elapsed(ms) + (name === "" ? "" : " " + name) + "\n");
  const instead = publish(Method.Log, [name, ms, ...rest], "time");
  if (instead !== null) return printValues(Method.Log, instead, 2);
  const p = newPrinter(Method.Error, consoles.depth, hasColors(2));
  p.indent = 0;
  p.out.add(elapsed(ms) + (name === "" ? "" : " " + name));
  return show(2, p, () => {
    for (const v of rest) {
      p.out.add(" ");
      p.value(v);
    }
  });
}

function dir(args: Args): JS {
  const options = args.at(1);
  const depth = optionOf(options, "depth");
  const colors = optionOf(options, "colors");
  let deepest = consoles.depth;
  if (typeof depth === "number") deepest = Math.min(Math.max(Math.trunc(depth) || 0, 0), 2147483647) & DEEPEST;
  else if (depth instanceof E.JSBigInt) deepest = Math.min(Math.max(Number(depth.toString(10)), 0), DEEPEST);
  else if (depth === null) deepest = DEEPEST;
  const p = newPrinter(Method.Log, deepest, typeof colors === "boolean" ? colors : hasColors(1));
  return args.length === 0 ? undefined : show(1, p, () => format(p, [args.at(0)], false));
}

function table(args: Args): JS {
  const data = args.at(0);
  const properties = args.at(1);
  if (args.length === 0) return undefined;
  if (properties !== undefined && !(properties instanceof E.JSArray)) E.throwType('The "properties" argument must be an instance of Array.');
  if (!(data instanceof JSObject)) return printValues(Method.Log, publish(Method.Log, [data], "table") ?? valuesOf(args));
  const made = new Table(data, properties ?? null, hasColors(1));
  made.indent = indent;
  const text = made.text();
  const instead = publish(Method.Log, [text.slice(0, -1)], "table");
  return instead === null ? void write(1, text) : printValues(Method.Log, instead);
}

function trace(args: Args, callee: JS): JS {
  const given = valuesOf(args);
  const instead = publish(Method.Error, given, "trace", callee);
  if (instead !== null) return printValues(Method.Log, instead);
  if (given.length > 0) printValues(Method.Log, given);
  const out = new TextBuilder();
  printFrames(out, framesOf(E.captureTrace(undefined)), hasColors(2));
  return void write(1, out.finish());
}

function assert(args: Args): JS {
  if (E.toBoolean(args.at(0))) return undefined;
  const given = valuesOf(args.from(1));
  const values = publish(Method.Warn, given, "assert") ?? given;
  return values.length > 0 ? printValues(Method.Error, values) : void write(2, pretty("<r><red>Assertion failed<r>\n", hasColors(2)));
}

function count(name: string): JS {
  const n = (counts.get(name) ?? 0) + 1;
  counts.set(name, n);
  if (hooks.size === 0 && !hasColors(1)) return void write(1, name + ": " + n + "\n");
  const instead = publish(Method.Log, [name, n], "count");
  if (instead !== null) return printValues(Method.Log, instead);
  return void write(1, pretty("<r>", hasColors(1)) + name + pretty("<d>: <r><yellow>" + n + "<r>\n", hasColors(1)));
}

function group(args: Args): JS {
  try {
    return args.length > 0 ? print(Method.Log, args) : undefined;
  } finally {
    indent++;
  }
}

/** It looks like a value. */
function later(on: E.GlobalObject, name: Atom, flags: u8, get: Own<() => JS>): void {
  const settle = (v: JS): JS => {
    on.settle(name, E.dataDesc(v, flags));
    return v;
  };
  const both = new E.Deferred(E.newNative(name, 0, () => settle(get())), E.newNative(name, 1, (self, args) => void settle(args.at(0))));
  if (E.imaging.isOn) E.patient.add(both.getter);
  on.append(name, both, (flags & ~P.Writable) | P.Accessor);
}

export function newConsole(): JSObject {
  const c = new E.GlobalObject(E.rootShape(E.newProto(realm.objectProto)));
  if (realm.isFurther) c.makeRoomFor(32);
  const nothing = (names: string): void => {
    for (const name of names.split(" ")) expose(c, E.keyOfString(name) as Atom, 0, () => undefined);
  };
  expose(c, "debug", 0, (self, args) => print(Method.Debug, args));
  expose(c, "error", 0, (self, args) => print(Method.Error, args));
  expose(c, "log", 0, (self, args) => print(Method.Log, args));
  expose(c, "info", 0, (self, args) => print(Method.Info, args));
  expose(c, "warn", 0, (self, args) => print(Method.Warn, args));
  expose(c, "clear", 0, () => {
    if (hasColors(2) || hasColors(1)) write(hasColors(2) ? 2 : 1, "\x1b[2J\x1b[3J\x1b[H");
    return undefined;
  });
  expose(c, "dir", 0, (self, args) => dir(args));
  expose(c, "dirxml", 0, (self, args) => (args.length === 0 ? undefined : print(Method.Log, args)));
  expose(c, "table", 0, (self, args) => table(args));
  expose(c, "trace", 0, (self, args) => trace(args, c.getProp("trace")));
  expose(c, "assert", 0, (self, args) => assert(args));
  expose(c, "count", 0, (self, args) => count(label(args.at(0))));
  expose(c, "countReset", 0, (self, args) => void counts.delete(label(args.at(0))));
  nothing("profile profileEnd");
  expose(c, "time", 0, (self, args) => {
    const name = label(args.at(0));
    return clocks.has(name) ? undefined : void clocks.set(name, performance.now());
  });
  expose(c, "timeLog", 0, (self, args) => showClock(label(args.at(0)), valuesOf(args.from(1))));
  expose(c, "timeEnd", 0, (self, args) => {
    const name = label(args.at(0));
    showClock(name, []);
    return void clocks.delete(name);
  });
  nothing("timeStamp");
  expose(c, "takeHeapSnapshot", 0, () => printValues(Method.Debug, [E.invoke0(builtin("bun"), "generateHeapSnapshot")]));
  expose(c, "group", 0, (self, args) => group(args));
  expose(c, "groupCollapsed", 0, (self, args) => group(args));
  expose(c, "groupEnd", 0, () => void (indent = Math.max(indent - 1, 0)));
  nothing("record recordEnd screenshot");
  c.append("write", E.newNative("", 1, (self, args) => E.forward((writer ??= E.getV(builtin("internal/stdio"), "write")), self, args)), P.All);
  later(c, "Console", P.All, () => builtin("internal/console"));
  later(c, "_stdout", P.Hidden, () => E.getV(builtin("process"), "stdout"));
  later(c, "_stderr", P.Hidden, () => E.getV(builtin("process"), "stderr"));
  E.tag(c, "console");
  const lines = E.newNative("[Symbol.asyncIterator]", 0, self => E.call0(E.getV(builtin("internal/stdio"), "lines"), self));
  c.append(E.symAsyncIterator, lines, P.All);
  return c;
}

export function onOneLine(v: JS): string {
  const p = new Printer(0, DEEPEST, true);
  p.value(v);
  return p.out.finish();
}

function depthOf(depth: number): number {
  if (depth === Infinity || depth === -Infinity) return DEEPEST;
  if (Math.trunc(depth) !== depth) throw typeError("expected depth to be an integer, got " + depth);
  if (depth < 0) throw typeError("expected depth to be greater than or equal to 0, got " + depth);
  return Math.min(depth, DEEPEST);
}

function applyOptions(p: Printer, options: JSObject): void {
  const depth = optionOf(options, "depth");
  const flag = (name: Atom, otherwise: boolean): boolean => {
    const v = optionOf(options, name);
    return v === undefined ? otherwise : E.toBoolean(v);
  };
  p.hasColors = flag("colors", false);
  p.isOrdered = flag("sorted", false);
  p.oneLine = flag("compact", p.oneLine);
  if (typeof depth === "number") p.deepest = depthOf(depth);
}

function inspect(args: Args): JS {
  if (args.length === 0) return "";
  const p = new Printer(0, 8, false);
  const options = args.at(1);
  if (options instanceof JSObject) applyOptions(p, options);
  else p.hasColors = E.toBoolean(args.at(2));
  if (typeof options === "number") p.deepest = depthOf(options);
  p.value(args.at(0));
  return toWellFormed(p.out.finish());
}

function inspectTable(args: Args): JS {
  const data = args.at(0);
  if (!(data instanceof JSObject)) return "";
  const second = args.at(1);
  const options = second instanceof E.JSArray ? args.at(2) : second;
  const how = new Printer(0, 5, true);
  if (options instanceof JSObject) applyOptions(how, options);
  const made = new Table(data, second instanceof E.JSArray ? second : null, how.hasColors);
  made.depth = 0 + (Math.min(how.deepest, 5) as int);
  made.isOrdered = how.isOrdered;
  made.oneLine = how.oneLine;
  return toWellFormed(made.text());
}

export function exposeInspection(binding: JSObject): void {
  expose(binding, "inspectOnOneLine", 1, (self, args) => onOneLine(args.at(0)));
  expose(binding, "newInspect", 0, () => {
    const made = E.newNative("inspect", 2, (self, args) => inspect(args));
    made.materialize();
    made.append("custom", registeredSymbol("nodejs.util.inspect.custom"), P.All);
    expose(made, "table", 3, (self, args) => inspectTable(args));
    return made;
  });
  expose(binding, "formatMessage", 4, (self, args) => formatMessage(E.toStr(args.at(0)), E.toStr(args.at(1)), args.at(2), args.at(3) === true));
  expose(binding, "hasColors", 1, (self, args) => hasColors(args.at(0) === 1 ? 1 : 2));
  binding.append("printAs", symPrintAs, P.All);
  expose(binding, "showValues", 1, (self, args) => void webPrototypes.add(E.toObject(args.at(0))));
  expose(binding, "printThrown", 1, (self, args) => void printThrown(args.at(0)));
}
