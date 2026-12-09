"use dough";
// From jsc/bindings/LintReport.cpp: `context.report()`. A rule can pass anything, so each property is read once, where ESLint reads it first.
// Ported from ESLint's lib/linter/file-report.js and interpolate.js (MIT License, see LICENSE.md of Bun).
import { bitsOf, EMPTY, store32, store64, withUnits } from "dough";
import { stringify } from "../../builtins/json.ts";
import * as E from "../../index.ts";
import { Args, Cache, JSObject, P, PlainObject, realm, toBoolean } from "../../index.ts";
import type { JS } from "../../index.ts";
import { newError } from "../system.ts";
import { Fix, Fixes, shown } from "./fixes.ts";
import { Ask, get, Host, shapeOf } from "./host.ts";

const HAS_ID = 1, HAS_FIX = 2, HAS_DATA = 4;

/** Half of a pair of surrogates takes three bytes. */
function encode<U extends Uint8Array | Uint16Array>(units: U, to: Uint8Array, from: int): int {
  let at = from;
  for (let i = 0; i < units.length; i++) {
    let c: u32 = units[i];
    if (c < 0x80) {
      to[at++] = c;
      continue;
    }
    if ((c & 0xfc00) === 0xd800 && i + 1 < units.length && (units[i + 1] & 0xfc00) === 0xdc00) c = 0x10000 + ((c & 0x3ff) << 10) + (units[++i] & 0x3ff);
    let more = c < 0x800 ? 1 : c < 0x10000 ? 2 : 3;
    to[at++] = (0xff << (7 - more)) | (c >>> (6 * more));
    while (more-- > 0) to[at++] = 0x80 | ((c >>> (6 * more)) & 0x3f);
  }
  return at;
}

/** For lint/js_plugin/reports.rs */
class Writer {
  bytes = new Uint8Array(0);
  length: int = 0;

  reserve(more: int): void {
    if (this.length + more <= this.bytes.length) return;
    const larger = new Uint8Array(E.byteCount(Math.max(this.length + more, this.bytes.length * 2, 256)));
    larger.set(this.bytes.subarray(0, this.length));
    this.bytes = larger;
  }

  word(value: u32): void {
    this.reserve(4);
    store32(this.bytes, this.length, value);
    this.length += 4;
  }

  /** NaN: the rule has given something else. */
  number(value: JS): void {
    this.reserve(8);
    store64(this.bytes, this.length, bitsOf(typeof value === "number" ? value : NaN));
    this.length += 8;
  }

  text(text: string): void {
    this.reserve(4 + text.length * 3);
    const from = this.length + 4, end = withUnits(text, bytes => encode(bytes, this.bytes, from), units => encode(units, this.bytes, from));
    store32(this.bytes, this.length, (end - from) >>> 0);
    this.length = end;
  }

  fix(fix: Fix, text: string): void {
    this.number(fix.start);
    this.number(fix.end);
    this.text(text);
  }

  all(other: Writer): void {
    this.reserve(other.length);
    this.bytes.set(other.bytes.subarray(0, other.length), this.length);
    this.length += other.length;
  }
}

function interpolate(message: JS, data: JS): JS {
  if (!toBoolean(data)) return message;
  const text = message instanceof E.StringObject ? message.value : message;
  if (typeof text !== "string") {
    if (toBoolean(E.call1(E.callee(E.getV(message, "includes")), message, "{{"))) E.throwType("message.replace is not a function");
    return message;
  }
  let open = text.indexOf("{{"), copied = 0, result = "";
  if (open < 0) return message;
  while (open >= 0) {
    let close = open + 2;
    while (close < text.length && text[close] !== "{" && text[close] !== "}") close++;
    if (close === open + 2 || !text.startsWith("}}", close)) {
      open = text.indexOf("{{", open + 1);
      continue;
    }
    if (!(data instanceof JSObject)) E.rightSideIsNot("an Object", data);
    const key = E.keyOfString(text.slice(open + 2, close).trim());
    if (data.has(key)) {
      result = E.concat(E.concat(result, text.slice(copied, open)), E.toStr(data.getProp(key)));
      copied = close + 2;
    }
    open = text.indexOf("{{", close + 2);
  }
  return E.concat(result, text.slice(copied));
}

class Suggestion {
  readonly id: JS;
  readonly text: JS;
  readonly fix: JS;

  /** ESLint's `validateSuggestions` */
  constructor(
    readonly given: JS,
    messages: JS,
  ) {
    const id = E.getV(given, "messageId"), called = "context.report() called with a suggest option ", hasId = toBoolean(id), hasMessages = toBoolean(messages);
    const text = !hasId ? E.getV(given, "desc") : hasMessages ? E.getV(messages, E.toKey(id)) : undefined;
    if (!toBoolean(text)) {
      if (!hasId) E.throwType(called + "that doesn't have either a `desc` or `messageId`");
      const start = E.concat(called + "with a messageId '", E.toStr(id));
      if (!hasMessages) E.throwType(E.concat(start, "', but no messages were present in the rule metadata."));
      E.throwType(E.concat(E.concat(start, "' which is not present in the 'messages' config: "), shown(messages)));
    }
    if (hasId && toBoolean(E.getV(given, "desc"))) E.throwType(called + "that defines both a 'messageId' and an 'desc'. Please only pass one.");
    const fix = E.getV(given, "fix");
    if (!E.isCallable(fix)) E.throwType(E.concat(called + "without a fix function. See: ", shown(given)));
    this.id = id;
    this.text = text;
    this.fix = fix;
  }
}

function isObject(v: JS): v is JSObject {
  return v instanceof JSObject && !E.isCallable(v);
}

export class Reports {
  private readonly out = new Writer();
  private readonly fixes: Fixes;
  private readonly node = new Cache("node");
  private readonly loc = new Cache("loc");
  private readonly messageId = new Cache("messageId");
  private readonly message = new Cache("message");
  private readonly suggest = new Cache("suggest");
  private readonly fix = new Cache("fix");
  private readonly data = new Cache("data");
  private readonly messages = new Cache("messages");
  private readonly position = new Cache("position");
  private readonly meta = new Cache("meta");

  constructor(private readonly host: Host) {
    this.fixes = new Fixes(host);
    host.forgets.push(() => void (this.out.length = 0));
  }

  private messageOf(given: JS, id: JS, messages: JS): JS {
    const hasId = toBoolean(id), called = "context.report() called with a ";
    if (hasId && !toBoolean(messages)) E.throwType(called + "messageId, but no messages were present in the rule metadata.");
    const message = get(given, this.message);
    if (!hasId) return toBoolean(message) ? message : E.throwType("Missing `message` property in report() call; add a message that describes the linting problem.");
    if (toBoolean(message)) E.throwType(called + "message and a messageId. Please only pass one.");
    const all = E.toObject(messages), key = E.toKey(id);
    if (all.getOwn(key).value !== EMPTY) return E.getV(messages, key);
    E.throwType(E.concat(E.concat(E.concat(called + "messageId of '", E.toStr(id)), "' which is not present in the 'messages' config: "), shown(messages)));
  }

  /** oxlint's `getOffsetFromLineColumn` */
  private offsetOf(position: JS): number {
    const line = get(position, this.host.line), column = get(position, this.host.column);
    if (typeof line !== "number" || typeof column !== "number" || (line | 0) !== line || (column | 0) !== column) {
      E.throwType("Expected an object with integer `line` and `column` properties");
    }
    const starts = this.host.lineStarts(), length = this.host.text.length;
    if (line <= 0 || line > starts.length) {
      if (column === 0 && (line === 0 || line === starts.length + 1)) return line === 0 ? 0 : length;
      E.throwRange(
        `Line number out of range (line ${line} requested). Line numbers should be 1-based, and less than or equal to number of lines in file (${starts.length}).`,
      );
    }
    const offset = starts[(line - 1) | 0] + column;
    return offset < 0 || offset > length ? E.throwRange("Line/column pair translates to an out of range offset") : offset;
  }

  private rangeForOxlint(loc: JS): [number, number] {
    if (!isObject(loc)) E.throwType("`loc` must be an object if provided");
    if (loc.getOwn("start").value === EMPTY) {
      const offset = this.offsetOf(loc);
      return [offset, offset];
    }
    const start = get(loc, this.host.start), end = get(loc, this.host.end);
    if (!isObject(start)) E.throwType("`loc.start` must be an object");
    const from = this.offsetOf(start);
    if (end != null && !isObject(end)) E.throwType("`loc.end` must be an object or null/undefined");
    return [from, end == null ? from : this.offsetOf(end)];
  }

  private suggestionsIn(list: JSObject, messages: JS): Suggestion[] {
    const all: Suggestion[] = [];
    E.eachElement(list, 0, E.lengthOf(list), item => {
      E.checkRoom(all.length + 1);
      all.push(new Suggestion(item, messages));
    });
    return all;
  }

  private writeSuggestion(it: Suggestion, desc: string, data: JS, fix: Fix, text: string, to: Writer): void {
    const id = it.id, json = data === undefined ? undefined : E.attempt<JS>(() => stringify(data, undefined, undefined), () => undefined);
    to.word((typeof id === "string" ? HAS_ID : 0) | (typeof json === "string" ? HAS_DATA : 0));
    to.text(desc);
    if (typeof id === "string") to.text(id);
    if (typeof json === "string") to.text(json);
    to.fix(fix, text);
  }

  private descriptorOf(args: Args): JS {
    if (args.length === 1) return args.at(0);
    const made = E.newObject(), names: Atom[] = typeof args.at(1) === "string" ? ["node", "message", "data", "fix"] : ["node", "loc", "message", "data", "fix"];
    for (let i = 0; i < names.length; i++) made.append(names[i], args.at(i), P.All);
    return made;
  }

  private report(rule: JSObject, args: Args): void {
    const host = this.host, position = get(rule, this.position), meta = get(rule, this.meta), ofMeta = (name: Atom): JS => (meta == null ? undefined : E.getV(meta, name));
    const given = this.descriptorOf(args), messages = meta == null ? undefined : get(meta, this.messages), node = get(given, this.node), hasNode = toBoolean(node);
    if (hasNode && E.typeOf(node) !== "object") throw newError("Node must be an object");
    let loc = hasNode ? undefined : get(given, this.loc);
    if (!hasNode && !toBoolean(loc)) throw newError("Node must be provided when reporting error if location is not provided");
    const id = get(given, this.messageId), template = this.messageOf(given, id, messages), suggest = get(given, this.suggest);
    const suggestions = toBoolean(suggest) && E.isArray(suggest) ? this.suggestionsIn(suggest as JSObject, messages) : [];
    const message = interpolate(template, get(given, this.data));
    if (hasNode) loc = get(given, this.loc);
    const isOfNode = !toBoolean(loc);
    if (isOfNode) loc = get(node, host.loc);
    let start: JS | Empty = EMPTY, hasEnd = false, line: JS, column: JS, endLine: JS, endColumn: JS;
    if (loc == null || (!isOfNode && host.isOxlint)) {
      const range = loc == null ? get(node, host.range) : undefined;
      const [from, to] = loc == null ? [E.toNumber(E.getV(range, 0)), E.toNumber(E.getV(range, 1))] : this.rangeForOxlint(loc);
      const first = host.positionOf(from), last = host.positionOf(to);
      (line = first.line), (column = first.column + 1), (endLine = last.line), (endColumn = last.column + 1);
    } else {
      const found = get(loc, host.start);
      hasEnd = isOfNode || toBoolean(found);
      start = hasEnd ? found : loc;
    }
    const fix = host.wantsFixes ? this.fixes.ask(given, get(given, this.fix)) : null, suggested = new Writer();
    let withFix = 0, written = 0;
    for (const it of host.wantsFixes ? suggestions.slice() : []) {
      const data = E.getV(it.given, "data"), desc = interpolate(it.text, data), made = this.fixes.ask(it.given, it.fix);
      if (made === null) continue;
      withFix++;
      if (typeof desc !== "string" || made.text === null) continue;
      this.writeSuggestion(it, desc, data, made, made.text, suggested);
      written++;
    }
    const text = message instanceof E.JSSymbol ? E.symbolText(message) : E.toStr(message);
    if (start !== EMPTY) {
      line = E.slowAdd(get(start, host.line), 0);
      column = E.slowAdd(get(start, host.column), 1);
      const end = hasEnd ? get(loc, host.end) : undefined;
      if (toBoolean(end)) (endLine = E.slowAdd(get(end, host.line), 0)), (endColumn = E.slowAdd(get(end, host.column), 1));
    }
    const out = this.out, replacement = fix?.text ?? null;
    out.reserve(80 + (text.length + (typeof id === "string" ? id.length : 0) + (replacement?.length ?? 0)) * 3 + suggested.length);
    out.word(typeof position === "number" ? position >>> 0 : 0);
    out.word((typeof id === "string" ? HAS_ID : 0) | (replacement !== null ? HAS_FIX : 0));
    out.number(line);
    out.number(column);
    out.number(endLine);
    out.number(endColumn);
    out.word(written);
    out.text(text);
    if (typeof id === "string") out.text(id);
    if (fix !== null && replacement !== null) out.fix(fix, replacement);
    out.all(suggested);
    if (fix !== null && !toBoolean(ofMeta("fixable"))) throw newError('Fixable rules must set the `meta.fixable` property to "code" or "whitespace".');
    if (withFix === 0 || ofMeta("hasSuggestions") === true) return;
    const docs = ofMeta("docs"), isOld = toBoolean(docs) && E.getV(docs, "suggestion") !== undefined;
    throw newError("Rules with suggestions must set the `meta.hasSuggestions` property to `true`." + (isOld ? " `meta.docs.suggestion` is ignored by ESLint." : ""));
  }

  /** `{ position, meta, report }` for a rule. The program sets `position`. */
  reporter(meta: JS): JS {
    const rule = new PlainObject(shapeOf(realm.objectProto, "position meta report"), 3);
    rule.slots[0] = 0;
    rule.slots[1] = meta;
    rule.slots[2] = E.newNative("report", 0, (self, args) => void this.report(rule, args));
    return rule;
  }

  send(): void {
    const length = this.out.length;
    this.out.length = 0;
    if (length > 0) this.host.ask(Ask.Reports, this.out.bytes.subarray(0, length));
  }
}
