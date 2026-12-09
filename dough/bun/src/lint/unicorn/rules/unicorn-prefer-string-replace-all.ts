"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, staticString } from "../../oxlint/ast-util.ts";
import { printString } from "../../oxlint/codegen.ts";
import { type Ast, type Node, type RegexAstKind, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["replace", "replaceAll"];
const START_TABLE_12: Lasting<string[]> = [METHODS[0], METHODS[1]];

/** Prefers `String#replaceAll()` over `String#replace()` when using a regex with the global flag. */
export class PreferStringReplaceAll implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-string-replace-all", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["replace", "replaceAll"]);
  }

  static new(given: Lasting<Json[]>): PreferStringReplaceAll {
    return new PreferStringReplaceAll();
  }

  start(file: File): [Name, Name] | null {
    return START_TABLE_12.some(x => findName(file, x) !== null) ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1])] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferStringReplaceAll, [Name, Name]>>): void {
    const call = e.asCall();
    if (!(call !== null && call.args().getLen(Expr) === 2)) return;
    const memberExpr = getMemberExpr(call.callee());
    const name = memberExpr !== null ? memberExpr.memberName() : null;
    if (name === null) return;
    const name2 = name.name;
    const name3 = name2.eq2(cx.state[0]) || name2.eq2(cx.state[1]) ? name : null;
    if (name3 === null) return;
    const pattern = call.args().first(Expr);
    if (pattern === null) return;
    const bytes = name3.bytes();
    if (isText(bytes, "replaceAll")) {
      const replacement = getPatternReplacement(pattern);
      if (replacement !== null) {
        const literal = pinned(generateStringLiteral(replacement.bytes()));
        const gone = pinned(
          cx
            .report(pattern.outerSpan(), STRING_LITERAL)
            .data<Pinned<Buf>>("replacement", replacement)
            .fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Pinned<Buf>>(fixer, pattern.outerSpan(), literal)),
        );
        gone.drop();
        return;
      }
      return;
    }
    if (isText(bytes, "replace") && isRegExpWithGlobalFlag(pattern)) {
      const gone = pinned(
        cx.report(name3, USE_REPLACE_ALL).fix(fixer => {
          const fixes = pinned(vecOf<Pinned<Fix>>([pinned(fixerReplace2(fixer, name3, "replaceAll"))]));
          const replacement = getPatternReplacement(pattern);
          if (replacement !== null)
            fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, pattern.outerSpan(), generateStringLiteral(replacement.bytes())));
          return fixes;
        }),
      );
      gone.drop();
    }
  }
}

const STRING_LITERAL: Message = Message.new("", "This pattern can be replaced with `{{replacement}}`.");

const USE_REPLACE_ALL: Message = Message.new(
  "",
  "Prefer `String#replaceAll()` over `String#replace()` when using a regex with the global flag.",
);

function generateStringLiteral(value: Bytes): Buf {
  "use inline";
  const literal = pinned(new Buf(value.length + 2));
  printString(literal, value, ch("'"));
  return literal.moved();
}

/** `/a/g`, `new RegExp("a", "g")` */
function isRegExpWithGlobalFlag(e: Expr): boolean {
  const kind = e.kind();
  if (e.isParenthesized()) return false;
  let flags: Bytes;
  if (kind.kind === ExprKindTag.Regex) {
    flags = kind.value.flags();
  } else if (kind.kind === ExprKindTag.New && getInnerExpression(kind.value.callee()).isIdent("RegExp")) {
    const new_ = kind.value;
    const args = new_.args().get(1, Expr);
    const expr = args !== null && !args.isParenthesized() ? args : null;
    const flags2 = expr !== null ? staticString(expr) : null;
    if (flags2 === null || !flags2.bytes().every(x => containsChar(letters("gimsuydv"), x))) return false;
    flags = flags2.bytes();
  } else {
    return false;
  }
  return containsChar(flags, ch("g"));
}

/**
 * The string that the regular expression `e` matches, if it's a literal that matches only one
 * string.
 */
function getPatternReplacement(e: Expr): Pinned<Buf> | null {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Regex) return null;
  const literal = kind.value;
  const pattern: Bytes = literal.pattern();
  const flags: Bytes = literal.flags();
  if (e.isParenthesized() || !containsChar(flags, ch("g")) || indexOfAny(flags, letters("imsdy")) !== null) return null;
  const ast: Pinned<Ast> | null = orNull(() => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
  if (ast === null) return null;
  const astKind: RegexAstKind = ast.pattern().kind();
  if (astKind.kind !== RegexAstKindKind.Pattern) return null;
  const alternatives = astKind.alternatives;
  const node: Node | null = alternatives.first();
  if (!(node !== null && alternatives.len() === 1)) return null;
  const nodeKind: RegexAstKind = node.kind();
  if (nodeKind.kind !== RegexAstKindKind.Alternative) return null;
  const elements = nodeKind.elements;
  let result2: string = "";
  const iterator = pinned(elements.iter());
  for (let term = iterator.next(); term !== null; term = iterator.next()) {
    const kind: RegexAstKind = term.kind();
    if (kind.kind !== RegexAstKindKind.Character) return null;
    const c = fromU32(kind.value);
    if (c !== null) {
      result2 += utf8Of(c);
    } else {
      // For a lone surrogate, oxlint uses the pattern's source text.
      return Buf.of(pattern);
    }
  }
  return Buf.ofText(result2);
}
