"use dough";
// From print_errorlike_object of jsc/VirtualMachine.rs, ZigException.cpp and ZigStackFrame.rs
import { EMPTY, getenv, Narrow, stackGuard, TextBuilder, unitsOf } from "dough";
import { isGithubAction, isSet, pretty } from "../../bun/text/colors.ts";
import { highlighted } from "../../bun/text/highlight.ts";
import { stringWidth } from "../../bun/text/width.ts";
import * as E from "../index.ts";
import { ErrorObject, JSObject, JSSymbol, O, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { DOMExceptionObject } from "../web/dom-exception.ts";
import { isOnlyCompiled } from "./compiled.ts";
import { CYAN, Level, Printer, quoted } from "./inspect.ts";
import { dataOf, isNative, ownFormat, textOfKey } from "./inspect-names.ts";
import { Thrown } from "./printable.ts";
import { withGlobal } from "./renewal.ts";
import { readText } from "./resolve.ts";

const enum Kind {
  None,
  Eval,
  Function,
  Constructor,
}

const MOST_FRAMES = 32;
const LINES = 6;

export class Frame {
  name = "";
  kind = Kind.None;
  isAsync = false;
  /** Its file has the text that the place is in. */
  isInFile = false;
  source: E.Source | null = null;

  constructor(
    readonly url: string,
    /** From 1, or less if it is not known */
    public line: int,
    public column: int,
  ) {}

  get isBuiltin(): boolean {
    return this.url.startsWith("bun:") || this.url.startsWith("node:") || this.url.startsWith("internal:");
  }

  get hasPlace(): boolean {
    return this.line > 0 || this.column > 0;
  }

  nameText(hasColors: boolean): string {
    const tinted = (tags: string, text: string): string => pretty(tags, hasColors) + text + pretty("<r>", hasColors);
    if (this.kind === Kind.Eval) return tinted("<r><d>", "eval") + (this.name === "" ? "" : " " + tinted("<r><b><i>", this.name));
    if (this.kind === Kind.Constructor) return "new " + this.name;
    if (this.kind === Kind.None) return this.name;
    return tinted(this.name === "" ? "<r><d>" : "<r><b><i>", (this.isAsync ? "async " : "") + (this.name || "<anonymous>"));
  }

  placeText(root: string, hasColors: boolean): string {
    const { url, line, column } = this;
    if (!hasColors) return url + (url !== "" && this.hasPlace ? ":" : "") + (line < 1 ? "" : column < 1 ? line : line + ":" + column);
    const isBelow = this.isInFile && root.length > 1 && url.startsWith(root);
    const rest = url.slice(url.startsWith("/", root.length) ? root.length + 1 : root.length);
    const path = isBelow ? "\x1b[2m" + root + "/" + CYAN + rest : url;
    const numbers = line < 1 ? "" : column < 1 ? "<yellow>" + line + "<r>" : "<yellow>" + line + "<r><d>:<yellow>" + column + "<r>";
    return CYAN + path + pretty((url !== "" && this.hasPlace ? "<r><d>:<r>" : "<r>") + numbers, true);
  }
}

export function framesOf(trace: E.Trace): Frame[] {
  const frames: Frame[] = [];
  for (let i = 0; i < trace.length && frames.length < MOST_FRAMES; i++) {
    const site = trace.at(i);
    const { source, isEval, isProgram } = site.fn.code;
    const isScript = site.columnInBun(23) > 0;
    if (source.isNative && !(isScript && source.isPlace)) continue;
    const place = isScript ? new E.Location("", 1, site.columnInBun(23)) : E.placeOf(source, site.start);
    const frame = new Frame(place.path, place.line, place.column);
    if (!isScript) frame.source = source;
    frame.isInFile = place.path.startsWith("/");
    frame.isAsync = site.isAsync;
    frame.kind = isEval ? Kind.Eval : isProgram ? Kind.None : site.isConstruction ? Kind.Constructor : Kind.Function;
    if (frame.kind > Kind.Eval) frame.name = site.name;
    frames.push(frame);
  }
  return frames;
}

/** Less than 0 if it does not begin with digits */
function leadingNumber(s: string): int {
  let n = -1;
  for (let i = 0; i < s.length && i < 9 && (s.charCodeAt(i) ^ 48) < 10; i++) n = Math.max(n, 0) * 10 + (s.charCodeAt(i) ^ 48);
  return n;
}

function frameAt(place: string): Frame {
  const last = place.lastIndexOf(":");
  if (last < 0) return new Frame(place, 1, 1);
  const before = last === 0 ? -1 : place.lastIndexOf(":", last - 1);
  const second = leadingNumber(place.slice(last + 1));
  const first = before < 0 ? -1 : leadingNumber(place.slice(before + 1, last));
  if (first >= 0) return new Frame(place.slice(0, before), first, second < 0 ? 1 : second);
  return second < 0 ? new Frame(place, 1, 1) : new Frame(place.slice(0, last), second, 1);
}

function framesIn(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (let at = stack.indexOf("\n    at "); at >= 0 && frames.length < MOST_FRAMES; at = stack.indexOf("\n    at ", at + 8)) {
    const end = stack.indexOf("\n", at + 8);
    const line = stack.slice(at + 8, end < 0 ? stack.length : end);
    const open = line.endsWith(")") ? line.indexOf(" (") : -1;
    if (open < 0 && line !== "unknown") break;
    const frame = frameAt(open < 0 ? line : line.slice(open + 2, -1));
    frame.isInFile = true;
    frames.push(frame);
    let name = line.slice(0, Math.max(open, 0));
    if (open < 0 || name === "global code") continue;
    frame.kind = Kind.Function;
    frame.isAsync = name.startsWith("async ");
    if (frame.isAsync) name = name.slice(6);
    if (name.startsWith("new ")) frame.kind = Kind.Constructor;
    if (name.startsWith("new ")) name = name.slice(4);
    frame.name = name === "<anonymous>" ? "" : name;
  }
  return frames;
}

function quietly(get: () => JS): JS {
  return E.attempt<JS>(get, () => undefined);
}

function quietText(v: JS): string {
  const text = quietly(() => E.toStr(v));
  return typeof text === "string" ? text : "";
}

function withoutNewLines(line: string): string {
  let from = 0;
  let to: int = line.length;
  while (from < to && line[from] === "\n") from++;
  while (to > from && "\t ".includes(line[to - 1])) to--;
  return line.slice(from, to);
}

/** How what stands for a Dough module begins */
const STUB = "import { enter as $$enter }";

class Exception {
  name = "";
  message = "";
  frames: Frame[] = [];
  /** They end with the one that `line` is the number of. */
  lines: string[] = [];
  line = 0;

  constructor(v: JS, from: E.Trace | null) {
    if (from !== null) this.frames = framesOf(from);
    const hasFrames = this.frames.length > 0;
    if (isError(v)) this.takeFromError(v, hasFrames);
    if (isError(v) && !hasFrames) return;
    if (v instanceof JSObject) this.takeFromObject(v);
    else this.message = v instanceof JSSymbol ? (v.description ?? "") : quietText(v);
  }

  private takeFromError(e: ErrorObject, hasFrames: boolean): void {
    const isLive = !hasFrames && (e.flags & O.Virtual) !== 0 && e.trace !== null && e.trace.length > 0;
    if (isLive) this.frames = framesOf(e.trace!);
    const message = e.shape.proto === realm.syntaxErrorProto ? dataOf(e, "message") : E.attempt<JS>(() => e.getProp("message"), () => "");
    this.message = message === undefined && !e.hasOwn("message") ? "" : quietText(message);
    const name = isNative(dataOf(e, "constructor")) ? dataOf(e, "name") : E.attempt<JS>(() => E.nameNearby(e), () => undefined);
    this.name = name === undefined || name instanceof JSObject ? "Error" : quietText(name);
    if (isLive || hasFrames) return;
    const stack = quietly(() => e.getProp("stack"));
    if (stack === e) return;
    if (typeof stack === "string") this.frames = framesIn(stack);
    const url = dataOf(e, "sourceURL");
    if (this.frames.length > 0 || typeof url !== "string") return;
    const line = dataOf(e, "line");
    const column = dataOf(e, "column");
    const frame = new Frame(url, typeof line === "number" ? line | 0 : 0, typeof column === "number" ? column | 0 : 0);
    frame.isInFile = e.has("originalLine");
    frame.source = e.trace?.sourceAt(url) ?? null;
    this.frames = [frame];
    const text = dataOf(e, "lineText");
    if (typeof line !== "number" || typeof text !== "string") return;
    this.lines = [text];
    this.line = line | 0;
  }

  private takeFromObject(o: JSObject): void {
    const name = quietly(() => o.getProp("name"));
    const message = quietly(() => o.getProp("message"));
    if (typeof name === "string") this.name = name;
    if (typeof message === "string") this.message = message;
    if (this.frames.length > 0) return;
    const url = quietly(() => o.getProp("sourceURL"));
    const line = quietly(() => o.getProp("line"));
    const original = typeof line === "number" ? quietly(() => o.getProp("originalLine")) : undefined;
    if (typeof url !== "string" && typeof line !== "number") return;
    const number = typeof original === "number" ? original : typeof line === "number" ? line : 0;
    this.frames = [new Frame(typeof url === "string" ? url : "", number | 0, 0)];
  }

  private takeLines(text: string, line: int): void {
    const found: string[] = [];
    let start = 0;
    for (let n = 1; n <= line && start <= text.length; n++) {
      const next = text.indexOf("\n", start);
      const end = next < 0 ? text.length : next;
      if (n > line - LINES) found.push(text.slice(start, n > 1 && next > start && text[end - 1] === "\r" ? end - 1 : end));
      start = end + 1;
    }
    if (found.length === 0) return;
    this.lines = found.slice();
    this.line = line;
  }

  /** Bun passes over the line before, and is off by one from there. */
  private takeLinesAsWritten(text: string, line: int, shown: int): void {
    let start = 0;
    for (let n = 1; n < line && start >= 0; n++) start = text.indexOf("\n", n === 1 ? 0 : start + 1);
    if (start < 0) return;
    const end = text.indexOf("\n", line > 1 ? start + 1 : 0);
    const found = [text.slice(start, end < 0 ? text.length : end)];
    const before = (at: int): int => (at > 0 ? Math.max(text.lastIndexOf("\n", at), 0) : 0);
    for (let last = before(start - 1) - 1; last > 0 && found.length < LINES; last = before(last) - 1) found.unshift(text.slice(before(last), last + 1));
    this.lines = found.slice();
    this.line = shown;
  }

  findLines(): void {
    const isUnknown = (url: string): boolean => ["", "native", "unknown", "[unknown]"].includes(url) || url.startsWith("[source:");
    const top = this.frames.find(f => !f.isBuiltin && !isUnknown(f.url));
    if (top === undefined || top.line < 1 || top.url === "[repl]" || isOnlyCompiled(top.url)) return;
    const isStub = top.source?.slice(0, STUB.length) === STUB, source = isStub ? null : top.source;
    if (isStub && top.source!.text.split("\n").at(top.line - 1)?.includes("$$enter(") === true) return;
    const text = source !== null ? E.textAt(source, top.url) : top.isInFile ? (E.host.textOf(top.url) ?? readText(top.url)) : null;
    if (source?.isAsWritten === true && source.original === null) {
      if (top === this.frames[0]) this.takeLinesAsWritten(source.text.slice(source.head < 0 ? 0 : 1), top.line - source.linesBefore, top.line);
    } else if (text !== null && (top.isInFile || top === this.frames[0])) this.takeLines(text.startsWith("﻿") ? text.slice(1) : text, top.line);
  }
}

/** Of each error that is printed: the name, the message, and for each frame the file, the line, the column, the name and the kind of code, the lines, the number of the last */
export const witness = { seen: null as JS[] | null, messages: null as JS[] | null, hear: undefined as JS, inspector: undefined as JS };

function testify(x: Exception): void {
  if (witness.seen === null && witness.inspector === undefined) return;
  const frames = x.frames.map<JS>(f => E.arrayOf([f.url, f.line, f.column, f.name, [2, 1, 3, 6][f.kind]]));
  const said = E.arrayOf([x.name, x.message, E.arrayOf(frames), E.arrayOf(x.lines.map<JS>(line => line)), x.line]);
  witness.seen?.push(said);
  if (witness.inspector !== undefined) E.call1(witness.inspector, undefined, said);
  if (witness.hear !== undefined) E.call1(witness.hear, undefined, said);
}

export function isError(v: JS): v is ErrorObject {
  return v instanceof ErrorObject && !(v instanceof DOMExceptionObject);
}

export function printFrames(out: TextBuilder, frames: Frame[], hasColors: boolean): void {
  const root = hasColors ? process.cwd() : "";
  for (const frame of frames) {
    if (frame.url === "" && frame.name === "") continue;
    const name = frame.nameText(hasColors);
    const hasName = frame.nameText(false) !== "";
    out.add(pretty("<r>      <d>at <r>", hasColors));
    if (hasName && frame.hasPlace) out.add(name + pretty("<d> (<r>", hasColors) + frame.placeText(root, hasColors) + pretty("<d>)<r>", hasColors));
    else out.add((hasName ? name : frame.placeText(root, hasColors)) + (frame.hasPlace ? "" : pretty("<d>", hasColors)));
    out.add("\n");
  }
}

function label(p: Printer, name: string, colon: string): void {
  p.pretty(p.level === Level.Normal ? "<r>" : p.level === Level.Warn ? "<r><yellow>" : "<r><red>");
  p.out.add(name || (p.level === Level.Warn ? "warn" : "error"));
  p.pretty(colon);
}

function printNameAndMessage(p: Printer, name: string, message: string, code: string | null): void {
  if (message === "") {
    label(p, name, name === "" ? "<r>" : "<r><d>:<r> ");
    return p.out.add("\n");
  }
  const hasCode = name === "Error" && code !== null && message.length > code.length + 3 && message.startsWith(code + ": ");
  label(p, hasCode ? code! : name === "Error" ? "" : name, "<r><d>:<r> ");
  p.tinted("\x1b[1m", hasCode ? message.slice(code!.length + 2) : message);
  p.out.add("\n");
}

function printLine(p: Printer, number: string, line: string, width: int = 0): void {
  p.out.add(" ".repeat(Math.max(width - number.length, 0)));
  p.pretty((number === "-" && line.length <= 1024 ? "<r><d>" : "<r><b>") + number + " |<r> ");
  p.out.add(highlighted(line.slice(0, 1024), p.hasColors));
  if (line.length > 1024 && p.hasColors) p.pretty("<r><d> | ... truncated <r>");
  p.out.add("\n");
}

function printLines(p: Printer, x: Exception): void {
  const count = x.lines.length;
  if (count === 0) return;
  const width = String(x.line).length;
  for (let i = 0; i + 1 < count; i++) printLine(p, String(x.line - count + 1 + i), withoutNewLines(x.lines[i]), width);
  const last = withoutNewLines(x.lines[count - 1]);
  if (count === 1 && x.lines[0] === "") return;
  const top = x.frames.find(f => f.hasPlace && !f.isBuiltin) ?? x.frames.at(0);
  if (top === undefined || !top.hasPlace) return printLine(p, "-", last);
  printLine(p, String(x.line), last);
  if (last.length <= 1024 && (last.length < 512 || top.column > 513 || top.column < 1)) {
    p.out.add(" ".repeat(width + 3 + Math.max(top.column - 1, 0)));
    p.pretty("<red><b>^<r>");
  }
  p.out.add("\n");
}

/** What a failure in the middle of a value leaves behind is put right. False if there was one. */
function survives(p: Printer, print: () => void): boolean {
  const { indent, depth, quotesKeys, quotesStrings } = p;
  const open = [...p.open];
  return E.attempt(
    () => {
      print();
      return true;
    },
    () => {
      p.indent = indent;
      p.depth = depth;
      p.quotesKeys = quotesKeys;
      p.quotesStrings = quotesStrings;
      p.open.clear();
      for (const o of open) p.open.add(o);
      return false;
    },
  );
}

const deepestError = (p: Printer): number => (p.deepestOutside < 0 ? p.deepest : p.deepestOutside);

function printField(p: Printer, v: JS, isUncaught: boolean): void {
  const { skipsCustom, quotesStrings, deepest, deepestOutside, showsBytesAsText } = p;
  p.deepestOutside = deepestError(p);
  p.deepest = ++p.depth;
  p.showsBytesAsText = p.quotesStrings = p.skipsCustom = true;
  if (isUncaught) survives(p, () => p.part(v));
  else p.part(v);
  p.depth--;
  p.deepest = deepest;
  p.deepestOutside = deepestOutside;
  p.skipsCustom = skipsCustom;
  p.quotesStrings = quotesStrings;
  p.showsBytesAsText = showsBytesAsText;
  p.pretty("<r><d>,<r>\n");
}

/** The errors that are to follow. Null if nothing is. */
function printFields(p: Printer, e: ErrorObject, code: string | null, hadErrors: boolean, isUncaught: boolean): JSObject[] | null {
  const later: JSObject[] = [];
  const keys = e.plainKeys().filter(key => typeof key !== "number" && key !== "" && (e.getOwn(key).flags & P.Enumerable) !== 0);
  let width = 0;
  for (const key of keys) width = Math.min(Math.max(width, textOfKey(key).length), 10);
  const name = (text: string): void => {
    p.out.add(" " + text.padStart(width));
    p.pretty("<r><d>:<r> ");
  };
  let sawCause = false;
  let isEmpty = true;
  for (const key of keys) {
    if (key === "message" || key === "name" || key === "stack" || (key === "code" && code !== null)) continue;
    const { value, flags } = e.getOwn(key);
    if (value === EMPTY || (flags & P.Accessor) !== 0) continue;
    const isCircular = isError(value) && (value === e || p.open.has(value));
    if (isError(value) && !hadErrors && !isCircular) {
      sawCause ||= key === "cause";
      later.push(value);
      continue;
    }
    sawCause ||= isCircular && key === "cause";
    if (value instanceof JSObject) p.open.add(e);
    isEmpty = false;
    name(textOfKey(key));
    printField(p, value, isUncaught);
  }
  if (code !== null) {
    isEmpty = false;
    name("code");
    p.tinted("\x1b[32m", quoted(code));
    p.out.add("\n");
  }
  const cause = E.attempt<JS | Empty>(
    () => (sawCause || !e.hasOwn("cause") ? undefined : e.getProp("cause")),
    () => EMPTY,
  );
  if (cause === EMPTY) return null;
  if (isError(cause) && cause !== e && !p.open.has(cause)) {
    later.push(cause);
  } else if (isError(cause)) {
    isEmpty = false;
    name("cause");
    p.pretty("<r><cyan>[Circular]<r><r><d>,<r>\n");
  }
  if (!isEmpty) p.out.add("\n");
  return later;
}

function printBody(p: Printer, v: JS, x: Exception, isUncaught: boolean): void {
  if (isUncaught) testify(x);
  const hadErrors = p.hadErrors;
  p.hadErrors = true;
  const given = isError(v) ? dataOf(v, "code") : undefined;
  const code = typeof given === "string" && unitsOf(given) instanceof Narrow ? given : null;
  printLines(p, x);
  printNameAndMessage(p, x.name, x.message, code);
  const later = isError(v) ? printFields(p, v, code, hadErrors, isUncaught) : [];
  if (later === null) return void (p.hadErrors = hadErrors);
  if (!isError(v)) {
    const before = p.skipsCustom;
    p.skipsCustom = true;
    if (!survives(p, () => p.part(v))) p.pretty("<r><d>[threw while printing]<r>");
    p.skipsCustom = before;
    p.out.add("\n");
  }
  printFrames(p.out, x.frames, p.hasColors);
  if (later.length > 0) p.open.add(v as JSObject);
  for (const next of later) {
    p.out.add("\n");
    if (++p.depth > deepestError(p)) p.tinted(CYAN, "[Error ...]");
    else printOne(p, next, isUncaught);
    p.depth--;
  }
  p.hadErrors = hadErrors;
}

function showsSource(p: Printer): boolean {
  return p.level !== Level.Warn && !isSet("BUN_DISABLE_SOURCE_CODE_PREVIEW") && !isSet("BUN_DISABLE_TRANSPILED_SOURCE_CODE_PREVIEW");
}

/** What has come straight from a `throw` */
export function printException(p: Printer, v: JS, from: E.Trace | null): void {
  const x = new Exception(v, from);
  if (showsSource(p)) x.findLines();
  testify(x);
  printLines(p, x);
  printNameAndMessage(p, x.name, x.message, null);
  printFrames(p.out, x.frames, p.hasColors);
  if (isGithubAction()) p.out.add(annotation(x));
}

function printOne(p: Printer, v: JS, isUncaught: boolean): void {
  stackGuard();
  if (isError(v) && p.open.has(v)) return p.tinted(CYAN, "[Circular]");
  const x = new Exception(v, null);
  if (showsSource(p)) x.findLines();
  printBody(p, v, x, isUncaught);
  if (isError(v)) p.open.delete(v);
  if (isUncaught && isGithubAction()) p.out.add(annotation(x));
}

const logged = new Set<JSObject>();
withGlobal(() => logged.clear());

function printOneOrMessage(p: Printer, v: JS, isUncaught: boolean): void {
  const isMessage = v instanceof JSObject && ownFormat(v) !== undefined && typeof quietly(() => v.getProp("level")) === "string";
  if (!isMessage) return printOne(p, v, isUncaught);
  const message = v as JSObject;
  witness.messages?.push(message);
  if (logged.has(message)) return;
  if (p.hadErrors) p.out.add("\n");
  p.as(p.tagOf(message, true, true), message);
  p.out.add("\n");
  logged.add(message);
  p.hadErrors ||= message.getProp("level") === "error";
}

export function isAggregate(v: JS): boolean {
  for (let o = isError(v) ? v.shape.proto : null; o !== null; o = o.shape.proto) if (o === realm.aggregateErrorProto) return true;
  return false;
}

export function printErrorLike(p: Printer, v: JS, isUncaught: boolean): void {
  if (v instanceof Thrown) return printException(p, v.value, v.trace);
  const errors = isAggregate(v) ? quietly(() => E.getV(v, "errors")) : undefined;
  if (errors === undefined) return printOneOrMessage(p, v, isUncaught);
  if (p.depth > 5000) E.throwRange("Maximum call stack size exceeded.");
  let isDone = p.depth + 1 > deepestError(p);
  if (isDone) printOneOrMessage(p, v, isUncaught);
  survives(p, () =>
    E.forEachOf(E.getIterator(errors), member => {
      isDone = true;
      p.depth++;
      if (isError(member) && p.open.has(member)) p.pretty("<r><cyan>[Circular]<r>\n");
      else if (p.depth > deepestError(p)) p.pretty("<r><cyan>[Error ...]<r>\n");
      else if (!survives(p, () => printErrorLike(p, member, isUncaught))) p.pretty("<r><cyan>[Error ...]<r>\n");
      p.depth--;
    }),
  );
  if (!isDone) printOneOrMessage(p, v, isUncaught);
}

// ── of the bundler and the resolver, from ast/lib.rs ──

function printable(line: string): string {
  const out = new TextBuilder();
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    const isControl = (c < 32 && c !== 0 && c !== 9 && c !== 10) || (c >= 127 && c < 160);
    if (!isControl) out.addCode(c);
    else out.add(c === 13 ? "\\r" : (c < 128 ? "\\x" : "\\u00") + c.toString(16).padStart(2, "0"));
  }
  return out.finish();
}

function excerpt(text: string, line: int, column: int, isBold: boolean, mark: string, hasColors: boolean): string {
  let from = 0;
  while (from < text.length && "\r\n".includes(text[from])) from++;
  let to: int = text.length;
  while (to > from && " \r\n\t".includes(text[to - 1])) to--;
  const lines = text.slice(from, to).split("\n");
  const last = lines[lines.length - 1];
  if (column < 1 || last === "") return "";
  const before = printable(last.slice(0, column - 1));
  const width = stringWidth(before, false, false) + before.split("\t").length - 1 + Math.max(column - 1 - last.length, 0);
  const number = (i: int): string => String(line - lines.length + 1 + i).padStart(String(line).length);
  const heads = lines.map((each, i) => pretty((isBold && i === lines.length - 1 ? "<b>" : "<d>") + number(i) + " | <r>", hasColors));
  const shown = lines.map((each, i) => heads[i] + highlighted(printable(each), hasColors) + "\n").join("");
  return shown + " ".repeat(width + String(line).length + 3) + (hasColors ? mark + "\x1b[1m^\x1b[0m\n" : "^\n");
}

export function formatMessage(text: string, level: string, at: JS, hasColors: boolean): string {
  if (text === "") return "";
  const kind = Math.max(["error", "warn", "note", "debug"].indexOf(level), 0);
  const color = hasColors ? ["\x1b[31m", "\x1b[33m", "\x1b[34m", "\x1b[2m"][kind] : "";
  const colorOfText = hasColors ? ["\x1b[1m", "\x1b[1m", "\x1b[34m", "\x1b[2m\x1b[1m"][kind] : "";
  const said = color + level + pretty("<r><d>: <r>", hasColors) + colorOfText + text + pretty("<r>", hasColors);
  if (!(at instanceof JSObject)) return said;
  const file = E.toStr(at.getProp("file"));
  const line = E.toInt32(at.getProp("line"));
  const column = E.toInt32(at.getProp("column"));
  const lineText = at.getProp("lineText");
  const above = typeof lineText === "string" ? excerpt(lineText, line, column, kind < 2, colorOfText + color, hasColors) : "";
  if (file === "") return above + said;
  const numbers = (line > -1 ? "<d>:<r><yellow>" + line + "<r>" : "") + (line > 0 && column > -1 ? "<d>:<r><yellow>" + column + "<r>" : "");
  const place = pretty("<d>at <r><cyan>", hasColors) + printable(file) + pretty("<r>" + numbers, hasColors);
  return above + said + "\n" + " ".repeat(level.length - 1) + place;
}

// ── for GitHub Actions ──

function escaped(text: string, isProperty: boolean): string {
  const out = new TextBuilder();
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const special = isProperty ? "%\r:,".indexOf(c) : -1;
    if (c === "\x1b" && text.startsWith("[", i + 1)) i += 2 + text.slice(i + 2, i + 5).indexOf("m");
    else if (c === "\n") out.add("%0A");
    else if (special >= 0) out.add(["%25", "%0D", "%3A", "%2C"][special]);
    else if (isProperty || c >= " ") out.add(c);
  }
  return out.finish();
}

function relative(root: string, url: string): string {
  if (!url.startsWith("/") || url.length >= 4096) return url;
  const from = root.split("/").filter(part => part !== "");
  const to = url.split("/").filter(part => part !== "");
  let same = 0;
  while (same < from.length && same < to.length && from[same] === to[same]) same++;
  return "../".repeat(from.length - same) + to.slice(same).join("/");
}

function annotation(x: Exception): string {
  const root = getenv("GITHUB_WORKSPACE") ?? process.cwd();
  const top = x.frames.at(0);
  const place = top?.hasPlace === true ? "file=" + escaped(relative(root, top!.url), true) + ",line=" + top!.line + ",col=" + top!.column + "," : "";
  let text = "\n::error " + place + "title=" + (x.name === "" || x.name === "Error" ? "error" : escaped(x.name, true));
  const first = x.message.indexOf("\n");
  const second = x.message.indexOf("\n", first + 1);
  text += x.message === "" ? "::" : ": " + escaped(first < 0 ? x.message : x.message.slice(0, first), true) + "::";
  if (first >= 0) text += escaped(x.message.slice(Math.max(first, second) + 1), false);
  for (const frame of x.frames) {
    if (frame.url === "" && frame.name === "") continue;
    const name = frame.nameText(false);
    const where = escaped(frame.placeText("", false), false);
    text += "%0A      at " + (name === "" ? where : escaped(name, false) + " (" + where + ")");
  }
  return text + "\n";
}
