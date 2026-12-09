"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isSame } from "../../../../rust/bytes.ts";
import { caught, holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOf } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Pattern } from "../../oxlint/regex-pattern.ts";
import { type Ast, type Node, NodeType } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { getVariableByName } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow multiple spaces in regular expressions. */
export class NoRegexSpaces implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-regex-spaces", Kind.Suggestion).withFixable(Fixable.Code).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex, ExprTag.New]).functionCalls(["RegExp"]);
  }

  static new(given: Lasting<Json[]>): NoRegexSpaces {
    return new NoRegexSpaces();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Regex]);
    if (mentionsBit(file, REG_EXP_BIT)) on = on.withExprs([ExprTag.New]).functionCalls(["RegExp"]);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRegexSpaces>>): void {
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(e, cx);
      return;
    }
    const tag = e.tag();
    if (tag === ExprTag.Regex) {
      checkLiteral(this, e, cx);
      return;
    }
    if (tag === ExprTag.Call || tag === ExprTag.New) checkFunction(this, e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const MULTIPLE_SPACES: Message = Message.new("multipleSpaces", "Spaces are hard to count. Use {{{length}}}.");

/**
 * Finds the first match of `/( {2,})(?: [+*{?]|[^+*{?]|$)/gu` at or after `from`. Returns the group's start, its
 * length, and where to resume searching.
 */
function nextSpaces(pattern: Bytes, from: usize): [usize, usize, usize] | null {
  for (;;) {
    if (from > pattern.length) return null;
    const index = indexOf(cut(pattern, from), letters("  "));
    if (index === null) return null;
    const start = from + index;
    if (start > pattern.length) return null;
    let count = 0;
    for (let i = start; i < pattern.length; i++) {
      if (pattern[i] !== ch(" ")) break;
      count++;
    }
    const end = start + count;
    // The last space belongs to the quantifier.
    const length =
      end < pattern.length && (pattern[end] === ch("+") || pattern[end] === ch("*") || pattern[end] === ch("{") || pattern[end] === ch("?"))
        ? count - 1
        : count;
    if (length >= 2) return [start, length, end];
    from = end;
  }
}

/** `raw` is the pattern's source text, which starts at `rawStart`. */
function checkRegex(nodeToReport: Expr, pattern: Bytes, raw: Bytes, rawStart: u32, flags: Bytes, cx: Pinned<Cx<NoRegexSpaces>>): void {
  const ast = caught((): Pinned<Ast> => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
  if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
  // The character classes sorted by start, each paired with the largest end so far.
  let characterClasses: Pinned<Vec<[u32, u32]>> | null = null;
  let from: usize = 0;
  for (;;) {
    const spaces = nextSpaces(pattern, from);
    if (spaces === null) break;
    const [index, length, end] = spaces;
    from = end;
    const index2 = index >>> 0;
    if (characterClasses === null) {
      const iterator = pinned(ast.getRoot().descendants());
      const classes = pinned(new Vec<[u32, u32]>());
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (it.ty() !== NodeType.CharacterClass) continue;
        classes.push([it.start(), it.end()]);
      }
      sortPart(classes.room, 0, classes.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      let end: u32 = 0;
      const all = classes.all();
      for (let i = 0; i < all.length; i++) {
        end = Math.max(end, all[i][1]);
        all[i] = [all[i][0], end];
      }
      characterClasses = classes;
    }
    const before = partitionPoint(characterClasses.room, 0, characterClasses.length, it => it[0] <= index2);
    let x: [u32, u32] | null;
    if (before >= 1) {
      const at = before - 1;
      x = at < characterClasses.length ? characterClasses.room[at] : null;
    } else {
      x = null;
    }
    if (x !== null && index2 < x[1]) continue;
    // TODO(api): the key `{length` is for `context::interpolate`, which takes the first `{{`.
    const gone = pinned(
      cx
        .report(nodeToReport, MULTIPLE_SPACES)
        .data<usize>("length", length)
        .data("{length", `{${length}`)
        .fix((fixer): Pinned<Fix> | null => {
          const start = (rawStart + (index >>> 0)) >>> 0;
          return isSame(pattern, raw) ? fixerReplace(fixer, Span.new(start, (start + (length >>> 0)) >>> 0), ` {${length}}`) : null;
        }),
    );
    gone.drop();
    return;
  }
}

function hasDoubleSpace(raw: Bytes): boolean {
  return contains(raw, letters("  "));
}

function checkLiteral(given: NoRegexSpaces, e: Expr, cx: Pinned<Cx<NoRegexSpaces>>): void {
  const literal = e.asRegex();
  if (literal === null) return;
  const pattern = literal.pattern();
  if (hasDoubleSpace(pattern)) checkRegex(e, pattern, pattern, (e.span().start + 1) >>> 0, literal.flags(), cx);
}

function checkFunction(given: NoRegexSpaces, e: Expr, cx: Pinned<Cx<NoRegexSpaces>>): void {
  const kind = e.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
  const call = kind.value;
  if (!call.callee().isIdent("RegExp")) return;
  const args = call.args();
  const patternNode = args.first(Expr);
  if (patternNode === null) return;
  const pattern = patternNode.asString();
  if (pattern === null) return;
  const rawSpan = patternNode.span().shrink(1, 1);
  const raw = slice(cx.base.file, rawSpan);
  if (!hasDoubleSpace(raw)) return;
  const flagsNode = args.get(1, Expr);
  let flags: Bytes;
  if (flagsNode === null) {
    flags = NOTHING;
  } else {
    const flagsNodeFlags = flagsNode.asString();
    if (flagsNodeFlags !== null) flags = flagsNodeFlags.bytes();
    else return;
  }
  if (getVariableByName(nodeScope({ kind: NodeKind.Expr, value: e }), "RegExp") !== null) return;
  checkRegex(e, pattern.bytes(), raw, rawSpan.start, flags, cx);
}

/**
 * oxlint treats an escape that matches a space as a space too, and counts the bytes of the source text. It skips
 * quantified spaces, doesn't check what `RegExp` refers to, and parses a call's pattern without its flags. It points
 * at the spaces.
 */
function checkAsOxlint(e: Expr, cx: Pinned<Cx<NoRegexSpaces>>): void {
  const kind = e.kind();
  let pattern: Pattern | null;
  switch (kind.kind) {
    case ExprKindTag.Regex: {
      const literal = kind.value;
      if (hasDoubleSpace(literal.pattern())) {
        pattern = Pattern.fromLiteral(e);
        break;
      }
      pattern = null;
      break;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (getInnerExpression(call.callee()).isIdent("RegExp")) {
        const args = call.args();
        const expr = args.first(Expr);
        let expr2: Expr | null;
        if (expr !== null) {
          let isParenthesized = !expr.isParenthesized();
          if (isParenthesized) {
            const it = args.get(1, Expr);
            isParenthesized =
              it === null ||
              holdsFor(it.tag(), tag =>
                tag === ExprTag.String || tag === ExprTag.Template ? !it.isParenthesized() : (tag as ExprTag) === ExprTag.Spread,
              );
          }
          expr2 = isParenthesized ? expr : null;
        } else {
          expr2 = null;
        }
        let expr3: Expr | null;
        if (expr2 !== null) {
          const string2 = expr2.asString();
          expr3 = string2 !== null && hasDoubleSpace(string2.bytes()) ? expr2 : null;
        } else {
          expr3 = null;
        }
        pattern = expr3 !== null ? Pattern.read(expr3, Mode.default()) : null;
        break;
      }
      pattern = null;
      break;
    }
    case ExprKindTag.New: {
      const call = kind.value;
      if (getInnerExpression(call.callee()).isIdent("RegExp")) {
        const args = call.args();
        const expr = args.first(Expr);
        let expr2: Expr | null;
        if (expr !== null) {
          let isParenthesized = !expr.isParenthesized();
          if (isParenthesized) {
            const it = args.get(1, Expr);
            isParenthesized =
              it === null ||
              holdsFor(it.tag(), tag =>
                tag === ExprTag.String || tag === ExprTag.Template ? !it.isParenthesized() : (tag as ExprTag) === ExprTag.Spread,
              );
          }
          expr2 = isParenthesized ? expr : null;
        } else {
          expr2 = null;
        }
        let expr3: Expr | null;
        if (expr2 !== null) {
          const string2 = expr2.asString();
          expr3 = string2 !== null && hasDoubleSpace(string2.bytes()) ? expr2 : null;
        } else {
          expr3 = null;
        }
        pattern = expr3 !== null ? Pattern.read(expr3, Mode.default()) : null;
        break;
      }
      pattern = null;
      break;
    }
    default:
      pattern = null;
  }
  if (pattern === null) return;
  const pattern2 = pattern;
  const ast = caught((): Pinned<Ast> => parsePattern(pattern2.getText(), pattern2.mode, Options.default()), ThrownValidatorSyntaxError);
  if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
  let found: Span | null = null;
  const iterator = pinned(ast.getRoot().descendants());
  for (let node: Node | null = iterator.next(); node !== null; node = iterator.next()) {
    if (node.character() !== 32) continue;
    const ancestors = pinned(node.ancestors());
    let holds: boolean = false;
    for (let it: Node | null = ancestors.iteratorNext(); it !== null; it = ancestors.iteratorNext()) {
      const ty = it.ty();
      if (ty === NodeType.Quantifier || ty === NodeType.CharacterClass) {
        holds = true;
        break;
      }
    }
    if (holds) continue;
    const spaceSpan = pattern2.withSpan(node.start(), node.end());
    const spaces = found;
    if (spaces !== null && found!.end === spaceSpan.start) found = found!.withEnd(spaceSpan.end);
    else if (spaces !== null && (found!.end - found!.start) >>> 0 === 1) found = spaceSpan;
    else if (spaces === null) found = spaceSpan;
  }
  const span: [Span, u32] | null =
    found !== null ? ((found.end - found.start) >>> 0 > 1 ? [found, (found.end - found.start) >>> 0] : null) : null;
  if (span === null) return;
  const [spaces, length] = span;
  const gone = pinned(
    cx
      .report(spaces, MULTIPLE_SPACES)
      .data<u32>("length", length)
      .data("{length", `{${length}`)
      .fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, spaces, ` {${length}}`)),
  );
  gone.drop();
}
