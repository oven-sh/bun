"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Records, chunkRecordsBy } from "../../../rust/records.ts";
import { Vec, filled, partitionPoint, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trimRight } from "../../bun-alloc/index.ts";
import { containsChar, immutableLastIndexOfChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespaceEnd, trimUnicodeWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey2, sortSliceUnstable_U8sAndU32 } from "../../collections/index-sort.ts";
import { u32AndU32AndU32CmpOrd2 } from "../../common/answers.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import { slice } from "../ast/index.ts";
import { Severity } from "../context.ts";
import { Fix, SuggestionKind } from "../fix.ts";
import { type ConfigComment, Label } from "./directives.ts";
import { DataKind, type LintMessage, Locator, type RuleId, RuleIdKind, Suggestion, Suppression } from "./message.ts";
import { pluginPrefix } from "../rule.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

export class Input implements Value {
  constructor(
    readonly file: File,
    readonly reportUnused: Severity,
    readonly wantsFixes: boolean,
    /** The enabled rules that didn't run. Comments that disable them aren't reported. */
    readonly rulesToIgnore: Lasting<RuleId[]>,
    /**
     * True if there are more such rules, whose names aren't known here. Only called for a comment that suppresses
     * nothing.
     */
    readonly hasSkippedRules: () => boolean,
    /**
     * True if Bun knows what the rule named in a comment reports. It doesn't for a rule that oxlint has and Bun lacks,
     * so a comment that disables such a rule is never reported.
     */
    readonly knowsRule: (a: Bytes) => boolean,
  ) {}
}

/** The parts of a disabling comment that the comment ending its range needs. */
class Open implements Value {
  constructor(
    readonly start: u32,
    readonly prefix: Bytes,
    readonly nameSpan: Span,
    readonly comment: Span,
    readonly justification: Bytes,
  ) {}
}

/** `Interval<u32, DisabledRule>` */
class Range implements Value {
  constructor(
    public start: u32,
    public stop: u32,
    /** As written. `null` means all rules. */
    public name: Bytes | null,
    public nameSpan: Span,
    public prefix: Bytes,
    /**
     * The comment that's reported if the range suppresses nothing, with its delimiters. It's the one that ends the
     * range, if there is one.
     */
    public comment: Span,
    /** `-line` or `-next-line` */
    public isSingleLine: boolean,
    public justification: Bytes,
    public isUsed: boolean,
  ) {}

  moved(): Range {
    return new Range(
      this.start,
      this.stop,
      this.name,
      this.nameSpan,
      this.prefix,
      this.comment,
      this.isSingleLine,
      this.justification,
      this.isUsed,
    );
  }

  become(this: Pinned<Range>, other: Range): void {
    this.start = other.start;
    this.stop = other.stop;
    this.name = other.name;
    this.nameSpan = other.nameSpan;
    this.prefix = other.prefix;
    this.comment = other.comment;
    this.isSingleLine = other.isSingleLine;
    this.justification = other.justification;
    this.isUsed = other.isUsed;
  }
}

/** The number of whitespace bytes at the start of `text`. */
function spaceLen(text: Bytes): usize {
  "use inline";
  return text.length - trimUnicodeWhitespaceStart(text).length;
}

/** `collect_rule_names`. `offset` is where `text` starts. */
function disableOxlintNames(text: Bytes, offset: u32): Vec<[Bytes, Span]> {
  const found = pinned(new Vec<[Bytes, Span]>(96));
  const end = text.length;
  let start: usize | null = null;
  let end2: usize = end;
  let at: usize = 0;
  let isAfterSpace: boolean = false;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const space = spaceLen(cut(text, at));
    // ` -- why`, ` - why`
    const next = cut(text, at + 1);
    if (byte === ch("-") && ((next.length > 0 && next[0] === ch("-")) || (isAfterSpace && spaceLen(next) > 0))) {
      end2 = at;
      break;
    }
    if (byte === ch(",") || space > 0) {
      const start2 = start;
      start = null;
      if (start2 !== null) {
        const span = Span.new((offset + (start2 >>> 0)) >>> 0, (offset + (at >>> 0)) >>> 0);
        found.push([cut(text, start2, at), span]);
      }
    } else if (start === null) {
      start = at;
    }
    isAfterSpace = space > 0;
    at += Math.max(space, 1);
  }
  if (start !== null) {
    const span = Span.new((offset + (start >>> 0)) >>> 0, (offset + (end2 >>> 0)) >>> 0);
    found.push([cut(text, start, end2), span]);
  }
  return found.moved();
}

/** True if a comment that lists `name` applies to the rule `id`. */
function nameMatchesRule(name: Bytes, id: RuleId): boolean {
  switch (id.kind) {
    case RuleIdKind.Known: {
      const meta = id.value;
      if (!containsChar(bytesNear(meta.name), ch("/"))) {
        const lastIndex = immutableLastIndexOfChar(name, ch("/"));
        const short = lastIndex !== null ? cut(name, lastIndex + 1) : name;
        return isText(short, meta.name);
      }
      const idMeta = id.value;
      const rest = stripSuffix(name, idMeta.name);
      const bytes = rest !== null ? stripSuffix(rest, "/") : null;
      return bytes !== null && isText(bytes, pluginPrefix(idMeta.plugin));
    }
    case RuleIdKind.Js: {
      const rule = id.value;
      return isSame(name, rule.id);
    }
    case RuleIdKind.Named:
      return isSame(name, id.second);
    case RuleIdKind.Unknown:
      return false;
  }
}

/** `compute_comment_fix_span`: the whole line, if nothing else is on it. */
function removalOf(text: Bytes, comment: Span): Span {
  const { start, end } = comment;
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, start), 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const index = indexOfCharUsize(cut(text, end), 10);
  const lineEnd = index !== null ? end + index + 1 : text.length;
  const isOnlyOnLine =
    trimUnicodeWhitespaceEnd(cut(text, lineStart, start)).length === 0 && trimUnicodeWhitespaceEnd(cut(text, end, lineEnd)).length === 0;
  if (isOnlyOnLine) return Span.new(lineStart >>> 0, lineEnd >>> 0);
  return comment;
}

/** `RuleCommentRule::create_fix`: removes one of several names. */
function removalFromList(text: Bytes, comment: Span, name: Span, prefix: Bytes): Span | null {
  if (!(comment.start <= name.start && name.start <= text.length)) return null;
  const before = cut(text, comment.start, name.start);
  const beforeTrimmed = trimUnicodeWhitespaceEnd(before);
  if (endsWithText(beforeTrimmed, ",")) return Span.new((((comment.start + (beforeTrimmed.length >>> 0)) >>> 0) - 1) >>> 0, name.end);
  if (!(name.end <= comment.end && comment.end <= text.length)) return null;
  const after = cut(text, name.end, comment.end);
  const afterTrimmed = trimUnicodeWhitespaceStart(after);
  const spaceAfter = (after.length - afterTrimmed.length) >>> 0;
  const afterComma = stripPrefix(afterTrimmed, ",");
  if (afterComma !== null) {
    const spaceAfterComma = (afterComma.length - trimUnicodeWhitespaceStart(afterComma).length) >>> 0;
    return Span.new(name.start, (((((name.end + spaceAfter) >>> 0) + 1) >>> 0) + spaceAfterComma) >>> 0);
  }
  if (
    spaceAfter > 0 &&
    !(
      afterTrimmed.length === 0 ||
      (afterTrimmed.length >= 1 && afterTrimmed[0] === ch("-")) ||
      (afterTrimmed.length >= 2 && afterTrimmed[0] === ch("*") && afterTrimmed[1] === ch("/"))
    )
  )
    return Span.new(name.start, (name.end + spaceAfter) >>> 0);
  // It has to follow another name, not the word that makes the comment a directive.
  const spaceBefore = (before.length - beforeTrimmed.length) >>> 0;
  const end = beforeTrimmed.length;
  let found: usize | null = null;
  for (let item = end - 1; item >= 0; item--) {
    if (beforeTrimmed[item] === ch(",") || spaceLen(cut(beforeTrimmed, item)) > 0) {
      found = item;
      break;
    }
  }
  const wordStart = found !== null ? found + 1 : 0;
  const prefixBytes = stripPrefixBytes(cut(beforeTrimmed, wordStart), prefix);
  const rest = prefixBytes !== null ? stripPrefix(prefixBytes, "-disable") : null;
  const isRule = !(rest !== null && (rest.length === 0 || isText(rest, "-next-line") || isText(rest, "-line")));
  return spaceBefore > 0 && isRule ? Span.new((name.start - spaceBefore) >>> 0, name.end) : null;
}

/** The contents of `comment`, without its delimiters. */
function contentOf(text: Bytes, comment: Span): Span {
  const bytes = comment.start <= text.length ? cut(text, comment.start) : NOTHING;
  if (bytes.length >= 2 && bytes[0] === ch("/") && bytes[1] === ch("*")) return comment.shrink(2, 2);
  if (bytes.length >= 1 && bytes[0] === ch("<")) return comment.shrink(4, 0);
  if (bytes.length >= 1 && bytes[0] === ch("-")) return comment.shrink(3, 0);
  return comment.shrink(2, 0);
}

/**
 * `DisableDirectivesBuilder::build_impl`. Also returns the comments that enable something that isn't disabled: the
 * prefix, the name, and the span to report.
 */
function disableOxlintRanges(
  file: File,
  comments: Lasting<ConfigComment[]>,
): [Pinned<Records<Range>>, Pinned<Vec<[Bytes, Bytes | null, Span]>>] {
  const text = file.hir.text;
  const ranges = pinned(new Records<Range>());
  const unusedEnables = pinned(new Vec<[Bytes, Bytes | null, Span]>());
  let all: Open | null = null;
  const byName = pinned(HashMap.default2<Bytes, Open, typeof OfBytes4>(OfBytes4));
  for (const comment of comments) {
    const content = contentOf(text, comment.span);
    const all2 = slice(file, comment.labelSpan);
    const prefix = 6 <= all2.length ? cut(all2, 0, 6) : NOTHING;
    const span = Span.new(Math.min(comment.labelSpan.end, content.end), content.end);
    const names = pinned(disableOxlintNames(slice(file, span), span.start));
    switch (comment.label) {
      case Label.Disable: {
        if (names.length === 0) {
          if (all === null) all = new Open(/* start */ content.end, prefix, comment.span, comment.span, slice(file, comment.justification));
          break;
        }
        const bytess = names.all();
        for (const [name, span] of bytess) {
          byName.findOrInsertWith(
            name,
            () => new Open(/* start */ content.end, prefix, span, comment.span, slice(file, comment.justification)),
          );
        }
        break;
      }
      case Label.DisableNextLine: {
        // Up to the end of the next line.
        const rest = cut(text, content.end);
        const index = indexOfCharUsize(rest, 10);
        const thisLine = index !== null ? index + 1 : rest.length;
        const next = cut(rest, thisLine);
        const nextIndexOfCharUsize = indexOfCharUsize(next, 10);
        const nextLine = nextIndexOfCharUsize !== null ? nextIndexOfCharUsize + 1 : next.length;
        const stop = thisLine + trimRight(cut(next, 0, nextLine), letters("\r\n")).length;
        const start = content.end;
        const stop2 = (content.end + (stop >>> 0)) >>> 0;
        if (names.length === 0) {
          ranges.push(
            new Range(
              start,
              stop2,
              /* name */ null,
              comment.span,
              prefix,
              comment.span,
              /* isSingleLine */ true,
              slice(file, comment.justification),
              /* isUsed */ false,
            ),
          );
        } else {
          for (const name of names.all()) {
            const name2: Bytes | null = name[0];
            ranges.push(
              new Range(
                start,
                stop2,
                name2,
                name[1],
                prefix,
                comment.span,
                /* isSingleLine */ true,
                slice(file, comment.justification),
                /* isUsed */ false,
              ),
            );
          }
        }
        break;
      }
      case Label.DisableLine: {
        const before = cut(text, 0, content.start);
        const lastIndex = immutableLastIndexOfChar(before, 10);
        const line = lastIndex !== null ? lastIndex + 1 : 0;
        const start = line >>> 0;
        const stop = content.start;
        if (names.length === 0) {
          ranges.push(
            new Range(
              start,
              stop,
              /* name */ null,
              comment.span,
              prefix,
              comment.span,
              /* isSingleLine */ true,
              slice(file, comment.justification),
              /* isUsed */ false,
            ),
          );
        } else {
          for (const name of names.all()) {
            const name2: Bytes | null = name[0];
            ranges.push(
              new Range(
                start,
                stop,
                name2,
                name[1],
                prefix,
                comment.span,
                /* isSingleLine */ true,
                slice(file, comment.justification),
                /* isUsed */ false,
              ),
            );
          }
        }
        break;
      }
      case Label.Enable: {
        if (names.length === 0) {
          const it = all;
          all = null;
          if (it !== null) {
            const name: Bytes | null = null as Bytes | null;
            const nameSpan = comment.span;
            ranges.push(
              new Range(
                it.start,
                /* stop */ content.start,
                name,
                nameSpan,
                it.prefix,
                comment.span,
                /* isSingleLine */ false,
                it.justification,
                /* isUsed */ false,
              ),
            );
          } else {
            unusedEnables.push([prefix, null, content]);
          }
        }
        const bytess = names.all();
        for (const [name, span] of bytess) {
          const i = byName.find(name);
          const it = i !== null ? byName.rows.remove_4<Open, Vec<Open>, Open>(i) : null;
          if (it !== null) {
            const name2: Bytes | null = name;
            ranges.push(
              new Range(
                it.start,
                /* stop */ content.start,
                name2,
                span,
                it.prefix,
                comment.span,
                /* isSingleLine */ false,
                it.justification,
                /* isUsed */ false,
              ),
            );
          } else {
            unusedEnables.push([prefix, name, span]);
          }
        }
        break;
      }
    }
  }
  // Up to the end of the file.
  const open = all;
  const opens: Lasting<Open[]> = open !== null ? [open] : [];
  const iterator = pinned(byName.intoIter());
  for (const open of opens) {
    ranges.push(
      new Range(
        open.start,
        /* stop */ text.length >>> 0,
        /* name */ null,
        open.nameSpan,
        open.prefix,
        open.comment,
        /* isSingleLine */ false,
        open.justification,
        /* isUsed */ false,
      ),
    );
  }
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const name: Bytes | null = it[0];
    const it2 = it[1];
    ranges.push(
      new Range(
        it2.start,
        /* stop */ text.length >>> 0,
        name,
        it2.nameSpan,
        it2.prefix,
        it2.comment,
        /* isSingleLine */ false,
        it2.justification,
        /* isUsed */ false,
      ),
    );
  }
  sortSliceByKey2(ranges.all(), (it: Pinned<Range>): [u32, u32, u32] => [it.start, it.stop, it.nameSpan.start], u32AndU32AndU32CmpOrd2);
  return [ranges, unusedEnables];
}

/** The part of a rule's name after the last `/`. Names that match the same rule share it. */
function lastPart(name: Bytes): Bytes {
  "use inline";
  const lastIndex = immutableLastIndexOfChar(name, ch("/"));
  return lastIndex !== null ? cut(name, lastIndex + 1) : name;
}

/**
 * The ranges grouped by the rule they apply to. Finding the ones that overlap a message takes time proportional to
 * their number plus the logarithm of the number of ranges.
 */
class Index implements Value {
  constructor(
    /**
     * The last part of the name, which is empty for all rules, and the range's number. Sorted. So a name's ranges are
     * ordered by start, and form a balanced search tree whose root is the middle one.
     */
    readonly entries: Inline<Pinned<Vec<[Bytes, u32]>>>,
    /** For each entry: the last position where a range in its subtree stops. */
    readonly lastStop: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  moved(): Index {
    return new Index(this.entries.moved(), this.lastStop.moved());
  }

  static new(ranges: Lasting<Range[]>, positions: Lasting<[[u32, u32], [u32, u32]][]>): Index {
    const count = ranges.length;
    const entries = pinned(new Vec<[Bytes, u32]>());
    entries.reserve(count);
    for (let i = 0; i < count; i++) {
      const name = ranges[i].name;
      entries.push([name !== null ? lastPart(name) : NOTHING, i]);
    }
    sortSliceUnstable_U8sAndU32(entries.all());
    const index = pinned(new Index(entries.moved(), vecOf(filled(entries.length, [0, 0]))));
    let start: usize = 0;
    for (;;) {
      if (start >= index.entries.length) break;
      const name = index.entries.room[start][0];
      const len = partitionPoint(index.entries.room, start, index.entries.length, it => isSame(it[0], name));
      index.noteStops(positions, start, start + len);
      start += len;
    }
    return index.moved();
  }

  noteStops(this: Pinned<Index>, positions: Lasting<[[u32, u32], [u32, u32]][]>, start: usize, end: usize): [u32, u32] {
    if (start >= end) return [0, 0];
    const middle = start + Math.trunc((end - start) / 2);
    const own = positions[this.entries.room[middle][1]][1];
    const noteStops2 = this.noteStops(positions, start, middle);
    const x = noteStops2[0];
    const ownX = own[0];
    const x2 = noteStops2[1];
    const x3 = own[1];
    const x4 = (orderOf(x, ownX) || orderOf(x2, x3)) < 0 ? own : noteStops2;
    const y = this.noteStops(positions, middle + 1, end);
    const x5 = y[0];
    const x6 = x4[0];
    const x7 = y[1];
    const x8 = x4[1];
    const last = (orderOf(x5, x6) || orderOf(x7, x8)) < 0 ? x4 : y;
    this.lastStop.room[middle] = last;
    return last;
  }

  /** Adds the numbers of the ranges with the key `name` that overlap `start..end`, in ascending order. */
  overlapping(
    this: Pinned<Index>,
    name: Bytes,
    positions: Lasting<[[u32, u32], [u32, u32]][]>,
    given: [[u32, u32], [u32, u32]],
    found: Pinned<Vec<u32>>,
  ): void {
    const [start, end] = given;
    const first = partitionPoint(this.entries.room, 0, this.entries.length, it => orderOfBytes(it[0], name) < 0);
    const len = partitionPoint(this.entries.room, first, this.entries.length, it => isSame(it[0], name));
    this.search(positions, [first, first + len], [start, end], found);
  }

  search(
    this: Pinned<Index>,
    positions: Lasting<[[u32, u32], [u32, u32]][]>,
    given: [usize, usize],
    given2: [[u32, u32], [u32, u32]],
    found: Pinned<Vec<u32>>,
  ): void {
    const [first, last] = given;
    const [start, end] = given2;
    if (first >= last) return;
    const middle = first + Math.trunc((last - first) / 2);
    const item = this.lastStop.room[middle];
    const x = item[0];
    const startX = start[0];
    const x2 = item[1];
    const x3 = start[1];
    if ((orderOf(x, startX) || orderOf(x2, x3)) <= 0) return;
    this.search(positions, [first, middle], [start, end], found);
    const number = this.entries.room[middle][1];
    const [from, to] = positions[number];
    const fromX = from[0];
    const endX = end[0];
    const x4 = from[1];
    const x5 = end[1];
    if ((orderOf(fromX, endX) || orderOf(x4, x5)) < 0) {
      const x = to[0];
      const startX = start[0];
      const toX = to[1];
      const x2 = start[1];
      if ((orderOf(x, startX) || orderOf(toX, x2)) > 0) found.push(number);
      this.search(positions, [middle + 1, last], [start, end], found);
    }
  }
}

/**
 * Marks the messages that comments suppress, and adds a message for each unused comment. `comments` are the disabling
 * and enabling comments, in source order.
 */
export function apply(input: Input, comments: Lasting<ConfigComment[]>, problems: Pinned<Vec<Pinned<LintMessage>>>): void {
  const locator = Locator.new(input.file);
  const file = input.file;
  const [ranges, unusedEnables]: [Pinned<Records<Range>>, Pinned<Vec<[Bytes, Bytes | null, Span]>>] = disableOxlintRanges(file, comments);
  if (ranges.length === 0 && unusedEnables.length === 0) return;
  const all = ranges.all();
  const positions = pinned(new Vec<[[u32, u32], [u32, u32]]>());
  positions.reserve(all.length);
  for (const item of all) positions.push([locator.position(item.start), locator.position(item.stop)]);
  const index = pinned(Index.new(ranges.all(), positions.all()));
  const overlapping = pinned(new Vec<u32>(64));
  for (const problem of problems.all()) {
    if (problem.isFatal) continue;
    const id = problem.ruleId;
    if (id === null) continue;
    const { line: reportedStart, column: reportedStart2 } = problem;
    const x = problem.commentsApplyAt ?? [[reportedStart, reportedStart2], problem.end ?? [reportedStart, reportedStart2]];
    const [start, end] = x;
    overlapping.length = 0;
    index.overlapping(NOTHING, positions.all(), [start, end], overlapping);
    const forAllRules = overlapping.length;
    const ruleId = id;
    switch (ruleId.kind) {
      case RuleIdKind.Known: {
        const meta = ruleId.value;
        index.overlapping(lastPart(bytesNear(meta.name)), positions.all(), [start, end], overlapping);
        break;
      }
      case RuleIdKind.Js: {
        const rule = ruleId.value;
        index.overlapping(lastPart(rule.id), positions.all(), [start, end], overlapping);
        break;
      }
      case RuleIdKind.Named:
        index.overlapping(lastPart(ruleId.second), positions.all(), [start, end], overlapping);
        break;
      case RuleIdKind.Unknown:
        break;
    }
    if (forAllRules > 0 && overlapping.length > forAllRules) sortPart(overlapping.room, 0, overlapping.length, (x, y) => orderOf(x, y));
    for (const number of overlapping.all()) {
      const position = positions.room[number];
      const range = ranges.room[number];
      const [from, to] = position;
      const holds =
        !range.isSingleLine ||
        ((orderOf(from[0], start[0]) || orderOf(from[1], start[1])) <= 0 && (orderOf(start[0], to[0]) || orderOf(start[1], to[1])) < 0);
      if (holds && (range.name === null || nameMatchesRule(range.name, id))) {
        range.isUsed = true;
        problem.suppressions.push(Suppression.directive(range.justification));
      }
    }
  }
  if (input.reportUnused === Severity.Off) return;
  const report = (span: Span, message: Pinned<Buf>, removal: Span | null): void => {
    const problem = pinned(locator.problem(span, input.reportUnused, null, message));
    problem.reported = 0xffffffff;
    if (removal !== null && input.wantsFixes) {
      problem.suggestions.push(
        new Suggestion(
          /* messageId */ { kind: CowKind.Borrowed, value: "" },
          /* message */ Buf.ofText("remove unused disable directive"),
          { kind: DataKind.None },
          new Fix(removal, new Buf()),
          SuggestionKind.Suggestion,
        ),
      );
    }
    problems.push(problem);
  };
  // One comment's ranges are adjacent, unless another comment's ranges start in between.
  for (const group of chunkRecordsBy(ranges.all(), (a, b) => a.comment.equals(b.comment))) {
    let range: Pinned<Range> | null;
    if (group.length > 0) {
      let count = 0;
      for (const item of group) {
        if (item.isUsed) continue;
        const name = item.name;
        if (
          !(name === null
            ? input.rulesToIgnore.length === 0 && !input.hasSkippedRules()
            : input.knowsRule(name) && !input.rulesToIgnore.some(x => nameMatchesRule(name, x)))
        )
          continue;
        count++;
      }
      range = count === group.length ? group[0] : null;
    } else {
      range = null;
    }
    if (range === null) {
      for (const item of group) {
        if (item.isUsed) continue;
        const name = item.name;
        if (
          !(name === null
            ? input.rulesToIgnore.length === 0 && !input.hasSkippedRules()
            : input.knowsRule(name) && !input.rulesToIgnore.some(x => nameMatchesRule(name, x)))
        )
          continue;
        const message = item.prefix;
        const message2 = item.name ?? letters("all");
        const removal = removalFromList(file.hir.text, item.comment, item.nameSpan, item.prefix);
        const nameSpan = item.nameSpan;
        const buf = pinned(new Buf());
        for (const item of [
          letters("Unused "),
          message,
          letters("-disable directive (no problems were reported from "),
          message2,
          letters(")."),
        ] as const) {
          buf.add(item);
        }
        report(nameSpan, buf, removal);
      }
      continue;
    }
    const message = range.prefix;
    const comment = range.comment;
    const buf = pinned(new Buf());
    for (const item of [letters("Unused "), message, letters("-disable directive (no problems were reported).")] as const) buf.add(item);
    report(comment, buf, removalOf(file.hir.text, range.comment));
  }
  const bytess = unusedEnables.all();
  for (const [prefix, name, span] of bytess) {
    const message = pinned(concat(letters("Unused "), prefix, letters("-enable directive (no matching "), prefix));
    message.addText("-disable directives were found");
    if (name !== null) message.add(concat(letters(" for "), name).bytes());
    message.addShort(0x2e29n, 2);
    report(span, message, null);
  }
}
