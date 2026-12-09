"use on demand";
"use among threads";
import { Buf, oneByte, trimAscii, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, startsWithText, storeWtf8 } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { Formatter, isAsciiCode, tinted } from "../../../../rust/formatting.ts";
import { addAsUtf8, indexAtWidth, isAscii, widthOfUtf8 } from "../../../../rust/highway.ts";
import { boxed, serialIn } from "../../../../rust/pointers.ts";
import { Pulled, Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, ch, expectJobs, latin1, letters, subarray, u64 } from "dough";
import { Data, Kind0, Location, MetadataKind, Msg } from "../../../ast/index.ts";
import { GITHUB_WORKSPACE } from "../../../bun-core/env-var.ts";
import { githubActionProperty, u32DigitCount } from "../../../bun-core/fmt.ts";
import { replaceOwned } from "../../../bun-core/index.ts";
import { split, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { xmlEscapeEntity } from "../../../bun-core/string/immutable/escape-html.ts";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { partsHashOne, reverseBoolAndUsizeCmp, reverseUsizeCmp } from "../../../common/answers.ts";
import { OfU32AndBytes, OfUsize } from "../../../common/manuals.ts";
import { Severity } from "../../context.ts";
import { type Meta, displayPosition, linked } from "./index.ts";
import { Counts, type FileResult } from "../results.ts";
import { type Details, LintMessage, type RuleId, RuleIdKind, ruleIdToVec } from "../../linter/message.ts";
import { fromNative, isAbsolute, relative as lintPathsRelative } from "../../paths.ts";
import { type Plugin, pluginHash_123 } from "../../rule.ts";
import type { LineStarts } from "../../source.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { writeAgentSource } from "../../../sema/driver/format.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

function equalsRule(rule: Rule, rule2: Rule): boolean {
  switch (rule.kind) {
    case RuleKind.None:
      return rule2.kind === RuleKind.None;
    case RuleKind.BuiltIn:
      return rule2.kind === RuleKind.BuiltIn && rule.first === rule2.first && rule.second === rule2.second;
    case RuleKind.ById:
      return rule2.kind === RuleKind.ById && isSame(rule.value, rule2.value);
  }
}

function ruleEq(self: Rule, other: Rule): boolean {
  return equalsRule(self, other);
}

/** Above this many problems, identical ones are grouped instead of printed one by one. */
const GROUP_THRESHOLD: usize = 50;

/** How many groups are printed with a source excerpt. The rest get one line each. */
const MAX_GROUPS: usize = 12;

const MAX_COMPACT_GROUPS: usize = 30;

/** How many files are listed under a group. */
const MAX_FILES: usize = 8;

/** A problem and the file it's in. */
class Problem implements Value {
  constructor(
    readonly result: Pinned<FileResult>,
    readonly message: Pinned<LintMessage>,
  ) {}

  isError(): boolean {
    "use inline";
    return this.message.isFatal || this.message.severity === Severity.Error;
  }

  rule(): Buf {
    "use inline";
    const ruleId2 = this.message.ruleId;
    return ruleId2 !== null ? ruleIdToVec(ruleId2) : new Buf();
  }
}

/** Returns the path relative to the working directory, or the absolute path if that would need two or more `../`. */
function displayPath(path: Bytes, cwd: Bytes): Buf {
  const path2 = pinned(fromNative(path));
  if (!isAbsolute(path2.bytes())) return path2.moved();
  const relative = pinned(lintPathsRelative(cwd, path2.bytes()));
  if (startsWithText(relative.bytes(), "../../")) return path2.moved();
  return relative.moved();
}

/** State cached for the next problem, which is usually in the same file. */
class FileCache implements Value {
  constructor(
    /** The last file looked up, its line starts, and its `displayPath`. */
    public file: [Pinned<FileResult>, Pinned<LineStarts>, Pinned<Buf>] | null,
    /** The files that were linted again for `withHelp`, and the resulting messages. */
    readonly relinted: Inline<Pinned<Vec<[Pinned<FileResult>, Pinned<Vec<Pinned<LintMessage>>>]>>>,
  ) {}

  static default(): FileCache {
    "use inline";
    return new FileCache(null, new Vec<[Pinned<FileResult>, Pinned<Vec<Pinned<LintMessage>>>]>());
  }

  /** `printed` is only looked at if `Meta.help` is set, in which case it's short. */
  static new(printed: Pulled<Problem>, meta: Pinned<Meta>): FileCache {
    const lint = meta.help;
    if (lint === null) return FileCache.default();
    const printed2 = pinned(new Vec<Problem>());
    while (!!printed.has()) printed2.push(printed.take());
    const problems = printed2.all();
    const rules = pinned(new Vec<RuleId>());
    for (const problem of problems) {
      const ruleId = problem.message.ruleId;
      if (ruleId === null) continue;
      rules.push(ruleId);
    }
    const files = pinned(new Vec<Pinned<FileResult>>());
    for (const item of printed2.all()) {
      const result = item.result;
      if (!files.all().some(x => x === result)) files.push(result);
    }
    sortSliceByKey(
      files.all(),
      it => {
        const text = it.text;
        return text !== null ? text.length : 0;
      },
      reverseUsizeCmp,
    );
    const fileResults = files.all();
    let sum: u64 = 0n;
    for (const fileResult of fileResults) {
      const text = fileResult.text;
      sum += u64(text !== null ? text.length : 0);
    }
    const threads = meta.pool.threadsFor(sum);
    const relinted = GuardedBy.new<Pinned<Vec<[Pinned<FileResult>, Pinned<Vec<Pinned<LintMessage>>>]>>, never>(
      roomy<[Pinned<FileResult>, Pinned<Vec<Pinned<LintMessage>>>]>(files.length),
    );
    const lintAt = (at: usize): void => {
      const messages = lint(files.room[at], rules.all());
      using made = relinted.lock();
      made.unsynchronizedValue.push([files.room[at], messages]);
    };
    const threads2 = Math.min(threads, files.length);
    if (threads2 === 0 || threads2 === 1) {
      const end = files.length;
      for (let item = 0; item < end; item++) lintAt(item);
    } else {
      expectJobs();
      meta.pool.forEachOn(threads2, files.length, lintAt);
    }
    return new FileCache(null, relinted.getMut().taken().moved());
  }

  entryFor(this: Pinned<FileCache>, result: Pinned<FileResult>, meta: Pinned<Meta>): [Pinned<FileResult>, Pinned<LineStarts>, Pinned<Buf>] {
    const file = this.file;
    let fileResult: [Pinned<FileResult>, Pinned<LineStarts>, Pinned<Buf>] | null;
    if (file !== null && file[0] !== result) {
      const old = this.file;
      this.file = null as [Pinned<FileResult>, Pinned<LineStarts>, Pinned<Buf>] | null;
      fileResult = old;
    } else {
      fileResult = null;
    }
    if (this.file === null) this.file = [result, result.lines(), displayPath(result.path.bytes(), meta.cwd)];
    return this.file;
  }
}

/**
 * Returns `problem`'s message with oxlint's help text added, if that wasn't generated when the file was linted. See
 * `Meta.help`. The help comes from the second lint's message with the same rule, location and text.
 */
function withHelp(given: Problem, cache: Pinned<FileCache>): Pinned<LintMessage> | null {
  const { result, message } = given;
  const relinted = cache.relinted.all().find(item => item[0] === result) ?? null;
  if (relinted === null) return null;
  const lintMessages = relinted[1].all();
  let lintMessage: Pinned<LintMessage> | null = null;
  for (const lintMessage2 of lintMessages) {
    if (
      lintMessage2.line === message.line &&
      lintMessage2.column === message.column &&
      (lintMessage2.end === null || message.end === null
        ? lintMessage2.end === null && message.end === null
        : lintMessage2.end[0] === message.end[0] && lintMessage2.end[1] === message.end[1]) &&
      isSame(lintMessage2.message.bytes(), message.message.bytes())
    ) {
      const ruleId2 = lintMessage2.ruleId;
      const ruleId = message.ruleId;
      const buf: Pinned<Buf> | null = ruleId2 !== null ? ruleIdToVec(ruleId2) : null;
      const buf2: Pinned<Buf> | null = ruleId !== null ? ruleIdToVec(ruleId) : null;
      if (buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes())) {
        lintMessage = lintMessage2;
        break;
      }
    }
  }
  if (lintMessage === null) return null;
  const details = lintMessage.details;
  const base = pinned(message.clone());
  return new LintMessage(
    base.ruleId,
    base.severity,
    base.message.moved(),
    base.messageId,
    base.line,
    base.column,
    base.end,
    base.isFatal,
    base.claim,
    base.fix,
    base.suggestions.moved(),
    base.suppressions.moved(),
    base.commentsApplyAt,
    base.notNumbers,
    details !== null ? boxed(details.value.clone()) : null,
    lintMessage.constantHelp,
    base.reported,
  );
}

/** Returns lines `from..=to` of `result`'s text, without line terminators. Lines count from 1, like ESLint's. */
function lines(result: Pinned<FileResult>, given: [u32, u32], meta: Pinned<Meta>, cache: Pinned<FileCache>): Vec<Bytes> {
  const [from, to] = given;
  const text2 = result.text;
  if (text2 === null) return new Vec<Bytes>();
  const text = text2.bytes();
  const starts = cache.entryFor(result, meta)[1];
  const found = pinned(roomy<Bytes>(4));
  const from2 = Math.max(from, 1);
  const end = to + 1;
  for (let line = from2; line < end; line++) {
    const start = starts.startOf(line);
    if (start === null) break;
    const next = starts.startOf((line + 1) >>> 0);
    let whole: Bytes;
    if (next !== null) {
      const x = cut(text, start, next);
      if (
        (x.length >= 2 && x[x.length - 2] === 13 && x[x.length - 1] === 10) ||
        (x.length >= 3 && x[x.length - 3] === 226 && x[x.length - 2] === 128 && (x[x.length - 1] === 168 || x[x.length - 1] === 169))
      ) {
        const line =
          x.length >= 2 && x[x.length - 2] === 13 && x[x.length - 1] === 10
            ? cut(x, 0, x.length - 2)
            : x.length >= 3 && x[x.length - 3] === 226 && x[x.length - 2] === 128 && (x[x.length - 1] === 168 || x[x.length - 1] === 169)
              ? cut(x, 0, x.length - 3)
              : unreachable();
        whole = line;
      } else {
        const line = x.length >= 1 ? cut(x, 0, x.length - 1) : x;
        whole = line;
      }
    } else {
      whole = cut(text, start);
    }
    found.push(line === 1 ? withoutUtf8Bom(whole) : whole);
  }
  return found.moved();
}

/** Joins `lines` with newlines and replaces each tab with a space. */
function withoutTabs(lines: Lasting<Bytes[]>): Buf {
  let sum: usize = 0;
  for (const line of lines) sum += line.length + 1;
  const text = pinned(new Buf(sum));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i > 0) text.push(10);
    text.add(line);
  }
  // Storing every byte unconditionally lets the compiler vectorize the loop.
  for (let i = 0; i < text.length; i++) {
    const other = text.room[i];
    text.room[i] = other === 9 ? ch(" ") : other;
  }
  return text.moved();
}

export function appenderWriteChar(self: Pinned<Buf>, character: u32): true | null {
  "use inline";
  if (isAsciiCode(character)) {
    self.push(character & 255);
  } else {
    const room = zeros(4);
    const length = storeWtf8(room, character);
    self.addText(latin1(room.subarray(0, length)));
  }
  return true;
}

/** Appends `text` the way `{}` prints a `BStr`. */
function pushLossy(out: Pinned<Buf>, text: Bytes): void {
  "use inline";
  if (isAscii(text)) {
    out.add(text);
    return;
  }
  addAsUtf8(out, text);
}

function excerptAll(results: Lasting<FileResult[]>): Vec<Problem> {
  const all = pinned(new Vec<Problem>());
  for (const result of results) {
    for (const message of result.messages.all()) all.push(new Problem(result, message));
  }
  return all.moved();
}

function ruleHash_231(self: Rule, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === RuleKind.BuiltIn) {
    const { first: self0, second: self1 } = self;
    pluginHash_123(self0, state);
    state.write(bytesNear(self1));
    state.writeU8(255);
    return;
  }
  if (self.kind === RuleKind.ById) {
    const self0 = self.value;
    state.writeUsize(self0.length);
    state.write(self0);
  }
}

/** Equal for two problems exactly when their `Problem.rule` is, without allocating the name for each problem. */
const enum RuleKind {
  None,
  BuiltIn,
  ById,
}
type Rule =
  | { readonly kind: RuleKind.None }
  | { readonly kind: RuleKind.BuiltIn; readonly first: Plugin; readonly second: string }
  | { readonly kind: RuleKind.ById; readonly value: Bytes };

function ruleOf(problem: Problem): Rule {
  const ruleId = problem.message.ruleId;
  if (ruleId === null) return { kind: RuleKind.None };
  if (ruleId !== null && ruleId.kind === RuleIdKind.Known) {
    const meta = ruleId.value;
    return { kind: RuleKind.BuiltIn, first: meta.plugin, second: meta.name };
  }
  if (ruleId !== null && ruleId.kind === RuleIdKind.Js) {
    const rule = ruleId.value;
    return { kind: RuleKind.ById, value: rule.id };
  }
  if (ruleId !== null && ruleId.kind === RuleIdKind.Named) return { kind: RuleKind.ById, value: ruleId.second };
  if (!(ruleId !== null && ruleId.kind === RuleIdKind.Unknown)) unreachable();
  return { kind: RuleKind.ById, value: ruleId.value };
}

/**
 * Groups problems that have the same rule and message, largest group first. With `byRule`, the message is ignored and
 * groups of errors come before groups of warnings.
 */
function grouped(problems: Lasting<Problem[]>, byRule: boolean): Vec<Pinned<Vec<Problem>>> {
  // Each rule gets a number. A built-in rule's number is also cached by the address of its `Meta`, so its name is
  // hashed once instead of once per problem.
  const numbers = pinned(HashMap.default2<Rule, u32, typeof OfExcerptRule>(OfExcerptRule));
  const numbersByAddress = pinned(HashMap.default2<usize, u32, typeof OfUsize>(OfUsize));
  const index = pinned(HashMap.default2<[u32, Bytes], usize, typeof OfU32AndBytes>(OfU32AndBytes));
  const groups = pinned(new Vec<Pinned<Vec<Problem>>>());
  for (const problem of problems) {
    const ruleId = problem.message.ruleId;
    let rule: u32;
    if (ruleId !== null && ruleId.kind === RuleIdKind.Known) {
      const meta = ruleId.value;
      const address = serialIn(meta.serial);
      const finish = numbersByAddress.lookUp(address);
      if (finish !== undefined) {
        const number = finish;
        rule = number;
      } else {
        const next = numbers.rows.keys.length >>> 0;
        const number = numbers.getOrInsert(ruleOf(problem), next);
        numbersByAddress.insert(address, number);
        rule = number;
      }
    } else {
      const next = numbers.rows.keys.length >>> 0;
      rule = numbers.getOrInsert(ruleOf(problem), next);
    }
    const key: [u32, Bytes] = byRule && problem.message.ruleId !== null ? [rule, NOTHING] : [rule, problem.message.message.bytes()];
    const x = index.lookUp(key);
    let at: usize;
    if (x !== undefined) {
      at = x;
    } else {
      groups.push(new Vec<Problem>());
      index.insert(key, groups.length - 1);
      at = groups.length - 1;
    }
    groups.room[at].push(problem);
  }
  sortSliceByKey<Pinned<Vec<Problem>>, [boolean, usize]>(
    groups.all(),
    group => {
      const isFirst = byRule && group.room[0].isError();
      return [isFirst, group.length];
    },
    reverseBoolAndUsizeCmp,
  );
  return groups.moved();
}

function plural(count: usize, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Counts the problems of `group` in each file, highest count first. */
function byFile(group: Lasting<Problem[]>): Vec<[Problem, usize]> {
  const files = pinned(new Vec<[Problem, usize]>());
  for (const problem of group) {
    // Problems are already ordered by file.
    const last = files.length - 1;
    if (files.length > 0 && files.room[last][0].result === problem.result) {
      files.room[last] = [files.room[last][0], files.room[last][1] + 1];
    } else {
      files.push([problem, 1]);
    }
  }
  sortSliceByKey<[Problem, usize], usize>(files.all(), it => it[1], reverseUsizeCmp);
  return files.moved();
}

/** How many columns stay visible to the left of the reported location when the start of its line is cut off. */
const COLUMNS_LEFT_OF_LOCATION: usize = 30;

/**
 * Fits `lines` into `room` terminal columns. Lines that are too wide are cut down to the part around the reported
 * location, which is at `column` in the last line. Returns the text and the location's new column. Both columns count
 * like ESLint's: from 1, in UTF-16 code units. A `room` of 0 means no limit.
 */
function fitted(lines: Lasting<Bytes[]>, column: u32, room: usize): [Pinned<Buf>, u32] {
  const text = pinned(withoutTabs(lines));
  let holds: boolean = room === 0 || text.length <= room;
  if (!holds) {
    const iterator = split(text.bytes(), letters("\n"));
    let found: boolean = true;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(widthOfUtf8(next) <= room)) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  if (holds) return [text, column];
  const iterator = split(text.bytes(), letters("\n"));
  let sum: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) sum = next;
  const last = sum ?? NOTHING;
  const columnOffset = wtf8OffsetOfUtf16Index(last, Math.max(column - 1, 0));
  const before = widthOfUtf8(cut(last, 0, columnOffset));
  const skipped =
    before + (0 + Math.trunc(COLUMNS_LEFT_OF_LOCATION / 2)) < room ? 0 : before - Math.min(COLUMNS_LEFT_OF_LOCATION, Math.trunc(room / 2));
  const cut2 = pinned(new Buf(text.length));
  let column2: u32 = column;
  // Once the start of the line is cut off, the lines above it aren't useful context any more. Only show the last one.
  const first = skipped > 0 ? lines.length - 1 : 0;
  const iterator2 = split(text.bytes(), letters("\n"));
  let count = 0;
  let count2 = 0;
  for (let line = iterator2.iteratorNext(); line !== null; line = iterator2.iteratorNext()) {
    const i = count2++;
    if (!(count++ >= first)) continue;
    if (i > first) cut2.push(10);
    const start = indexAtWidth(line, skipped);
    const rest = cut(line, start);
    let room2: usize = room;
    if (start > 0) {
      cut2.add(MARK);
      room2--;
    }
    const end = indexAtWidth(rest, room2);
    if (end === rest.length) {
      cut2.add(rest);
    } else {
      cut2.add(cut(rest, 0, indexAtWidth(rest, room2 - 1)));
      cut2.add(MARK);
    }
    if (i + 1 === lines.length) {
      const before: Bytes = start <= columnOffset && columnOffset <= line.length ? cut(line, start, columnOffset) : NOTHING;
      column2 = (1 + bitOf(start > 0) + wtf8LenUtf16(before)) >>> 0;
    }
  }
  return [cut2, column2];
}

const MARK: Bytes = letters("\xe2\x80\xa6");

/** Prints `text` the way Bun prints its own errors. */
function writeLikeBunError(
  out: Pinned<Buf>,
  meta: Pinned<Meta>,
  kind: Kind0,
  text: Pinned<Buf>,
  spot: [[Bytes, u32, u32], Lasting<Bytes[]>] | null,
): void {
  let code: Location | null;
  if (spot !== null) {
    const line = spot[0][1];
    const column = spot[0][2];
    const lines = spot[1];
    const gutter = u32DigitCount(line) + " | ".length;
    const room: usize | null = Math.max(meta.width - gutter, 0) >= 2 * COLUMNS_LEFT_OF_LOCATION ? Math.max(meta.width - gutter, 0) : null;
    // A rule written in JavaScript can give a column far past the end of the line.
    const end = lines.length > 0 ? wtf8LenUtf16(lines[lines.length - 1]) : 0;
    const [text, column2]: [Pinned<Buf>, u32] = fitted(lines, Math.min(column, (end + 1) >>> 0), room ?? 0);
    const base = new Location(
      /* file */ NOTHING,
      /* namespace */ letters("file"),
      /* lineText */ null,
      /* length */ 0,
      /* offset */ 0,
      line | 0,
      column2 | 0,
    );
    code = new Location(base.file, base.namespace, text.bytes(), base.length, base.offset, base.line, base.column);
  } else {
    code = null;
  }
  const message = new Msg(
    kind,
    new Data({ kind: CowKind.Owned, value: text }, code),
    { kind: MetadataKind.Build },
    /* notes */ [],
    /* redactSensitiveInformation */ false,
  );
  let position: Location;
  if (spot !== null) {
    const buffer = pinned(Buf.of(spot[0][0]));
    const base = new Location(
      /* file */ NOTHING,
      /* namespace */ letters("file"),
      /* lineText */ null,
      /* length */ 0,
      /* offset */ 0,
      /* line */ spot[0][1] | 0,
      /* column */ spot[0][2] | 0,
    );
    position = new Location(/* file */ buffer.bytes(), base.namespace, base.lineText, base.length, base.offset, base.line, base.column);
  } else {
    position = Location.default();
  }
  const x = meta.color
    ? message.writeFormat_2(out, true) !== null
      ? position.writePlace_2(out, kind, true)
      : null
    : message.writeFormat_2(out, false) !== null
      ? position.writePlace_2(out, kind, false)
      : null;
}

/** Returns true if it printed notes below the problem, not only its location. */
function writePrettyProblem(out: Pinned<Buf>, problem: Problem, meta: Pinned<Meta>, cache: Pinned<FileCache>): boolean {
  const messageWithHelp = withHelp(problem, cache);
  const message = messageWithHelp ?? problem.message;
  const result = problem.result;
  const rule = pinned(problem.rule());
  const text = pinned(new Buf(message.message.length + rule.length + 16));
  text.add(message.message.bytes());
  if (rule.length !== 0) {
    text.add(meta.color ? letters("\u001b[0m  \u001b[2m") : letters("  "));
    pushLossy(text, cowDeref_U8s(linked(rule.bytes(), message, meta)));
  }
  const [line, column]: [u32, u32] = displayPosition(message, meta.isOxlint);
  const sourceLines = line >= 1 ? pinned(lines(result, [Math.max(Math.max(line - 2, 0), 1), line], meta, cache)) : pinned(new Vec<Bytes>());
  // No excerpt for a blank line, or for generated code, whose long lines would fill the screen.
  const isHidden =
    sourceLines.length === 0 ||
    trimAscii(sourceLines.room[sourceLines.length - 1]).length === 0 ||
    sourceLines.all().some(x => x.length > 1000);
  const sourceLines2 = isHidden ? pinned(new Vec<Bytes>()) : sourceLines;
  const all = sourceLines2.all();
  let count = 0;
  for (const item of all) {
    if (trimAscii(item).length !== 0) break;
    count++;
  }
  const kind = problem.isError() ? Kind0.Err : Kind0.Warn;
  const file = pinned(cache.entryFor(result, meta)[2].clone());
  writeLikeBunError(out, meta, kind, text, [[file.bytes(), line, column], subarray(sourceLines2.room, count, sourceLines2.length)]);
  const texts = message.firstLabel();
  const messageTexts = message.help();
  const texts2 = message.note();
  const details = message.details;
  const detailss: Lasting<Gc<Ref<Details>>[]> = details !== null ? [details] : [];
  let found: string | null = null;
  for (const item of [texts, messageTexts, texts2] as const) {
    if (item === "") continue;
    found = item;
    break;
  }
  let hasNotes: boolean = found !== null;
  if (!hasNotes) {
    let cow: [[u32, u32], [u32, u32], Cow<string, string>] | null = null;
    outer: for (const part of detailss) {
      for (const label of part.value.labels.all()) {
        if (cowDeref2<string>(label[2]) === "") continue;
        cow = label;
        break outer;
      }
    }
    hasNotes = cow !== null;
  }
  if (hasNotes) out.push(10);
  for (const text of [texts, messageTexts, texts2] as const) {
    if (text === "") continue;
    out.push(10);
    writeLikeBunError(out, meta, Kind0.Note, Buf.ofText(text), null);
  }
  for (const part of detailss) {
    for (const label of part.value.labels.all()) {
      if (cowDeref2<string>(label[2]) === "") continue;
      const line = label[0][0];
      const column = label[0][1];
      const text = label[2];
      const sourceLines = pinned(lines(result, [line, line], meta, cache));
      const sourceLines2 = sourceLines.length > 0 && sourceLines.room[0].length <= 1000 ? sourceLines.room[0] : null;
      const spot: [[Bytes, u32, u32], Lasting<Bytes[]>] = [[file.bytes(), line, column], sourceLines2 !== null ? [sourceLines2] : []];
      out.push(10);
      writeLikeBunError(out, meta, Kind0.Note, Buf.ofText(cowDeref2(text)), spot);
    }
  }
  out.push(10);
  return hasNotes;
}

/** Prints `12 problems (3 errors, 9 warnings)` and how many of them `--fix` can fix. The last line gets no newline. */
function writePrettySummary(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const counts = pinned(Counts.default());
  for (const result of results) counts.add(result.counts.copy());
  const errors = plural(counts.errors, "error");
  const warnings = plural(counts.warnings, "warning");
  const problems = plural(counts.errors + counts.warnings, "problem");
  let x: true | null;
  if (meta.color) {
    out.addShort(0x6d315b1bn, 4);
    out.addText(problems);
    out.addText("\u001b[0m \u001b[2m(\u001b[0m");
    x = true;
  } else {
    out.addText(problems);
    out.addShort(0x2820n, 2);
    x = true;
  }
  if (counts.errors === 0) {
    let x: true | null;
    if (meta.color) {
      out.addShort(0x6d325b1bn, 4);
      out.addText(errors);
      out.addShort(0x6d305b1bn, 4);
      x = true;
    } else {
      out.addText(errors);
      x = true;
    }
  } else {
    let x: true | null;
    if (meta.color) {
      out.addShort(0x6d31335b1bn, 5);
      out.addText(errors);
      out.addShort(0x6d305b1bn, 4);
      x = true;
    } else {
      out.addText(errors);
      x = true;
    }
  }
  if (counts.warnings === 0) {
    let x: true | null;
    if (meta.color) {
      out.addShort(0x202c6d325b1bn, 6);
      out.addText(warnings);
      out.addShort(0x6d305b1b29n, 5);
      x = true;
    } else {
      out.addShort(0x202cn, 2);
      out.addText(warnings);
      out.push(41);
      x = true;
    }
  } else {
    let x: true | null;
    if (meta.color) {
      out.addText("\u001b[2m,\u001b[0m \u001b[33m");
      out.addText(warnings);
      out.addText("\u001b[0m\u001b[2m)\u001b[0m");
      x = true;
    } else {
      out.addShort(0x202cn, 2);
      out.addText(warnings);
      out.push(41);
      x = true;
    }
  }
  const fixable = counts.fixableErrors + counts.fixableWarnings;
  if (fixable > 0) {
    let x: true | null;
    if (meta.color) {
      out.addShort(0x6d325b1b0an, 5);
      out.addDigits(fixable);
      out.addText(" can be fixed with\u001b[0m \u001b[36m--fix\u001b[0m");
      x = true;
    } else {
      out.push(10);
      out.addDigits(fixable);
      out.addText(" can be fixed with --fix");
      x = true;
    }
  }
}

export function writePretty(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  "use inline";
  writePrettyProblems(out, results, meta);
  if (meta.isNative && out.length !== 0) {
    out.add(endsWithText(out.bytes(), "\n") ? letters("\n") : letters("\n\n"));
    writePrettySummary(out, results, meta);
  }
}

function writePrettyProblems(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const problems = pinned(excerptAll(results));
  if (problems.length <= GROUP_THRESHOLD || meta.showsAll) {
    const cache = pinned(FileCache.new(new Pulled<Problem>(problems.all()), meta));
    const problems2 = problems.all();
    for (let i = 0; i < problems2.length; i++) {
      const problem = problems2[i];
      if (i > 0) out.push(10);
      writePrettyProblem(out, problem, meta, cache);
    }
    return;
  }
  const groups = pinned(grouped(problems.all(), meta.isNative));
  const detailedCount = Math.min(groups.length, MAX_GROUPS);
  const room = pinned(
    FileCache.new(
      new Pulled<Problem>(
        [],
        (function* (): Generator<Problem> {
          for (let i = 0; i < detailedCount; i++) yield groups.room[i].room[0];
        })(),
      ),
      meta,
    ),
  );
  for (let i = 0; i < detailedCount; i++) {
    const group = groups.room[i];
    const hasNotes = writePrettyProblem(out, group.room[0], meta, room);
    if (group.length > 1) {
      if (hasNotes && meta.isNative) out.push(10);
      const files = pinned(byFile(group.all()));
      let x: true | null;
      if (meta.color) {
        out.addText("    \u001b[1m\u001b[33m");
        out.addDigits(group.length);
        out.addText(" times\u001b[0m\u001b[2m in ");
        out.addText(plural(files.length, "file"));
        out.addShort(0xa6d305b1bn, 5);
        x = true;
      } else {
        out.addShort(0x20202020n, 4);
        out.addDigits(group.length);
        out.addText(" times in ");
        out.addText(plural(files.length, "file"));
        out.push(10);
        x = true;
      }
      const all = files.all();
      const count = Math.min(all.length, MAX_FILES);
      for (let i2 = 0; i2 < count; i2++) {
        const [first, count2] = all[i2];
        const path = pinned(displayPath(first.result.path.bytes(), meta.cwd));
        let x: true | null;
        if (meta.color) {
          const how = Formatter.with(671088672, 4, null);
          out.addShort(0x202020202020n, 6);
          out.addText(how.number(String(count2)));
          out.addShort(0x6d36335b1b2020n, 7);
          addAsUtf8(out, path.bytes());
          out.addText("\u001b[0m\u001b[2m:");
          out.addDigits(displayPosition(first.message, meta.isOxlint)[0]);
          out.addShort(0xa6d305b1bn, 5);
          x = true;
        } else {
          const how = Formatter.with(671088672, 4, null);
          out.addShort(0x202020202020n, 6);
          out.addText(how.number(String(count2)));
          out.addShort(0x2020n, 2);
          addAsUtf8(out, path.bytes());
          out.push(58);
          out.addDigits(displayPosition(first.message, meta.isOxlint)[0]);
          out.push(10);
          x = true;
        }
      }
      if (files.length > MAX_FILES) {
        let x: true | null;
        if (meta.color) {
          out.addText("      \u001b[2mand ");
          out.addText(plural(files.length - MAX_FILES, "more file"));
          out.addShort(0xa6d305b1bn, 5);
          x = true;
        } else {
          out.addText("      and ");
          out.addText(plural(files.length - MAX_FILES, "more file"));
          out.push(10);
          x = true;
        }
      }
    }
    out.push(10);
  }
  const compact = Math.min(groups.length - detailedCount, MAX_COMPACT_GROUPS);
  const to = detailedCount + compact;
  for (let i = detailedCount; i < to; i++) {
    const group = groups.room[i];
    const firstLine = split(group.room[0].message.message.bytes(), letters("\n")).next() ?? NOTHING;
    let x: true | null;
    if (meta.color) {
      const how = Formatter.with(671088672, 4, null);
      const all = cowDeref_U8s(linked(group.room[0].rule().bytes(), group.room[0].message, meta));
      out.addShort(0x2020n, 2);
      out.addText(how.number(String(group.length)));
      out.addShort(0x2020n, 2);
      addAsUtf8(out, firstLine);
      out.addShort(0x6d325b1b2020n, 6);
      addAsUtf8(out, all);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const how = Formatter.with(671088672, 4, null);
      const all = cowDeref_U8s(linked(group.room[0].rule().bytes(), group.room[0].message, meta));
      out.addShort(0x2020n, 2);
      out.addText(how.number(String(group.length)));
      out.addShort(0x2020n, 2);
      addAsUtf8(out, firstLine);
      out.addShort(0x2020n, 2);
      addAsUtf8(out, all);
      out.push(10);
      x = true;
    }
  }
  const from = detailedCount + compact;
  let count: usize = 0;
  for (let i = from; i < groups.length; i++) count += groups.room[i].length;
  if (count > 0) {
    let x: true | null;
    if (meta.color) {
      out.addText("  \u001b[2mand ");
      out.addText(plural(count, "more problem"));
      out.addShort(0x20666f20n, 4);
      out.addText(plural(groups.length - detailedCount - compact, "other kind"));
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      out.addShort(0x20646e612020n, 6);
      out.addText(plural(count, "more problem"));
      out.addShort(0x20666f20n, 4);
      out.addText(plural(groups.length - detailedCount - compact, "other kind"));
      out.push(10);
      x = true;
    }
  }
  if (compact > 0) out.push(10);
  out.addText(tinted(meta.color, c => `${c.cyan}bun lint --all${c.r}${c.d}  show every problem${c.r}`));
}

/** An attribute value, without the quotes. */
function attribute(text: Bytes): Buf {
  const out = pinned(new Buf(text.length));
  for (const byte of text) out.add(xmlEscapeEntity(byte) ?? oneByte(byte));
  return out.moved();
}

function writeAgentProblem(out: Pinned<Buf>, group: Lasting<Problem[]>, meta: Pinned<Meta>, cache: Pinned<FileCache>): void {
  if (group.length === 0) return;
  const problem = group[0];
  const messageWithHelp = withHelp(problem, cache);
  const message = messageWithHelp ?? problem.message;
  const result = problem.result;
  const tag = problem.isError() ? "error" : "warning";
  const [line, column]: [u32, u32] = displayPosition(message, meta.isOxlint);
  out.push(60);
  out.addText(tag);
  out.addShort(0x223d656c696620n, 7);
  addAsUtf8(out, attribute(displayPath(result.path.bytes(), meta.cwd).bytes()).bytes());
  out.addShort(0x223d656e696c2022n, 8);
  out.addDigits(line);
  out.addText('" column="');
  out.addDigits(column);
  out.push(34);
  const rule = pinned(problem.rule());
  if (rule.length !== 0) {
    out.addShort(0x223d656c757220n, 7);
    addAsUtf8(out, attribute(rule.bytes()).bytes());
    out.push(34);
  }
  if (message.fix !== null) out.addText(' fixable="true"');
  if (group.length > 1) {
    out.addShort(0x223d73656d697420n, 8);
    out.addDigits(group.length);
    out.push(34);
  }
  out.addShort(0xa3en, 2);
  out.add(message.message.bytes());
  out.push(10);
  if (result.text !== null && line >= 1) {
    const first = Math.max(Math.max(line - 2, 0), 1);
    const sourceLines = pinned(lines(result, [first, (line + 1) >>> 0], meta, cache));
    // A trailing blank line adds nothing.
    if (
      sourceLines.length > (((line - first) >>> 0) + 1) >>> 0 &&
      sourceLines.length > 0 &&
      trimAscii(sourceLines.room[sourceLines.length - 1]).length === 0
    )
      sourceLines.length > 0 ? sourceLines.pop() : null;
    if (sourceLines.all().every(x => x.length <= 1000) && sourceLines.length !== 0) {
      const from = Math.max(column - 1, 0);
      const end = message.end;
      const to = end !== null && end[0] === line ? Math.max(end[1] - 1, 0) : null;
      writeAgentSource(out, first, sourceLines.all(), line, [from, to]);
    }
  }
  const first: [[u32, u32], string] = [[message.line, message.column], message.firstLabel()];
  const details = message.details;
  const all: Lasting<Gc<Ref<Details>>[]> = details !== null ? [details] : [];
  const all2: Lasting<[[u32, u32], string][]> = [first];
  for (const item of all2) {
    const line = item[0][0];
    const column = item[0][1];
    const text = item[1];
    if (text !== "") {
      out.addText('<label line="');
      out.addDigits(line);
      out.addText('" column="');
      out.addDigits(column);
      out.addShort(0x3e22n, 2);
      out.addText(text);
      out.addText("</label>\n");
    }
  }
  for (const part of all) {
    for (const label of part.value.labels.all()) {
      const [line, column] = label[0];
      const text = cowDeref2<string>(label[2]);
      if (text !== "") {
        out.addText('<label line="');
        out.addDigits(line);
        out.addText('" column="');
        out.addDigits(column);
        out.addShort(0x3e22n, 2);
        out.addText(text);
        out.addText("</label>\n");
      }
    }
  }
  const all3: Lasting<[string, string][]> = [
    ["help", message.help()],
    ["note", message.note()],
  ];
  for (const [tag, text] of all3) {
    if (text !== "") {
      out.push(60);
      out.addText(tag);
      out.push(62);
      out.addText(text);
      out.addShort(0x2f3cn, 2);
      out.addText(tag);
      out.addShort(0xa3en, 2);
    }
  }
  for (const suggestion of message.suggestions.all()) {
    out.addText("<suggestion>");
    addAsUtf8(out, suggestion.message.bytes());
    out.addText("</suggestion>\n");
  }
  if (group.length > 1) {
    out.addShort(0x3e6f736c613cn, 6);
    const count = Math.min(group.length - 1, MAX_LOCATIONS);
    for (let i = 0; i < count; i++) {
      const other = group[1 + i];
      const path = pinned(displayPath(other.result.path.bytes(), meta.cwd));
      const space = i > 0 ? " " : "";
      const [line, column]: [u32, u32] = displayPosition(other.message, meta.isOxlint);
      out.addText(space);
      addAsUtf8(out, path.bytes());
      out.push(58);
      out.addDigits(line);
      out.push(58);
      out.addDigits(column);
    }
    if (group.length - 1 > MAX_LOCATIONS) {
      out.addShort(0x20646e6120n, 5);
      out.addDigits(group.length - 1 - MAX_LOCATIONS);
      out.addShort(0x65726f6d20n, 5);
    }
    out.addShort(0xa3e6f736c612f3cn, 8);
  }
  out.addShort(0x2f3cn, 2);
  out.addText(tag);
  out.addShort(0xa3en, 2);
}

const MAX_LOCATIONS: usize = 10;

export function writeAgent(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const problems = pinned(excerptAll(results));
  if (problems.length <= GROUP_THRESHOLD || meta.showsAll) {
    const cache = pinned(FileCache.new(new Pulled<Problem>(problems.all()), meta));
    for (const problem of problems.all()) writeAgentProblem(out, [problem], meta, cache);
  } else {
    const groups = pinned(grouped(problems.all(), false));
    const listedCount = Math.min(groups.length, MAX_GROUPS + MAX_COMPACT_GROUPS);
    const room = pinned(
      FileCache.new(
        new Pulled<Problem>(
          [],
          (function* (): Generator<Problem> {
            for (let i = 0; i < listedCount; i++) yield groups.room[i].room[0];
          })(),
        ),
        meta,
      ),
    );
    for (let i = 0; i < listedCount; i++) {
      const group = groups.room[i];
      writeAgentProblem(out, group.all(), meta, room);
    }
    let count: usize = 0;
    for (let i = listedCount; i < groups.length; i++) count += groups.room[i].length;
    if (count > 0) {
      out.addText("<not-shown>");
      out.addText(plural(count, "more problem"));
      out.addShort(0x20666f20n, 4);
      out.addText(plural(groups.length - listedCount, "other kind"));
      out.addText(". Run `bun lint --all` to list every problem, or `bun lint <path>` to lint one file or directory.</not-shown>\n");
    }
  }
  // The caller adds the last newline.
  if (problems.length !== 0 && out.length > 0) out.pop();
}

/** `::error file=a.js,line=1,col=1,endLine=1,endColumn=10,title=no-var::Unexpected var.` */
export function writeGithub(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  // GitHub resolves the path from the repository root, wherever the step runs.
  const path = GITHUB_WORKSPACE.get();
  const workspace: Pinned<Buf> | null = path !== null ? fromNative(path) : null;
  const from: Bytes = workspace !== null ? workspace.bytes() : meta.cwd;
  const all = excerptAll(results).all();
  for (let i = 0; i < all.length; i++) {
    const problem = all[i];
    if (i > 0) out.push(10);
    const { result, message } = problem;
    const path = pinned(fromNative(result.path.bytes()));
    const path2 = isAbsolute(path.bytes()) ? pinned(lintPathsRelative(from, path.bytes())) : path;
    const position = displayPosition(message, meta.isOxlint);
    const line = position[0] | 0;
    const column = position[1] | 0;
    const start = Math.max(line, 1);
    const start2 = Math.max(column, 1);
    const end = message.end;
    let end2: [i32, i32] | null;
    if (end !== null) {
      const end3 = end[0] | 0;
      const end4 = end[1] | 0;
      end2 = (orderOf(end3, start) || orderOf(end4, start2)) >= 0 ? [end[0] | 0, end[1] | 0] : null;
    } else {
      end2 = null;
    }
    const [endLine, endColumn]: [i32, i32] = end2 ?? [start, start2];
    const x = problem.isError() ? "error" : "warning";
    const actionProperty = githubActionProperty(path2.bytes());
    const rule = pinned(problem.rule());
    const formatter = new Formatter();
    actionProperty.fmt(formatter);
    const formatter2 = new Formatter();
    githubActionProperty((rule.length === 0 ? pinned(Buf.ofText("bun lint")) : rule).bytes()).fmt(formatter2);
    out.addShort(0x3a3an, 2);
    out.addText(x);
    out.addShort(0x3d656c696620n, 6);
    out.addText(formatter.text);
    out.addShort(0x3d656e696c2cn, 6);
    out.addText(String(start));
    out.addShort(0x3d6c6f632cn, 5);
    out.addText(String(start2));
    out.addText(",endLine=");
    out.addText(String(endLine));
    out.addText(",endColumn=");
    out.addText(String(endColumn));
    out.addShort(0x3d656c7469742cn, 7);
    out.addText(formatter2.text);
    out.addShort(0x3a3an, 2);
    const text = pinned(
      replaceOwned(replaceOwned(message.message.bytes(), letters("%"), letters("%25")).bytes(), letters("\r"), letters("%0D")),
    );
    out.add(replaceOwned(text.bytes(), letters("\n"), letters("%0A")).bytes());
  }
}

class OfExcerptRule {
  static hashOne(self: Rule): u64 {
    "use inline";
    return partsHashOne<Rule>(self, ruleHash_231);
  }

  static eq(self: Rule, other: Rule): boolean {
    "use inline";
    return ruleEq(self, other);
  }
}
