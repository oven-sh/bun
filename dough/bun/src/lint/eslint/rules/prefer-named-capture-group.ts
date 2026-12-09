"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isSame } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { numberMax } from "../../../../rust/formatting.ts";
import { boxed, defined } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { containsChar, indexOf } from "../../../bun-core/string/immutable.ts";
import { codepointLenUtf16, wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertBefore } from "../../fix.ts";
import { type Ast, NodeType, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { utf16Index } from "../../regex/wtf8.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { LiteralSourceMap } from "../../utils/char-source.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { numberToString } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using named capture group in regular expression. */
export class PreferNamedCaptureGroup implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-named-capture-group", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex]).finish();
  }

  static new(given: Lasting<Json[]>): PreferNamedCaptureGroup {
    return new PreferNamedCaptureGroup();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Regex]));
    if (file.hasExprsHirExprTagAndHirExprTag([ExprTag.Call, ExprTag.New])) return on.finish();
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNamedCaptureGroup>>): void {
    const literal = e.asRegex();
    if (literal !== null) checkRegex(cx, literal.pattern(), e, e, literal.flags());
  }

  finish(cx: Pinned<Cx<PreferNamedCaptureGroup>>): void {
    for (const item of ReferenceTracker.new(cx.base.file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const node = item.expr();
      const call = item.getCall();
      if (!(node !== null && call !== null)) continue;
      const regexNode = call.args().first(Expr);
      if (regexNode === null) continue;
      // ESLint treats a regex literal argument as the string it converts to. oxlint doesn't treat it as a string.
      if (cx.base.file.language.isOxlint && regexNode.tag() === ExprTag.Regex) continue;
      const pattern = getStringIfConstant(regexNode, null);
      if (pattern === null) continue;
      const expr = call.args().get(1, Expr);
      const flags = expr !== null ? getStringIfConstant(expr, null) : null;
      checkRegex(cx, cowDeref_U8s(pattern), node, regexNode, flags !== null ? cowDeref_U8s(flags) : NOTHING);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ADD_GROUP_NAME: Message = Message.new("addGroupName", "Add name to capture group.");
const ADD_NON_CAPTURE: Message = Message.new("addNonCapture", "Convert group to non-capturing.");
const REQUIRED: Message = Message.new("required", "Capture group '{{group}}' should be converted to a named or non-capturing group.");
const TRACE_MAP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

/** True if an offset in `pattern` is known to be the same offset in `regexNode`'s source text, after its delimiter. */
function hasSameOffsetsInSource(pattern: Bytes, regexNode: Expr): boolean {
  const kind = regexNode.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return !containsChar(regexNode.text(), ch("\\"));
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Regex:
      return true;
    case ExprKindTag.Template: {
      const template = kind.value;
      return template.getExprs().isEmpty(Expr) && isSame(template.raw(0), pattern);
    }
    default:
      return false;
  }
}

/** Returns `?<tempN>`, where `N` is one more than the highest `tempN` in `pattern`. */
function temporaryGroupName(pattern: Bytes): Buf {
  let highestTempCount: number = 0;
  let rest = pattern;
  for (;;) {
    const at = indexOf(rest, letters("temp"));
    if (at === null) break;
    rest = cut(rest, at + "temp".length);
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const digits = cut(rest, 0, count);
    const after = cut(rest, count);
    if (digits.length !== 0) highestTempCount = numberMax(+highestTempCount, +jsStringToNumber(digits));
    rest = after;
  }
  const count = pinned(numberToString(highestTempCount + 1));
  return concat(letters("?<temp"), count.bytes(), letters(">"));
}

/** `node` is the regex literal or the `RegExp` call. `regexNode` is the literal or the call's pattern argument. */
function checkRegex(cx: Pinned<Cx<PreferNamedCaptureGroup>>, pattern: Bytes, node: Expr, regexNode: Expr, flags: Bytes): void {
  if (!containsChar(pattern, ch("("))) return;
  const ast = caught((): Pinned<Ast> => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
  if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
  let sameOffsets: boolean | null = null;
  let inString: LiteralSourceMap | null | undefined = undefined;
  let groupName: Pinned<Buf> | null = null as Pinned<Buf> | null;
  let unnamedCount: usize | null = null;
  // The last group's start in `pattern`, in bytes and in UTF-16 units. `sourceCursor` tracks the byte offset in
  // `regexNode` after the same number of units. The groups come in the order of their `(`, so handling all of them
  // takes time linear in the texts.
  let start: usize = 0;
  let utf16Start: u32 = 0;
  const sourceCursor = pinned(Utf16Cursor.new(regexNode.text()));
  const iterator = pinned(ast.getRoot().descendants());
  for (let group = iterator.next(); group !== null; group = iterator.next()) {
    if (group.ty() !== NodeType.CapturingGroup) continue;
    const kind = group.kind();
    if (!(kind.kind === RegexAstKindKind.CapturingGroup && kind.name === null)) continue;
    const to = group.start();
    const since = start <= to && to <= pattern.length ? cut(pattern, start, to) : NOTHING;
    const more = utf16Index(since, since.length) >>> 0;
    utf16Start = (utf16Start + more) >>> 0;
    start += since.length;
    // oxlint points at the group in the source, or at the whole pattern argument if it can't be located.
    let location: Span;
    done: {
      if (cx.base.file.language.isOxlint) {
        if (sameOffsets === null) {
          sameOffsets = null;
          sameOffsets = hasSameOffsetsInSource(pattern, regexNode);
        }
        if (sameOffsets) {
          const patternStart = (regexNode.span().start + 1) >>> 0;
          location = Span.new((patternStart + group.start()) >>> 0, (patternStart + group.end()) >>> 0);
          break done;
        }
      }
      if (cx.base.file.language.isOxlint) {
        if (inString === undefined) {
          inString = undefined;
          inString = LiteralSourceMap.new(regexNode);
        }
        const literalSourceMap = defined(inString);
        const span =
          literalSourceMap !== null
            ? literalSourceMap.span(utf16Start, (utf16Start + (utf16Index(group.raw(), group.raw().length) >>> 0)) >>> 0)
            : null;
        location = span ?? regexNode.span();
      } else {
        location = node.span();
      }
    }
    let report: Pinned<Report> = cx.report(location, REQUIRED).data<Pinned<Buf>>("group", Buf.of(group.raw()));
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        if (unnamedCount === null) {
          unnamedCount = null;
          const iterator = pinned(ast.getRoot().descendants());
          let count = 0;
          for (let it = iterator.next(); it !== null; it = iterator.next()) {
            if (it.ty() !== NodeType.CapturingGroup) continue;
            const kind = it.kind();
            if (!(kind.kind === RegexAstKindKind.CapturingGroup && kind.name === null)) continue;
            count++;
          }
          unnamedCount = count;
        }
        reportLives = false;
        const next = pinned(report.data("unnamed_count", String(unnamedCount)).data("s", unnamedCount === 1 ? "" : "s"));
        if (reportLives) report.drop();
        report = next as Pinned<Report>;
        reportLives = true;
      }
      if (sameOffsets === null) {
        sameOffsets = null;
        sameOffsets = hasSameOffsetsInSource(pattern, regexNode);
      }
      if (sameOffsets!) {
        // After the delimiter and the `(`.
        const afterParen = Span.empty((regexNode.span().start + (sourceCursor.byteOffset((utf16Start + 2) >>> 0) >>> 0)) >>> 0);
        reportLives = false;
        const gone = pinned(
          report
            .suggest(ADD_GROUP_NAME, (fixer: File): Pinned<Fix> => {
              if (groupName === null) {
                groupName = null;
                groupName = temporaryGroupName(pattern);
              }
              return fixerInsertBefore<Span, Bytes>(fixer, afterParen, groupName!.bytes());
            })
            .suggest(ADD_NON_CAPTURE, (fixer: File): Pinned<Fix> => pinned(fixerInsertBefore(fixer, afterParen, "?:"))),
        );
        gone.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** `strings::wtf8OffsetOfUtf16Index` for indices that never decrease. */
class Utf16Cursor implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
    /** How many UTF-16 units `text[..at]` has. */
    public units: u32,
  ) {}

  static new(text: Bytes): Utf16Cursor {
    return new Utf16Cursor(text, 0, 0);
  }

  byteOffset(this: Pinned<Utf16Cursor>, index: u32): usize {
    for (;;) {
      const [c, size]: [u32, usize] = wtf8CodepointAt(this.text, this.at);
      const units = (this.units + codepointLenUtf16(c)) >>> 0;
      if (size === 0 || units > index) return this.at;
      this.at += size;
      this.units = units;
    }
  }
}
