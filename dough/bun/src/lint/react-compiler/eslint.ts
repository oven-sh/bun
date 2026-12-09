"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { stripPrefixOfText, stripSuffixOfText } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecCopied } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray } from "dough";
import { immutableLastIndexOfChar, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { localeCompare } from "../../bun-core/string/immutable/icu-collation.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import { nodeAsExpr } from "../ast/node.ts";
import { type Detail, DetailKind, type Finding, type Suggestion } from "./finding.ts";
import { enclosingProperty, find } from "./oxlint.ts";
import type { File } from "../runner.ts";
import { lineCount, position } from "../source.ts";
import { type Position, Span } from "../span.ts";
import { Frame, LineColumn, write, writeRowsOf } from "../utils/code-frame.ts";
import { CompilerSuggestionOperation, ErrorCategory, formatCategoryHeading } from "../../react-compiler/diagnostics/index.ts";
import { BinOp } from "../../sema/hir.ts";

export class Report implements Value {
  constructor(
    readonly message: Pinned<Buf>,
    readonly span: Span,
    readonly suggestions: Pinned<Records<Suggested>>,
  ) {}
}

/** An element of `suggest`: `range` is replaced by `text`. */
class Suggested implements Value {
  constructor(
    readonly description: Inline<Pinned<Buf>>,
    public range: Span,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): Suggested {
    return new Suggested(this.description.moved(), this.range, this.text.moved());
  }

  become(this: Pinned<Suggested>, other: Suggested): void {
    this.description.become(other.description);
    this.range = other.range;
    this.text.become(other.text);
  }
}

/** `null` if the plugin reports nothing. */
export function render(file: File, finding: Pinned<Finding>): Report | null {
  const isParsedByBabel = endsWithText(file.path, ".ts") || endsWithText(file.path, ".tsx");
  const category = finding.category;
  const isAboutDependencies = category === ErrorCategory.MemoDependencies || category === ErrorCategory.EffectExhaustiveDependencies;
  const hasList = isParsedByBabel || !isAboutDependencies;
  // The plugin doesn't say where a function accesses a ref.
  const all = finding.details.all();
  const vec = pinned(new Vec<Detail>());
  for (const item of all) {
    const x =
      item.kind === DetailKind.Error &&
      item.message !== null &&
      finding.category === ErrorCategory.Refs &&
      (item.message === "The ref is accessed here" || item.message === "The ref is updated here");
    if (x) continue;
    if (!(hasList || inferredDependencies(item) === null)) continue;
    vec.push(item);
  }
  let details = vec;
  if (isAboutDependencies) {
    const details2 = details.all();
    let count = 0;
    for (const item of details2) {
      if (missingDependency(item) === null) break;
      count++;
    }
    if (count > details.length) return null;
    mergeSortSliceBy<Detail>(subarray(details.room, 0, count), (a, b) => {
      const a2 = missingDependency(a);
      const b2 = missingDependency(b);
      if (a2 !== null && b2 !== null) return compareDependencies(a2, b2);
      return 0;
    });
  }
  const details2 = details.all();
  const x = positionFrom(0, details2.length, i => {
    return details2[i].kind === DetailKind.Error;
  });
  if (x === null) return null;
  const detail = x < details.length ? details.room[x] : null;
  if (!(detail !== null && detail.kind === DetailKind.Error && detail.span !== null)) return null;
  const at = pluginSpan(file, finding, detail.span);
  const reason = pluginReason(file, finding, at);
  const errorDetail = isErrorDetail(finding, reason);
  if (errorDetail) {
    const to = x + 1;
    if (!(x <= to && to <= details.length)) return null;
    details = vecCopied(subarray(details.room, x, to));
  }
  const message = pinned(new Buf());
  message.addText(formatCategoryHeading(finding.category));
  message.addShort(0x203an, 2);
  message.addText(reason);
  const description = finding.description;
  if (description !== null) {
    message.addShort(0xa0an, 2);
    message.addText(description);
    message.push(ch("."));
  }
  for (const detail of details.all()) {
    let span: Span;
    let label: string | null;
    switch (detail.kind) {
      case DetailKind.Hint: {
        const hint = detail.message;
        message.addShort(0xa0an, 2);
        const list = inferredDependencies(detail);
        if (list !== null) {
          message.addText(INFERRED_DEPENDENCIES);
          writeDependencies(message, list);
          message.push(ch("`"));
        } else {
          message.addText(hint);
        }
        continue;
      }
      case DetailKind.Error:
        if (detail.span === null) continue;
        if (detail.span !== null) {
          const detailSpan = detail.span;
          const detailLabel = detail.message;
          span = pluginSpan(file, finding, detailSpan);
          label = detailLabel !== null ? detailLabel : null;
          break;
        }
        unreachable();
    }
    // `CompilerError.invariant()` repeats the reason if there's no other message.
    const label2 = errorDetail ? reason : label === null && finding.category === ErrorCategory.Invariant ? reason : (label ?? "");
    const start = position(file, span.start);
    const end = position(file, span.end);
    message.addShort(0xa0an, 2);
    if (isParsedByBabel) {
      writePath(message, file.path);
      message.push(58);
      message.addDigits(start.line);
      message.push(58);
      message.addDigits((start.column + 1) >>> 0);
      message.push(10);
    }
    if (!writeFrame(message, file, start, end, bytesNear(label2)) && !errorDetail) message.addText(label2);
    if (errorDetail) message.addShort(0xa0an, 2);
  }
  const suggestions: Lasting<Suggestion[]> = finding.suggestions.all();
  const suggestions2 = pinned(new Records<Suggested>());
  for (const suggestion of suggestions) {
    if (!(hasList || suggestion.description !== UPDATE_DEPENDENCIES)) continue;
    suggestions2.push(suggested(suggestion));
  }
  if (
    finding.category === ErrorCategory.Syntax &&
    suggestions2.length === 0 &&
    (reason === "Only object properties can be deleted" || reason === "Throw expressions are not supported")
  )
    suggestions2.push(new Suggested(Buf.ofText("Remove this line"), at, new Buf()));
  return new Report(message, at, suggestions2);
}

/** `makeSuggestions` */
function suggested(suggestion: Suggestion): Suggested {
  const text = suggestion.text ?? "";
  const sorted = pinned(new Buf());
  if (suggestion.description === UPDATE_DEPENDENCIES) {
    writeDependencies(sorted, text);
  } else {
    sorted.addText(text);
  }
  let range: Span;
  let text2: Pinned<Buf>;
  switch (suggestion.op) {
    case CompilerSuggestionOperation.InsertBefore:
      range = Span.empty(suggestion.range.start);
      text2 = sorted;
      break;
    case CompilerSuggestionOperation.InsertAfter:
      range = Span.empty(suggestion.range.end);
      text2 = sorted;
      break;
    case CompilerSuggestionOperation.Replace:
      range = suggestion.range;
      text2 = sorted;
      break;
    default:
      range = suggestion.range;
      text2 = new Buf();
      break;
  }
  return new Suggested(Buf.ofText(suggestion.description), range, text2.moved());
}

/** For a computed key in a pattern, the plugin's compiler points at the whole property. */
function pluginSpan(file: File, finding: Pinned<Finding>, at: Span): Span {
  "use inline";
  const isComputedKey =
    finding.category === ErrorCategory.Todo && finding.reason === "(BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern";
  if (isComputedKey) return enclosingProperty(file, at) ?? at;
  return at;
}

function pluginReason(file: File, finding: Pinned<Finding>, at: Span): string {
  const { category: x, reason } = finding;
  if (x === ErrorCategory.Todo && reason === "Logical assignment operators (||=, &&=, ??=) are not yet supported") {
    const binOp = find(file, at, (node): BinOp | null => {
      const expr = nodeAsExpr(node);
      if (expr === null) return null;
      const assignOp = expr.assignOp();
      if (assignOp === undefined) return null;
      return assignOp;
    });
    if (binOp !== null && binOp === BinOp.Or) return "(BuildHIR::lowerExpression) Handle ||= operators in AssignmentExpression";
    if (binOp !== null && binOp === BinOp.And) return "(BuildHIR::lowerExpression) Handle &&= operators in AssignmentExpression";
    if (binOp !== null && binOp === BinOp.Nullish) return "(BuildHIR::lowerExpression) Handle ??= operators in AssignmentExpression";
    return reason;
  }
  if (x === ErrorCategory.Todo && reason === "UpdateExpression where argument is a global is not yet supported")
    return "(BuildHIR::lowerExpression) Support UpdateExpression where argument is a global";
  return reason;
}

/**
 * True if the plugin's compiler makes this a `CompilerErrorDetail` rather than a `CompilerDiagnostic`. That has one
 * location, where the reason is repeated, and its message ends with an empty line. Here, anything thrown is a
 * diagnostic, whatever it is in the plugin's compiler.
 */
function isErrorDetail(finding: Pinned<Finding>, reason: string): boolean {
  switch (finding.category) {
    case ErrorCategory.Invariant:
      if (
        reason === "(BuildHIR::lowerAssignment) Could not find binding for declaration." ||
        reason === "(BuildHIR::lowerExpression) Found an invalid UpdateExpression without a previously reported error" ||
        reason === "Unexpected compiled functions when module scope opt-out is present"
      )
        return true;
      return false;
    case ErrorCategory.Todo:
      return (
        !(
          reason === "Support duplicate fbt tags" ||
          reason === "Support destructuring of context variables" ||
          reason === "ValidateContextVariableLValues: unhandled instruction variant"
        ) &&
        !reason.startsWith("Important source location ") &&
        !(reason.startsWith("Handle ") && reason.endsWith(" parameters"))
      );
    case ErrorCategory.Gating:
      return true;
    default:
      return finding.isErrorDetail;
  }
}

const INFERRED_DEPENDENCIES: string = "Inferred dependencies: `";
const UPDATE_DEPENDENCIES: string = "Update dependencies";

/** The `[a, b.c]` in the hint that lists the inferred dependencies. */
function inferredDependencies(detail: Detail): string | null {
  "use inline";
  if (detail.kind !== DetailKind.Hint) return null;
  const rest = stripPrefixOfText(detail.message, INFERRED_DEPENDENCIES);
  if (rest === null) return null;
  return stripSuffixOfText(rest, utf8Of(ch("`")));
}

function missingDependency(detail: Detail): Bytes | null {
  if (!(detail.kind === DetailKind.Error && detail.message !== null)) return null;
  const rest: string | null = stripPrefixOfText(detail.message, "Missing dependency `");
  if (rest === null) return null;
  const index = indexOfCharUsize(bytesNear(rest), ch("`"));
  if (index === null) return null;
  return index <= rest.length ? bytesNear(rest.slice(0, index)) : null;
}

/** The variable and properties of `a.b?.c`, each with a flag for whether it follows a `?.`. */
function parts(dependency: Bytes): Vec<[boolean, Bytes]> {
  let isOptional: boolean = false;
  const iterator = split(dependency, letters("."));
  const all = pinned(new Vec<[boolean, Bytes]>());
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    let name: Bytes;
    let isNextOptional: boolean;
    if (part.length > 0 && part[part.length - 1] === ch("?")) {
      const name2 = cut(part, 0, part.length - 1);
      name = name2;
      isNextOptional = true;
    } else {
      name = part;
      isNextOptional = false;
    }
    const old = isOptional;
    isOptional = isNextOptional;
    all.push([old, name]);
  }
  return all.moved();
}

/**
 * The plugin's order for inferred dependencies, which compares names with `localeCompare`. The compiler here sorts
 * them by bytes.
 */
function compareDependencies(a: Bytes, b: Bytes): int {
  const a2 = pinned(parts(a));
  const b2 = pinned(parts(b));
  if (a2.length > 0 && b2.length > 0) {
    const a = a2.room[0];
    const b = b2.room[0];
    if (!isSame(a[1], b[1])) return localeCompare(a[1], b[1]);
  }
  if (a2.length !== b2.length) return orderOf(a2.length, b2.length);
  const all = a2.all();
  const bytess = b2.all();
  const count = Math.min(all.length, bytess.length);
  for (let i = 0; i < count; i++) {
    const a = all[i];
    const b = bytess[i];
    if (a[0] !== b[0]) {
      const x = b[0];
      const x2 = a[0];
      return bitOf(x) - bitOf(x2);
    }
    if (!isSame(a[1], b[1])) return localeCompare(a[1], b[1]);
  }
  return 0;
}

/** Writes `list`, which looks like `[a, b.c]`, sorted in that order. */
function writeDependencies(out: Pinned<Buf>, list: string): void {
  const rest = stripPrefixOfText(list, utf8Of(ch("[")));
  const inner = rest !== null ? stripSuffixOfText(rest, utf8Of(ch("]"))) : null;
  if (inner === null) {
    out.addText(list);
    return;
  }
  const iterator = split(bytesNear(inner), letters(", "));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    all.push(next);
  }
  mergeSortSliceBy<Bytes>(all.all(), (a, b) => compareDependencies(a, b));
  out.push(ch("["));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.addShort(0x202cn, 2);
    isFirst = false;
    buf.add(item);
  }
  out.add(buf.bytes());
  out.push(ch("]"));
}

/** ESLint's `context.filename`, with the platform's path separators. */
function writePath(out: Pinned<Buf>, path: Bytes): void {
  out.add(path);
}

const LINES_ABOVE: u32 = 2;

const LINES_BELOW: u32 = 3;

/** A range with more lines than this only shows its start and end. */
const MAX_LINES: u32 = 10;

const ABBREVIATED_LINES: u32 = 5;

/** `printCodeFrame`. Returns false without writing anything where that throws. */
function writeFrame(out: Pinned<Buf>, file: File, start: Position, end: Position, message: Bytes): boolean {
  const frame = pinned(
    new Frame(
      new LineColumn(start.line, (start.column + 1) >>> 0),
      new LineColumn(end.line, (end.column + 1) >>> 0),
      message,
      LINES_ABOVE,
      LINES_BELOW,
    ),
  );
  if (Math.max(end.line - start.line, 0) < MAX_LINES) return write(out, file, frame);
  // Upstream cuts by rendered rows, and a line inside the range renders as two. Rendering N lines gives at least N
  // rows, which are then trimmed to N.
  const firstRows = LINES_ABOVE + ABBREVIATED_LINES;
  const lastRows = LINES_BELOW + ABBREVIATED_LINES;
  const top = (Math.max(start.line - (LINES_ABOVE + 1), 0) + 1) >>> 0;
  const bottom = Math.min(lineCount(file), (end.line + LINES_BELOW) >>> 0);
  const from = out.length;
  if (!writeRowsOf(out, file, frame, [top, (top + firstRows) >>> 0])) return false;
  const rendered = from <= out.length ? cut(out.room, from, out.length) : NOTHING;
  const gutter = indexOfCharUsize(rendered, ch("|")) ?? 0;
  let headLen: usize = 0;
  for (let i = 0; i < firstRows; i++) {
    const rest = headLen <= rendered.length ? cut(rendered, headLen) : NOTHING;
    const more = (indexOfCharUsize(rest, 10) ?? rest.length) + 1;
    headLen += more;
  }
  out.truncate(from + headLen - 1);
  out.push(10);
  out.resize(out.length + gutter, ch(" "));
  out.addShort(0xaa680e2n, 4);
  const outFrom = out.length;
  const from2 = Math.max(bottom - ((lastRows - 1) >>> 0), 0);
  const to = (bottom + 1) >>> 0;
  writeRowsOf(out, file, frame, [from2, to]);
  let tailStart: usize = out.length;
  for (let i = 0; i < lastRows; i++) {
    const before: Bytes = outFrom <= tailStart && tailStart <= out.length ? cut(out.room, outFrom, tailStart) : NOTHING;
    const at = immutableLastIndexOfChar(before, 10);
    if (at !== null) {
      tailStart = outFrom + at;
    } else {
      return true;
    }
  }
  out.cut(outFrom, tailStart + 1);
  return true;
}
