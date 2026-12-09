"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { caught } from "../../../../rust/core.ts";
import { letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Ast, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty character classes in regular expressions. */
export class NoEmptyCharacterClass implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-empty-character-class", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex]);
  }

  static new(given: Lasting<Json[]>): NoEmptyCharacterClass {
    return new NoEmptyCharacterClass();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEmptyCharacterClass>>): void {
    const literal = e.asRegex();
    if (literal === null) return;
    const pattern = literal.pattern();
    if (!contains(pattern, letters("[]"))) return;
    const mode = Mode.fromFlags(literal.flags());
    const ast = caught((): Pinned<Ast> => parsePattern(pattern, mode, Options.default()), ThrownValidatorSyntaxError);
    if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
    const iterator = pinned(ast.getRoot().descendants());
    for (let node = iterator.next(); node !== null; node = iterator.next()) {
      const kind = node.kind();
      if (kind.kind === RegexAstKindKind.CharacterClass && !kind.negate && kind.elements.isEmpty()) {
        // oxlint reports at the class.
        const patternStart = (e.span().start + 1) >>> 0;
        const reportSpan = cx.base.file.language.isOxlint
          ? Span.new((patternStart + node.start()) >>> 0, (patternStart + node.end()) >>> 0)
          : e.span();
        cx.report(reportSpan, UNEXPECTED).hint("[] matches nothing.").drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Empty class.");
