"use dough";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { K, SyntaxErr } from "../../compiler/ast.ts";
import { parse } from "../../compiler/parser.ts";
import { Text } from "../../compiler/text.ts";
import * as E from "../../engine/index.ts";
import { ErrorObject, JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { readText } from "../../engine/host/resolve.ts";
import { dirname, join, system } from "../../engine/host/system.ts";
import { Match } from "../equal/deep-match.ts";
import { isString } from "./asymmetric.ts";
import { diffOfTexts } from "./diff.ts";
import { current, newError, TestFile } from "./file.ts";
import { showUnquoted, snapshotOf } from "./format.ts";
import { Call, define, EXPECTED } from "./matcher.ts";
import { callToThrow } from "./matchers-throw.ts";
import { matcherError } from "./matchers-values.ts";
import { BOLD, bold, dim, green, isCI, red } from "./output.ts";
import { summary } from "./reporter.ts";
import { settings } from "./tree.ts";

const HEADER = "// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n";
const HOW_TO_OVERRIDE = "\nTo override, set the environment variable CI=false.\n\n";

function isBlank(s: string): boolean {
  return s.replaceAll(" ", "").replaceAll("\t", "") === "";
}

function indentOf(line: string): int {
  let n = 0;
  while (n < line.length && (line[n] === " " || line[n] === "\t")) n++;
  return n;
}

/** Without the indentation that it shares with the code around it. */
function unindented(saved: string): string {
  const lines = saved.split("\n");
  if (lines.length < 3 || !isBlank(lines[0]) || !isBlank(lines[lines.length - 1])) return saved;
  const indent = indentOf(lines[1]);
  let text = "\n";
  for (const line of lines.slice(1, -1)) {
    if (indentOf(line) < indent && !isBlank(line)) return saved;
    text += line.slice(indent) + "\n";
  }
  return text;
}

function escaped(s: string): string {
  return s.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("\r", "\\r").split("${").join("\\${");
}

class SnapshotFile {
  readonly path: string;
  readonly values = new Map<string, string>();
  private text: string;
  private hasChanged = false;

  constructor(readonly of: TestFile) {
    this.path = dirname(of.path) + "/__snapshots__" + of.path.slice(of.path.lastIndexOf("/")) + ".snap";
    this.text = (settings.updatesSnapshots ? null : readText(this.path)) || HEADER;
  }

  read(): void {
    const program = E.tryParsing(() => parse(new Text(this.text, 0)));
    if (program instanceof SyntaxErr) throw newError("Failed to parse snapshot file for: " + this.of.path);
    const exports = E.newObject();
    E.call1(E.evaluateScript("(function (exports) {" + this.text + "\n})", this.path), undefined, exports);
    for (const key of exports.ownKeys()) this.values.set(E.toStr(E.keyToValue(key)), E.toStr(exports.getProp(key)));
  }

  add(key: string, value: string): void {
    this.values.set(key, value);
    this.text += "\nexports[`" + escaped(key) + "`] = `" + escaped(value) + "`;\n";
    this.hasChanged = true;
  }

  write(): void {
    if (this.hasChanged) writeWithDirectories(this.path, this.text);
  }
}

function writeWithDirectories(path: string, text: string): void {
  const missing: string[] = [];
  for (let d = dirname(path); statSync(d, { throwIfNoEntry: false }) === undefined; d = dirname(d)) missing.push(d);
  for (const d of missing.reverse()) mkdirSync(d, 0o777);
  writeFileSync(path, text);
}

let opened: SnapshotFile | null = null;

export function writeSnapshots(): void {
  opened?.write();
  opened = null;
}

function fileOf(m: Call): TestFile {
  const file = m.expect.place.file;
  if (file !== null && file === current.file) return file;
  m.showsNot = true;
  m.failWith("", matcherError() + "Snapshot matchers cannot be used outside of a test\n");
}

/** The key of the next snapshot of the test, or null if it is not known which test that is. */
function nextKey(m: Call, hint: string): string | null {
  summary.snapshots++;
  const s = m.expect.place.running();
  if (s === null) return null;
  const name = s.active!.entry.names().join(" ") + (hint === "" ? "" : ": " + hint);
  const counts = m.expect.place.file!.snapshotCounts;
  const count = (counts.get(name) ?? 0) + 1;
  counts.set(name, count);
  s.countedSnapshots.push(name);
  return name + " " + count;
}

function withMatchers(m: Call, value: JS, properties: JS): JS {
  if (properties === undefined) return value;
  if (!(value instanceof JSObject)) m.fail(BOLD + "Matcher error: " + red("received") + " values must be an object when the matcher has " + green("properties") + "\n");
  const match = new Match(value, properties as JSObject, true, false);
  if (match.isMatch) return match.replaced();
  const name = green("propertyMatchers");
  m.failWith(name, "Expected " + name + " to match properties from received object\n\nReceived: " + showUnquoted(value) + "\n");
}

function compare(m: Call, value: JS, shown: JS, printed: string, saved: string): JS {
  const isOlder = (v: JS): boolean =>
    E.attempt(
      () => snapshotOf(v, true) === saved,
      () => false,
    );
  if (printed === saved || isOlder(shown) || (shown !== value && isOlder(value))) return void summary.snapshotsPassed++;
  summary.snapshotsFailed++;
  m.failWith(EXPECTED, diffOfTexts(printed, saved) + "\n");
}

function inFile(m: Call, value: JS, properties: JS, hint: string): JS {
  const file = fileOf(m);
  if (opened?.of !== file) {
    writeSnapshots();
    const fresh = new SnapshotFile(file);
    fresh.read();
    opened = fresh;
  }
  const shown = withMatchers(m, value, properties);
  const printed = snapshotOf(shown, false);
  const key = nextKey(m, hint);
  if (key === null) throw newError("Snapshot matchers are not supported in concurrent tests");
  const saved = opened!.values.get(key);
  if (saved !== undefined) return compare(m, value, shown, printed, saved);
  if (isCI && !settings.updatesSnapshots) {
    const complaint = "Snapshot creation is disabled in CI environments unless --update-snapshots is used";
    throw newError(complaint + HOW_TO_OVERRIDE + 'Snapshot name: "' + key + '"\nReceived: ' + printed);
  }
  opened!.add(key, printed);
  summary.snapshotsAdded++;
  return undefined;
}

/** What is missing is not written into the test. */
function inline(m: Call, value: JS, properties: JS, saved: JS): JS {
  if (!settings.isOn) fileOf(m);
  const shown = withMatchers(m, value, properties);
  const printed = snapshotOf(shown, false);
  nextKey(m, "");
  if (isString(saved)) return compare(m, value, shown, printed, unindented(E.toStr(saved)));
  const complaint = "Inline snapshot creation is disabled in CI environments unless --update-snapshots is used.";
  m.failWith("", matcherError() + complaint + HOW_TO_OVERRIDE + "Received: " + printed);
}

function propertiesArgument(m: Call, v: JS): JS {
  return v instanceof JSObject ? v : m.fail("Matcher error: Expected " + green("properties") + " must be an object\n");
}

function messageThrown(m: Call): JS {
  const outcome = callToThrow(m, m.received());
  if (!outcome.wasThrown) m.failWith("", matcherError() + "Received function did not throw\n");
  const message = outcome.value instanceof ErrorObject ? E.getV(outcome.value, "message") : undefined;
  return E.toBoolean(message) ? message : undefined;
}

function asFile(m: Call, name: JS, hint: JS): JS {
  const file = fileOf(m);
  if (!isString(name)) m.failUnsigned("Expected first argument to be a string");
  if (hint !== undefined && !isString(hint)) m.failUnsigned("Expected second argument to be a string");
  if (E.toStr(name).includes("\0")) m.failUnsigned("Expected first argument to be a string without null bytes");
  const value = m.received();
  const received = typeof value === "string" ? value : snapshotOf(value, false).trim();
  const path = join(dirname(file.path), E.toStr(name));
  const saved = readText(path);
  nextKey(m, E.toStr(hint ?? ""));
  if (saved !== null && (received.includes("\r\n") ? saved : saved.replaceAll("\r\n", "\n")) === received) {
    summary.snapshotsPassed++;
  } else if (saved !== null && !settings.updatesSnapshots) {
    summary.snapshotsFailed++;
    m.failWith(green("path"), diffOfTexts(received, saved) + "\n");
  } else if (isCI && !settings.updatesSnapshots) {
    const complaint = "Snapshot creation is disabled in CI environments unless --update-snapshots is used";
    throw newError(complaint + HOW_TO_OVERRIDE + 'Snapshot file: "' + E.toStr(name) + '"\nReceived: ' + received);
  } else {
    system(() => writeWithDirectories(path, received));
    summary.snapshotsAdded++;
  }
  return E.toPromise(undefined);
}

function snapshot(name: string, parameters: string, body: Own<(m: Call, args: E.Args) => JS>): void {
  define(name, 1, parameters, (m, args) => {
    m.count();
    return m.isNot ? m.failWith("", matcherError() + "Snapshot matchers cannot be used with " + bold("not") + "\n") : body(m, args);
  });
}

export function defineSnapshotMatchers(): void {
  const usual = green("properties") + dim(", ") + "hint";
  snapshot("toMatchSnapshot", usual, (m, args) => {
    const first = args.at(0);
    const second = args.at(1);
    fileOf(m);
    if (second !== undefined) propertiesArgument(m, first);
    if (second !== undefined && !isString(second)) m.failUnsigned("Expected second argument to be a string");
    if (second === undefined && isString(first)) return inFile(m, m.received(), undefined, E.toStr(first));
    if (first !== undefined && !(first instanceof JSObject)) m.failUnsigned("Expected first argument to be a string or object");
    return inFile(m, m.received(), first, E.toStr(second ?? ""));
  });
  snapshot("toMatchInlineSnapshot", usual, (m, args) => {
    const first = args.at(0);
    if (args.length > 1) return inline(m, m.received(), propertiesArgument(m, first), args.at(1));
    if (args.length === 0 || isString(first)) return inline(m, m.received(), undefined, first);
    return first instanceof JSObject ? inline(m, m.received(), first, undefined) : m.failUnsigned("Expected first argument to be a string or object");
  });
  snapshot("toThrowErrorMatchingSnapshot", usual, (m, args) => {
    fileOf(m);
    if (args.at(0) !== undefined && !isString(args.at(0))) m.failUnsigned("Expected first argument to be a string");
    return inFile(m, messageThrown(m), undefined, E.toStr(args.at(0) ?? ""));
  });
  snapshot("toThrowErrorMatchingInlineSnapshot", usual, (m, args) => {
    if (args.length > 1) m.failUnsigned("Expected zero or one arguments");
    if (args.length === 1 && !isString(args.at(0))) m.failUnsigned("Expected first argument to be a string");
    return inline(m, messageThrown(m), undefined, args.at(0));
  });
  snapshot("toMatchFileSnapshot", green("path") + dim(", ") + "hint", (m, args) => asFile(m, args.at(0), args.at(1)));
}
